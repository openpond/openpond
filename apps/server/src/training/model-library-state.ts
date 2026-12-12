import type { TrainingStateResponse } from "@openpond/contracts";
import type { TrainingApiDependencies } from "./training-api-dependencies.js";
import { refreshLocalSftModelLibrary } from "./refresh-local-sft-model-library.js";
import { projectTrainingActivity } from "./training-activity.js";

/** Share the library read across simultaneous windows, never across profiles or writes after completion. */
export function createModelLibraryReader(deps: TrainingApiDependencies) {
  const pending = new Map<string, Promise<TrainingStateResponse>>();
  return async (profileId: string, entries: string[] = []) => {
    let request = pending.get(profileId);
    if (!request) {
      request = readModelLibraryState(deps, profileId).finally(() => pending.delete(profileId));
      pending.set(profileId, request);
    }
    const library = await request;
    return entries.length ? withSelectedEvidence(deps, library, entries) : library;
  };
}

async function readModelLibraryState(deps: TrainingApiDependencies, profileId: string): Promise<TrainingStateResponse> {
  await refreshLocalSftModelLibrary(deps.store, deps.storeDir);
  const [
    modelProjects, modelVersions, modelRuns, comparisonSeries, comparisonSeriesEntries, plans, jobs,
    models, modelBindings, minerConfig, activityMetadata, rewardModelRuns,
  ] = await Promise.all([
    deps.store.listModelProjects(), deps.store.listModelVersions(), deps.store.listModelRuns(),
    deps.store.listModelComparisonSeries(), deps.store.listModelComparisonSeriesEntries(),
    deps.store.listTrainingPlans(), deps.store.listTrainingJobs({ library: true }),
    deps.store.listModelArtifactLineage(), deps.store.listModelBindings(), deps.taskMiner.config(profileId),
    deps.store.readTrainingActivityState(profileId), deps.store.listRewardModelRuns(),
  ]);
  return {
    schemaVersion: "openpond.trainingState.v1", projection: "models", profileId,
    modelProjects, modelVersions, modelRuns, comparisonSeries, comparisonSeriesEntries, plans, jobs,
    artifacts: [], models, modelBindings, minerConfig, rewardModelRuns,
    sources: [], creations: [], tasksetDrafts: [], tasksets: [], benchmarkRuns: [], benchmarkComparisons: [],
    datasetImports: [], datasetArtifacts: [], graderAuditReports: [], evaluationResults: [], candidates: [], minerRuns: [],
    modelCurrencySnapshots: [], continualBenchIssueReviews: [], continualLearningDailyBatches: [],
    rewardModelVersions: [], modelTasksets: [], bundles: [], rolloutReceipts: [], destinations: [], baseModelCandidates: [],
    activityRevision: projectTrainingActivity({ profileId, state: { ...activityMetadata, jobs } }).revision,
    generatedAt: new Date().toISOString(),
  };
}

/** Resolve references against the same account library used by the desktop.
 * Only selected jobs need rollout evidence. Version lists only need their linked datasets. */
async function withSelectedEvidence(deps: TrainingApiDependencies, library: TrainingStateResponse, entries: string[]) {
  const selected = new Set(entries);
  const tasksetIds = new Set<string>();
  const jobIds = new Set<string>();
  const runIds = new Set<string>();
  for (const run of library.modelRuns) {
    if (!selected.has(`model-run:${run.id}`)) continue;
    runIds.add(run.id);
    tasksetIds.add(run.taskset.id);
    if (run.adapterArtifactLineageId) selected.add(`version:${run.adapterArtifactLineageId}`);
  }
  for (const model of library.models) {
    if (selected.has(`version:${model.id}`)) {
      tasksetIds.add(model.tasksetId);
      jobIds.add(model.jobId);
    } else if (selected.has(`versions:${model.modelId}`)) {
      tasksetIds.add(model.tasksetId);
    }
  }
  const plans = new Map(library.plans.map(plan => [plan.id, plan]));
  for (const job of library.jobs) {
    if (!selected.has(`job:${job.id}`) && !jobIds.has(job.id) && !runIds.has(job.id)
      && !(typeof job.metadata.modelRunId === "string" && runIds.has(job.metadata.modelRunId))) continue;
    jobIds.add(job.id);
    const tasksetId = plans.get(job.planId)?.tasksetId ?? job.metadata.tasksetId;
    if (typeof tasksetId === "string") tasksetIds.add(tasksetId);
  }
  const [modelTasksets, receipts, artifacts] = await Promise.all([
    deps.store.listTasksetsById([...tasksetIds]),
    Promise.all([...jobIds].map(jobId => deps.store.listRolloutTrajectoryReceipts({ jobId }))),
    Promise.all([...jobIds].map(jobId => deps.store.listTrainingArtifacts(jobId))),
  ]);
  return { ...library, modelTasksets, artifacts: artifacts.flat(), rolloutReceipts: receipts.flat() };
}
