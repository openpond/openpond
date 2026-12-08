import { createPortal } from "react-dom";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { contentHash } from "@openpond/harness/common";
import { LocalExperimentRecordSchema, LocalExperimentScoringPassSchema, type LocalExperimentRecord } from "@openpond/contracts";
import { experimentConfigurationRequest, RunExperimentSchema, verifyExperimentRunDetails, verifyExperimentScoringPass, type ExperimentRunDetails, type ExperimentScoringPass } from "openpond-sdk/experiments";
import { ErrorToast } from "../../common/ErrorToast";
import { AppDialog } from "../../dialogs/AppDialog";
import { useDraftNavigation } from "../useDraftNavigation";
import { hostedExperimentRecord, localExperimentRecord, type EvaluationExperimentCollectionRecord } from "./experiment-collection-record";
import { localRequest } from "./local-workspace-api";

type Source = { location: "hosted"; execution: ExperimentRunDetails; pass?: ExperimentScoringPass }
  | { location: "local"; execution: LocalExperimentRecord; pass?: typeof LocalExperimentScoringPassSchema._output };
type Member = ExperimentRunDetails["request"]["population"][number];
type Review = { action: "play" } | { action: "rerun"; member: Member } | { action: "stop"; passId?: string };
const canStop = (status: string) => status === "queued" || status === "running";
const canReplay = (status: string) => ["completed", "failed", "cancelled", "interrupted"].includes(status);

export function ResultsEvaluationControls({ run, source, passId, refresh, onOpenRun, children }: {
  run: EvaluationExperimentCollectionRecord;
  source?: Source;
  passId?: string | null;
  refresh: () => Promise<unknown>;
  onOpenRun?: (record: EvaluationExperimentCollectionRecord) => void;
  children: (reviewRerun?: (receiptId: string) => void) => ReactNode;
}) {
  const { api } = run;
  const queries = useQueryClient();
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [created, setCreated] = useState<EvaluationExperimentCollectionRecord>();
  const [notice, setNotice] = useState<string>();
  const active = useRef(false);
  useDraftNavigation({ name: "Benchmark action", dirty: false, busy });

  const request = source?.execution.configuration.request;
  const configurationHash = source?.location === "hosted" ? source.execution.configuration.configurationHash : source?.execution.configurationHash;
  const policy = request?.policy;
  const graders = source?.location === "hosted" ? source.execution.configuration.graders : source?.execution.graders;
  const sourceStatus = source?.location === "hosted" ? source.execution.summary.status : source?.execution.status;
  const passStatus = source?.location === "hosted" ? source.pass?.status : source?.pass?.execution.status;
  const canControl = Boolean(source && request && api.actorId && request.teamId === api.teamId &&
    (!policy || policy.kind === "fixture" || !policy.candidate) &&
    (!api.projectId || api.projectId === request.project?.id) &&
    (source.location === "hosted" || source.execution.ownerActorId === api.actorId));
  const replayable = Boolean(canControl && sourceStatus && canReplay(sourceStatus) && policy &&
    (policy.kind !== "fixture" || source?.location === "hosted"));
  const rerunnable = replayable && policy?.kind === "hosted_chat" && !policy.harness;
  const stopAvailable = canControl && Boolean(passId ? passStatus && canStop(passStatus) : sourceStatus && canStop(sourceStatus));
  const reviewValid = Boolean(review && (review.action === "stop"
    ? stopAvailable && (review.passId ?? null) === (passId ?? null)
    : (review.action === "play" ? replayable && !passId : rerunnable)));
  const liveSelection = useRef<string | undefined>(undefined);
  const selection = canControl ? JSON.stringify([api.key, run.id, configurationHash, passId ?? null]) : undefined;
  useLayoutEffect(() => {
    liveSelection.current = selection;
    return () => { liveSelection.current = undefined; };
  }, [selection]);

  function open(value: Review) {
    setError(undefined);
    setNotice(undefined);
    setCreated(undefined);
    setReview(value);
  }

  async function confirm() {
    if (active.current || !reviewValid || !source || !request || !review) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    const fence = () => {
      if (!selection || liveSelection.current !== selection) throw new Error("The current account or execution changed.");
    };
    try {
      if (source.location === "hosted") {
        const fresh = await verifyExperimentRunDetails(await api.request("experiment", { id: run.id }));
        fence();
        if (fresh.summary.id !== run.id || fresh.summary.manifestHash !== run.manifestHash ||
            fresh.summary.teamId !== api.teamId || (fresh.request.project?.id ?? null) !== (run.executionProjectId ?? null) ||
            fresh.configuration.configurationHash !== configurationHash)
          throw new Error("The Benchmark differs from the reviewed execution.");
        if (review.action === "stop") {
          if (review.passId) {
            const pass = verifyExperimentScoringPass(await api.request("pass", { id: review.passId }));
            fence();
            if (pass.id !== review.passId || pass.teamId !== api.teamId || pass.request.executionKind || pass.request.execution.id !== run.id ||
                pass.request.execution.contentHash !== run.manifestHash || !canStop(pass.status))
              throw new Error("The selected scoring pass can no longer be stopped.");
            await api.request("cancelPass", { id: pass.id });
          } else {
            if (!canStop(fresh.summary.status)) throw new Error("This Benchmark can no longer be stopped.");
            await api.request("cancel", { id: run.id });
          }
        } else {
          if (!canReplay(fresh.summary.status)) throw new Error("Wait for the original Benchmark to finish.");
          const intent = replayIntent(fresh.configuration, run.id, review);
          const full = review.action === "play";
          const operation = await api.operation(full ? "duplicate" : "run", intent);
          fence();
          const configuration = replayConfiguration(intent, operation.id);
          const next = full
            ? await api.request<ExperimentRunDetails>("duplicate", { id: run.id, operationId: operation.id })
            : await api.request<ExperimentRunDetails>("run", configuration);
          if (next.summary.id === run.id || next.configuration.sourceExperimentId !== run.id ||
              next.configuration.maximumCostUsd !== configuration.maximumCostUsd ||
              contentHash(experimentConfigurationRequest(next.request)) !== contentHash(experimentConfigurationRequest(configuration.request)) ||
              contentHash(graderSelections(next.configuration.graders)) !== contentHash(configuration.graders))
            throw new Error("The new Benchmark did not return the reviewed execution identity.");
          setCreated(hostedExperimentRecord(api, next));
          await operation.acknowledge().catch(() => setNotice("The Benchmark was admitted. Its operation receipt is still pending."));
        }
      } else {
        const fresh = await localRequest(api, LocalExperimentRecordSchema, "read", { id: run.id });
        fence();
        if (fresh.id !== run.id || fresh.executionHash !== run.manifestHash || fresh.ownerActorId !== api.actorId ||
            fresh.configurationHash !== configurationHash || fresh.packageHash !== source.execution.packageHash)
          throw new Error("The local Benchmark differs from the reviewed execution.");
        if (review.action === "stop") {
          if (review.passId) {
            const { execution } = await localRequest(api, LocalExperimentScoringPassSchema, "pass", { id: review.passId });
            fence();
            if (execution.id !== review.passId || execution.ownerActorId !== api.actorId || !canStop(execution.status) ||
                execution.sourceExecution?.id !== run.id || execution.sourceExecution.executionHash !== run.manifestHash)
              throw new Error("The selected scoring pass can no longer be stopped.");
            await api.local("cancel", { id: execution.id });
          } else {
            if (!canStop(fresh.status)) throw new Error("This Benchmark can no longer be stopped.");
            await api.local("cancel", { id: fresh.id });
          }
        } else {
          if (!canReplay(fresh.status)) throw new Error("Wait for the original Benchmark to finish.");
          const intent = replayIntent({ ...fresh.configuration, graders: fresh.graders }, run.id, review);
          const operation = await api.localOperation("run", { ...intent, expectedPackageHash: fresh.packageHash });
          fence();
          const configuration = replayConfiguration(intent, operation.id);
          const next = await localRequest(api, LocalExperimentRecordSchema, "runFromRelease", {
            configuration, expectedPackageHash: fresh.packageHash,
          });
          if (next.id === run.id || next.operationId !== operation.id || next.packageHash !== fresh.packageHash ||
              next.ownerActorId !== api.actorId || contentHash(next.configuration) !== contentHash(configuration))
            throw new Error("The new local Benchmark did not return the reviewed execution identity.");
          setCreated(localExperimentRecord(api, next));
          await operation.acknowledge().catch(() => setNotice("The Benchmark was admitted. Its operation receipt is still pending."));
        }
      }
      if (review.action === "stop") setNotice("Stop requested. The owner will report the final state after cleanup.");
      setReview(null);
      void refresh();
      if (source.location === "hosted") api.refreshCatalog("experiments");
      void queries.invalidateQueries({ queryKey: ["unified-experiments", api.key] });
    } catch (cause) {
      setError(cause);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const title = review?.action === "stop" ? (review.passId ? "Stop scoring pass" : "Stop Benchmark")
    : review?.action === "rerun" ? "Rerun selected case" : "Play Benchmark";
  return <>
    {(stopAvailable || replayable && !passId || created || notice) && <div className="inspection-actions" role="group" aria-label="Benchmark actions">
      {replayable && !passId && <button type="button" disabled={busy} onClick={() => open({ action: "play" })}>Play</button>}
      {stopAvailable && <button type="button" disabled={busy} onClick={() => open({ action: "stop", passId: passId ?? undefined })}>Stop</button>}
      {created && canControl && onOpenRun && <button type="button" onClick={() => onOpenRun(created)}>Open new run</button>}
      {notice && <span role="status">{notice}</span>}
    </div>}
    {children(rerunnable ? receiptId => {
      const member = request?.population.find(value => value.receiptId === receiptId);
      if (member) open({ action: "rerun", member });
    } : undefined)}
    {review && request && source && createPortal(<AppDialog ariaLabel={title} className="labs-rename-dialog"
      backdropClassName="labs-rename-backdrop" onClose={() => setReview(null)} dismissDisabled={busy}>
      <h2>{title}</h2>
      <p>{review.action === "stop" ? "Request cancellation of this execution. In-flight work may need time to stop and settle."
        : "Run the saved configuration as a new execution. Earlier attempts and scoring passes remain in Results."}</p>
      <dl className="result-binding-list">
        <dt>Original run</dt><dd>{run.name} <code>{run.id}</code></dd>
        <dt>Execution</dt><dd>{run.location === "hosted" ? "Hosted" : "Local"}</dd>
        {review.action === "stop" ? review.passId && <><dt>Scoring pass</dt><dd><code>{review.passId}</code></dd></> : <>
          <dt>Target</dt><dd>{policy && "modelId" in policy ? policy.modelId : "Fixtures"}</dd>
          {policy?.kind === "hosted_harness" && <>
            <dt>Profile evaluation</dt><dd>{policy.source.profileId} · {policy.source.definitionId} <code>{policy.source.sourceRevision}</code></dd>
            <dt>Harness release</dt><dd><code>{policy.source.harnessRelease.contentHash}</code></dd>
          </>}
          <dt>Dataset</dt><dd>{request.taskset.id}, revision {request.taskset.revision} <code>{request.taskset.contentHash}</code></dd>
          <dt>Cases</dt><dd>{review.action === "rerun" ? `${review.member.taskId}, seed ${review.member.seed}` : request.population.length}</dd>
          {review.action === "rerun" && <><dt>Original attempt</dt><dd><code>{review.member.receiptId}</code></dd></>}
          <dt>Original graders</dt><dd>{graders?.map(grader => `${grader.name} (v${grader.version})`).join(", ")}</dd>
          <dt>Maximum spend</dt><dd>USD {source.location === "hosted" ? source.execution.configuration.maximumCostUsd : source.execution.maximumCostUsd}</dd>
        </>}
      </dl>
      {!reviewValid && <p role="status">This action is no longer available for the selected execution.</p>}
      <ErrorToast error={error} />
      <div className="model-build-actions">
        <button data-autofocus type="button" className="training-button secondary" disabled={busy} onClick={() => setReview(null)}>Back</button>
        <button type="button" className="training-button" disabled={busy || !reviewValid} onClick={() => void confirm()}>
          {busy ? "Requesting…" : review.action === "stop" ? "Confirm stop" : "Start new run"}
        </button>
      </div>
    </AppDialog>, document.body)}
  </>;
}

function replayIntent(configuration: Pick<ExperimentRunDetails["configuration"], "request" | "maximumCostUsd" | "graders">,
  sourceExperimentId: string, review: Exclude<Review, { action: "stop" }>) {
  const { request, maximumCostUsd, graders } = configuration;
  // Resolve the receipt from the immutable original population again before submitting.
  const population = review.action === "rerun" ? request.population.filter(member => member.receiptId === review.member.receiptId) : request.population;
  if (review.action === "rerun" && (population.length !== 1 || contentHash(population[0]) !== contentHash(review.member)))
    throw new Error("The selected case differs from the original admission.");
  return { request: { ...request, population }, maximumCostUsd, sourceExperimentId, graders: graderSelections(graders) };
}

function graderSelections(graders: ExperimentRunDetails["configuration"]["graders"]) {
  return graders.map(({ id, version, contentHash, mappings }) => ({ id, version, contentHash, mappings: mappings ?? [] }));
}

function replayConfiguration(intent: ReturnType<typeof replayIntent>, operationId: string) {
  return RunExperimentSchema.parse({ ...intent, operationId, request: { ...intent.request, operationId } });
}
