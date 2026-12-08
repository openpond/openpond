import { ErrorToast } from "../../common/ErrorToast";
import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { compareExperiments } from "@openpond/evals/experiments";
import {
  LocalExperimentComparisonSchema, LocalExperimentResultSchema,
  LocalExperimentRecordPageSchema, LocalExperimentRecordSchema,
  type LocalExperimentRecord,
} from "@openpond/contracts";
import { localRequest } from "./local-workspace-api";
import { EvaluationCard, EvaluationTime, evaluationRelativeTime } from "./EvaluationPresentation";
import { ExperimentComparisonTables } from "./ExperimentComparisonTables";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import type { WorkspaceApi } from "./workspace-api";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { isProjectEvaluation } from "./project-experiment-scope";
import { z } from "zod";

const comparisonHash = z.string().regex(/^[a-f0-9]{64}$/);
const retainedSelectionSchema = z.object({
  candidateId: z.string().min(1).max(200),
  candidateHash: comparisonHash,
  baselineHash: comparisonHash,
}).strict();
type ComparisonSelection = Omit<z.infer<typeof retainedSelectionSchema>, "baselineHash"> & { baselineHash?: string };

function readComparisonSelection(key: string | null): ComparisonSelection | null {
  if (!key) return null;
  try {
    return retainedSelectionSchema.parse(JSON.parse(sessionStorage.getItem(key) ?? "null"));
  } catch { return null; }
}

export function LocalExperimentCompare({
  api,
  baselineId,
  graders = [],
  onOpenGrader,
}: {
  api: WorkspaceApi;
  baselineId: string | null;
  executions?: LocalExperimentRecord[];
  graders?: ExperimentGraderPin[];
  onOpenGrader?: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
}) {
  const scope = useProjectLearningScope();
  const storageKey = baselineId ? "openpond:local-compare:v1:" + JSON.stringify([
    api.connection.serverUrl, api.teamId, api.actorId, api.actorId ? api.accountKey : null,
    api.projectId, scope.projectKey, baselineId,
  ]) : null;
  const [retainedSelection, setSelection] = useState(() => ({ key: storageKey, value: readComparisonSelection(storageKey) }));
  if (retainedSelection.key !== storageKey) setSelection({ key: storageKey, value: readComparisonSelection(storageKey) });
  const selection = retainedSelection.key === storageKey ? retainedSelection.value : null;
  const collection = useInfiniteQuery({
    queryKey: ["local-experiments", api.key, "compareCandidates"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      localRequest(
        api,
        LocalExperimentRecordPageSchema,
        "list",
        {
          ...(api.projectId ? { projectId: api.projectId } : {}),
          ...(pageParam ? { afterId: pageParam } : {}),
        },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const allowsCandidate = (item: LocalExperimentRecord) =>
    item.id !== baselineId && item.completedAt && item.cleanupComplete &&
    item.teamId === api.teamId && (!api.actorId || item.ownerActorId === api.actorId) &&
    isProjectEvaluation(scope, "local", { id: item.id, executionProjectId: item.configuration.request.project?.id });
  const executions = (collection.data?.pages.flatMap(page => page.items) ?? []).filter(allowsCandidate);
  const listedCandidate = executions.find(item => item.id === selection?.candidateId);
  const restored = useQuery({
    queryKey: ["local-experiments", api.key, scope.projectKey, "restoreComparisonCandidate", selection?.candidateId, selection?.candidateHash],
    enabled: Boolean(selection?.baselineHash && collection.isSuccess && !listedCandidate && !scope.loading),
    retry: false,
    queryFn: ({ signal }) => localRequest(api, LocalExperimentRecordSchema, "read", { id: selection!.candidateId }, signal),
  });
  const restoredCandidate = selection && !restored.error && restored.data && restored.data.id === selection.candidateId &&
    restored.data.executionHash === selection.candidateHash && allowsCandidate(restored.data) ? restored.data : null;
  if (restoredCandidate && !listedCandidate) executions.push(restoredCandidate);
  const [feedbackKey, setFeedbackKey] = useState("");
  const foundCandidate = listedCandidate ?? restoredCandidate;
  const candidate = foundCandidate && !collection.error && !scope.loading &&
    foundCandidate.executionHash === selection?.candidateHash ? foundCandidate : null;
  const selectedCandidateId = candidate?.id ?? "";
  const comparison = useQuery({
    queryKey: ["local-experiments", api.key, scope.projectKey, "compare", baselineId, selectedCandidateId,
      selection?.baselineHash, candidate?.executionHash],
    enabled: Boolean(baselineId && selectedCandidateId),
    queryFn: async ({ signal }) => {
      const evidence = await localRequest(
        api,
        LocalExperimentComparisonSchema,
        "compare",
        { baselineId, candidateId: selectedCandidateId },
        signal,
      );
      const { baseline, candidate: compared } = evidence;
      if (!candidate || baseline.execution.id !== baselineId || compared.execution.id !== candidate.id ||
          baseline.execution.teamId !== api.teamId || compared.execution.teamId !== api.teamId ||
          baseline.execution.ownerActorId !== candidate.ownerActorId || compared.execution.ownerActorId !== candidate.ownerActorId ||
          compared.execution.executionHash !== candidate.executionHash ||
          (selection?.baselineHash && baseline.execution.executionHash !== selection.baselineHash)) {
        throw new Error("The retained evidence differs from the selected Benchmark pair.");
      }
      return {evidence,comparison:compareExperiments(evidence.baseline, evidence.candidate)};
    },
  });
  const compared = comparison.error ? undefined : comparison.data;
  const retained=compared?.evidence,data=compared?.comparison;
  useEffect(() => {
    if (!storageKey || !retained) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({
        baselineHash: retained.baseline.execution.executionHash,
        candidateId: retained.candidate.execution.id,
        candidateHash: retained.candidate.execution.executionHash,
      }));
    } catch { /* Comparison still works when window storage is unavailable. */ }
  }, [storageKey, retained]);
  const sourceIds=retained?[retained.baseline.execution.sourceExecution?.id??retained.baseline.execution.id,retained.candidate.execution.sourceExecution?.id??retained.candidate.execution.id]:null;
  const members=useQuery({queryKey:["local-experiments",api.key,"human-comparison-members",sourceIds],enabled:Boolean(sourceIds&&api.humanContext),queryFn:({signal})=>Promise.all(sourceIds!.map(id=>localRequest(api,LocalExperimentResultSchema,"result",{id},signal)))});
  const human=api.humanContext&&api.projectId&&retained&&members.data?{context:api.humanContext,projectId:api.projectId,dataset:retained.baseline.manifest.dataset,selections:(identity:NonNullable<typeof data>["cases"][number]["identity"])=>members.data!.flatMap((result,index)=>{const member=result.cases.find(row=>row.taskId===identity.caseId&&row.seed===identity.seed);return member?[{executionId:sourceIds![index]!,receiptId:member.receiptId}]:[];})}:undefined;


  return (
    <EvaluationCard title="Compare retained local results">
      <label>
        Candidate Benchmark
        <select
          value={selectedCandidateId}
          onChange={(event) => {
            const next = executions.find(item => item.id === event.target.value);
            try { if (storageKey) sessionStorage.removeItem(storageKey); } catch { /* Optional window storage. */ }
            setSelection({ key: storageKey, value: next ? { candidateId: next.id, candidateHash: next.executionHash } : null });
            setFeedbackKey("");
          }}
        >
          <option value="">Choose a retained Benchmark</option>
          {executions.map((item) => (
            <option key={item.id} value={item.id}>
              {evaluationRelativeTime(item.createdAt)}, {item.status}, {item.id}
            </option>
          ))}
        </select>
      </label>
      {collection.hasNextPage ? (
        <button
          disabled={collection.isFetchingNextPage}
          onClick={() => void collection.fetchNextPage()}
        >
          More Benchmarks
        </button>
      ) : null}
      {collection.error ? <ErrorToast error={collection.error} /> : null}
      {candidate ? (
        <p>
          Started <EvaluationTime value={candidate.createdAt} />
        </p>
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
                <li key={reason}>{reason.replaceAll("_", " ")}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      <ExperimentComparisonTables
        human={human}
        data={data}
        loading={comparison.isFetching}
        error={comparison.error?.message}
        retry={() => void comparison.refetch()}
        graders={candidate?.graders ?? graders}
        onOpenGrader={onOpenGrader}
        feedbackKey={feedbackKey}
        onFeedbackKey={setFeedbackKey}
      />
    </EvaluationCard>
  );
}
