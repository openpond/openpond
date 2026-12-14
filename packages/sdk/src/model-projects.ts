import { deferredObject, deferredStrictObject } from "@openpond/harness/common";
import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import { z } from "zod";
import { ModelInferenceGuidanceSchema } from "./model-inference-guidance.js";
export { ModelInferenceGuidanceSchema, type ModelInferenceGuidance } from "./model-inference-guidance.js";
import { createModelNativeRunClient } from "./model-native-runs.js";
export * from "./model-native-runs.js";
import { createModelRegisteredAdaptersClient } from "./model-registered-adapters.js";
export {
  RegisteredAdapterAttachSchema, RegisteredAdapterVersionSchema, RegisteredAdapterAttachReceiptSchema, RegisteredAdapterBaseProofSchema,
  parseAndVerifyRegisteredAdapterVersion,
  type RegisteredAdapterAttach, type RegisteredAdapterVersion, type RegisteredAdapterAttachReceipt, type RegisteredAdapterBaseProof,
} from "./model-registered-adapters.js";
export { uploadLocalAdapterToRegistry } from "./model-adapter-registry-upload.js";
import { TrainingGpuSelectionSchema } from "./training-compute-selection.js";
import { ModelInitialLearningSchema, type ModelInitialLearning } from "./model-learning-intent.js";
export { ModelInitialLearningSchema, type ModelInitialLearning } from "./model-learning-intent.js";
import { assertBoundedTaskJson } from "@openpond/evals/task-schema";

import {
  MODEL_PROJECT_API_RESPONSE_MAX_BYTES,
  MODEL_PROJECT_SYNC_MAX_BYTES,
  OPENPOND_MODEL_PROJECT_MEDIA_TYPE,
  OpenPondProtocolError,
  assertCanonicalPayloadSize,
  canonicalSha256,
  readBoundedJsonResponse,
} from "./protocol.js";

export {
  MODEL_PROJECT_API_RESPONSE_MAX_BYTES,
  MODEL_PROJECT_SYNC_MAX_BYTES,
  OPENPOND_MODEL_PROJECT_MEDIA_TYPE,
} from "./protocol.js";

const IdSchema = z.string().trim().min(1).max(500);
const HashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const TimestampSchema = z.string().datetime({ offset: true });

export const ModelProjectImmutableRefSchema = z
  .object({
    id: IdSchema,
    contentHash: HashSchema,
  })
  .strict();

export const ModelProjectVersionedRefSchema =
  ModelProjectImmutableRefSchema.extend({
    revision: z.number().int().positive(),
  }).strict();

export const ModelProjectBaseModelSchema = deferredStrictObject(() => ({
    schemaVersion: z.literal("openpond.baseModelPreference.v1"),
    modelId: IdSchema,
    revision: z.string().trim().min(1).max(256).nullable(),
    tokenizerRevision: z.string().trim().min(1).max(256).nullable(),
    chatTemplateHash: z.string().trim().min(8).max(256).nullable(),
    modelAssetId: IdSchema.nullable(),
    source: z.enum(["managed", "local", "builtin"]),
  }));

export const ModelProjectTrainingMethodSchema = z.enum([
  "sft",
  "dpo",
  "grpo",
  "ppo",
  "sdft",
  "opd",
  "opsd",
  "sdpo",
]);

/**
 * A versioned recipe document stored while a Project is still mutable.
 * The training endpoint validates the selected recipe version in full before
 * accepting an immutable Job; Project sync preserves newer recipe fields.
 */
export const ModelProjectRecipeDocumentSchema = deferredObject(() => ({
    schemaVersion: z.string().regex(/^openpond\.[A-Za-z0-9]+Recipe\.v\d+$/),
    method: ModelProjectTrainingMethodSchema,
    parameterization: z.enum(["lora", "full"]),
  }))
  .catchall(z.unknown());

/** The published Profile source selected for this Model's Harness. */
export const ModelProfileSourceSelectionSchema = deferredStrictObject(() => ({
  profileProjectId: IdSchema,
  sourceRevision: z.string().regex(/^[a-f0-9]{40,64}$/),
  harnessRelease: ModelProjectImmutableRefSchema,
}));

/** A held-out check selected from an exact released Profile catalog. Its
 * Taskset and grader stay in the evaluation runtime, outside training input. */
export const ModelProfileEvaluationSelectionSchema = deferredStrictObject(() => ({
  profileProjectId: IdSchema,
  sourceRevision: z.string().regex(/^[a-f0-9]{40,64}$/),
  catalogHash: HashSchema,
  definitionId: IdSchema,
  harnessRelease: ModelProjectImmutableRefSchema,
  tasksetRelease: ModelProjectImmutableRefSchema,
}));

export const ModelSystemPromptSchema = z.string().trim().min(1).max(4_000);

export const ModelProjectTrainingSetupSchema = deferredStrictObject(() => ({
    systemPrompt: ModelSystemPromptSchema.optional(),
    inferenceGuidance: ModelInferenceGuidanceSchema.optional(),
    tasksetRef: ModelProjectVersionedRefSchema.nullable().default(null),
    evaluationTasksetRef: ModelProjectVersionedRefSchema.nullable().optional(),
    profileSource: ModelProfileSourceSelectionSchema.nullable().optional(),
    profileEvaluation: ModelProfileEvaluationSelectionSchema.nullable().optional(),
    rewardBindingRef: ModelProjectVersionedRefSchema.nullable().optional(),
    tasksetRelease: ModelProjectImmutableRefSchema.nullable().default(null),
    harnessRelease: ModelProjectImmutableRefSchema.nullable().default(null),
    baseModel: ModelProjectBaseModelSchema.nullable().default(null),
    method: ModelProjectTrainingMethodSchema.nullable().default(null),
    destinationId: IdSchema.nullable().default(null),
    managedRolloutPlacement: z
      .enum(["local", "remote"])
      .default("remote"),
    managedGpuPlacementObjective: z
      .enum(["fast", "balanced", "economical"])
      .default("balanced"),
    managedGpuSelection: TrainingGpuSelectionSchema.optional(),
    continuationAdapterMode: z.enum(["residual_append", "shared", "sequential_merge"]).optional(),
    managedGpuRequirement: z
      .enum(["any", "h100_hbm3"])
      .default("any"),
    runPreset: z
      .enum(["small", "standard", "custom", "small_experiment"])
      .nullable()
      .default(null),
    recipe: ModelProjectRecipeDocumentSchema.nullable().default(null),
    preferredMaximumSpendUsd: z.number().nonnegative().nullable().default(null),
    preferredRetentionDays: z
      .number()
      .int()
      .nonnegative()
      .nullable()
      .default(null),
  }));

export const HostedModelProjectTrainingSetupSchema =
  ModelProjectTrainingSetupSchema;

export const HostedModelProjectLinkSchema = deferredStrictObject(() => ({
    schemaVersion: z.literal("openpond.hostedModelProjectLink.v1"),
    apiOrigin: z.string().url().refine(value => new URL(value).origin === value, "Use a canonical API origin.").nullable().default(null),
    teamId: IdSchema,
    projectId: IdSchema,
    portableProjectId: IdSchema,
    revision: z.number().int().positive(),
    etag: HashSchema,
    syncedSourceRevision: z.number().int().positive(),
    syncedAt: TimestampSchema,
    tasksets: z
      .array(
        z
          .object({
            localTasksetId: IdSchema,
            localTasksetHash: HashSchema.nullable().default(null),
            releaseId: IdSchema,
            releaseRevision: z.number().int().positive(),
            releaseHash: HashSchema,
            packageHash: HashSchema.nullable().default(null),
            hostedTasksetId: IdSchema,
            syncedAt: TimestampSchema,
          })
          .strict(),
      )
      .max(10_000)
      .default([]),
  }));

export const ModelProjectTasksetSyncSchema = deferredStrictObject(() => ({
    localTasksetId: IdSchema,
    releaseId: IdSchema,
    releaseRevision: z.number().int().positive(),
    releaseHash: HashSchema,
    state: z.enum(["syncing", "synced", "sync_failed"]),
    hostedTasksetId: IdSchema.nullable().default(null),
    lastAttemptAt: TimestampSchema,
    syncedAt: TimestampSchema.nullable().default(null),
    lastError: z.string().trim().min(1).max(5_000).nullable().default(null),
  }));

export const ModelProjectSchema = deferredStrictObject(() => ({
    schemaVersion: z.literal("openpond.modelProject.v2"),
    id: IdSchema,
    profileId: IdSchema,
    revision: z.number().int().positive().default(1),
    name: z.string().trim().min(1).max(200),
    objective: z.string().trim().max(5_000).nullable(),
    defaultBaseModel: ModelProjectBaseModelSchema.nullable(),
    defaultDestinationId: IdSchema.nullable(),
    trainingSetup: ModelProjectTrainingSetupSchema,
    hosted: HostedModelProjectLinkSchema.nullable().default(null),
    tasksetSyncs: z
      .array(ModelProjectTasksetSyncSchema)
      .max(10_000)
      .default([]),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  }));

/** User-editable configuration. Execution and hosting receipts are server-owned. */
export const ModelProjectEditableSchema = ModelProjectSchema.pick({
  id: true,
  profileId: true,
  name: true,
  objective: true,
  defaultBaseModel: true,
  defaultDestinationId: true,
  trainingSetup: true,
});

/** Zero creates a new Model; a positive revision updates that exact revision. */
export const ModelProjectSaveRequestSchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.modelProjectSave.v1"),
  operationId: IdSchema,
  expectedRevision: z.number().int().nonnegative(),
  project: ModelProjectEditableSchema,
  learning: ModelInitialLearningSchema.optional(),
})).superRefine((value, context) => {
  if (value.learning && value.expectedRevision !== 0) context.addIssue({ code: "custom", path: ["learning"], message: "Use learning settings to edit an existing Model's policy." });
});

export type ModelProjectSaveRequest = z.infer<typeof ModelProjectSaveRequestSchema>;

/** A read-only configuration check; it does not establish training or grader quality. */
export const ModelProjectConfigurationCheckSchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.modelProjectConfigurationCheck.v1"),
  configurationHash: HashSchema,
  projectId: IdSchema,
  expectedRevision: z.number().int().nonnegative(),
  checkedAt: TimestampSchema,
  canSave: z.boolean(),
  deferred: z.array(z.enum(["base_model", "taskset"])).max(2),
  findings: z.array(z.object({
    code: IdSchema,
    severity: z.enum(["error", "warning"]),
    message: z.string().min(1).max(5000),
    field: z.string().min(1).max(500).nullable(),
  }).strict()).max(100),
}));

export type ModelProjectConfigurationCheck = z.infer<typeof ModelProjectConfigurationCheckSchema>;

export const ModelProjectBaseModelCandidateSchema = deferredStrictObject(() => ({
  id: IdSchema, name: z.string().min(1).max(500), available: z.boolean(), preference: ModelProjectBaseModelSchema,
}));

export async function modelProjectConfigurationHash(request: ModelProjectSaveRequest): Promise<string> {
  const parsed = parseModelProjectSaveRequest(request);
  return canonicalSha256({ project: parsed.project, expectedRevision: parsed.expectedRevision, ...(parsed.learning ? { learning: parsed.learning } : {}) });
}

export function parseModelProjectSaveRequest(value: unknown): ModelProjectSaveRequest {
  try {
    assertBoundedTaskJson(value, MODEL_PROJECT_SYNC_MAX_BYTES);
  } catch {
    throw new OpenPondModelProjectApiError(400, {
      schemaVersion: "openpond.modelProjectApiError.v2", code: "model_configuration_json_invalid",
      message: "Model configuration must be bounded JSON data.", retryable: false, requestId: null, details: {},
    });
  }
  return ModelProjectSaveRequestSchema.parse(value);
}

/** Stable across transport retries; excludes server-owned revision/timestamps. */
export async function createModelProjectSaveRequest(
  project: z.input<typeof ModelProjectEditableSchema>,
  expectedRevision: number,
  learning?: ModelInitialLearning,
): Promise<ModelProjectSaveRequest> {
  assertBoundedTaskJson(project, MODEL_PROJECT_SYNC_MAX_BYTES);
  const editable = ModelProjectEditableSchema.parse(project);
  assertCanonicalPayloadSize(editable, MODEL_PROJECT_SYNC_MAX_BYTES, "Model configuration");
  const initialLearning = learning ? ModelInitialLearningSchema.parse(learning) : undefined;
  const hash = await canonicalSha256({ project: editable, expectedRevision, ...(initialLearning ? { learning: initialLearning } : {}) });
  return parseModelProjectSaveRequest({
    schemaVersion: "openpond.modelProjectSave.v1",
    operationId: `model-save:${hash}`,
    expectedRevision,
    project: editable,
    ...(initialLearning ? { learning: initialLearning } : {}),
  });
}

export const HostedModelProjectSyncSchema = deferredStrictObject(() => ({
    schemaVersion: z.literal("openpond.hostedModelProjectSync.v2"),
    portableProjectId: IdSchema,
    name: z.string().trim().min(1).max(200),
    objective: z.string().trim().max(5_000).nullable(),
    defaultBaseModel: ModelProjectBaseModelSchema.nullable(),
    defaultDestinationId: IdSchema.nullable(),
    trainingSetup: HostedModelProjectTrainingSetupSchema,
    sourceRevision: z.number().int().positive(),
    sourceUpdatedAt: TimestampSchema,
    expectedEtag: HashSchema.nullable().default(null),
  }));

export const HostedModelProjectSummarySchema = deferredStrictObject(() => ({
    id: IdSchema,
    teamId: IdSchema,
    portableProjectId: IdSchema,
    name: z.string().trim().min(1).max(200),
    objective: z.string().trim().max(5_000).nullable(),
    defaultBaseModel: ModelProjectBaseModelSchema.nullable(),
    defaultDestinationId: IdSchema.nullable(),
    trainingSetup: HostedModelProjectTrainingSetupSchema,
    sourceRevision: z.number().int().positive(),
    sourceUpdatedAt: TimestampSchema,
    revision: z.number().int().positive(),
    etag: HashSchema,
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  }));

export const HOSTED_MODEL_SERVING_STATUS_PATH = "/v1/model-projects/serving/status";
export const HostedModelServingStatusSchema = deferredStrictObject(() => ({
  teamId: IdSchema,
  managingModelProjectIds: z.array(IdSchema),
}));

export const ModelProjectResourceSummarySchema = deferredStrictObject(() => ({
    kind: z.enum([
      "taskset_release",
      "harness_release",
      "dataset_release",
      "evidence_set",
      "model_version",
      "reward_model_version",
      "evaluation_receipt",
    ]),
    ref: ModelProjectImmutableRefSchema,
    role: z.string().trim().min(1).max(200).nullable().default(null),
    updatedAt: TimestampSchema,
  }));

export const HostedModelProjectDetailSchema = deferredStrictObject(() => ({
    project: HostedModelProjectSummarySchema,
    resources: z.array(ModelProjectResourceSummarySchema).max(10_000),
    jobCount: z.number().int().nonnegative(),
    latestJobIds: z.array(IdSchema).max(100),
  }));

export const ModelProjectApiErrorSchema = deferredStrictObject(() => ({
    schemaVersion: z.literal("openpond.modelProjectApiError.v2"),
    code: z.string().trim().min(1).max(200),
    message: z.string().trim().min(1).max(5_000),
    retryable: z.boolean().default(false),
    requestId: z.string().trim().min(1).max(500).nullable().default(null),
    details: z.record(z.string(), z.unknown()).default({}),
  }));

export class OpenPondModelProjectApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly requestId: string | null;
  readonly details: Record<string, unknown>;

  constructor(status: number, error: z.infer<typeof ModelProjectApiErrorSchema>) {
    super(error.message);
    this.name = "OpenPondModelProjectApiError";
    this.status = status;
    this.code = error.code;
    this.retryable = error.retryable;
    this.requestId = error.requestId;
    this.details = error.details;
  }
}

export type ModelProject = z.infer<typeof ModelProjectSchema>;
export type ModelProjectTrainingSetup = z.infer<
  typeof ModelProjectTrainingSetupSchema
>;
export type HostedModelProjectSync = z.infer<
  typeof HostedModelProjectSyncSchema
>;
export type HostedModelProjectSummary = z.infer<
  typeof HostedModelProjectSummarySchema
>;
export type HostedModelProjectDetail = z.infer<
  typeof HostedModelProjectDetailSchema
>;

type ModelProjectsFetch = typeof fetch;

function headersRecord(headers: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

export function createModelProjectsClient(input: {
  baseUrl?: string;
  fetch?: ModelProjectsFetch;
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
}) {
  const fetchImpl = input.fetch ?? fetch;
  const baseUrl = (input.baseUrl ?? DEFAULT_API_BASE_URL).replace(/\/$/, "");

  async function request(pathname: string, init?: RequestInit): Promise<unknown> {
    const configuredHeaders =
      typeof input.headers === "function"
        ? await input.headers()
        : (input.headers ?? {});
    const response = await fetchImpl(`${baseUrl}${pathname}`, {
      ...init,
      headers: {
        accept: OPENPOND_MODEL_PROJECT_MEDIA_TYPE,
        ...(init?.body
          ? { "content-type": OPENPOND_MODEL_PROJECT_MEDIA_TYPE }
          : {}),
        ...headersRecord(configuredHeaders),
        ...headersRecord(init?.headers),
      },
    });
    const body = await readBoundedJsonResponse(
      response,
      MODEL_PROJECT_API_RESPONSE_MAX_BYTES,
      "Model Project API response",
    );
    if (!response.ok) {
      const parsed = ModelProjectApiErrorSchema.safeParse(body);
      if (parsed.success) {
        throw new OpenPondModelProjectApiError(response.status, parsed.data);
      }
      throw new OpenPondProtocolError(
        "invalid_error_response",
        `Model Project request failed with HTTP ${response.status} and an invalid error envelope.`,
      );
    }
    return body;
  }

  return {
    ...createModelNativeRunClient(request),
    ...createModelRegisteredAdaptersClient(request),
    async configurationCandidates() {
      return z.object({ candidates: z.array(ModelProjectBaseModelCandidateSchema).max(1000) }).strict().parse(
        await request("/v1/model-projects/configuration/candidates", { headers: { accept: "application/json" } }),
      ).candidates;
    },
    async checkConfiguration(value: ModelProjectSaveRequest) {
      const parsed = parseModelProjectSaveRequest(value);
      return ModelProjectConfigurationCheckSchema.parse(await request("/v1/model-projects/configuration/check", {
        method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(parsed),
      }));
    },
    async saveConfiguration(value: ModelProjectSaveRequest) {
      const parsed = parseModelProjectSaveRequest(value);
      return HostedModelProjectSummarySchema.parse(await request("/v1/model-projects/configuration/save", {
        method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(parsed),
      }));
    },
    async upsert(project: HostedModelProjectSync) {
      assertCanonicalPayloadSize(
        project,
        MODEL_PROJECT_SYNC_MAX_BYTES,
        "Model Project sync",
      );
      const parsed = HostedModelProjectSyncSchema.parse(project);
      const body = await request(
        `/v1/model-projects/${encodeURIComponent(parsed.portableProjectId)}`,
        { method: "PUT", body: JSON.stringify(parsed) },
      );
      return HostedModelProjectSummarySchema.parse(
        unwrapObject(body, "project"),
      );
    },
    async list() {
      const body = await request("/v1/model-projects");
      return z
        .array(HostedModelProjectSummarySchema)
        .parse(unwrapObject(body, "projects"));
    },
    async servingStatus() {
      return HostedModelServingStatusSchema.parse(await request(HOSTED_MODEL_SERVING_STATUS_PATH));
    },
    async get(projectId: string) {
      const body = await request(
        `/v1/model-projects/${encodeURIComponent(IdSchema.parse(projectId))}`,
      );
      return HostedModelProjectDetailSchema.parse(body);
    },
  };
}

function unwrapObject(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return key in value ? (value as Record<string, unknown>)[key] : value;
}
