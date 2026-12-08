import { ArchitectureCard } from "./ArchitectureCard";
import { useFollowRunLogs, useRunLogs } from "./workspace/logs/WorkspaceLogs";
import { ErrorToast } from "../common/ErrorToast";
import { TrainingRunDiagnostics } from "./workspace/logs/TrainingRunDiagnostics";
import { TrainingUsageDetails } from "./workspace/TrainingUsageDetails";
import { contentHash } from "@openpond/harness";
import { PostTrainingControlSchema } from "openpond-sdk/post-training";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { PostTrainingSummarySchema, postTrainingActive } from "openpond-sdk/post-training";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { HostedTrainingStop } from "./HostedTrainingStop";
import { TrainingRecoveryLineage } from "../training/TrainingRecoveryLineage";
import "./hosted-training-run.css";
import { useHostedTrainingRun } from "./use-hosted-training-run";
import { TrainingRunLineage, ContinualLearningStatus } from "../training/TrainingRunLineage";
import { TrainingResultDetails } from "./TrainingResultDetails";
import type { WorkspaceApi } from "./workspace/workspace-api";

export function LabHostedTrainingRunDetail({
  connection,
  teamId,
  actorId,
  retainOperation,
  jobId,
  onOpenExperiment,
  diagnostics=false,
  onDiagnostics,
  api,
  onOpenModel,
}: {
  api: WorkspaceApi;
  onOpenModel: (id: string) => Promise<void>;
  diagnostics?:boolean;
  onDiagnostics?:(value:boolean)=>void;
  connection: ClientConnection;
  teamId: string;
  actorId: string;
  retainOperation: (
    action: string,
    intent: unknown,
  ) => Promise<{ id: string; acknowledge: () => Promise<void> }>;
  jobId: string;
  onOpenExperiment: (id: string) => void;
}) {
  const scope = JSON.stringify([connection.serverUrl, connection.token, teamId, actorId, api.projectId, jobId]);
  const { detail: value, summary, flow, error: readError, refresh, setDetail, setSummary } = useHostedTrainingRun(connection, teamId, jobId, {
    executionProjectId: api.projectId,
  });
  const logSource = summary ? {
    kind: "training" as const, api, id: summary.id, manifestHash: summary.submissionHash, modelProjectId: summary.modelProjectId,
    executionProjectId: api.projectId,
  } : null;
  const logs = useRunLogs();
  useFollowRunLogs(logSource);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const recoveryKey = `openpond:run-eval-control:${contentHash({ apiOrigin: connection.serverUrl, teamId, actorId, jobId })}`;
  const pending = useRef<{
    action: "start" | "retry" | "cancel";
    control: z.infer<typeof PostTrainingControlSchema>;
  } | null>(null);
  useEffect(() => {
    activeScope.current = scope;
    pending.current = null;
    setBusy(false);
    try {
      const raw = localStorage.getItem(recoveryKey);
      if (raw) {
        const parsed = z
          .object({
            action: z.enum(["start", "retry", "cancel"]),
            control: PostTrainingControlSchema,
          })
          .strict()
          .parse(JSON.parse(raw));
        pending.current = parsed;
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Retained action is unavailable.");
    }
    return () => {
      activeScope.current = "unmounted";
    };
  }, [scope, recoveryKey]);
  useEffect(() => {
    if (value && window.location.hash === "#outputs") document.getElementById("outputs")?.scrollIntoView();
  }, [value, jobId]);
  const path = `/v1/training/hosted-jobs/${encodeURIComponent(jobId)}`;
  const params = new URLSearchParams({ teamId });
  if (api.projectId) params.set("projectId", api.projectId);
  async function control(action: "start" | "retry" | "cancel") {
    if (!value?.evals || busy) return;
    const callScope = scope,
      fence = () => {
        if (activeScope.current !== callScope)
          throw new Error("The current account or training run changed.");
      };
    setBusy(true);
    try {
      const old = pending.current;
      if (old && old.action !== action)
        throw new Error("Resolve the retained uncertain action first.");
      const intent = old
        ? {
            action: old.action,
            expectedRevision: old.control.expectedRevision,
            planHash: old.control.planHash,
          }
        : { action, expectedRevision: value.evals.revision, planHash: value.evals.planHash };
      const operation = await retainOperation("training:eval-control", {
        teamId,
        actorId,
        jobId,
        ...intent,
      });
      fence();
      const command = old ?? {
        action,
        control: {
          operationId: operation.id,
          expectedRevision: intent.expectedRevision,
          planHash: intent.planHash,
        },
      };
      localStorage.setItem(recoveryKey, JSON.stringify(command));
      if (localStorage.getItem(recoveryKey) !== JSON.stringify(command))
        throw new Error("Enable durable storage before controlling evaluations.");
      pending.current = command;
      const evals = PostTrainingSummarySchema.parse(
        await apiFetch(
          connection,
          `${path}/post-training/${command.action}?${params}`,
          { method: "POST", body: JSON.stringify(command.control) },
        ),
      );
      fence();
      if (
        evals.teamId !== teamId ||
        evals.jobId !== jobId ||
        evals.planHash !== command.control.planHash
      )
        throw new Error("The evaluation authority changed.");
      await operation.acknowledge();
      fence();
      localStorage.removeItem(recoveryKey);
      pending.current = null;
      setDetail({ ...value, evals });
      setError(null);
    } catch (reason) {
      if (activeScope.current === callScope)
        setError(reason instanceof Error ? reason.message : "Evaluation command failed.");
    } finally {
      if (activeScope.current === callScope) setBusy(false);
    }
  }
  if (api.projectId && !summary) {
    if (readError) return <ErrorToast error={readError}><button type="button" className="training-text-button" onClick={() => void refresh()}>Retry training run</button></ErrorToast>;
    return <p className="labs-table-empty" role="status">Loading project training run…</p>;
  }
  return (
    <div className="labs-flat-body labs-resource-page">
      <ModelProjectPageHeader title="Training run" titleAside={<TrainingRunLineage continuation={flow?.continuation} recovery={flow?.recovery} compact />} description={jobId} metrics={summary ? [
        { label: "Status", value: <>{summary.state}<small className="training-continual-status"><ContinualLearningStatus enabled={flow ? !!flow.continuation : undefined} />{flow?.recovery ? ", Checkpoint recovery" : null}</small></>, hint: summary.phase },
        { label: "Phase", value: summary.phase },
        { label: "Rollout groups", value: `${summary.rolloutProgress.groupsCompleted} / ${summary.rolloutProgress.groupsTarget}` },
        { label: "Weight updates", value: summary.rolloutProgress.optimizerUpdatesApplied },
        { label: "Skipped updates", value: summary.rolloutProgress.optimizerUpdatesSkipped },
        { label: summary.usage ? "Charged" : "Accrued spend", value: summary.usage ? `$${summary.usage.chargedUsd}` : summary.accruedSpendUsd === null ? "—" : `$${summary.accruedSpendUsd.toFixed(6)}` },
      ] : []} />
      <nav className="evaluation-workspace-tabs" aria-label="Training sections"><button aria-selected={!diagnostics} onClick={()=>onDiagnostics?.(false)}>Overview</button><button aria-selected={diagnostics} onClick={()=>onDiagnostics?.(true)}>Diagnostics</button>{logSource && logs && <button type="button" onClick={() => logs.open(logSource)}>Open logs</button>}</nav>
      <HostedTrainingStop key={`${api.key}:${jobId}`} api={api} job={readError ? null : summary} onUpdate={setSummary} refresh={refresh} />
      <ErrorToast error={error ?? readError} />
      {pending.current ? (
        <button type="button" disabled={busy} onClick={() => void control(pending.current!.action)}>
          Retry retained {pending.current.action} action
        </button>
      ) : null}
      {value && diagnostics ? <TrainingRunDiagnostics job={value.job} events={value.events} onRefresh={()=>void refresh()}/> : null}
      {!value ? (
        <p role="status">Loading training run…</p>
      ) : !diagnostics ? (
        <>
          <TrainingRecoveryLineage recovery={value.flow?.recovery} />
          {summary?.usage ? <TrainingUsageDetails usage={summary.usage} /> : null}
          {value.job.terminalReason ? <p>{value.job.terminalReason}</p> : null}
          <ArchitectureCard summary={"Training run " + jobId} connection={connection} teamId={teamId} modelProjectId={value.job.modelProjectId} jobId={jobId} />
          <TrainingResultDetails api={api} onOpenModel={onOpenModel} connection={connection} teamId={teamId} actorId={actorId} jobId={jobId} version={summary?.version ?? value.job.version} />
          <section>
            <h3>Evals</h3>
            {!value.evals ? (
              <p>No evaluations attached.</p>
            ) : (
              <>
                <p>
                  {postTrainingActive(value.evals) ? (
                    <span className="hosted-training-spinner" aria-hidden="true" />
                  ) : null}
                  {value.evals.state} / {value.evals.completed} / {value.evals.total} completed
                  {value.evals.failed ? ` / ${value.evals.failed} failed` : ""}
                </p>
                {value.evals.reason ? <p>{value.evals.reason}</p> : null}
                <p>Required checks: {value.evals.requiredOutcome}</p>
                {value.evals.candidate ? (
                  <p>
                    Candidate {value.evals.candidate.id}
                    <br />
                    <code>{value.evals.candidate.contentHash}</code>
                  </p>
                ) : null}
                <div>
                  {value.evals.state === "ready" ? (
                    <button type="button" disabled={busy} onClick={() => void control("start")}>
                      Run evals
                    </button>
                  ) : null}
                  {["blocked", "failed", "budget_exhausted"].includes(value.evals.state) ? (
                    <button type="button" disabled={busy} onClick={() => void control("retry")}>
                      Retry evals
                    </button>
                  ) : null}
                  {postTrainingActive(value.evals) ? (
                    <button type="button" disabled={busy} onClick={() => void control("cancel")}>
                      Cancel evals
                    </button>
                  ) : null}
                </div>
                <ul>
                  {value.evals.experimentIds.map((id) => (
                    <li key={id}>
                      <button onClick={() => onOpenExperiment(id)}>{id}</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <section>
            <h3>Retained events</h3>
            <ol>
              {value.events.map((event) => (
                <li key={event.id}>
                  {event.phase}
                  {event.message ? ` / ${event.message}` : ""}
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h3 id="outputs">Outputs</h3>
            {value.outputs.outputs.length ? (
              <ul>
                {value.outputs.outputs.map((output) => (
                  <li key={output.id}>{output.id}</li>
                ))}
              </ul>
            ) : (
              <p>No retained outputs yet.</p>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
