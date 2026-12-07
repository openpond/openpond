import { ErrorToast } from "../../common/ErrorToast";
import type { ConnectedRecordedExecution } from "openpond-sdk/connected-evidence";
import { experimentCaseKey } from "@openpond/evals/experiments";
import { useState } from "react";
import { EvaluationCard, EvaluationTime, evaluationRelativeTime } from "./EvaluationPresentation";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ExperimentScoringPass, OpenPondExperimentsClient } from "openpond-sdk/experiments";
import type { ExperimentRunDetails } from "openpond-sdk/experiments";
import type { Inventory, WorkspaceApi } from "./workspace-api";
type Comparison = Awaited<ReturnType<OpenPondExperimentsClient["compare"]>>;
import { ExperimentComparisonTables } from "./ExperimentComparisonTables";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { chatResourceRequest } from "../../../api/chat-resource-api";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { DropdownSelect } from "../../DropdownSelect";
import { isProjectEvaluation } from "./project-experiment-scope";
import { catalogAccessDenied } from "./workspace-transport";
export function ExperimentCompare({
  api,
  baselineId,
  graders = [],
  onOpenGrader,
  exactBenchmark = false,
  baselineReady = true,
}: {
  api: WorkspaceApi;
  inventory?: Inventory | null;
  definitionId?: string;
  baselineId: string | null;
  graders?: ExperimentGraderPin[];
  onOpenGrader?: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
  exactBenchmark?: boolean;
  baselineReady?: boolean;
}) {
  const scope = useProjectLearningScope();
  const [candidateExecution, setCandidateExecution] = useState("");
  const [candidatePass, setCandidatePass] = useState("");
  const history = useInfiniteQuery({
    queryKey: ["evaluation-workspace", api.key, "compareCandidates"],
    initialPageParam: undefined as string | undefined,
    enabled: !exactBenchmark,
    getNextPageParam: (page: { items: ExperimentRunDetails[]; nextCursor: string | null }) =>
      page.nextCursor ?? undefined,
    queryFn: ({ signal, pageParam }) =>
      api.request<{ items: ExperimentRunDetails[]; nextCursor: string | null }>(
        "experiments",
        { ...(pageParam ? { afterId: pageParam } : {}), limit: 30 },
        signal,
      ),
  });
  const executionItems = [
    ...new Map(
      (catalogAccessDenied(history.error) ? [] : history.data?.pages.flatMap((page) => page.items) ?? [])
        .filter(run => isProjectEvaluation(scope, "hosted", {
          id: run.summary.id,
          executionProjectId: run.request.project?.id,
        }))
        .map(run => [run.summary.id, run]),
    ).values(),
  ];
  const peers = useQuery({
    queryKey: ["benchmark-compare-peers", api.key, baselineId],
    enabled: exactBenchmark && Boolean(baselineId),
    queryFn: ({ signal }) => chatResourceRequest<{ peers: { id: string; versionHash: string }[] | null }>(api.connection, "experiment", {
      action: "benchmark_peers", payload: { id: baselineId, projectId: api.projectId },
    }, signal),
  });
  const peerItems = (peers.isSuccess ? peers.data.peers ?? [] : []).filter(run =>
    isProjectEvaluation(scope, "hosted", { id: run.id, executionProjectId: api.projectId }));
  const selectedExecution = (exactBenchmark ? peerItems.some(run => run.id === candidateExecution)
    : executionItems.some(run => run.summary.id === candidateExecution)) ? candidateExecution : "";
  const peer = useQuery({
    queryKey: ["benchmark-compare-run", api.key, selectedExecution],
    enabled: exactBenchmark && Boolean(selectedExecution),
    queryFn: ({ signal }) => api.request<ExperimentRunDetails>("experiment", { id: selectedExecution }, signal),
    refetchInterval: query => ["queued", "running", "cancelling"].includes(query.state.data?.summary.status ?? "") ? 3000 : false,
  });
  const passes = useInfiniteQuery({
    queryKey: ["evaluation-workspace", api.key, "comparePasses", selectedExecution],
    enabled: !exactBenchmark && Boolean(selectedExecution),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: { items: ExperimentScoringPass[]; nextCursor: string | null }) =>
      page.nextCursor ?? undefined,
    queryFn: ({ signal, pageParam }) =>
      api.request<{ items: ExperimentScoringPass[]; nextCursor: string | null }>(
        "passes",
        { id: selectedExecution, ...(pageParam ? { afterId: pageParam } : {}) },
        signal,
      ),
  });
  const passItems = [
    ...new Map(
      (catalogAccessDenied(passes.error) ? [] : passes.data?.pages.flatMap(page => page.items) ?? [])
        .map(pass => [pass.id, pass]),
    ).values(),
  ];
  const selectedCandidate = exactBenchmark ? peer.data : executionItems.find(run => run.summary.id === selectedExecution);
  const selectedPass = passItems.some(pass => pass.id === candidatePass) ? candidatePass : "";
  const selectedResult = selectedPass || selectedExecution;
  const candidateId = selectedResult === baselineId ? "" : selectedResult;
  const comparison = useQuery({
    queryKey: ["evaluation-workspace", api.key, scope.projectKey, "comparison", baselineId, candidateId, exactBenchmark],
    enabled: false,
    queryFn: async ({ signal }) => {
      if (!baselineId || !candidateId) throw new Error("Choose an available comparison run.");
      const evidence = exactBenchmark ? await chatResourceRequest<Comparison>(api.connection, "experiment", {
        action: "benchmark_compare", payload: { baselineId, candidateId, projectId: api.projectId },
      }, signal) : await api.request<Comparison>("compare", { baselineId, candidateId }, signal);
      const reviewSources = await Promise.all([evidence.baseline, evidence.candidate].map(async result => {
        const id = result.manifest.lineage?.execution.id;
        if (!id) throw new Error("This retained result does not name its original execution.");
        const passId=result.manifest.lineage?.scoringPassId;
        const pass=passId?await api.request<ExperimentScoringPass>("pass",{id:passId},signal):null;
        if(pass?.request.executionKind==="recorded_evidence") {
          const source=await api.request<ConnectedRecordedExecution>("recordedExecution",{id},signal);
          if(source.manifest.contentHash!==pass.request.execution.contentHash)throw new Error("Recorded comparison source differs from its scoring pass.");
          return {id,projectId:source.request.projectId,dataset:source.request.dataset,
            population:source.manifest.population.map((identity,index)=>({...identity,receiptId:source.sources[index]!.boundaryId}))};
        }
        const source=await api.request<ExperimentRunDetails>("experiment",{id},signal);
        return {id,projectId:source.request.project?.id,dataset:source.request.taskset,
          population:source.request.population.map(member=>({caseId:member.taskId,seed:member.seed,fixtureId:member.fixtureId,receiptId:member.receiptId}))};
      }));
      return { ...evidence, reviewSources };
    },
  });
  const [feedbackKey, setFeedbackKey] = useState("");
  const data = comparison.data?.comparison;
  return (
    <EvaluationCard title="Compare retained results">
      {exactBenchmark ? <p>Choose another Model version run on this Benchmark revision.</p> : <p>
        Baseline: {baselineId ?? "Choose a completed Benchmark"}. Compatibility and eligible cases
        use the same comparison rules as the API and CLI.
      </p>}
      <div className="evaluation-workspace-scope">
        {exactBenchmark ? <DropdownSelect label="Comparison version run" searchable floating
          value={selectedExecution} onChange={setCandidateExecution}
          options={[{value:"",label:"Choose a run"},...peerItems.map(run=>({value:run.id,
            label:`Version ${run.versionHash.slice(0, 12)}`,description:`Run ${run.id}`}))]} /> : <>
        <label>
          Candidate Benchmark
          <select
            value={selectedExecution}
            onChange={(event) => {
              setCandidateExecution(event.target.value);
              setCandidatePass("");
            }}
          >
            <option value="">Choose a retained Benchmark</option>
            {executionItems.map((run) => (
              <option
                key={run.summary.id}
                value={run.summary.id}
                disabled={!run.summary.resultAvailable}
              >
                {evaluationRelativeTime(run.summary.createdAt)} / {run.summary.status} /{" "}
                {"modelId" in run.request.policy
                  ? run.request.policy.modelId
                  : run.request.policy.kind}
              </option>
            ))}
          </select>
        </label>
        </>}
        {selectedCandidate ? (
          <span>
            Started{" "}
            <EvaluationTime
              value={selectedCandidate.summary.startedAt ?? selectedCandidate.summary.createdAt}
            />
          </span>
        ) : null}
        {!exactBenchmark && passItems.length ? (
          <label>
            Candidate scoring
            <select
              value={selectedPass}
              onChange={(event) => setCandidatePass(event.target.value)}
            >
              <option value="">Original grading</option>
              {passItems.map((pass) => (
                <option value={pass.id} key={pass.id} disabled={!pass.resultAvailable || pass.id === baselineId}>
                  {pass.id} / {pass.status}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          className="training-button secondary"
          disabled={!candidateId || !baselineId || comparison.isFetching ||
            exactBenchmark && (!baselineReady || !selectedCandidate?.summary.resultAvailable)}
          onClick={() => void comparison.refetch()}
        >
          {comparison.isFetching ? "Reading retained comparison…" : "Compare"}
        </button>
      </div>
      {exactBenchmark && peers.isSuccess && !peerItems.length ? <p>No other Model version runs are available for this Benchmark revision.</p> : null}
      {exactBenchmark && selectedCandidate && !selectedCandidate.summary.resultAvailable ? <p role="status">Comparison run is {selectedCandidate.summary.status}.</p> : null}
      {history.hasNextPage ? (
        <button disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          More experiments
        </button>
      ) : null}
      {passes.hasNextPage ? (
        <button disabled={passes.isFetchingNextPage} onClick={() => void passes.fetchNextPage()}>
          Older scoring passes
        </button>
      ) : null}
      {history.error || passes.error || comparison.error || peers.error || peer.error ? (
        <ErrorToast error={history.error?.message ?? passes.error?.message ?? comparison.error?.message ?? peers.error?.message ?? peer.error?.message} />
      ) : null}
      {data ? (
        <>
          <p role="status">
            {data.comparable
              ? "Compatible retained populations"
              : "Comparison unavailable for these results"}
          </p>
          {data.reasons.length ? (
            <ul>
              {data.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p>This reads stored results without running the target or grader.</p>
      )}
      <ExperimentComparisonTables
        data={data}
        human={api.humanContext && comparison.data?.reviewSources[0]?.projectId &&
          comparison.data.reviewSources.every(source => source.projectId === comparison.data!.reviewSources[0]!.projectId && source.dataset.contentHash === comparison.data!.reviewSources[0]!.dataset.contentHash)
          ? { context: api.humanContext, projectId: comparison.data.reviewSources[0].projectId,
              dataset: comparison.data.reviewSources[0].dataset,
              selections: identity => comparison.data!.reviewSources.flatMap(source => {
                const member = source.population.find(item => experimentCaseKey(item) === experimentCaseKey(identity));
                return member ? [{executionId:source.id,receiptId:member.receiptId}] : [];
              }) }
          : undefined}
        loading={comparison.isFetching}
        error={comparison.error?.message}
        retry={() => void comparison.refetch()}
        graders={
          candidatePass
            ? (passItems.find((pass) => pass.id === candidatePass)?.graders ?? [])
            : (selectedCandidate?.configuration.graders ?? graders)
        }
        onOpenGrader={onOpenGrader}
        feedbackKey={feedbackKey}
        onFeedbackKey={setFeedbackKey}
      />
    </EvaluationCard>
  );
}
