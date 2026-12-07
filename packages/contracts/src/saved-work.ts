import { z } from "zod";
import { OpenPondProfileRefSchema } from "./profile-ref.js";
import { ProjectMembershipOriginSchema } from "./project-memberships.js";

export const SavedWorkWeekdaySchema = z.enum([
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
]);

export const SavedWorkRecurrenceSchema = z
  .object({
    version: z.literal(1),
    kind: z.enum(["once", "daily", "weekdays", "weekly", "monthly"]),
    timeZone: z.string().trim().min(1).max(100),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    localTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    weekdays: z.array(SavedWorkWeekdaySchema).min(1).max(7).optional(),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
    end: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("never") }),
      z.object({
        kind: z.literal("on_date"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
      z.object({
        kind: z.literal("after_occurrences"),
        occurrences: z.number().int().min(1).max(100_000),
      }),
    ]),
  })
  .superRefine((value, context) => {
    if (value.kind === "weekly" && !value.weekdays?.length) {
      context.addIssue({
        code: "custom",
        message: "Weekly recurrence requires at least one weekday.",
        path: ["weekdays"],
      });
    }
    if (value.kind === "monthly" && value.dayOfMonth === undefined) {
      context.addIssue({
        code: "custom",
        message: "Monthly recurrence requires a day of month.",
        path: ["dayOfMonth"],
      });
    }
  });

export const HostedSavedWorkScheduleSchema = z.object({
  id: z.string(),
  expression: z.string().nullable(),
  timeZone: z.string(),
  recurrence: SavedWorkRecurrenceSchema.nullable(),
  configurationVersion: z.number().int(),
  enabled: z.boolean(),
  nextRunAt: z.string().nullable(),
  lastTriggeredAt: z.string().nullable(),
  delivery: z.record(z.string(), z.unknown()).default({}),
});

export const HostedSavedWorkDefinitionSchema = z.object({
  id: z.string(),
  definitionKey: z.string(),
  taskId: z.string().nullable().optional(),
  draftEditable: z.boolean().default(false),
  requiresDraftForSettings: z.boolean().optional(),
  runTarget: z.enum(["device", "cloud"]).optional(),
  canRunNow: z.boolean().optional(),
  version: z.number().int(),
  name: z.string(),
  prompt: z.string(),
  modelId: z.string(),
  schedules: z.array(HostedSavedWorkScheduleSchema),
});

export const HostedSavedWorkRunSchema = z.object({
  id: z.string(),
  definitionId: z.string(),
  taskId: z.string().nullable().optional(),
  scheduleId: z.string().nullable(),
  definitionName: z.string(),
  definitionVersion: z.number().int(),
  conversationId: z.string(),
  triggerKind: z.enum(["manual", "schedule", "webhook", "retry"]),
  status: z.string(),
  notificationStatus: z.string(),
  deliveryStatus: z.string(),
  deliveryError: z.string().nullable(),
  createdAt: z.string(),
});

export const HostedSavedWorkResponseSchema = z.object({
  definitions: z.array(HostedSavedWorkDefinitionSchema),
  runs: z.array(HostedSavedWorkRunSchema),
  asOf: z.string(),
  webBaseUrl: z.string().url().optional(),
});

export const DesktopHostedSavedWorkResponseSchema = HostedSavedWorkResponseSchema.extend({
  definitions: z.array(HostedSavedWorkDefinitionSchema.extend({ teamId: z.string().min(1), workspaceName: z.string().min(1) })),
  runs: z.array(HostedSavedWorkRunSchema.extend({ teamId: z.string().min(1) })),
});

export type DesktopHostedSavedWorkResponse = z.infer<typeof DesktopHostedSavedWorkResponseSchema>;

export const CreateHostedSavedWorkRequestSchema = z.object({
  clientRequestId: z.string().trim().min(1).max(191),
  sourceTurnId: z.string().trim().min(1).max(191).nullable().optional(),
  targetSessionId: z.string().trim().min(1).max(191).nullable().optional(),
  name: z.string().trim().min(1).max(180),
  prompt: z.string().trim().min(1).max(20_000),
  recurrence: SavedWorkRecurrenceSchema,
  modelId: z.string().trim().min(1).max(191).default("openpond-chat"),
});

export const UpdateHostedSavedWorkRequestSchema = z.union([
  z.object({ enabled: z.boolean() }),
  z.object({
    name: z.string().trim().min(1).max(180).optional(),
    prompt: z.string().trim().min(1).max(20_000).optional(),
    configurationVersion: z.number().int().positive().optional(),
    recurrence: SavedWorkRecurrenceSchema,
  }),
]);

export type SavedWorkWeekday = z.infer<typeof SavedWorkWeekdaySchema>;
export type SavedWorkRecurrence = z.infer<typeof SavedWorkRecurrenceSchema>;
export type HostedSavedWorkSchedule = z.infer<
  typeof HostedSavedWorkScheduleSchema
>;
export type HostedSavedWorkDefinition = z.infer<
  typeof HostedSavedWorkDefinitionSchema
>;
export type HostedSavedWorkRun = z.infer<typeof HostedSavedWorkRunSchema>;
export type HostedSavedWorkResponse = z.infer<
  typeof HostedSavedWorkResponseSchema
>;
export type CreateHostedSavedWorkRequest = z.infer<
  typeof CreateHostedSavedWorkRequestSchema
>;
export type UpdateHostedSavedWorkRequest = z.infer<
  typeof UpdateHostedSavedWorkRequestSchema
>;

export const AutomationDraftSourceSchema = z.object({
  name: z.string().trim().min(1).max(180),
  markdown: z.string().max(200_000).refine((value) => value.trim().length > 0),
  initialRecurrence: SavedWorkRecurrenceSchema.nullable().default(null),
  options: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const CreateAutomationDraftRequestSchema = z.object({
  clientRequestId: z.string().uuid(),
  source: AutomationDraftSourceSchema,
}).strict();

export const AutomationDraftRevisionSchema = z.object({
  baseRevision: z.number().int().min(0),
  activeVersion: z.number().int().positive().nullable(),
}).strict();

export const PublishAutomationDraftRequestSchema = AutomationDraftRevisionSchema.extend({
  webhookSecret: z.string().regex(/^[A-Za-z0-9_-]{40,150}$/).optional(),
});

export const SaveAutomationDraftRequestSchema = AutomationDraftRevisionSchema.extend({
  source: AutomationDraftSourceSchema,
});

export const AutomationDraftSchema = z.object({
  taskId: z.string(),
  revision: z.number().int().nonnegative(),
  source: AutomationDraftSourceSchema,
  activeVersion: z.number().int().positive().nullable(),
  hasUnpublishedChanges: z.boolean(),
  activeVersionChanged: z.boolean(),
});

export const AutomationDraftListSchema = z.object({ drafts: z.array(AutomationDraftSchema) });
export const AutomationDraftResponseSchema = z.object({ draft: AutomationDraftSchema });
export const PublishAutomationDraftResponseSchema = AutomationDraftResponseSchema.extend({
  definitionId: z.string(),
  scheduleId: z.string().nullable(),
  webhookSecretAccepted: z.boolean().default(false),
});

export type AutomationDraft = z.infer<typeof AutomationDraftSchema>;
export type AutomationDraftSource = z.infer<typeof AutomationDraftSourceSchema>;
export type AutomationDraftRevision = z.input<typeof AutomationDraftRevisionSchema>;
export type PublishAutomationDraftRequest = z.input<typeof PublishAutomationDraftRequestSchema>;
export type CreateAutomationDraftRequest = z.input<typeof CreateAutomationDraftRequestSchema>;
export type SaveAutomationDraftRequest = z.input<typeof SaveAutomationDraftRequestSchema>;

export const ChatWorkflowRunStatusSchema = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "skipped",
]);

const AutomationConnectionToolSchema = z.object({
  kind: z.literal("connected-app"),
  connection: z.string().min(1).max(191),
  provider: z.string().min(1).max(80),
  operation: z.string().min(1).max(191),
  args: z.record(z.string(), z.json()).default({}),
}).strict();

const AutomationMcpToolSchema = z.object({
  kind: z.literal("mcp"),
  connection: z.string().regex(/^[\w.-]{1,100}$/),
  operation: z.string().min(1).max(191),
  args: z.record(z.string(), z.json()).default({}),
}).strict();

const AutomationConditionSchema = z.object({
  path: z.array(z.string().min(1).max(80)).min(1).max(8),
  equals: z.union([z.string().max(512), z.boolean(), z.number()]),
}).strict();

export const AutomationMessageDeliverySchema = AutomationMcpToolSchema.omit({ kind: true, args: true }).extend({
  kind: z.literal("message"),
  via: z.enum(["email", "slack"]),
  destination: z.string().trim().min(1).max(254),
  subject: z.string().trim().max(180).regex(/^[^\r\n]*$/).optional(),
}).superRefine((delivery, context) => {
  const valid = delivery.via === "email" ? z.email().safeParse(delivery.destination).success : /^[CGD][A-Z0-9]{2,}$/.test(delivery.destination);
  if (!valid) context.addIssue({ code: "custom", path: ["destination"], message: delivery.via === "email" ? "Enter a recipient email address." : "Enter the exact Slack channel ID." });
});

export const AutomationExecutionPlanSchema = z.object({
  version: z.literal(1),
  workMode: z.literal("compose").optional(),
  check: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("file"), path: z.string().min(1).max(1_024), lines: z.number().int().min(1).max(100).default(10) }).strict(),
    AutomationConnectionToolSchema,
    AutomationMcpToolSchema,
  ]).optional(),
  condition: AutomationConditionSchema.optional(),
  delivery: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("report-file") }).strict(),
    AutomationConnectionToolSchema.extend({ resultField: z.string().min(1).max(80) }),
    AutomationMcpToolSchema.extend({ resultField: z.string().min(1).max(80) }),
    AutomationMessageDeliverySchema,
  ]).optional(),
}).strict().refine((plan) => !plan.condition || Boolean(plan.check), { message: "A condition requires a check." });

export type AutomationExecutionPlan = z.infer<typeof AutomationExecutionPlanSchema>;

export const LocalAutomationProposalSchema = z.object({
  name: z.string().trim().min(1).max(180),
  prompt: z.string().trim().min(1).max(20_000),
  repeat: z.enum(["daily", "weekdays", "weekly", "monthly", "once"]),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  check: z.enum(["none", "file", "mcp"]),
  file: z.string().trim().max(1024).optional(),
  condition: AutomationConditionSchema.optional(),
  delivery: z.enum(["none", "report-file", "email", "slack"]),
}).strict();

export const LocalAutomationPreviewRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(191),
  prompt: z.string().trim().min(1).max(20_000),
  check: AutomationExecutionPlanSchema.shape.check,
  condition: AutomationExecutionPlanSchema.shape.condition,
  fixture: z.json().optional(),
}).strict();

export type LocalAutomationProposal = z.infer<typeof LocalAutomationProposalSchema>;
export type LocalAutomationPreviewRequest = z.input<typeof LocalAutomationPreviewRequestSchema>;
export type LocalAutomationPreview = {
  outcome: "skipped" | "completed";
  sample: boolean;
  output?: string;
};

export type LocalAutomationMcpTool = {
  name: string;
  readOnly: boolean;
  messageKinds: Array<"email" | "slack">;
};

export const AutomationStepResultsSchema = z.object({
  check: z.object({ value: z.json(), matched: z.boolean() }).optional(),
  work: z.object({ output: z.string().max(65_536), conversationId: z.string(), turnId: z.string() }).optional(),
  delivery: z.object({
    status: z.enum(["sending", "sent", "unconfirmed"]),
    path: z.string().optional(),
    receipt: z.json().optional(),
  }).optional(),
}).strict();

export type AutomationStepResults = z.infer<typeof AutomationStepResultsSchema>;

export const ChatWorkflowSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  sessionTitle: z.string(),
  localProjectId: z.string().nullable().optional(),
  projectOrigin: ProjectMembershipOriginSchema.optional(),
  sourceTurnId: z.string().nullable(),
  name: z.string(),
  prompt: z.string(),
  profileRef: OpenPondProfileRefSchema.optional(),
  profileWorkflowId: z.string().optional(),
  profileMigrationError: z.string().nullable().optional(),
  executionConversation: z.record(z.string(), z.unknown()).optional(),
  executionPlan: AutomationExecutionPlanSchema.optional(),
  recurrence: SavedWorkRecurrenceSchema,
  enabled: z.boolean(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  lastRunStatus: ChatWorkflowRunStatusSchema.nullable(),
  lastRunId: z.string().nullable(),
  lastError: z.string().nullable(),
  scheduledRunCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ChatWorkflowRunSchema = z.object({
  definitionSnapshot: ChatWorkflowSchema.optional(),
  configurationSnapshot: z.record(z.string(), z.unknown()).optional(),
  stepResults: AutomationStepResultsSchema.optional(),
  id: z.string(),
  workflowId: z.string(),
  sessionId: z.string(),
  scheduledFor: z.string(),
  trigger: z.enum(["schedule", "manual"]),
  status: ChatWorkflowRunStatusSchema,
  turnId: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  updatedAt: z.string(),
});

export const CreateChatWorkflowRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(191),
  sourceTurnId: z.string().trim().min(1).max(191).nullable().optional(),
  name: z.string().trim().min(1).max(180),
  prompt: z.string().trim().min(1).max(20_000),
  recurrence: SavedWorkRecurrenceSchema,
  conversationMode: z.literal("new").optional(),
  clientRequestId: z.string().uuid().optional(),
  executionPlan: AutomationExecutionPlanSchema.optional(),
});

export const UpdateChatWorkflowRequestSchema = z.union([
  z.object({ enabled: z.boolean() }),
  z.object({
    name: z.string().trim().min(1).max(180),
    prompt: z.string().trim().min(1).max(20_000),
    recurrence: SavedWorkRecurrenceSchema,
    executionPlan: AutomationExecutionPlanSchema.optional(),
  }),
]);

export const ChatWorkflowsResponseSchema = z.object({
  workflows: z.array(ChatWorkflowSchema),
  runs: z.array(ChatWorkflowRunSchema),
  asOf: z.string(),
});

export type ChatWorkflowRunStatus = z.infer<
  typeof ChatWorkflowRunStatusSchema
>;
export type ChatWorkflow = z.infer<typeof ChatWorkflowSchema>;
export type ChatWorkflowRun = z.infer<typeof ChatWorkflowRunSchema>;
export type CreateChatWorkflowRequest = z.infer<
  typeof CreateChatWorkflowRequestSchema
>;
export type UpdateChatWorkflowRequest = z.infer<
  typeof UpdateChatWorkflowRequestSchema
>;
export type ChatWorkflowsResponse = z.infer<
  typeof ChatWorkflowsResponseSchema
>;
