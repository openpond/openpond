import type { TrainingApiDependencies } from "./training-api-dependencies.js";
import type { createTaskAttemptModelJudge } from "./task-attempt-grader-evidence.js";
import type { createTrainingModelRuntime } from "./training-model-runtime.js";
import type { createModelStarterRuntime } from "./model-starter-runtime.js";
import type { createPreferenceComparisonModelJudge } from "./preference-comparison-model-judge.js";

// Share concurrent first calls within one server. An initialization failure
// must not permanently disable the tool or retry a partially executed action.
export function onDemand<T>(create: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => pending ??= create().catch(error => {
    pending = undefined;
    throw error;
  });
}

// Only request-driven tools belong here. Schedulers, interrupted-job recovery
// and services with a shutdown lifecycle stay under the server's ownership.
export function createOnDemandServices(
  { store, home, resolveAccess }: Parameters<typeof createModelStarterRuntime>[0],
  modelText: ReturnType<typeof createTrainingModelRuntime>["trainingModelText"],
  workerProjectDir: string,
) {
  const search = onDemand(async () => {
    const { createTrainingChatSearchService } = await import("./training-chat-search.js");
    return createTrainingChatSearchService({ store });
  });
  const starters = onDemand(async () => {
    const { createModelStarterRuntime } = await import("./model-starter-runtime.js");
    return createModelStarterRuntime({ store, home, resolveAccess });
  });
  const artifacts = onDemand(async () => {
    const { createDatasetArtifactService } = await import("./dataset-artifact-service.js");
    return createDatasetArtifactService({ store, workerProjectDir });
  });
  const evaluation = onDemand(async () => {
    const { createTaskAttemptModelJudge } = await import("./task-attempt-grader-evidence.js");
    return createTaskAttemptModelJudge({ store, modelText });
  });
  const comparison = onDemand(async () => {
    const [{ createPreferenceComparisonModelJudge }, { createPreferenceComparisonVisualLoader }] = await Promise.all([
      import("./preference-comparison-model-judge.js"),
      import("./preference-comparison-visuals.js"),
    ]);
    return createPreferenceComparisonModelJudge({
      modelText, loadVisualCandidates: createPreferenceComparisonVisualLoader({ store }).loadVisualCandidates,
    });
  });

  const taskEvaluationModelJudge: ReturnType<typeof createTaskAttemptModelJudge> =
    async input => (await evaluation())(input);
  const preferenceComparisonModelJudge: ReturnType<typeof createPreferenceComparisonModelJudge> = {
    judge: async input => (await comparison()).judge(input),
  };
  const chatSearch: TrainingApiDependencies["chatSearch"] = {
    search: async input => (await search()).search(input),
  };
  const modelStarters: NonNullable<TrainingApiDependencies["modelStarters"]> = {
    list: async input => (await starters()).list(input),
    preview: async input => (await starters()).preview(input),
    check: async (...args) => (await starters()).check(...args),
    create: async input => (await starters()).create(input),
  };
  const datasetArtifacts: TrainingApiDependencies["datasetArtifacts"] = {
    task: async (...args) => (await artifacts()).task(...args),
    rows: async (...args) => (await artifacts()).rows(...args),
    summaries: async profileId => (await artifacts()).summaries(profileId),
    project: async input => (await artifacts()).project(input),
  };
  return { chatSearch, modelStarters, datasetArtifacts, taskEvaluationModelJudge, preferenceComparisonModelJudge };
}
