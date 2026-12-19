import { deferredObject, deferredStrictObject } from "./deferred-object.js";
import { ProjectMembershipOriginSchema } from "./project-memberships.js";
import { z } from "zod";
import { BenchmarkModelVersionSchema } from "./resource-setup.js";
import {
  CreateImproveRunActionSchema,
  CreateImproveRunSchema,
} from "./create-pipeline.js";
import {
  DEFAULT_CHAT_PROVIDER,
  OpenPondCommandAccessModeSchema,
  CodexReasoningEffortSchema,
  ChatProviderSchema,
  CodexPermissionModeSchema,
  ContextCompactionPreferencesSchema,
  PersonalizationTemplateIdSchema,
  SidebarSectionsCollapsedSchema,
  TrainingPreferencesSchema,
  WorkspaceEditorPreferencesSchema,
  WorkspaceKindSchema,
} from "./settings.js";
import { SessionSchema, SystemSessionKindSchema, type Session } from "./sessions.js";
import {
  SubagentDelegationModeSchema,
  SubagentPreferencesSchema,
  SubagentRoleIdSchema,
} from "./subagents.js";
import {
  ChatModelRefSchema,
  ProviderCredentialDeleteRequestSchema,
  ProviderCredentialWriteRequestSchema,
  ProviderModelsRefreshRequestSchema,
  ProviderModelsRequestSchema,
  ProviderSettingsUpdateSchema,
  ProviderValidationRequestSchema,
} from "./providers.js";
import { SidebarAppPreferenceSchema } from "./workspaces.js";
import { UsageRequestAttributionSchema } from "./usage.js";
import { OpenPondProfileRefSchema } from "./profile-ref.js";
import { OpenPondActionCatalogEntrySchema } from "./action-catalog.js";
import { ExperienceSchema } from "./experiences.js";

const ConnectedAppProviderFamilyIdSchema = z.enum([
  "slack",
  "microsoft_teams",
  "github",
  "google",
  "gmail",
  "drive",
  "turnkey",
  "x",
  "mcp",
]);

const ConnectedAppIdSchema = z.enum([
  "slack",
  "microsoft_teams",
  "github",
  "google",
  "gmail",
  "drive",
  "turnkey",
  "x",
  "mcp",
]);

const ConnectedAppSetupSurfaceSchema = z.enum([
  "native_bot",
  "oauth_connector",
  "wallet_connector",
  "remote_mcp",
  "mcp_endpoint",
]);

export const MentionedConnectedAppRefSchema = z
  .object({
    kind: z.literal("integration"),
    provider: ConnectedAppProviderFamilyIdSchema,
    teamId: z.string().trim().min(1).optional(),
    appIds: z.array(ConnectedAppIdSchema).min(1).max(4),
    setupSurfaces: z.array(ConnectedAppSetupSurfaceSchema).min(1).max(4),
    connectionIds: z.array(z.string().trim().min(1)).max(8).optional(),
    capabilities: z.array(z.string().trim().min(1)).max(64).optional(),
  })
  .strict();

export type MentionedConnectedAppRef = z.infer<
  typeof MentionedConnectedAppRefSchema
>;

export const CHAT_ATTACHMENT_LIMITS = {
  maxAttachments: 10,
  maxAttachmentBytes: 12 * 1024 * 1024,
  maxAttachmentBase64Chars: Math.ceil((12 * 1024 * 1024 * 4) / 3) + 16,
  maxTextChars: 200_000,
} as const;

export const ChatAttachmentKindSchema = z.enum(["image", "text", "file"]);

export const ChatAttachmentImagePreviewSchema = deferredObject(() => ({
  sessionId: z.string().trim().min(1).max(200),
  turnId: z.string().trim().min(1).max(200),
  attachmentId: z.string().trim().min(1).max(200),
  storageName: z.string().trim().min(1).max(240),
  contentType: z.string().trim().min(1).max(160),
}));

export const ChatAttachmentFilePreviewSchema = deferredObject(() => ({
  sessionId: z.string().trim().min(1).max(200),
  turnId: z.string().trim().min(1).max(200),
  attachmentId: z.string().trim().min(1).max(200),
  storageName: z.string().trim().min(1).max(1_024),
  contentType: z.string().trim().min(1).max(160),
}));

export const ChatAttachmentSchema = deferredObject(() => ({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(240),
  mediaType: z.string().trim().min(1).max(160),
  sizeBytes: z
    .number()
    .int()
    .nonnegative()
    .max(CHAT_ATTACHMENT_LIMITS.maxAttachmentBytes),
  kind: ChatAttachmentKindSchema,
  lineCount: z
    .number()
    .int()
    .nonnegative()
    .max(CHAT_ATTACHMENT_LIMITS.maxAttachmentBytes + 1)
    .optional(),
  relativePath: z.string().trim().min(1).max(1_024).optional(),
  text: z.string().max(CHAT_ATTACHMENT_LIMITS.maxTextChars).optional(),
  contentsBase64: z
    .string()
    .max(CHAT_ATTACHMENT_LIMITS.maxAttachmentBase64Chars)
    .optional(),
}));

export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

export const ChatAttachmentSummarySchema = ChatAttachmentSchema.omit({
  text: true,
  contentsBase64: true,
}).extend({
  imagePreview: ChatAttachmentImagePreviewSchema.optional(),
  filePreview: ChatAttachmentFilePreviewSchema.optional(),
});

export type ChatAttachmentSummary = z.infer<typeof ChatAttachmentSummarySchema>;

export const CreateSessionRequestSchema = deferredObject(() => ({
  experience: ExperienceSchema.optional(),
  provider: ChatProviderSchema.default(DEFAULT_CHAT_PROVIDER),
  modelRef: ChatModelRefSchema.optional(),
  openPondCommandAccessMode: OpenPondCommandAccessModeSchema.optional(),
  systemKind: SystemSessionKindSchema.nullable().optional(),
  hiddenFromDefaultSidebar: z.boolean().optional(),
  parentSessionId: z.string().trim().min(1).max(200).nullable().optional(),
  parentTurnId: z.string().trim().min(1).max(200).nullable().optional(),
  subagentRunId: z.string().trim().min(1).max(200).nullable().optional(),
  subagentRoleId: SubagentRoleIdSchema.nullable().optional(),
  subagentDelegationMode: SubagentDelegationModeSchema.nullable().optional(),
  appId: z.string().nullable().optional(),
  appName: z.string().nullable().optional(),
  workspaceKind: WorkspaceKindSchema.optional(),
  workspaceId: z.string().nullable().optional(),
  workspaceName: z.string().nullable().optional(),
  localProjectId: z.string().nullable().optional(),
  cloudProjectId: z.string().nullable().optional(),
  cloudTeamId: z.string().nullable().optional(),
  currentProfile: OpenPondProfileRefSchema.nullable().optional(),
  profileWorkflowBinding: SessionSchema.shape.profileWorkflowBinding,
  profileComponentBinding: SessionSchema.shape.profileComponentBinding,
  metadata: z.record(z.string(), z.unknown()).optional(),
  cwd: z.string().nullable().optional(),
  title: z.string().optional(),
  autoTitlePrompt: z.string().trim().min(1).max(20_000).optional(),
}));

export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const SessionResourceDraftKindSchema = z.enum(["model", "benchmark", "dataset", "grader"]);
export type SessionResourceDraftKind = z.infer<typeof SessionResourceDraftKindSchema>;

export const CreateSessionResourceDraftRequestSchema = deferredStrictObject(() => ({
  operationId: z.string().uuid(),
  kind: SessionResourceDraftKindSchema,
  provider: ChatProviderSchema,
  modelRef: ChatModelRefSchema.nullable(),
  profileId: z.string().trim().min(1).max(200),
  benchmarkVersion: BenchmarkModelVersionSchema.optional(),
  projectOrigin: ProjectMembershipOriginSchema.optional(),
  modelSetup: z.object({
    objective: z.string().trim().min(1).max(2_000).optional(),
    sourceSessionId: z.string().trim().min(1).max(200).optional(),
  }).strict().optional(),
})).refine(value => !value.modelRef || value.modelRef.providerId === value.provider, "The chat model must belong to the selected provider.")
  .refine(value => !value.benchmarkVersion || value.kind === "benchmark", "A Model version belongs to a Benchmark draft.")
  .refine(value => !value.modelSetup || value.kind === "model", "A training source or objective belongs to a Model draft.");
export type CreateSessionResourceDraftRequest = z.infer<typeof CreateSessionResourceDraftRequestSchema>;

export const SessionResourceDraftSchema = deferredStrictObject(() => ({
  kind: SessionResourceDraftKindSchema,
  id: z.string().uuid(),
  profileId: z.string().min(1).max(200),
  benchmarkVersion: BenchmarkModelVersionSchema.optional(),
  projectOrigin: ProjectMembershipOriginSchema.optional(),
  // Older drafts can retain a hosted destination. Discard it when reading.
  projectHostedDestination: z.unknown().optional(),
  sourceSessionId: z.string().min(1).max(200).optional(),
})).transform(({ projectHostedDestination: _legacyDestination, ...draft }) => draft);
export type SessionResourceDraft = z.infer<typeof SessionResourceDraftSchema>;

export function readSessionProjectOrigin(session: Pick<Session, "metadata"> | null | undefined) {
  const metadata = session?.metadata;
  return SessionResourceDraftSchema.safeParse(metadata?.resourceDraft).data?.projectOrigin ??
    ProjectMembershipOriginSchema.safeParse(metadata?.desktopProjectOrigin).data;
}

export const UploadLocalProjectCloudSourceRequestSchema = deferredObject(() => ({
  teamId: z.string().trim().min(1),
  projectName: z.string().trim().min(1).max(120).optional(),
  branch: z.string().trim().min(1).max(120).optional(),
  chatSessionId: z.string().trim().min(1).max(200).optional(),
  displayPrompt: z.string().trim().min(1).max(2_000).optional(),
  expectedTargetProjectId: z.string().trim().min(1).nullable().optional(),
  expectedReviewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}));

export type UploadLocalProjectCloudSourceRequest = z.infer<
  typeof UploadLocalProjectCloudSourceRequestSchema
>;

export const PreviewLocalProjectCloudSourceRequestSchema = deferredObject(() => ({
  teamId: z.string().trim().min(1).optional(),
  branch: z.string().trim().min(1).max(120).optional(),
}));

export type PreviewLocalProjectCloudSourceRequest = z.infer<
  typeof PreviewLocalProjectCloudSourceRequestSchema
>;

export const SendTurnRequestSchema = deferredObject(() => ({
  prompt: z.string().min(1),
  workflowInput: z.unknown().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  usageAttribution: UsageRequestAttributionSchema.optional().nullable(),
  cwd: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  modelRef: ChatModelRefSchema.optional(),
  mentionedAppIds: z.array(z.string().trim().min(1)).max(8).optional(),
  mentionedConnectedApps: z
    .array(MentionedConnectedAppRefSchema)
    .max(8)
    .optional(),
  openPondActionCatalog: z
    .array(OpenPondActionCatalogEntrySchema)
    .max(100)
    .optional(),
  attachments: z
    .array(ChatAttachmentSchema)
    .max(CHAT_ATTACHMENT_LIMITS.maxAttachments)
    .optional(),
  createImproveRun: CreateImproveRunSchema.optional().nullable(),
  approvalPolicy: z
    .enum(["untrusted", "on-failure", "on-request", "never"])
    .default("on-request"),
  sandbox: z
    .enum(["read-only", "workspace-write", "danger-full-access"])
    .default("workspace-write"),
  codexPermissionMode: CodexPermissionModeSchema.default("default"),
  codexReasoningEffort: CodexReasoningEffortSchema.optional(),
}));

export type SendTurnRequest = z.infer<typeof SendTurnRequestSchema>;

export const RecordPreflightTurnFailureRequestSchema = deferredObject(() => ({
  prompt: z.string().min(1),
  error: z.string().min(1),
  target: z.enum(["cloud_workspace", "hybrid_sandbox"]),
}));

export type RecordPreflightTurnFailureRequest = z.infer<
  typeof RecordPreflightTurnFailureRequestSchema
>;

export const ApplyCreateImproveRunActionRequestSchema =
  CreateImproveRunActionSchema;

export type ApplyCreateImproveRunActionRequest = z.infer<
  typeof ApplyCreateImproveRunActionRequestSchema
>;

export const CompactSessionRequestSchema = deferredObject(() => ({
  reason: z.enum(["manual"]).default("manual"),
  model: z.string().nullable().optional(),
  modelRef: ChatModelRefSchema.optional(),
}));

export type CompactSessionRequest = z.infer<typeof CompactSessionRequestSchema>;

export const PatchSessionRequestSchema = deferredObject(() => ({
  hiddenFromDefaultSidebar: z.boolean().optional(),
  experience: ExperienceSchema.optional(),
  provider: ChatProviderSchema.optional(),
  modelRef: ChatModelRefSchema.nullable().optional(),
  openPondCommandAccessMode: OpenPondCommandAccessModeSchema.optional(),
  pinned: z.boolean().optional(),
  savedForLater: z.boolean().optional(),
  archived: z.boolean().optional(),
  order: z.number().optional(),
  title: z.string().optional(),
  parentSessionId: z.string().trim().min(1).max(200).nullable().optional(),
  parentTurnId: z.string().trim().min(1).max(200).nullable().optional(),
  subagentRunId: z.string().trim().min(1).max(200).nullable().optional(),
  subagentRoleId: SubagentRoleIdSchema.nullable().optional(),
  subagentDelegationMode: SubagentDelegationModeSchema.nullable().optional(),
  appId: z.string().nullable().optional(),
  appName: z.string().nullable().optional(),
  workspaceKind: WorkspaceKindSchema.optional(),
  workspaceId: z.string().nullable().optional(),
  workspaceName: z.string().nullable().optional(),
  localProjectId: z.string().nullable().optional(),
  cloudProjectId: z.string().nullable().optional(),
  cloudTeamId: z.string().nullable().optional(),
  currentProfile: OpenPondProfileRefSchema.nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  cwd: z.string().nullable().optional(),
}));

export type PatchSessionRequest = z.infer<typeof PatchSessionRequestSchema>;

export const RunSessionCommandRequestSchema = deferredObject(() => ({
  command: z.string().trim().min(1),
  cwd: z.string().trim().min(1).max(4096).nullable().optional(),
  timeoutSeconds: z.number().int().min(1).max(3600).optional(),
}));

export type RunSessionCommandRequest = z.infer<
  typeof RunSessionCommandRequestSchema
>;

export const PatchSidebarAppPreferenceRequestSchema =
  SidebarAppPreferenceSchema;

export type PatchSidebarAppPreferenceRequest = z.infer<
  typeof PatchSidebarAppPreferenceRequestSchema
>;

export const ReorderSidebarAppsRequestSchema = deferredObject(() => ({
  appIds: z.array(z.string()).min(1),
}));

export type ReorderSidebarAppsRequest = z.infer<
  typeof ReorderSidebarAppsRequestSchema
>;

export const UpdateAppPreferencesRequestSchema = deferredObject(() => ({
  expectedRevision: z.string().optional(),
  defaultChatProvider: ChatProviderSchema.optional(),
  defaultChatModel: z.string().min(1).optional(),
  defaultChatModelRef: ChatModelRefSchema.nullable().optional(),
  subagents: SubagentPreferencesSchema.optional(),
  codexPermissionMode: CodexPermissionModeSchema.optional(),
  codexReasoningEffort: CodexReasoningEffortSchema.optional(),
  openPondCommandAccessMode: OpenPondCommandAccessModeSchema.optional(),
  defaultBranchPrefix: z.string().trim().max(48).optional(),
  defaultNewProjectDirectory: z.string().trim().max(4096).optional(),
  defaultTeamId: z.string().trim().max(191).nullable().optional(),
  advancedWorkspaceControls: z.boolean().optional(),
  steerActiveResponses: z.boolean().optional(),
  contextCompaction: ContextCompactionPreferencesSchema.optional(),
  training: TrainingPreferencesSchema.optional(),
  sidebarWidth: z.number().int().min(244).max(560).optional(),
  diffPanelWidth: z.number().int().min(320).max(2400).optional(),
  sidebarSectionsCollapsed: SidebarSectionsCollapsedSchema.optional(),
  editor: WorkspaceEditorPreferencesSchema.optional(),
}));

export type UpdateAppPreferencesRequest = z.infer<
  typeof UpdateAppPreferencesRequestSchema
>;

export const UpdateProviderSettingsRequestSchema = ProviderSettingsUpdateSchema;

export type UpdateProviderSettingsRequest = z.infer<
  typeof UpdateProviderSettingsRequestSchema
>;

export const RecordClientDiagnosticRequestSchema = z
  .object({
    message: z.string().trim().min(1).max(4000),
    surface: z.string().trim().min(1).max(120).default("app"),
    stack: z.string().max(12000).nullable().optional(),
    context: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type RecordClientDiagnosticRequest = z.infer<
  typeof RecordClientDiagnosticRequestSchema
>;

export const SetProviderCredentialRequestSchema =
  ProviderCredentialWriteRequestSchema;

export type SetProviderCredentialRequest = z.infer<
  typeof SetProviderCredentialRequestSchema
>;

export const DeleteProviderCredentialRequestSchema =
  ProviderCredentialDeleteRequestSchema;

export type DeleteProviderCredentialRequest = z.infer<
  typeof DeleteProviderCredentialRequestSchema
>;

export const ValidateProviderRequestSchema = ProviderValidationRequestSchema;

export type ValidateProviderRequest = z.infer<
  typeof ValidateProviderRequestSchema
>;

export const ListProviderModelsRequestSchema = ProviderModelsRequestSchema;

export type ListProviderModelsRequest = z.infer<
  typeof ListProviderModelsRequestSchema
>;

export const RefreshProviderModelsRequestSchema =
  ProviderModelsRefreshRequestSchema;

export type RefreshProviderModelsRequest = z.infer<
  typeof RefreshProviderModelsRequestSchema
>;

export const UpdatePersonalizationRequestSchema = deferredObject(() => ({
  activeTemplateId: PersonalizationTemplateIdSchema,
  templateName: z.string().trim().min(1).max(80),
  soul: z.string().trim().min(1).max(8000),
  saveAsNew: z.boolean().optional().default(false),
}));

export type UpdatePersonalizationRequest = z.infer<
  typeof UpdatePersonalizationRequestSchema
>;

export const ResolveApprovalRequestSchema = deferredObject(() => ({
  decision: z.enum(["accept", "acceptForSession", "decline", "cancel"]),
  answers: z.record(z.string().min(1).max(2000), z.string().trim().min(1).max(8000)).optional(),
}));

export type ResolveApprovalRequest = z.infer<
  typeof ResolveApprovalRequestSchema
>;

export const EnsureCloudWorkspaceReadyRequestSchema = deferredObject(() => ({
  branch: z.string().trim().min(1).max(240).nullable().optional(),
  surface: z.enum(["desktop", "terminal"]),
}));

export type EnsureCloudWorkspaceReadyRequest = z.infer<
  typeof EnsureCloudWorkspaceReadyRequestSchema
>;

export type CloudWorkspaceReadyStatus =
  | "already_running"
  | "waited_for_creating"
  | "started"
  | "resumed"
  | "restored"
  | "recreated";

export type EnsureCloudWorkspaceReadyResponse = {
  output?: string;
  session: Session;
  status: CloudWorkspaceReadyStatus;
};

export const SwitchOpenPondAccountRequestSchema = deferredObject(() => ({
  handle: z.string().min(1),
  baseUrl: z.string().nullable().optional(),
}));

export type SwitchOpenPondAccountRequest = z.infer<
  typeof SwitchOpenPondAccountRequestSchema
>;

export const RemoveOpenPondAccountRequestSchema = deferredObject(() => ({
  handle: z.string().min(1),
  baseUrl: z.string().nullable().optional(),
}));

export type RemoveOpenPondAccountRequest = z.infer<
  typeof RemoveOpenPondAccountRequestSchema
>;

export const SaveOpenPondAccountRequestSchema = deferredObject(() => ({
  handle: z.string().min(1).optional(),
  apiKey: z.string().min(1),
  baseUrl: z.string().nullable().optional(),
  apiBaseUrl: z.string().nullable().optional(),
  chatApiBaseUrl: z.string().nullable().optional(),
  environment: z.string().nullable().optional(),
  setActive: z.boolean().optional(),
}));

export type SaveOpenPondAccountRequest = z.infer<
  typeof SaveOpenPondAccountRequestSchema
>;

export const UpdateOpenPondAccountConfigRequestSchema = deferredObject(() => ({
  handle: z.string().min(1),
  currentBaseUrl: z.string().nullable().optional(),
  apiKey: z.string().min(1).optional(),
  baseUrl: z.string().nullable().optional(),
  apiBaseUrl: z.string().nullable().optional(),
  chatApiBaseUrl: z.string().nullable().optional(),
  environment: z.string().nullable().optional(),
  setActive: z.boolean().optional(),
}));

export type UpdateOpenPondAccountConfigRequest = z.infer<
  typeof UpdateOpenPondAccountConfigRequestSchema
>;
