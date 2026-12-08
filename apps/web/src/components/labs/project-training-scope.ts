import { ManagedTrainingRunEvidenceSchema, type TrainingStateResponse } from "@openpond/contracts";
import { TaskBatchPackageMetadataSchema } from "openpond-sdk/learning";
import type { ProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { modelProjectTasksetIds, trainingJobModelId } from "./models-resource-scope";

export function projectTasksetLearningRefs(state: TrainingStateResponse | null) {
  const batches = new Set<string>();
  const definitions = new Set<string>();
  const evidence = new Set<string>();
  const bindings = new Set(state?.modelProjects.flatMap(model =>
    model.trainingSetup.rewardBindingRef ? [model.trainingSetup.rewardBindingRef.id] : []));
  for (const dataset of [...(state?.tasksets ?? []), ...(state?.modelTasksets ?? [])]) {
    const saved = TaskBatchPackageMetadataSchema.safeParse(dataset.metadata.learning).data;
    if (!saved) continue;
    batches.add(saved.batch.id);
    definitions.add(saved.definition.id);
    bindings.add(saved.binding.id);
    for (const admission of saved.admissions) evidence.add(admission.evidence.id);
  }
  return { batches, definitions, evidence, bindings };
}

export function projectScopedTrainingState(state: TrainingStateResponse | null, scope: ProjectLearningScope): TrainingStateResponse | null {
  if (!state || !scope.projectKey) return state;
  const modelProjects = state.modelProjects.filter(model => scope.allows("model", "local", model.id) ||
    (model.hosted && scope.allows("model", "hosted", model.hosted.projectId)));
  const models = new Set(modelProjects.map(model => model.id));
  const datasets = new Set(modelProjects.flatMap(model => [
    ...modelProjectTasksetIds(model),
    ...(model.trainingSetup.evaluationTasksetRef ? [model.trainingSetup.evaluationTasksetRef.id] : []),
  ]));
  const hasDataset = (id: string) => datasets.has(id) || scope.allows("dataset", "local", id);
  const jobs = state.jobs.filter(job => {
    if (!models.has(trainingJobModelId(job, state) ?? "")) return false;
    const hostedId = typeof job.metadata.hostedJobId === "string" ? job.metadata.hostedJobId
      : ManagedTrainingRunEvidenceSchema.safeParse(job.metadata.managedTrainingEvidence).data?.providerRunId;
    return scope.allowsTrainingRun(hostedId);
  });
  const lifecycleRunIds = new Set(jobs.map(job => job.metadata.modelRunId));
  return {
    ...state,
    modelProjects,
    modelRuns: state.modelRuns.filter(run => models.has(run.modelId) &&
      (lifecycleRunIds.has(run.id) || run.receipt?.schemaVersion === "openpond.modelRunReceipt.v1" &&
        scope.allowsTrainingRun(run.receipt.providerRunId))),
    modelVersions: state.modelVersions.filter(version => models.has(version.modelId)),
    models: state.models.filter(lineage => models.has(lineage.modelId)),
    plans: state.plans.filter(plan => models.has(plan.modelId)),
    jobs,
    tasksets: state.tasksets.filter(dataset => hasDataset(dataset.id)),
    modelTasksets: state.modelTasksets.filter(dataset => hasDataset(dataset.id)),
    tasksetDrafts: state.tasksetDrafts.filter(draft =>
      hasDataset(draft.id) || Boolean(draft.modelScope?.modelId && models.has(draft.modelScope.modelId))),
    datasetArtifacts: state.datasetArtifacts.filter(artifact => hasDataset(artifact.tasksetId)),
    benchmarkRuns: state.benchmarkRuns.filter(run => !scope.projectKey?.startsWith("training:") &&
      scope.directlyAllows("benchmark", "local", run.id)),
    benchmarkComparisons: [],
    evaluationResults: [],
    graderAuditReports: [],
    rewardModelVersions: state.rewardModelVersions.filter(version => scope.allows("grader", "local", version.modelId)),
    rewardModelRuns: [],
    comparisonSeries: [],
    comparisonSeriesEntries: [],
    continualLearningDailyBatches: [],
  };
}
