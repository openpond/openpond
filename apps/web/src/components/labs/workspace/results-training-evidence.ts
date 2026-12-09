import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { RunGraderFeedbackSchema } from "@openpond/contracts";
import { verifyExperimentRunDetails } from "openpond-sdk/experiments";
import type { PostTrainingSummary } from "openpond-sdk/post-training";
import { parseAndVerifyTrainingResult, TrainingEvaluationTaskPageSchema, TrainingJobSchema, type TrainingJob, type TrainingJobOutputs, type TrainingResult } from "openpond-sdk/training";
import { apiFetch } from "../../../api/api-client";
import { hostedExperimentRecord, type TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { createWorkspaceApi } from "./workspace-api";

const ValidationMetadata = z.object({
  kind: z.enum(["baseline", "candidate"]),
  score: z.number().nullable(),
  policyVersion: z.number().int().nonnegative().optional(),
  metrics: z.object({
    panelSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    taskCount: z.number().int().nonnegative().optional(),
    targetTaskCount: z.number().int().positive().optional(),
  }).optional(),
});

export function readTrainingValidation(outputs: TrainingJobOutputs["outputs"], jobId: string) {
  return outputs.flatMap(output => {
    if (output.kind !== "evaluation" || output.jobId !== jobId) return [];
    const parsed = ValidationMetadata.safeParse(output.metadata);
    return parsed.success ? [{ id: output.id, contentHash: output.contentHash, ...parsed.data }] : [];
  });
}

export type TrainingValidation = ReturnType<typeof readTrainingValidation>[number];

export function trainingValidationSides(entries: TrainingValidation[]) {
  const candidate = entries.find(entry => entry.kind === "candidate");
  const panel = candidate?.metrics?.panelSha256;
  const matched = panel ? entries.find(entry => entry.kind === "baseline" && entry.metrics?.panelSha256 === panel) : undefined;
  return { baseline: matched ?? entries.find(entry => entry.kind === "baseline"), candidate, comparable: Boolean(matched) };
}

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

function trainingReadPath(run: TrainingExperimentCollectionRecord, view: "result" | "summary" | "evaluation-tasks" | "feedback", projectId?: string | null, extra?: Record<string, string>) {
  const params = new URLSearchParams({ teamId: run.api.teamId });
  if (projectId) params.set("projectId", projectId);
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
  return `/v1/training/hosted-jobs/${encodeURIComponent(run.id)}/${view}?${params}`;
}

export async function readResultsTrainingTasks(run: TrainingExperimentCollectionRecord, evaluation: TrainingValidation, cursor: string, signal: AbortSignal) {
  const page = TrainingEvaluationTaskPageSchema.parse(await apiFetch(run.api.connection,
    trainingReadPath(run, "evaluation-tasks", run.executionProjectId, {
      evaluationId: evaluation.id, contentHash: evaluation.contentHash, ...(cursor ? { cursor } : {}),
    }), { signal }));
  if (page.jobId !== run.id || page.teamId !== run.api.teamId || page.kind !== evaluation.kind ||
    page.evaluation.id !== evaluation.id || page.evaluation.contentHash !== evaluation.contentHash ||
    page.offset !== (Number(cursor) || 0) ||
    evaluation.metrics?.panelSha256 && page.panelSha256 !== evaluation.metrics.panelSha256 ||
    evaluation.policyVersion !== undefined && page.policyVersion !== evaluation.policyVersion) {
    throw new Error("The retained tasks differ from the selected evaluation.");
  }
  return page;
}

export async function readResultsTrainingFeedback(run: TrainingExperimentCollectionRecord, evaluation: TrainingValidation, taskId: string, signal: AbortSignal) {
  const data = RunGraderFeedbackSchema.parse(await apiFetch(run.api.connection,
    trainingReadPath(run, "feedback", run.executionProjectId, { kind: "evaluation", id: evaluation.id, taskId }), { signal }));
  if (data.jobId !== run.id || data.kind !== "evaluation" || data.id !== evaluation.id || data.taskId !== taskId) {
    throw new Error("The retained feedback differs from the selected task.");
  }
  return data;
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
