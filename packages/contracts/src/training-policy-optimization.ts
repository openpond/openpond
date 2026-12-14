import { deferredObject, deferredStrictObject } from "./deferred-object.js";
import { z } from "zod";
import { AdamwOptimizerConfigSchema } from "openpond-sdk/training-bundle";
export { AdamwOptimizerConfigSchema } from "openpond-sdk/training-bundle";
import { RewardModelRuntimeSchema } from "./model-lifecycle.js";

const IdSchema = z.string().trim().min(1).max(240);
const HashSchema = z.string().trim().min(8).max(256);

export const RftLossMethodSchema = z.enum(["grpo", "dapo", "gspo-token"]);

export const TrainingModelRefSchema = deferredObject(() => ({
  id: IdSchema,
  revision: z.string().trim().min(1).max(256),
  tokenizerRevision: z.string().trim().min(1).max(256),
  chatTemplateHash: HashSchema,
}));

export const PolicyOptimizationBudgetSchema = deferredObject(() => ({
  maxRollouts: z.number().int().positive().max(1_000_000),
  maxEnvironmentExecutions: z.number().int().positive().max(1_000_000),
  maxInputTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
  maxOptimizerSteps: z.number().int().positive().max(1_000_000),
  wallTimeMs: z.number().int().positive(),
  maximumCostUsd: z.number().nonnegative().nullable(),
}));

export const GrpoOptimizerSchema = deferredObject(() => ({
  method: z.literal("grpo"),
  groupSize: z.number().int().min(2).max(128),
  normalization: z.literal("group_standardized"),
  advantageEpsilon: z.number().positive().max(0.01).default(1e-8),
  loss: RftLossMethodSchema,
  clipRange: z.number().positive().max(1).default(0.2),
  iterations: z.number().int().min(2).max(16).default(2),
  microbatchSize: z.number().int().positive().max(128).default(1),
  gradientAccumulationSteps: z.number().int().positive().max(128).default(1),
  adamw: AdamwOptimizerConfigSchema,
}));

export const PpoOptimizerSchema = deferredObject(() => ({
  method: z.literal("ppo"),
  valueModel: TrainingModelRefSchema,
  gamma: z.number().min(0).max(1),
  gaeLambda: z.number().min(0).max(1),
  policyClip: z.number().positive().max(1),
  valueClip: z.number().positive().max(10),
  valueLossCoefficient: z.number().nonnegative().max(10),
  ppoEpochs: z.number().int().positive().max(100),
  minibatchSize: z.number().int().positive().max(100_000),
}));

export const PolicyOptimizerSchema = z.discriminatedUnion("method", [
  GrpoOptimizerSchema,
  PpoOptimizerSchema,
]);

export const LearnedPreferenceRewardBindingSchema = deferredStrictObject(() => ({
  rewardModelVersion: z.object({ id: IdSchema, contentHash: HashSchema }).strict(),
  qualificationReport: z
    .object({ id: IdSchema, contentHash: HashSchema })
    .strict()
    .nullable()
    .default(null),
  evaluationReferences: z
    .array(z.object({ id: IdSchema, contentHash: HashSchema }).strict())
    .max(1_000)
    .default([]),
  checkpoint: z.object({
    id: IdSchema,
    contentHash: HashSchema,
    objectRef: z.string().regex(/^r2:\/\/[A-Za-z0-9._/-]+$/),
    files: z.array(z.object({
      path: z.string().trim().min(1).max(512),
      sizeBytes: z.number().int().positive(),
      sha256: HashSchema,
    }).strict()).min(4).max(128),
  }).strict(),
  runtime: RewardModelRuntimeSchema,
  processorRelease: z.object({ id: IdSchema, contentHash: HashSchema }).strict(),
  rewardComposerRelease: z.object({ id: IdSchema, contentHash: HashSchema }).strict(),
  executionReceipt: z.object({ id: IdSchema, contentHash: HashSchema }).strict(),
}));

export const PolicyOptimizationContractSchema = deferredObject(() => ({
  schemaVersion: z.literal("openpond.policyOptimization.v1"),
  policyModel: TrainingModelRefSchema,
  referenceModel: TrainingModelRefSchema,
  dataset: z.object({
    tasksetId: IdSchema,
    tasksetHash: HashSchema,
    split: z.literal("train"),
    selectionStrategy: z.enum(["stable_hash_top_n", "rft_easy_curriculum_v1"]),
    selectionSeed: z.number().int(),
    maxExamples: z.number().int().positive().max(100_000),
  }),
  sampler: z.object({
    temperature: z.number().min(0).max(2),
    topP: z.number().min(0).max(1),
    maxOutputTokens: z.number().int().positive().max(32_768),
    maxTurns: z.number().int().positive().max(1_000),
    concurrency: z.number().int().positive().max(1_000),
  }),
  environment: z.object({
    id: IdSchema,
    version: z.string().trim().min(1).max(256),
    toolContractHash: HashSchema,
  }),
  reward: z.object({
    graderId: IdSchema,
    graderHash: HashSchema,
    learnedPreference: LearnedPreferenceRewardBindingSchema.nullable().default(null),
  }),
  kl: z.object({
    coefficient: z.number().nonnegative().nullable(),
    referenceConstraint: z.literal("fixed_reference"),
  }),
  budgets: PolicyOptimizationBudgetSchema,
  checkpointEverySteps: z.number().int().positive(),
  seed: z.number().int(),
  evaluationSplit: z.literal("frozen_eval"),
  optimizer: PolicyOptimizerSchema,
}));
