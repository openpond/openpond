import { z } from "zod";
import {
  createModelProjectSaveRequest,
  HostedModelProjectSummarySchema,
  ModelInitialLearningSchema,
  ModelProjectBaseModelSchema,
  ModelProjectConfigurationCheckSchema,
  ModelProjectRecipeDocumentSchema,
  ModelProjectSaveRequestSchema,
  ModelProjectTrainingSetupSchema,
  ModelProjectVersionedRefSchema,
  ModelSystemPromptSchema,
} from "./model-projects.js";
import { SftRecipeSchema } from "./training-supervised.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const workspaceId = z.string().regex(/^[A-Za-z0-9_-]{3,191}$/);
const id = z.string().trim().min(1).max(500);
const split = z.enum(["validation", "frozen_eval"]);
const positive = z.number().positive();
const count = positive.int();
const sftOverrides = z.strictObject({
  lora: SftRecipeSchema.shape.lora.partial().strict().optional(),
  optimizer: SftRecipeSchema.shape.optimizer.partial().strict().optional(),
  dataset: SftRecipeSchema.shape.dataset.omit({ trainSplit: true, validationSplit: true }).extend({
    maxExamples: SftRecipeSchema.shape.dataset.shape.maxExamples.removeDefault(),
    selectionStrategy: SftRecipeSchema.shape.dataset.shape.selectionStrategy.removeDefault(),
    selectionSeed: SftRecipeSchema.shape.dataset.shape.selectionSeed.removeDefault(),
  }).partial().strict().optional(),
  resourceLimits: SftRecipeSchema.shape.resourceLimits.partial().strict().optional(),
  evaluation: SftRecipeSchema.shape.evaluation,
});
const grpoOverrides = z.strictObject({
  lora: z.strictObject({ rank: count }).partial().optional(),
  rollout: z.strictObject({
    groupSize: count, concurrency: count, maxTurns: count, maxOutputTokens: count,
    temperature: z.number().nonnegative(), topP: positive.max(1), seed: z.number().int(),
  }).partial().optional(),
  optimizer: z.strictObject({
    learningRate: positive, maxSteps: count, clipRange: positive, iterations: count,
    microbatchSize: count, gradientAccumulationSteps: count, advantageEpsilon: positive,
    adamw: z.strictObject({
      name: z.literal("adamw"), weightDecay: z.number().nonnegative(),
      beta1: z.number().min(0).lt(1), beta2: z.number().min(0).lt(1), epsilon: positive,
    }).partial().optional(),
  }).partial().optional(),
  loss: z.strictObject({
    method: z.enum(["grpo", "dapo", "gspo-token"]), klBeta: z.number().nonnegative().nullable(),
  }).partial().optional(),
  dataset: z.strictObject({
    maxPromptTokens: count, maxExamples: count,
    selectionStrategy: z.enum(["stable_hash_top_n", "rft_easy_curriculum_v1"]),
  }).partial().optional(),
  resourceLimits: z.strictObject({ wallTimeMs: count, maxRollouts: count, maxPayloadBytes: count }).partial().optional(),
});
const recipeInput = ModelProjectRecipeDocumentSchema.and(z.object({ parameterization: z.literal("lora") }));
const settings = {
  adapter: z.literal("lora"),
  recipe: recipeInput.optional(),
};
const learningInput = ModelInitialLearningSchema.shape;
const learningLimits = {
  minApprovedExamples: learningInput.minimumTasks,
  maxSpendPerUpdateUsd: learningInput.maximumSpendUsd,
  maxSpendPerDayUsd: learningInput.maximumDailySpendUsd,
};
const modelSetupLearning = z.discriminatedUnion("schedule", [
  z.strictObject({
    ...learningLimits, schedule: z.literal("nightly"),
    localTime: learningInput.localTime, timeZone: learningInput.timeZone,
  }),
  z.strictObject({ ...learningLimits, schedule: z.literal("approved_count") }),
]);

const managedBase = ModelProjectBaseModelSchema.extend({
  revision: z.string().min(1).max(256), tokenizerRevision: z.string().min(1).max(256),
  chatTemplateHash: z.string().min(8).max(256), source: z.literal("managed"),
}).strict();
const holdout = z.strictObject({ release: ModelProjectVersionedRefSchema, split });
const fields = {
  id, name: z.string().trim().min(1).max(200), objective: z.string().trim().max(5_000).optional(),
  systemPrompt: ModelSystemPromptSchema.optional(),
  graderBinding: ModelProjectVersionedRefSchema,
  training: z.discriminatedUnion("method", [
    z.strictObject({ ...settings, method: z.literal("grpo"), overrides: grpoOverrides.optional(),
      continuation: z.enum(["shared", "stacked", "merged"]).optional() }),
    z.strictObject({ ...settings, method: z.literal("sft"), overrides: sftOverrides.optional() }),
  ]),
  learning: modelSetupLearning.optional(),
};
export const HostedModelSetupSchema = z.strictObject({
  ...fields, baseModel: managedBase, dataset: ModelProjectVersionedRefSchema, evaluation: holdout,
}).superRefine(({ training, evaluation, baseModel }, context) => {
  const recipe = training.recipe;
  if (!recipe) return;
  if (training.overrides !== undefined || recipe.method !== training.method) {
    context.addIssue({ code: "custom", path: ["training", "recipe"], message: "Provide a recipe for the selected method or typed overrides." });
  }
  const model = z.object({
    id, revision: z.string(), tokenizerRevision: z.string(), chatTemplateHash: z.string(),
  }).safeParse(recipe.baseModel);
  const selectedSplit = z.object({ validationSplit: split }).safeParse(recipe.dataset);
  if (!model.success || model.data.id !== baseModel.modelId || model.data.revision !== baseModel.revision ||
      model.data.tokenizerRevision !== baseModel.tokenizerRevision || model.data.chatTemplateHash !== baseModel.chatTemplateHash ||
      !selectedSplit.success || selectedSplit.data.validationSplit !== evaluation.split) {
    context.addIssue({ code: "custom", path: ["training", "recipe"], message: "The reviewed recipe must match the selected base and holdout split." });
  }
});
export type HostedModelSetup = z.input<typeof HostedModelSetupSchema>;

const datasetId = z.string().trim().min(1).max(240);
const datasetSelector = z.union([datasetId, z.strictObject({ id: datasetId, version: count })]);
export const HostedModelSetupInputSchema = z.strictObject({
  ...fields,
  baseModel: z.union([managedBase, id]),
  dataset: z.union([ModelProjectVersionedRefSchema, datasetSelector]),
  evaluation: z.union([holdout, z.strictObject({ dataset: datasetSelector, split: split.optional() })]),
});
export type HostedModelSetupInput = z.input<typeof HostedModelSetupInputSchema>;

export const HostedModelSetupResolutionSchema = z.strictObject({
  teamId: workspaceId,
  baseModel: managedBase.optional(),
  dataset: ModelProjectVersionedRefSchema.optional(),
  evaluationDataset: ModelProjectVersionedRefSchema.optional(),
});

const mode = { shared: "shared", stacked: "residual_append", merged: "sequential_merge" } as const;

/** Keep defaults and Dataset/Reward binding on the host. The normalized wire
 * request pins author intent and can be replayed across clients. */
export function compileHostedModelSetup(value: HostedModelSetup, teamId: string) {
  const setup = HostedModelSetupSchema.parse(value);
  const { training, baseModel, evaluation, learning } = setup;
  const draft = training.recipe ?? {
    schemaVersion: training.method === "sft" ? "openpond.sftRecipe.v1" : "openpond.rftRecipe.v1",
    method: training.method,
    parameterization: training.adapter,
    ...training.overrides,
    dataset: { ...training.overrides?.dataset, validationSplit: evaluation.split },
  };
  return createModelProjectSaveRequest({
    id: setup.id,
    name: setup.name,
    objective: setup.objective ?? null,
    profileId: workspaceId.parse(teamId),
    defaultBaseModel: baseModel,
    defaultDestinationId: null,
    trainingSetup: {
      ...(setup.systemPrompt !== undefined ? { systemPrompt: setup.systemPrompt } : {}),
      baseModel,
      method: training.method,
      tasksetRef: setup.dataset,
      evaluationTasksetRef: evaluation.release,
      rewardBindingRef: setup.graderBinding,
      ...(training.method === "grpo" && training.continuation ? { continuationAdapterMode: mode[training.continuation] } : {}),
      recipe: draft,
    },
  }, 0, learning && ModelInitialLearningSchema.parse({
    mode: learning.schedule,
    localTime: learning.schedule === "nightly" ? learning.localTime : "00:00",
    timeZone: learning.schedule === "nightly" ? learning.timeZone : "UTC",
    minimumTasks: learning.minApprovedExamples,
    maximumSpendUsd: learning.maxSpendPerUpdateUsd,
    maximumDailySpendUsd: learning.maxSpendPerDayUsd,
  }));
}

export const HostedModelSetupPreviewSchema = z.strictObject({
  check: ModelProjectConfigurationCheckSchema,
  effectiveTraining: ModelProjectTrainingSetupSchema,
  effectiveHash: hash.optional(),
});
export const ReviewedHostedModelSetupSchema = z.strictObject({
  schemaVersion: z.literal("openpond.reviewedModelSetup.v1"),
  origin: z.url(),
  teamId: workspaceId,
  request: ModelProjectSaveRequestSchema,
  preview: HostedModelSetupPreviewSchema,
});
export type ReviewedHostedModelSetup = z.infer<typeof ReviewedHostedModelSetupSchema>;
export const HostedModelSetupReceiptSchema = z.strictObject({
  project: HostedModelProjectSummarySchema,
  policy: ModelProjectVersionedRefSchema.nullable(),
  operationId: id,
  configurationHash: hash,
});
export type HostedModelSetupReceipt = z.infer<typeof HostedModelSetupReceiptSchema>;
