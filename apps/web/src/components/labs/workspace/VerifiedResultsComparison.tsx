import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LocalExperimentComparisonSchema } from "@openpond/contracts";
import { compareExperiments, verifyExperimentEvidence } from "@openpond/evals/experiments";
import { ErrorToast } from "../../common/ErrorToast";
import { ExperimentComparisonTables } from "./ExperimentComparisonTables";
import { useCatalogVisible } from "./catalog-visibility";
import type { EvaluationExperimentCollectionRecord } from "./experiment-collection-record";
import { localRequest } from "./local-workspace-api";
import type { ResultsRunSnapshot } from "./results-history-memory";
import type { ExperimentEvidence, WorkspaceApi } from "./workspace-api";

type Evaluation = Extract<ResultsRunSnapshot, { kind: "evaluation" }>;

async function readEvidence(api: WorkspaceApi, run: Evaluation, signal: AbortSignal) {
  const evidence = run.location === "local"
    ? (await localRequest(api, LocalExperimentComparisonSchema, "compare",
        { baselineId: run.id, candidateId: run.id }, signal)).baseline
    : await api.request<ExperimentEvidence>("result", { id: run.id }, signal);
  const { manifest, result } = verifyExperimentEvidence(evidence);
  const lineage = manifest.lineage?.execution;
  if (manifest.teamId !== api.teamId ||
      (lineage ? lineage.id !== run.id || lineage.contentHash !== run.manifestHash
        : manifest.id !== run.id || manifest.contentHash !== run.manifestHash) ||
      manifest.dataset.id !== run.dataset.id || manifest.dataset.revision !== run.dataset.revision ||
      manifest.dataset.contentHash !== run.dataset.contentHash) {
    throw new Error("Comparison evidence differs from the selected execution.");
  }
  return { manifest, result };
}

export function VerifiedResultsComparison({ baseline, baselineApi, candidate }: {
  baseline: Evaluation;
  baselineApi: WorkspaceApi;
  candidate: EvaluationExperimentCollectionRecord;
}) {
  const visible = useCatalogVisible();
  const [feedbackKey, setFeedbackKey] = useState("");
  const available = baseline.resultAvailable && candidate.resultAvailable;
  const query = useQuery({
    queryKey: ["results-verified-comparison", baselineApi.key, baseline.id, baseline.manifestHash,
      candidate.api.key, candidate.id, candidate.manifestHash],
    enabled: visible && available,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const [a, b] = await Promise.all([readEvidence(baselineApi, baseline, signal), readEvidence(candidate.api, candidate, signal)]);
      return compareExperiments(a, b);
    },
  });
  if (!available) return <p>Both executions need retained task results to compare scores.</p>;
  return <section aria-label="Verified score comparison">
    <ErrorToast error={query.error} prefix="Results comparison">
      <button type="button" onClick={() => void query.refetch()}>Retry comparison</button>
    </ErrorToast>
    {query.data && !query.error && !query.data.comparable && <p>
      Scores cannot be compared. {query.data.reasons.map(reason => reason.replaceAll("_", " ")).join(", ")}.
    </p>}
    {visible && <ExperimentComparisonTables data={query.error ? undefined : query.data}
      loading={query.isPending} graders={baseline.graders} retry={() => void query.refetch()}
      feedbackKey={feedbackKey} onFeedbackKey={setFeedbackKey} />}
  </section>;
}
