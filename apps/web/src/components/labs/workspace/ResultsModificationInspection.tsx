import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { WeightSpaceEvaluationComparison } from "../../chat/WeightSpaceEvaluationComparison";
import { ErrorToast } from "../../common/ErrorToast";
import { ActivationCaptureResult } from "./ActivationCaptureResult";
import { DecisionResults } from "./DecisionResults";
import { EngramTrainingResult } from "./EngramTrainingResult";
import { LearnedModificationResults } from "./LearnedModificationResults";
import { useCatalogVisible } from "./catalog-visibility";
import type { ManagedModificationExperimentCollectionRecord, ModificationExperimentCollectionRecord } from "./experiment-collection-record";
import { managedAlphaEditApi } from "./managed-alphaedit-api";
import { managedDecisionApi } from "./managed-decision-api";
import { managedEngramApi } from "./managed-engram-api";
import { managedModificationApi } from "./managed-modification-api";
import { managedNeuronTrainingApi } from "./managed-neuron-training-api";
import { managedWeightSpaceApi } from "./managed-weight-space-api";
import { modificationRecordingApi } from "./modification-recording-api";
import { useHostedExecutionClient } from "./use-hosted-execution-client";
import { createWorkspaceApi, type WorkspaceApi } from "./workspace-api";

type ManagedRun = ManagedModificationExperimentCollectionRecord;

export default function ResultsModificationInspection({ run, onOpenControls }: {
  run: ManagedRun | ModificationExperimentCollectionRecord;
  onOpenControls: () => void;
}) {
  return run.kind === "modification" ? <RecordedResult run={run} /> : <ManagedResult run={run} onOpenControls={onOpenControls} />;
}

function RecordedResult({ run }: { run: ModificationExperimentCollectionRecord }) {
  const visible = useCatalogVisible();
  const result = useQuery({
    queryKey: ["results-modification-recording", run.api.key, run.id, run.recording.contentHash],
    enabled: visible,
    retry: false,
    queryFn: async ({ signal }) => {
      const value = await modificationRecordingApi(run.api, signal).read(run.id);
      if (value.recording.projectId !== run.recording.projectId || value.recording.contentHash !== run.recording.contentHash)
        throw new Error("The observation differs from the selected Results entry.");
      return value.document;
    },
  });
  return <section aria-label="Modification evidence">
    <ErrorToast error={result.error}><button type="button" onClick={() => void result.refetch()}>Retry evidence</button></ErrorToast>
    {result.isLoading ? <p role="status">Loading observation…</p> : null}
    {result.data && !result.error ? <>
      <p>Ungraded observation supplied by an external runtime.</p>
      <ActivationCaptureResult {...result.data} />
    </> : null}
  </section>;
}

function ManagedResult({ run, onOpenControls }: { run: ManagedRun; onOpenControls: () => void }) {
  const visible = useCatalogVisible();
  const { execution, id } = run;
  const api = useMemo(() => run.api.projectId === execution.projectId ? run.api : createWorkspaceApi(run.api.connection, {
    ...run.api, projectId: execution.projectId, executionLocation: "hosted",
  }), [run.api, execution.projectId]);
  const client = useHostedExecutionClient(api, visible, reader);
  const evidence = useQuery({
    queryKey: ["results-managed-modification", api.key, id, execution.method, execution.plan.contentHash, execution.revision],
    enabled: visible && !!client.data && !client.error,
    retry: false,
    queryFn: ({ signal }) => client.data!(execution, signal),
  });
  const verified = visible && !client.error && !evidence.error ? evidence.data : undefined;
  return <section aria-label="Modification evidence">
    <ErrorToast error={client.error ?? evidence.error}><button type="button" onClick={() => {
      if (client.error) void client.refetch();
      else void evidence.refetch();
    }}>Retry evidence</button></ErrorToast>
    {client.isLoading || evidence.isLoading ? <p role="status">Loading modification evidence…</p> : null}
    {verified && <>
      <div className="inspection-actions">
        <button type="button" onClick={onOpenControls}>
          {verified.kind === "weight-space" ? "Review editing session controls" : "Review run controls"}
        </button>
      </div>
      <ManagedEvidence value={verified} />
    </>}
  </section>;
}

function reader(api: WorkspaceApi, origin: string) {
  return async (expected: ManagedRun["execution"], signal: AbortSignal) => {
    const { id, method } = expected;
    function verify<T extends Pick<ManagedRun["execution"], "id" | "method" | "teamId" | "ownerUserId" | "projectId" | "plan" | "revision">>(value: T): T {
      if (value.id !== id || value.method !== method || value.teamId !== api.teamId || value.ownerUserId !== api.actorId ||
          value.projectId !== expected.projectId || value.plan.contentHash !== expected.plan.contentHash || value.revision < expected.revision)
        throw new Error("The execution differs from the selected Results entry.");
      return value;
    }
    switch (method) {
      case "alphaedit":
        return { kind: "learned" as const, result: verify(await managedAlphaEditApi(api, origin).get(id, signal)).result };
      case "selective_neuron_training":
        return { kind: "learned" as const, result: verify(await managedNeuronTrainingApi(api, origin).get(id, signal)).result };
      case "decision_model":
        return { kind: "decision" as const, result: verify(await managedDecisionApi(api, origin).get(id, signal)).result };
      case "engram_adapter":
        return { kind: "engram" as const, result: verify(await managedEngramApi(api, origin).get(id, signal)).result };
      case "weight_space_programming": {
        const client = managedWeightSpaceApi(api, origin);
        const { session, result } = verify(await client.get(id, signal));
        if (!session) return { kind: "weight-space" as const, session, result, results: [] };
        const page = await client.history(id, Math.max(0, session.revision - 6), signal);
        const results = page.items.flatMap(({ result }) => result && result.revision <= session.revision ? [result] : []);
        return { kind: "weight-space" as const, session, result, results };
      }
      default: {
        const { request, result } = verify(await managedModificationApi(api, origin).get(id, signal));
        return { kind: "activation" as const, request, result };
      }
    }
  };
}

type Evidence = Awaited<ReturnType<ReturnType<typeof reader>>>;

function ManagedEvidence({ value }: { value: Evidence }) {
  if (value.kind === "weight-space") return value.session ? <>
    <dl className="result-binding-list">
      <dt>Candidate</dt><dd><code>{value.session.candidateHash}</code></dd>
      <dt>Session revision</dt><dd>{value.session.revision}</dd>
      <dt>Recorded commands</dt><dd>{value.session.usage.commands}</dd>
      {value.result ? <>
        <dt>Duration</dt><dd>{(value.result.durationMs / 1000).toLocaleString()} seconds</dd>
        <dt>Saved patch</dt><dd><code>{value.result.artifact.contentHash}</code></dd>
      </> : null}
    </dl>
    <WeightSpaceEvaluationComparison results={value.results} />
    <p className="training-muted">Open the execution for grading passes and full command history.</p>
  </> : <p>Editing session evidence is unavailable.</p>;
  if (!value.result) return <p>This execution has no retained result yet.</p>;
  switch (value.kind) {
    case "activation": return <ActivationCaptureResult request={value.request} result={value.result} />;
    case "decision": return <DecisionResults result={value.result} />;
    case "engram": return <EngramTrainingResult result={value.result} />;
    case "learned": return <LearnedModificationResults result={value.result} />;
  }
}
