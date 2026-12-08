import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { LocalExperimentComparisonSchema } from "@openpond/contracts";
import { compareExperiments, verifyExperimentEvidence } from "@openpond/evals/experiments";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { DropdownSelect } from "../../DropdownSelect";
import { ErrorToast } from "../../common/ErrorToast";
import { useHostedTrainingRun } from "../use-hosted-training-run";
import { ExperimentComparisonTables } from "./ExperimentComparisonTables";
import { useCatalogVisible } from "./catalog-visibility";
import type { EvaluationExperimentCollectionRecord, TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { localRequest } from "./local-workspace-api";
import { isProjectExperiment } from "./project-experiment-scope";
import type { ResultsRunSnapshot } from "./results-history-memory";
import { matchesResultsTrainingJob, postTrainingCandidateMatches, resultsTrainingBenchmarkQuery, resultsTrainingResultQuery } from "./results-training-evidence";
import type { ExperimentEvidence, WorkspaceApi } from "./workspace-api";

type ComparisonRun = EvaluationExperimentCollectionRecord | TrainingExperimentCollectionRecord;
export type ComparableResultsSnapshot = Extract<ResultsRunSnapshot, { kind: ComparisonRun["kind"] }>;

async function readEvidence(run: EvaluationExperimentCollectionRecord, signal: AbortSignal) {
  const { api } = run;
  const evidence = run.location === "local"
    ? (await localRequest(api, LocalExperimentComparisonSchema, "compare",
        { baselineId: run.id, candidateId: run.id }, signal)).baseline
    : await api.request<ExperimentEvidence>("result", { id: run.id }, signal);
  const { manifest, result } = verifyExperimentEvidence(evidence);
  const lineage = manifest.lineage?.execution;
  if (manifest.teamId !== api.teamId ||
      manifest.lineage?.scoringPassId || manifest.lineage?.humanProjection ||
      (lineage ? lineage.id !== run.id || lineage.contentHash !== run.manifestHash
        : manifest.id !== run.id || manifest.contentHash !== run.manifestHash) ||
      manifest.dataset.id !== run.dataset.id || manifest.dataset.revision !== run.dataset.revision ||
      manifest.dataset.contentHash !== run.dataset.contentHash) {
    throw new Error("Comparison evidence differs from the selected execution.");
  }
  return { manifest, result };
}

export function VerifiedResultsComparison({ baseline, baselineApi, candidate }: {
  baseline: ComparableResultsSnapshot;
  baselineApi: WorkspaceApi;
  candidate: ComparisonRun;
}) {
  const project = useProjectLearningScope();
  if (!isProjectExperiment(project, baseline) || !isProjectExperiment(project, candidate) ||
    baselineApi.teamId !== candidate.api.teamId || baselineApi.accountKey !== candidate.api.accountKey)
    return <p>The selected runs are unavailable in this account and Project.</p>;

  return <section aria-label="Verified score comparison">
    <BenchmarkEvidence run={{ ...baseline, api: baselineApi }} side="Baseline">
      {left => <BenchmarkEvidence run={candidate} side="Candidate">
        {right => left && right && <BenchmarkScores
          key={JSON.stringify([left.api.key, left.id, left.manifestHash, right.api.key, right.id, right.manifestHash])}
          baseline={left} candidate={right} />}
      </BenchmarkEvidence>}
    </BenchmarkEvidence>
  </section>;
}

type BenchmarkEvidenceProps = {
  side: "Baseline" | "Candidate";
  children: (benchmark?: EvaluationExperimentCollectionRecord) => ReactNode;
};

function BenchmarkEvidence({ run, side, children }: BenchmarkEvidenceProps & { run: ComparisonRun }) {
  return run.kind === "training"
    ? <TrainingBenchmarkEvidence run={run} side={side}>{children}</TrainingBenchmarkEvidence>
    : children(run);
}

function TrainingBenchmarkEvidence({ run, side, children }: BenchmarkEvidenceProps & {
  run: TrainingExperimentCollectionRecord;
}) {
  const visible = useCatalogVisible();
  const [selection, setSelection] = useState("");
  const { api, id, executionProjectId, execution: { job } } = run;
  const details = useHostedTrainingRun(api.connection, api.teamId, id, {
    modelProjectId: job.modelProjectId, executionProjectId, includeGraph: false,
  });
  const verifiedJob = !details.error && matchesResultsTrainingJob(run, details.detail?.job);
  const evaluations = verifiedJob ? details.detail?.evals : null;
  const candidate = useQuery({
    ...resultsTrainingResultQuery(run),
    enabled: visible && Boolean(evaluations?.candidate && evaluations.experimentIds.length),
  });
  const linked = Boolean(evaluations && candidate.data && !candidate.error &&
    postTrainingCandidateMatches(candidate.data, evaluations));
  const options = evaluations?.experimentIds ?? [];
  const benchmarkId = options.length === 1 ? options[0] : options.includes(selection) ? selection : undefined;
  const benchmark = useQuery({
    ...resultsTrainingBenchmarkQuery(run, evaluations, candidate.data, benchmarkId),
    enabled: visible && linked && Boolean(benchmarkId),
  });
  const error = details.error ?? candidate.error ?? benchmark.error;
  let availability: string | undefined;
  let pending = false;
  if (!error) {
    if (details.loading || evaluations?.candidate && options.length && candidate.isPending) {
      pending = true;
      availability = "Loading post-training evidence…";
    } else if (!verifiedJob) {
      availability = "The retained training details differ from the selected submission.";
    } else if (!evaluations) {
      availability = "This training run has no recorded post-training Benchmark.";
    } else if (!options.length) {
      availability = `Post-training evaluation is ${evaluations.state.replaceAll("_", " ")}. No Benchmark execution is linked yet.`;
    } else if (!linked) {
      availability = "The retained training result does not identify the evaluated candidate.";
    } else if (!benchmarkId) {
      availability = "Choose a post-training Benchmark to compare.";
    } else if (benchmark.isPending) {
      pending = true;
      availability = "Loading the linked Benchmark…";
    } else if (!benchmark.data?.resultAvailable) {
      availability = "The linked Benchmark has no retained task results yet.";
    }
  }
  return <>
    <div className="results-run-controls">
      <dl className="result-binding-list">
        <dt>{side} training run</dt>
        <dd>
          {run.name || id}
          {availability && <div className="training-muted" role={pending ? "status" : undefined}>{availability}</div>}
        </dd>
        {linked && benchmark.data && !error && <>
          <dt>{side} Benchmark</dt><dd title={benchmark.data.id}>{benchmark.data.name}</dd>
        </>}
      </dl>
      <ErrorToast error={error} prefix={`${side} training evidence`}>
        <button type="button" onClick={() => {
          if (details.error) void details.refresh();
          else if (candidate.error) void candidate.refetch();
          else if (benchmark.error) void benchmark.refetch();
        }}>Retry evidence</button>
      </ErrorToast>
      {linked && options.length > 1 && <DropdownSelect label={`${side} post-training Benchmark`}
        compact floating topLayer value={benchmarkId ?? ""} onChange={setSelection}
        options={[{ value: "", label: "Choose a Benchmark" }, ...options.map(id => ({
          value: id, label: `Benchmark ${id.slice(-8)}`, description: id,
        }))]} />}
    </div>
    {children(visible && linked && benchmarkId && !error && benchmark.data?.resultAvailable ? benchmark.data : undefined)}
  </>;
}

function BenchmarkScores({ baseline, candidate }: {
  baseline: EvaluationExperimentCollectionRecord;
  candidate: EvaluationExperimentCollectionRecord;
}) {
  const visible = useCatalogVisible();
  const [feedbackKey, setFeedbackKey] = useState("");
  const sameBenchmark = baseline.location === candidate.location && baseline.id === candidate.id;
  const available = baseline.resultAvailable && candidate.resultAvailable && !sameBenchmark;
  const query = useQuery({
    queryKey: ["results-verified-comparison", baseline.api.key, baseline.id, baseline.manifestHash,
      candidate.api.key, candidate.id, candidate.manifestHash],
    enabled: visible && available,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const [a, b] = await Promise.all([readEvidence(baseline, signal), readEvidence(candidate, signal)]);
      return compareExperiments(a, b);
    },
  });
  if (sameBenchmark) return <p>Both selections refer to the same Benchmark execution.</p>;
  if (!available) return <p>Both executions need retained task results to compare scores.</p>;
  return <>
    <ErrorToast error={query.error} prefix="Results comparison">
      <button type="button" onClick={() => void query.refetch()}>Retry comparison</button>
    </ErrorToast>
    {query.data && !query.error && !query.data.comparable && <p>
      Scores cannot be compared. {query.data.reasons.map(reason => reason.replaceAll("_", " ")).join(", ")}.
    </p>}
    {query.data?.comparable && !query.error && query.data.metrics.every(metric => !metric.eligibleCount) &&
      <p>The Benchmarks have no matching tasks with numeric scores from the same grader.</p>}
    {visible && <ExperimentComparisonTables data={query.error ? undefined : query.data}
      loading={query.isPending} graders={baseline.graders} retry={() => void query.refetch()}
      feedbackKey={feedbackKey} onFeedbackKey={setFeedbackKey} />}
  </>;
}
