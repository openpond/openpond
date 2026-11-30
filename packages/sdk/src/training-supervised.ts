import { z } from "zod";

const Id = z.string().trim().min(1).max(240);
const Hash = z.string().trim().min(8).max(256);
const MAX_SFT_SEQUENCE_LENGTH = 65_536;

/** Shared recipe for the public API, local workbench, and managed executor.
 * Supervised training has no rollout-group, reward, or relative-loss settings.
 */
export const SftRecipeSchema = z.object({
  schemaVersion: z.literal("openpond.sftRecipe.v1"),
  method: z.literal("sft"),
  parameterization: z.literal("lora"),
  baseModel: z.object({
    id: Id,
    revision: z.string().trim().min(1).max(256),
    tokenizerRevision: z.string().trim().min(1).max(256),
    chatTemplateHash: Hash,
  }),
  dataset: z.object({
    trainSplit: z.literal("train"),
    validationSplit: z.enum(["validation", "frozen_eval"]),
    /** Exact bounded optimizer evaluation membership in the pinned held-out source. */
    validationTaskIds: z
      .array(Id)
      .min(1)
      .max(1000)
      .refine((ids) => new Set(ids).size === ids.length, "Validation task IDs must be unique.")
      .optional(),
    completionOnly: z.boolean(),
    maxSequenceLength: z.number().int().positive().max(MAX_SFT_SEQUENCE_LENGTH),
    maxExamples: z.number().int().positive().max(100_000).default(1_000),
    selectionStrategy: z.literal("stable_hash_top_n").default("stable_hash_top_n"),
    selectionSeed: z.number().int().default(17),
  }),
  lora: z.object({
    rank: z.number().int().positive().max(256),
    alpha: z.number().positive().max(1_024),
    dropout: z.number().min(0).max(1),
    targetModules: z.array(Id).min(1).max(100),
  }),
  optimizer: z.object({
    learningRate: z.number().positive(),
    epochs: z.number().positive().max(100),
    maxSteps: z.number().int().positive().max(1_000_000),
    batchSize: z.number().int().positive().max(10_000),
    gradientAccumulationSteps: z.number().int().positive().max(10_000),
    seed: z.number().int(),
  }),
  /** Explicit held-out generation horizon, separately reviewed from fitting. */
  evaluation: z.object({ maxOutputTokens: z.number().int().positive().max(8192) }).strict().optional(),
  resourceLimits: z.object({
    cpuThreads: z.number().int().positive().max(256),
    memoryBytes: z.number().int().positive(),
    wallTimeMs: z.number().int().positive(),
  }),
});
export type SftRecipe = z.infer<typeof SftRecipeSchema>;

/** Membership is explicit; missing, duplicate or wrong-split tasks never widen to all held-out rows. */
export function selectSftValidationTasks<T extends { id: string; split: string }>(
  tasks: readonly T[],
  selection: Pick<SftRecipe["dataset"], "validationSplit" | "validationTaskIds">,
): T[] {
  const candidates = tasks.filter((task) => task.split === selection.validationSplit);
  if (selection.validationTaskIds === undefined) return candidates;
  const ids = SftRecipeSchema.shape.dataset.shape.validationTaskIds.parse(
    selection.validationTaskIds,
  )!;
  const byId = new Map(candidates.map((task) => [task.id, task]));
  if (byId.size !== candidates.length)
    throw new Error("Validation task identities must be unique.");
  return ids.map((id) => {
    const task = byId.get(id);
    if (!task)
      throw new Error("A selected validation task is absent from the pinned held-out split.");
    return task;
  });
}

/** Managed authoring ceiling. An immutable worker's advertised SFT envelope
 * may be smaller and must also admit the recipe before paid execution.
 */
export const ManagedSftRecipeSchema = SftRecipeSchema.safeExtend({
  dataset: SftRecipeSchema.shape.dataset.safeExtend({
    completionOnly: z.literal(true),
    maxSequenceLength: z.number().int().min(2).max(MAX_SFT_SEQUENCE_LENGTH),
    maxExamples: z.number().int().min(1).max(1000).default(1000),
  }),
  lora: SftRecipeSchema.shape.lora.safeExtend({
    rank: z.number().int().min(1).max(64),
    dropout: z.number().min(0).lt(1),
    targetModules: z
      .array(z.enum(["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))
      .min(1)
      .max(7),
  }),
  optimizer: SftRecipeSchema.shape.optimizer.safeExtend({
    learningRate: z.number().positive().max(0.001),
    epochs: z.number().positive().max(20),
    maxSteps: z.number().int().min(1).max(400),
    batchSize: z.number().int().min(1).max(32),
    gradientAccumulationSteps: z.number().int().min(1).max(32),
    seed: z
      .number()
      .int()
      .min(-(2 ** 31))
      .max(2 ** 31 - 1),
  }),
  resourceLimits: SftRecipeSchema.shape.resourceLimits.safeExtend({
    wallTimeMs: z.number().int().min(1000).max(21_600_000),
  }),
}).superRefine((recipe, context) => {
  if (recipe.optimizer.batchSize * recipe.optimizer.gradientAccumulationSteps > 32)
    context.addIssue({
      code: "custom",
      path: ["optimizer"],
      message: "Managed SFT supports at most 32 accumulated examples.",
    });
  if (new Set(recipe.lora.targetModules).size !== recipe.lora.targetModules.length)
    context.addIssue({
      code: "custom",
      path: ["lora", "targetModules"],
      message: "Adapter target modules must be unique.",
    });
});

/** Image-specific support, rather than the broad managed authoring ceiling.
 * Receipt identity belongs to the server's reviewed immutable-image registry.
 */
export const TrainingSftImageCapabilitiesSchema = z
  .object({
    schemaVersion: z.literal("openpond.managedSftImageSupport.v2"),
    workerImageDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    workerSourceReleaseSha256: z.string().regex(/^[a-f0-9]{64}$/),
    baseModel: SftRecipeSchema.shape.baseModel,
    gpuCount: z.literal(1),
    supportedRanks: z.array(z.number().int().min(1).max(64)).min(1).max(64),
    maxSequenceLength: z.number().int().min(2).max(MAX_SFT_SEQUENCE_LENGTH),
    maxEpochs: z.number().positive().max(20),
    maxOptimizerSteps: z.number().int().min(1).max(400),
    evidenceRef: z.string().trim().min(1).max(2048),
    evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.supportedRanks).size !== value.supportedRanks.length)
      context.addIssue({
        code: "custom",
        path: ["supportedRanks"],
        message: "Supported ranks must be unique.",
      });
  });
export type TrainingSftImageCapabilities = z.infer<typeof TrainingSftImageCapabilitiesSchema>;

export function supportsTrainingSftRecipe(
  image: TrainingSftImageCapabilities,
  recipe: SftRecipe,
): boolean {
  return (
    image.baseModel.id === recipe.baseModel.id &&
    image.baseModel.revision === recipe.baseModel.revision &&
    image.baseModel.tokenizerRevision === recipe.baseModel.tokenizerRevision &&
    image.baseModel.chatTemplateHash === recipe.baseModel.chatTemplateHash &&
    image.supportedRanks.includes(recipe.lora.rank) &&
    recipe.dataset.maxSequenceLength <= image.maxSequenceLength &&
    recipe.optimizer.epochs <= image.maxEpochs &&
    recipe.optimizer.maxSteps <= image.maxOptimizerSteps
  );
}
