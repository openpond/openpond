import { deferredObject, deferredStrictObject } from "./deferred-object.js";
import { z } from "zod";
import { WorkspaceKindSchema } from "./settings.js";

export const ModelUsageRouteSchema = z.enum([
  "openpond_hosted",
  "local_byok",
  "codex_app_server",
  "unknown",
]);

export const ModelUsageSourceSchema = z.enum([
  "provider_usage",
  "codex_context_usage",
  "missing",
]);

export const ModelUsageCacheTelemetrySourceSchema = z.enum([
  "provider_usage_body",
  "provider_response_headers",
]);

export const ModelUsageRequestKindSchema = z.enum([
  "chat_turn",
  "tool_loop",
  "slash_command",
  "create_improve_planner",
  "harness_refiner",
  "context_compaction",
  "subagent",
  "codex_context",
  "other",
]);

// These groups intentionally describe the request's execution role, rather
// than its provider or model. That lets cache telemetry distinguish the
// stable foreground prefix from tool-loop and compaction traffic.
export const UsageCacheCohortSchema = z.enum([
  "foreground",
  "tool_loop",
  "compaction",
  "subagent",
  "refiner",
  "other",
]);

export const ModelUsageVisibilitySchema = z.enum([
  "user_facing",
  "background",
  "system",
]);

export const ModelUsageStatusSchema = z.enum([
  "started",
  "completed",
  "failed",
  "interrupted",
]);

export const UsageCommandSourceSchema = z.enum([
  "composer_selection",
  "prompt_parse",
  "server_parser",
  "model_tool",
  "api",
]);

export const UsageSurfaceSchema = z.enum([
  "chat",
  "settings",
  "goal",
  "create_improve",
  "compaction",
  "system",
]);

export const UsageWorkflowKindSchema = z.enum([
  "direct_chat",
  "tool_loop",
  "slash_command",
  "planner",
  "summary",
  "scan",
  "subagent",
  "other",
]);

export const ModelUsageAttributionSchema = deferredObject(() => ({
  surface: UsageSurfaceSchema,
  workflowKind: UsageWorkflowKindSchema,
  sessionId: z.string().trim().min(1).nullable().default(null),
  turnId: z.string().trim().min(1).nullable().default(null),
  goalId: z.string().trim().min(1).nullable().default(null),
  subagentRunId: z.string().trim().min(1).nullable().default(null),
  subagentRoleId: z.string().trim().min(1).nullable().default(null),
  createImproveRunId: z.string().trim().min(1).nullable().default(null),
  commandName: z.string().trim().min(1).max(160).nullable().default(null),
  commandSource: UsageCommandSourceSchema.nullable().default(null),
  appId: z.string().trim().min(1).nullable().default(null),
  workspaceKind: WorkspaceKindSchema.nullable().default(null),
  workspaceId: z.string().trim().min(1).nullable().default(null),
  localProjectId: z.string().trim().min(1).nullable().default(null),
  cloudProjectId: z.string().trim().min(1).nullable().default(null),
  sourceEventSequence: z.number().int().nonnegative().nullable().default(null),
}));

export const UsageRequestAttributionSchema = deferredStrictObject(() => ({
  surface: UsageSurfaceSchema.optional(),
  workflowKind: UsageWorkflowKindSchema.optional(),
  goalId: z.string().trim().min(1).nullable().optional(),
  subagentRunId: z.string().trim().min(1).nullable().optional(),
  subagentRoleId: z.string().trim().min(1).nullable().optional(),
  createImproveRunId: z.string().trim().min(1).nullable().optional(),
  commandName: z.string().trim().min(1).max(160).nullable().optional(),
  commandSource: UsageCommandSourceSchema.nullable().optional(),
}));

// Usage records preserve the actual provider lineage. Hosted and compatible
// routes can therefore report infrastructure providers that are intentionally
// not exposed as selectable chat providers in the client.
export const UsageProviderSchema = z.string().trim().min(1).max(160);

export const ModelUsageRecordSchema = deferredObject(() => ({
  id: z.string().trim().min(1),
  requestId: z.string().trim().min(1),
  requestOrdinal: z.number().int().nonnegative(),
  sessionId: z.string().trim().min(1).nullable(),
  turnId: z.string().trim().min(1).nullable(),
  provider: UsageProviderSchema,
  model: z.string().trim().min(1),
  route: ModelUsageRouteSchema,
  source: ModelUsageSourceSchema,
  requestKind: ModelUsageRequestKindSchema,
  visibility: ModelUsageVisibilitySchema,
  status: ModelUsageStatusSchema,
  startedAt: z.string().trim().min(1),
  completedAt: z.string().trim().min(1).nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  firstTokenMs: z.number().int().nonnegative().nullable(),
  promptTokens: z.number().int().nonnegative().nullable(),
  cachedPromptTokens: z.number().int().nonnegative().nullable(),
  uncachedPromptTokens: z.number().int().nonnegative().nullable(),
  cacheWritePromptTokens: z.number().int().nonnegative().nullable(),
  cacheTelemetrySource: ModelUsageCacheTelemetrySourceSchema.nullable(),
  completionTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  errorType: z.string().trim().min(1).max(160).nullable(),
  errorMessage: z.string().trim().min(1).max(2000).nullable(),
  attribution: ModelUsageAttributionSchema,
}));

export const UsageRangeSchema = deferredObject(() => ({
  from: z.string().trim().min(1),
  to: z.string().trim().min(1),
  bucket: z.enum(["day", "all_time"]),
}));

export const UsageVisibilityFilterSchema = z.union([
  z.literal("all"),
  ModelUsageVisibilitySchema,
]);

export const UsageStatusFilterSchema = z.enum([
  "all",
  "started",
  "completed",
  "failed",
  "interrupted",
  "missing",
]);

export const UsageSummaryQuerySchema = deferredObject(() => ({
  range: z.enum(["7d", "30d", "90d", "all"]).default("30d"),
  visibility: UsageVisibilityFilterSchema.default("all"),
  status: UsageStatusFilterSchema.default("all"),
  provider: UsageProviderSchema.optional(),
  model: z.string().trim().min(1).optional(),
}));

export const UsageRecordsQuerySchema = UsageSummaryQuerySchema.extend({
  sessionId: z.string().trim().min(1).optional(),
  turnId: z.string().trim().min(1).optional(),
  limit: z.number().int().positive().max(500).default(100),
});

export const UsageTurnCacheQuerySchema = deferredObject(() => ({
  sessionId: z.string().trim().min(1),
}));

const UsageBreakdownBaseSchema = deferredObject(() => ({
  requests: z.number().int().nonnegative(),
  promptTokens: z.number().int().nonnegative().nullable(),
  cacheTelemetryRequests: z.number().int().nonnegative(),
  cacheHitRequests: z.number().int().nonnegative(),
  cachedPromptTokens: z.number().int().nonnegative().nullable(),
  uncachedPromptTokens: z.number().int().nonnegative().nullable(),
  cacheWritePromptTokens: z.number().int().nonnegative().nullable(),
  cacheHitRate: z.number().min(0).max(1).nullable(),
  cacheRequestHitRate: z.number().min(0).max(1).nullable(),
  cacheTelemetryCoverage: z.number().min(0).max(1),
  completionTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  averageLatencyMs: z.number().nonnegative().nullable(),
  p95LatencyMs: z.number().nonnegative().nullable(),
  averageFirstTokenMs: z.number().nonnegative().nullable(),
  p95FirstTokenMs: z.number().nonnegative().nullable(),
  failures: z.number().int().nonnegative(),
  failureRate: z.number().nonnegative(),
  firstSeenAt: z.string().trim().min(1),
  lastSeenAt: z.string().trim().min(1),
}));

export const UsageModelBreakdownSchema = UsageBreakdownBaseSchema.extend({
  provider: UsageProviderSchema,
  model: z.string().trim().min(1),
  route: ModelUsageRouteSchema,
});

export const UsageThreadBreakdownSchema = UsageBreakdownBaseSchema.extend({
  sessionId: z.string().trim().min(1),
  title: z.string().trim().min(1).nullable(),
  workspaceKind: WorkspaceKindSchema.nullable(),
  workspaceId: z.string().trim().min(1).nullable(),
});

export const UsageCommandBreakdownSchema = UsageBreakdownBaseSchema.extend({
  commandName: z.string().trim().min(1),
  commandSource: UsageCommandSourceSchema.nullable(),
});

export const UsageRouteBreakdownSchema = UsageBreakdownBaseSchema.extend({
  route: ModelUsageRouteSchema,
});

export const UsageStatusBreakdownSchema = UsageBreakdownBaseSchema.extend({
  status: ModelUsageStatusSchema,
});

export const UsageSourceBreakdownSchema = UsageBreakdownBaseSchema.extend({
  source: ModelUsageSourceSchema,
});

export const UsageCacheCohortBreakdownSchema = UsageBreakdownBaseSchema.extend({
  cohort: UsageCacheCohortSchema,
});

export const UsageDailyBucketSchema = deferredObject(() => ({
  date: z.string().trim().min(1),
  totalTokens: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  models: z.array(z.object({
    provider: UsageProviderSchema,
    model: z.string().trim().min(1),
    totalTokens: z.number().int().nonnegative(),
    requests: z.number().int().nonnegative(),
  })),
}));

export const UsageTotalsSchema = deferredObject(() => ({
  requests: z.number().int().nonnegative(),
  completedRequests: z.number().int().nonnegative(),
  failedRequests: z.number().int().nonnegative(),
  missingUsageRequests: z.number().int().nonnegative(),
  promptTokens: z.number().int().nonnegative().nullable(),
  cacheTelemetryRequests: z.number().int().nonnegative(),
  cacheHitRequests: z.number().int().nonnegative(),
  cachedPromptTokens: z.number().int().nonnegative().nullable(),
  uncachedPromptTokens: z.number().int().nonnegative().nullable(),
  cacheWritePromptTokens: z.number().int().nonnegative().nullable(),
  cacheHitRate: z.number().min(0).max(1).nullable(),
  cacheRequestHitRate: z.number().min(0).max(1).nullable(),
  cacheTelemetryCoverage: z.number().min(0).max(1),
  completionTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  averageLatencyMs: z.number().nonnegative().nullable(),
  p95LatencyMs: z.number().nonnegative().nullable(),
  averageFirstTokenMs: z.number().nonnegative().nullable(),
  p95FirstTokenMs: z.number().nonnegative().nullable(),
  failureRate: z.number().nonnegative(),
  activeModelCount: z.number().int().nonnegative(),
  peakDailyTokens: z.number().int().nonnegative(),
  longestRequestMs: z.number().int().nonnegative().nullable(),
  activeDays: z.number().int().nonnegative(),
  currentStreakDays: z.number().int().nonnegative(),
  longestStreakDays: z.number().int().nonnegative(),
}));

export const UsageSummaryResponseSchema = deferredObject(() => ({
  generatedAt: z.string().trim().min(1),
  range: UsageRangeSchema,
  filters: z.object({
    visibility: UsageVisibilityFilterSchema,
    status: UsageStatusFilterSchema,
    provider: UsageProviderSchema.nullable(),
    model: z.string().trim().min(1).nullable(),
  }),
  totals: UsageTotalsSchema,
  daily: z.array(UsageDailyBucketSchema),
  models: z.array(UsageModelBreakdownSchema),
  threads: z.array(UsageThreadBreakdownSchema),
  commands: z.array(UsageCommandBreakdownSchema),
  routes: z.array(UsageRouteBreakdownSchema),
  statuses: z.array(UsageStatusBreakdownSchema),
  sources: z.array(UsageSourceBreakdownSchema),
  cohorts: z.array(UsageCacheCohortBreakdownSchema),
}));

export const UsageRecordsResponseSchema = deferredObject(() => ({
  generatedAt: z.string().trim().min(1),
  range: UsageRangeSchema,
  filters: z.object({
    visibility: UsageVisibilityFilterSchema,
    status: UsageStatusFilterSchema,
    provider: UsageProviderSchema.nullable(),
    model: z.string().trim().min(1).nullable(),
    sessionId: z.string().trim().min(1).nullable(),
    turnId: z.string().trim().min(1).nullable(),
  }),
  limit: z.number().int().positive(),
  hasMore: z.boolean(),
  records: z.array(ModelUsageRecordSchema),
}));

export const UsageTurnCacheSummarySchema = deferredObject(() => ({
  turnId: z.string().trim().min(1),
  requests: z.number().int().nonnegative(),
  cacheTelemetryRequests: z.number().int().nonnegative(),
  cachedPromptTokens: z.number().int().nonnegative().nullable(),
  uncachedPromptTokens: z.number().int().nonnegative().nullable(),
  cacheWritePromptTokens: z.number().int().nonnegative().nullable(),
  cacheHitRate: z.number().min(0).max(1).nullable(),
  cacheTelemetryCoverage: z.number().min(0).max(1),
  providers: z.array(UsageProviderSchema),
}));

export const UsageTurnCacheResponseSchema = deferredObject(() => ({
  generatedAt: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  turns: z.array(UsageTurnCacheSummarySchema),
}));

export const UsageSignalTypeSchema = z.enum([
  "usage_spike",
  "model_usage_spike",
  "latency_regression",
  "failure_cluster",
  "missing_usage_frames",
]);

export const UsageSignalSchema = deferredObject(() => ({
  type: UsageSignalTypeSchema,
  title: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  severity: z.enum(["nit", "concern", "blocker"]),
  payload: z.record(z.string(), z.unknown()).default({}),
}));

export type ModelUsageRoute = z.infer<typeof ModelUsageRouteSchema>;
export type ModelUsageSource = z.infer<typeof ModelUsageSourceSchema>;
export type ModelUsageCacheTelemetrySource = z.infer<typeof ModelUsageCacheTelemetrySourceSchema>;
export type ModelUsageRequestKind = z.infer<typeof ModelUsageRequestKindSchema>;
export type UsageCacheCohort = z.infer<typeof UsageCacheCohortSchema>;
export type UsageTurnCacheSummary = z.infer<typeof UsageTurnCacheSummarySchema>;
export type UsageTurnCacheResponse = z.infer<typeof UsageTurnCacheResponseSchema>;
export type ModelUsageVisibility = z.infer<typeof ModelUsageVisibilitySchema>;
export type ModelUsageStatus = z.infer<typeof ModelUsageStatusSchema>;
export type UsageCommandSource = z.infer<typeof UsageCommandSourceSchema>;
export type UsageSurface = z.infer<typeof UsageSurfaceSchema>;
export type UsageWorkflowKind = z.infer<typeof UsageWorkflowKindSchema>;
export type ModelUsageAttribution = z.infer<typeof ModelUsageAttributionSchema>;
export type UsageRequestAttribution = z.infer<typeof UsageRequestAttributionSchema>;
export type UsageProvider = z.infer<typeof UsageProviderSchema>;
export type ModelUsageRecord = z.infer<typeof ModelUsageRecordSchema>;
export type UsageRange = z.infer<typeof UsageRangeSchema>;
export type UsageVisibilityFilter = z.infer<typeof UsageVisibilityFilterSchema>;
export type UsageStatusFilter = z.infer<typeof UsageStatusFilterSchema>;
export type UsageSummaryQuery = z.infer<typeof UsageSummaryQuerySchema>;
export type UsageRecordsQuery = z.infer<typeof UsageRecordsQuerySchema>;
export type UsageTurnCacheQuery = z.infer<typeof UsageTurnCacheQuerySchema>;
export type UsageModelBreakdown = z.infer<typeof UsageModelBreakdownSchema>;
export type UsageThreadBreakdown = z.infer<typeof UsageThreadBreakdownSchema>;
export type UsageCommandBreakdown = z.infer<typeof UsageCommandBreakdownSchema>;
export type UsageRouteBreakdown = z.infer<typeof UsageRouteBreakdownSchema>;
export type UsageStatusBreakdown = z.infer<typeof UsageStatusBreakdownSchema>;
export type UsageSourceBreakdown = z.infer<typeof UsageSourceBreakdownSchema>;
export type UsageCacheCohortBreakdown = z.infer<typeof UsageCacheCohortBreakdownSchema>;
export type UsageDailyBucket = z.infer<typeof UsageDailyBucketSchema>;
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;
export type UsageSummaryResponse = z.infer<typeof UsageSummaryResponseSchema>;
export type UsageRecordsResponse = z.infer<typeof UsageRecordsResponseSchema>;
export type UsageSignalType = z.infer<typeof UsageSignalTypeSchema>;
export type UsageSignal = z.infer<typeof UsageSignalSchema>;
