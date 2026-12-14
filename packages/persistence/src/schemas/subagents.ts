import { deferredObject } from "@openpond/harness/common";
import { z } from "zod";
import { ChatModelRefSchema } from "./providers.js";

export const SUBAGENT_BUILT_IN_ROLE_IDS = [
  "coding",
  "research",
  "review",
  "test",
  "docs",
  "planner",
  "summarizer",
] as const;

export const SubagentBuiltInRoleIdSchema = z.enum(SUBAGENT_BUILT_IN_ROLE_IDS);

export type SubagentBuiltInRoleId = z.infer<typeof SubagentBuiltInRoleIdSchema>;

export const SubagentRoleIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z][a-z0-9_-]*$/);

export type SubagentRoleId = z.infer<typeof SubagentRoleIdSchema>;

export const SubagentIsolationModeSchema = z.enum(["none", "worktree", "copy_on_write"]);

export type SubagentIsolationMode = z.infer<typeof SubagentIsolationModeSchema>;

export const SubagentToolPolicySchema = z.enum(["read_only", "workspace_write", "full_tools"]);

export type SubagentToolPolicy = z.infer<typeof SubagentToolPolicySchema>;

export const SubagentPeerMessagesSchema = z.enum(["disabled", "parent_scoped"]);

export type SubagentPeerMessages = z.infer<typeof SubagentPeerMessagesSchema>;

export const SubagentDelegationModeSchema = z.enum(["manual", "balanced", "proactive"]);

export type SubagentDelegationMode = z.infer<typeof SubagentDelegationModeSchema>;

export const SubagentRunStatusSchema = z.enum([
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
  "needs_resume",
]);

export type SubagentRunStatus = z.infer<typeof SubagentRunStatusSchema>;

export const SUBAGENT_RUNTIME_EVENT_NAMES = [
  "subagent.started",
  "subagent.reported",
  "subagent.completed",
  "subagent.progress",
  "subagent.failed",
  "subagent.cancelled",
  "subagent.cleanup",
  "subagent.workspace_retained",
  "subagent.workspace_retention_expiring",
  "subagent.archived",
  "subagent.message",
] as const;

export const SubagentRuntimeEventNameSchema = z.enum(SUBAGENT_RUNTIME_EVENT_NAMES);

export type SubagentRuntimeEventName = z.infer<typeof SubagentRuntimeEventNameSchema>;

export type SubagentRolePreset = {
  id: SubagentBuiltInRoleId;
  label: string;
  description: string;
  defaultToolPolicy: SubagentToolPolicy;
};

export const SUBAGENT_ROLE_PRESETS: readonly SubagentRolePreset[] = [
  {
    id: "coding",
    label: "Coding",
    description: "Make scoped code changes and return patch, diff, and test evidence.",
    defaultToolPolicy: "full_tools",
  },
  {
    id: "research",
    label: "Research",
    description: "Inspect docs, code, web or repo context and return cited findings.",
    defaultToolPolicy: "full_tools",
  },
  {
    id: "review",
    label: "Review",
    description: "Inspect diffs or implementation plans and return ranked findings.",
    defaultToolPolicy: "full_tools",
  },
  {
    id: "test",
    label: "Test",
    description: "Run or design validation in isolation and return command evidence.",
    defaultToolPolicy: "full_tools",
  },
  {
    id: "docs",
    label: "Docs",
    description: "Update or draft project documentation in an isolated target.",
    defaultToolPolicy: "full_tools",
  },
  {
    id: "planner",
    label: "Planner",
    description: "Decompose a goal into child assignments and context packs.",
    defaultToolPolicy: "full_tools",
  },
  {
    id: "summarizer",
    label: "Summarizer",
    description: "Compact transcripts, child results, and goal state for parent context.",
    defaultToolPolicy: "full_tools",
  },
];

export const SubagentRoleSettingsSchema = deferredObject(() => ({
  id: SubagentRoleIdSchema,
  enabled: z.boolean().default(true),
  modelRef: ChatModelRefSchema.nullable().default(null),
  isolationMode: SubagentIsolationModeSchema.default("none"),
  maxConcurrentRuns: z.number().int().min(1).max(16).default(1),
  toolPolicy: SubagentToolPolicySchema.default("read_only"),
  background: z.boolean().default(true),
  peerMessages: SubagentPeerMessagesSchema.default("parent_scoped"),
}));

export type SubagentRoleSettings = z.infer<typeof SubagentRoleSettingsSchema>;

export const SubagentPreferencesSchema = deferredObject(() => ({
  enabled: z.boolean().default(true),
  workspaceDefaultsVersion: z.literal(1).default(1),
  toolDefaultsVersion: z.literal(1).default(1),
  delegationMode: SubagentDelegationModeSchema.default("manual"),
  defaultModelRef: ChatModelRefSchema.nullable().default(null),
  roles: z
    .array(SubagentRoleSettingsSchema)
    .max(64)
    .default(() => defaultSubagentRoleSettings()),
  maxConcurrentRuns: z.number().int().min(1).max(32).default(4),
  maxConcurrentRunsPerProvider: z.number().int().min(1).max(32).nullable().default(2),
  maxConcurrentRunsPerWorkspaceTarget: z.number().int().min(1).max(32).nullable().default(1),
})).transform((preferences) => ({
  ...preferences,
  roles: normalizeSubagentRoleSettings(preferences.roles),
}));

export type SubagentPreferences = z.infer<typeof SubagentPreferencesSchema>;

export const SubagentRefSchema = deferredObject(() => ({
  kind: z.enum(["session", "turn", "file", "diff", "artifact"]),
  id: z.string().trim().min(1).max(500),
  label: z.string().trim().min(1).max(500),
}));

export type SubagentRef = z.infer<typeof SubagentRefSchema>;

export const SubagentEvidenceRetentionPolicySchema = deferredObject(() => ({
  kind: z.enum(["retain_with_parent"]).default("retain_with_parent"),
  messageRetentionDays: z.number().int().min(1).max(3650).nullable().default(null),
  artifactRetentionDays: z.number().int().min(1).max(3650).nullable().default(null),
  cleanupAfterExpiry: z.boolean().default(false),
})).default(() => ({
  kind: "retain_with_parent" as const,
  messageRetentionDays: null,
  artifactRetentionDays: null,
  cleanupAfterExpiry: false,
}));

export type SubagentEvidenceRetentionPolicy = z.infer<typeof SubagentEvidenceRetentionPolicySchema>;

export const SubagentProgressPhaseSchema = z.enum(["orient", "edit", "validate", "report"]);

export type SubagentProgressPhase = z.infer<typeof SubagentProgressPhaseSchema>;

export const SubagentValidationAttemptSchema = deferredObject(() => ({
  command: z.string().trim().min(1).max(2000),
  status: z.enum(["passed", "failed", "unknown"]).default("unknown"),
  exitCode: z.number().int().nullable().default(null),
  outputSummary: z.string().trim().max(5000).nullable().default(null),
  startedAt: z.string().nullable().default(null),
  completedAt: z.string().nullable().default(null),
}));

export type SubagentValidationAttempt = z.infer<typeof SubagentValidationAttemptSchema>;

export const SubagentProgressSchema = deferredObject(() => ({
  phase: SubagentProgressPhaseSchema.default("orient"),
  inspectedFiles: z.array(z.string().trim().min(1).max(1000)).max(500).default([]),
  inspectedResources: z.array(z.string().trim().min(1).max(1000)).max(500).default([]),
  repeatedSearches: z.array(z.string().trim().min(1).max(1000)).max(200).default([]),
  repeatedReads: z.array(z.string().trim().min(1).max(1000)).max(200).default([]),
  repeatedCommands: z.array(z.string().trim().min(1).max(1000)).max(200).default([]),
  changedFiles: z.array(z.string().trim().min(1).max(1000)).max(500).default([]),
  patchRefs: z.array(SubagentRefSchema).max(100).default([]),
  validationAttempts: z.array(SubagentValidationAttemptSchema).max(100).default([]),
  latestMeaningfulActivity: z.string().trim().max(5000).nullable().default(null),
  currentBlocker: z.string().trim().max(5000).nullable().default(null),
  updatedAt: z.string().nullable().default(null),
})).default(() => ({
  phase: "orient" as const,
  inspectedFiles: [],
  inspectedResources: [],
  repeatedSearches: [],
  repeatedReads: [],
  repeatedCommands: [],
  changedFiles: [],
  patchRefs: [],
  validationAttempts: [],
  latestMeaningfulActivity: null,
  currentBlocker: null,
  updatedAt: null,
}));

export type SubagentProgress = z.infer<typeof SubagentProgressSchema>;

export const SubagentReportSchema = deferredObject(() => ({
  summary: z.string().trim().max(20_000).default(""),
  findings: z.array(z.string().trim().min(1).max(5000)).max(200).default([]),
  artifacts: z.array(SubagentRefSchema).max(200).default([]),
  patchRef: SubagentRefSchema.nullable().default(null),
  diffRef: SubagentRefSchema.nullable().default(null),
  testsRun: z.array(z.string().trim().min(1).max(2000)).max(100).default([]),
  blockers: z.array(z.string().trim().min(1).max(5000)).max(100).default([]),
  confidence: z.enum(["low", "medium", "high"]).nullable().default(null),
  followUpNeeded: z.boolean().default(false),
}));

export type SubagentReport = z.infer<typeof SubagentReportSchema>;

export const SubagentRunSchema = deferredObject(() => ({
  id: z.string().trim().min(1).max(200),
  parentSessionId: z.string().trim().min(1).max(200),
  parentTurnId: z.string().trim().min(1).max(200).nullable().default(null),
  childSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  roleId: SubagentRoleIdSchema,
  objective: z.string().trim().min(1).max(50_000),
  modelRef: ChatModelRefSchema.nullable().default(null),
  isolationMode: SubagentIsolationModeSchema.default("none"),
  toolPolicy: SubagentToolPolicySchema.default("read_only"),
  background: z.boolean().default(true),
  peerMessages: SubagentPeerMessagesSchema.default("parent_scoped"),
  status: SubagentRunStatusSchema.default("queued"),
  progress: SubagentProgressSchema,
  evidenceRetention: SubagentEvidenceRetentionPolicySchema,
  createdAt: z.string(),
  startedAt: z.string().nullable().default(null),
  completedAt: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  report: SubagentReportSchema.nullable().default(null),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
}));

export type SubagentRun = z.infer<typeof SubagentRunSchema>;

export const SubagentLifecycleActionSchema = z.enum(["cleanup", "archive", "cleanup_and_archive"]);

export type SubagentLifecycleAction = z.infer<typeof SubagentLifecycleActionSchema>;

export const SubagentLifecycleActionRequestSchema = deferredObject(() => ({
  action: SubagentLifecycleActionSchema,
  reason: z.string().trim().min(1).max(2000).nullable().default(null),
}));

export type SubagentLifecycleActionRequest = z.infer<typeof SubagentLifecycleActionRequestSchema>;

export const SubagentLifecycleActionResponseSchema = deferredObject(() => ({
  action: SubagentLifecycleActionSchema,
  run: SubagentRunSchema,
  workspaceCleanup: z.record(z.string(), z.unknown()).nullable().default(null),
  sessionArchive: z.record(z.string(), z.unknown()).nullable().default(null),
  nextStep: z.string(),
}));

export type SubagentLifecycleActionResponse = z.infer<typeof SubagentLifecycleActionResponseSchema>;

export const SubagentMessageKindSchema = z.enum([
  "question",
  "answer",
  "handoff",
  "artifact",
  "status",
  "blocker",
]);

export type SubagentMessageKind = z.infer<typeof SubagentMessageKindSchema>;

export const SubagentMessagePrioritySchema = z.enum(["normal", "interrupt"]);

export type SubagentMessagePriority = z.infer<typeof SubagentMessagePrioritySchema>;

export const SubagentMessageDeliverySchema = deferredObject(() => ({
  inputIds: z.array(z.string()).default([]),
  status: z.enum(["pending", "delivered", "undelivered"]).default("pending"),
  deliveredRunIds: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  acknowledgedRunIds: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  deliveredParentSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  acknowledgedParentSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  wakeRequestedParentSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  wakeQueuedParentSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  wakeDeferredParentSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  wakeParentReason: z.string().trim().min(1).max(1000).nullable().default(null),
  wakeRequestedRunIds: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  wakeInterruptedRunIds: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  wakeDeferredRunIds: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  reason: z.string().trim().min(1).max(1000).nullable().default(null),
}));

export type SubagentMessageDelivery = z.infer<typeof SubagentMessageDeliverySchema>;

export const SubagentMessageSchema = deferredObject(() => ({
  id: z.string().trim().min(1).max(200),
  fromRunId: z.string().trim().min(1).max(200),
  toRunId: z.string().trim().min(1).max(200).nullable().default(null),
  toRole: SubagentRoleIdSchema.nullable().default(null),
  kind: SubagentMessageKindSchema,
  priority: SubagentMessagePrioritySchema.optional(),
  body: z.string().trim().min(1).max(50_000),
  refs: z.array(SubagentRefSchema).max(100).default([]),
  delivery: SubagentMessageDeliverySchema.optional(),
  createdAt: z.string(),
}));

export type SubagentMessage = z.infer<typeof SubagentMessageSchema>;

export function defaultSubagentRoleSettings(): SubagentRoleSettings[] {
  return SUBAGENT_ROLE_PRESETS.map((preset) =>
    SubagentRoleSettingsSchema.parse({
      id: preset.id,
      toolPolicy: preset.defaultToolPolicy,
    }),
  );
}

export function defaultSubagentPreferences(): SubagentPreferences {
  return SubagentPreferencesSchema.parse({});
}

export function normalizeSubagentRoleSettings(
  roles: readonly SubagentRoleSettings[] | null | undefined,
): SubagentRoleSettings[] {
  const builtIns = defaultSubagentRoleSettings();
  const roleById = new Map<string, SubagentRoleSettings>(builtIns.map((role) => [role.id, role]));
  const customRoles: SubagentRoleSettings[] = [];
  for (const role of roles ?? []) {
    const normalized = SubagentRoleSettingsSchema.parse(role);
    if (roleById.has(normalized.id)) {
      roleById.set(normalized.id, normalized);
    } else {
      customRoles.push(normalized);
    }
  }
  return [...builtIns.map((role) => roleById.get(role.id) ?? role), ...customRoles];
}

export function subagentRoleSettingsById(
  preferences: SubagentPreferences | null | undefined,
  roleId: string,
): SubagentRoleSettings | null {
  const normalized = SubagentPreferencesSchema.parse(preferences ?? {});
  return normalized.roles.find((role) => role.id === roleId) ?? null;
}

export function mergeSubagentRoleSettings(
  current: readonly SubagentRoleSettings[],
  nextRole: SubagentRoleSettings,
): SubagentRoleSettings[] {
  const normalizedRole = SubagentRoleSettingsSchema.parse(nextRole);
  let replaced = false;
  const roles = current.map((role) => {
    if (role.id !== normalizedRole.id) return SubagentRoleSettingsSchema.parse(role);
    replaced = true;
    return normalizedRole;
  });
  return replaced ? roles : [...roles, normalizedRole];
}
