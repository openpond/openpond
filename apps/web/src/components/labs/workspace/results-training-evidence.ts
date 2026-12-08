import { queryOptions } from "@tanstack/react-query";
import { verifyExperimentRunDetails } from "openpond-sdk/experiments";
import type { PostTrainingSummary } from "openpond-sdk/post-training";
import { parseAndVerifyTrainingResult, TrainingJobSchema, type TrainingJob, type TrainingResult } from "openpond-sdk/training";
import { apiFetch } from "../../../api/api-client";
import { hostedExperimentRecord, type TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { createWorkspaceApi } from "./workspace-api";

export function resultsTrainingApi(run: TrainingExperimentCollectionRecord) {
  const { api, executionProjectId } = run;
  return trainingApiForProject(api, executionProjectId ?? null);
}

function trainingApiForProject(api: TrainingExperimentCollectionRecord["api"], projectId: string | null) {
  return api.projectId === projectId ? api : createWorkspaceApi(api.connection, {
    teamId: api.teamId, actorId: api.actorId, accountKey: api.accountKey,
    projectId,
  });
}

export function matchesResultsTrainingJob(run: TrainingExperimentCollectionRecord, job?: TrainingJob | null) {
  const expected = run.execution.job;
  return job?.id === run.id && expected.id === run.id &&
    job.teamId === run.api.teamId && expected.teamId === run.api.teamId &&
    job.submissionHash === expected.submissionHash && job.modelProjectId === expected.modelProjectId &&
    job.portableProjectId === expected.portableProjectId;
}

function trainingReadPath(run: TrainingExperimentCollectionRecord, view: "result" | "summary", projectId?: string | null) {
  const params = new URLSearchParams({ teamId: run.api.teamId });
  if (projectId) params.set("projectId", projectId);
  return `/v1/training/hosted-jobs/${encodeURIComponent(run.id)}/${view}?${params}`;
}

async function readResultsTrainingResult(run: TrainingExperimentCollectionRecord, signal: AbortSignal) {
  const result = await parseAndVerifyTrainingResult(await apiFetch(run.api.connection,
    trainingReadPath(run, "result", run.executionProjectId), { signal }), { jobId: run.id, teamId: run.api.teamId });
  if (!matchesResultsTrainingJob(run, result.job))
    throw new Error("The retained candidate differs from the selected training submission.");
  return result;
}

export function resultsTrainingResultQuery(run: TrainingExperimentCollectionRecord) {
  return queryOptions({
    queryKey: ["results-training-result", resultsTrainingApi(run).key, run.id, run.execution.job.submissionHash],
    queryFn: ({ signal }) => readResultsTrainingResult(run, signal),
    retry: false,
  });
}

export function postTrainingCandidateMatches(result: TrainingResult, evaluations: PostTrainingSummary | null) {
  // The post-training service verifies the published registry artifact's native
  // training provenance. Its registry hash differs from the checkpoint hash.
  return Boolean(evaluations?.jobId === result.job.id && evaluations.teamId === result.teamId &&
    evaluations.candidate && result.candidate?.registryArtifactId === evaluations.candidate.id);
}

async function readPostTrainingExperiment(run: TrainingExperimentCollectionRecord, evaluations: PostTrainingSummary,
  result: TrainingResult, id: string, signal: AbortSignal) {
  const api = resultsTrainingApi(run);
  if (!run.executionProjectId && run.api.projectId !== null)
    throw new Error("The selected training run has no verified Project binding.");
  if (!evaluations.experimentIds.includes(id) || !postTrainingCandidateMatches(result, evaluations) ||
    !matchesResultsTrainingJob(run, result.job))
    throw new Error("This Benchmark is not linked to the retained training candidate.");
  const value = await verifyExperimentRunDetails(await api.request("experiment", { id }, signal));
  const { policy } = value.request;
  const pin = evaluations.candidate;
  const candidate = policy.kind === "fixture" ? undefined : policy.candidate;
  const experimentProjectId = value.request.project?.id ?? null;
  if (value.summary.id !== id || value.summary.teamId !== api.teamId ||
    (run.executionProjectId && experimentProjectId !== run.executionProjectId) ||
    policy.kind === "fixture" || !pin || !candidate || candidate.artifactId !== pin.id ||
    candidate.contentHash !== pin.contentHash ||
    policy.modelId !== `candidate:${candidate.artifactId}` ||
    candidate.preparationId !== evaluations.id || candidate.dispatchId !== value.request.operationId)
    throw new Error("This Benchmark does not match the training Project, dispatch or candidate.");

  // The all-projects catalog has no per-row Project binding. The Project-scoped
  // job read verifies its membership before using the Benchmark's Project.
  if (!run.executionProjectId && experimentProjectId) {
    const job = TrainingJobSchema.parse(await apiFetch(api.connection,
      trainingReadPath(run, "summary", experimentProjectId), { signal }));
    if (!matchesResultsTrainingJob(run, job))
      throw new Error("The Benchmark Project does not contain the selected training submission.");
  }
  return hostedExperimentRecord(trainingApiForProject(api, experimentProjectId), value);
}

export function resultsTrainingBenchmarkQuery(run: TrainingExperimentCollectionRecord,
  evaluations: PostTrainingSummary | null | undefined, result: TrainingResult | undefined, id: string | undefined) {
  return queryOptions({
    queryKey: ["results-training-benchmark", resultsTrainingApi(run).key, run.id, run.execution.job.submissionHash,
      evaluations?.id, evaluations?.planHash, evaluations?.candidate?.id, evaluations?.candidate?.contentHash, id],
    queryFn: ({ signal }) => {
      if (!evaluations || !result || !id) throw new Error("Choose a linked Benchmark with a retained candidate.");
      return readPostTrainingExperiment(run, evaluations, result, id, signal);
    },
    retry: false,
    refetchInterval: query => !query.state.error && ["queued", "running", "cancelling"].includes(query.state.data?.status ?? "") ? 5_000 : false,
  });
}
