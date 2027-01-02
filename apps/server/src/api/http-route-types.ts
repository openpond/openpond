import type { IncomingMessage, ServerResponse } from "node:http";
import type { AgentRuntimeHost } from "@openpond/agent-runtime";
import type { BootstrapPayload } from "@openpond/contracts";
import type { OrganizationRequestAction } from "../openpond/organizations.js";
import type { SandboxRequestAction } from "../openpond/sandboxes.js";
import type { TeamChatRequestAction } from "../openpond/team-chat-client.js";
import type { CommunityRequestAction } from "../openpond/community-client.js";
import type { createHostedSavedWorkRoutePayloads } from "../openpond/saved-work-route-payloads.js";

export type HttpRouteLogger = {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
};

export type WorkspaceImagePayload = {
  path: string;
  contentType: string;
  bytes: Buffer;
  sizeBytes: number;
};

export type LocalVideoPayload = {
  path: string;
  contentType: string;
  sizeBytes: number;
};

export type ChatAttachmentImagePayloadRequest = {
  sessionId: string;
  turnId: string;
  attachmentId: string;
  storageName: string;
  contentType: string;
};

export type HttpRouteDeps = {
  htmlVisuals?: import("../visuals/visual-service.js").HtmlVisualService;
  browserControlActive?: (request: IncomingMessage, requestId: string) => boolean;
  enclavePayload?: ReturnType<typeof import("../enclave/connection.js").createEnclaveConnection>;
  conversationLearningRequestPayload?: (request: unknown) => Promise<unknown>;
  localManagedMessaging?: ReturnType<typeof import("../runtime/task-inbox/local-managed-messaging.js").createLocalManagedMessaging>;
  acpRegistryPayload?: (action: string, payload: unknown) => Promise<unknown>;
  antigravityPayload?: (payload: unknown) => Promise<unknown>;
  nativeAgentSetupPayload?: (provider: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>;
  nativeHistoryPayload?: (action: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>;
  configuration?: ReturnType<typeof import("./configuration-payloads.js").createConfigurationPayloads>;
  host: string;
  getActualPort: () => number;
  token: string;
  version: string;
  runtimeVersion: string;
  logger: HttpRouteLogger;
  slowRouteThresholdMs?: number;
  openEventSubscriber: (input: {
    response: ServerResponse;
    afterSequence: number;
    sessionId: string | null;
  }) => Promise<() => void>;
  refreshCodexStatus: (force?: boolean) => Promise<unknown>;
  bootstrapPayload: (options?: import("./server-payloads.js").BootstrapOptions) => Promise<BootstrapPayload>;
  skillSourceFilePayload: (
    scope: "codex" | "profile" | "extension" | "builtin",
    skillName: string,
    filePath: string
  ) => Promise<unknown>;
  extensionCatalogPayload: () => Promise<unknown>;
  extensionPreviewPayload: (payload: unknown) => Promise<unknown>;
  extensionAddPayload: (payload: unknown) => Promise<unknown>;
  extensionUpdatePayload: (payload: unknown) => Promise<unknown>;
  extensionUpdateAllPayload: () => Promise<unknown>;
  extensionRemovePayload: (source: string) => Promise<unknown>;
  eventPagePayload: (requestUrl: URL) => Promise<unknown>;
  sessionFilesPayload: (sessionId: string) => Promise<unknown>;
  listWorkOutputsPayload: () => Promise<unknown>;
  captureWorkEvidencePayload: (payload: unknown) => Promise<unknown>;
  getWorkEvidencePayload: (receiptId: string) => Promise<unknown>;
  recordWorkEvidenceFeedbackPayload: (
    receiptId: string,
    payload: unknown
  ) => Promise<unknown>;
  listWorkEvidenceFeedbackPayload: (receiptId: string) => Promise<unknown>;
  classifyWorkEvidencePayload: (
    receiptId: string,
    payload: unknown
  ) => Promise<unknown>;
  trainingHarnessReleases: () => Promise<Array<{ id: string; contentHash: string; workspaceName: string }>>;
  harnessHistoryPayload: () => Promise<unknown>;
  updateHarnessBackgroundReviewPayload: (payload: unknown) => Promise<unknown>;
  reviewHarnessEvaluationPayload: (payload: unknown) => Promise<unknown>;
  updateHarnessEvaluationReviewSchedulePayload: (payload: unknown) => Promise<unknown>;
  harnessDiffPayload: (payload: unknown) => Promise<unknown>;
  rollbackHarnessPayload: (payload: unknown) => Promise<unknown>;
  reviewHarnessProposalPayload: (payload: unknown) => Promise<unknown>;
  refinerHistoryPayload: () => Promise<unknown>;
  updateRefinerProfilePayload: (payload: unknown) => Promise<unknown>;
  activateRefinerReleasePayload: (payload: unknown) => Promise<unknown>;
  rollbackRefinerReleasePayload: (payload: unknown) => Promise<unknown>;
  localPonder: ReturnType<typeof import("../openpond/local-ponder-service.js").createLocalPonderService>;
  projectAgents?: ReturnType<typeof import("../openpond/project-agents.js").createProjectAgents>;
  ponderRequestPayload: (input: { path: string; method?: "GET" | "POST"; body?: Record<string, unknown>; idempotencyKey?: string }) => Promise<Record<string, unknown>>;
  ponderDesktopConnectionPayload: (action: "status" | "link" | "unlink") => Promise<unknown>;
  ponderDesktopAttachSessionPayload: (payload: unknown) => Promise<unknown>;
  ponderDesktopProjectsPayload: (after: string | null) => Promise<unknown>;
  ponderDesktopShareProjectPayload: (payload: unknown) => Promise<unknown>;
  listChatWorkflowsPayload: (sessionId?: string | null) => Promise<unknown>;
  createChatWorkflowPayload: (payload: unknown) => Promise<unknown>;
  patchChatWorkflowPayload: (workflowId: string, payload: unknown) => Promise<unknown>;
  deleteChatWorkflowPayload: (workflowId: string) => Promise<unknown>;
  runChatWorkflowPayload: (workflowId: string) => Promise<unknown>;
  retryChatWorkflowDeliveryPayload: (workflowId: string, runId: string) => Promise<unknown>;
  localAutomationProposalPayload: (payload: unknown) => Promise<unknown>;
  localAutomationPreviewPayload: (payload: unknown) => Promise<unknown>;
  localAutomationConnectionsPayload: () => Promise<unknown>;
  localAutomationToolsPayload: (payload: unknown) => Promise<unknown>;
  localAutomationActionsPayload: (payload: unknown) => Promise<unknown>;
  usageSummaryPayload: (requestUrl: URL) => Promise<unknown>;
  usageRecordsPayload: (requestUrl: URL) => Promise<unknown>;
  usageTurnCachePayload: (requestUrl: URL) => Promise<unknown>;
  trainingPayload: (
    action: string,
    payload: unknown,
    requestUrl?: URL,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  localExperimentPayload?: (payload:unknown, desktop?:boolean) => Promise<unknown>;
  modificationRecordings?: ReturnType<typeof import("../evaluations/modification-recordings.js").createLocalModificationRecordings>;
  chatResourcePayload?: (kind:"dataset"|"experiment",payload:unknown) => Promise<unknown>;
  experimentImprovementPayload?: (payload:unknown) => Promise<unknown>;
  experimentEvaluationSchedulePayload?: (payload:unknown) => Promise<unknown>;
  advancedRefinerEvaluationPayload?: (payload:unknown) => Promise<unknown>;
  learningProducerPayload?: (endpoint: "commands" | "source-config", apiKey: string, payload: unknown) => Promise<unknown>;
  datasetStoragePayload: (action: "state" | "update", payload?: unknown) => Promise<unknown>;
  listLocalAgentSchedulesPayload: (payload?: unknown) => Promise<unknown>;
  syncLocalAgentSchedulesPayload: () => Promise<unknown>;
  patchLocalAgentSchedulePayload: (
    scheduleId: string,
    payload: unknown
  ) => Promise<unknown>;
  runLocalAgentSchedulePayload: (
    scheduleId: string,
    payload: unknown
  ) => Promise<unknown>;
  listLocalAgentScheduleRunsPayload: (
    scheduleId: string,
    payload?: unknown
  ) => Promise<unknown>;
  loadMoreOpenPondAppsPayload: (requestUrl: URL) => Promise<unknown>;
  workspaceTemplateConfigPayload: (appId: string) => Promise<unknown>;
  refreshOpenPondPayload: () => Promise<unknown>;
  subscribeCodexHistoryChanges?: (listener: (sessionId: string) => void) => () => void;
  codexHistoryThreadPayload: (
    sessionId: string,
    requestUrl?: URL
  ) => Promise<unknown>;
  sendCodexHistoryTurnPayload: (
    sessionId: string,
    payload: unknown
  ) => Promise<unknown>;
  interruptCodexHistoryTurnPayload: (sessionId: string) => Promise<unknown>;
  patchSessionGoal: (sessionId: string, payload: unknown) => Promise<unknown>;
  recoverCodexSession: (sessionId: string, payload: unknown) => Promise<unknown>;
  switchOpenPondPayload: (payload: unknown) => Promise<unknown>;
  saveOpenPondAccountPayload: (payload: unknown) => Promise<unknown>;
  removeOpenPondAccountPayload: (payload: unknown) => Promise<unknown>;
  signOutOpenPondAccountPayload: () => Promise<unknown>;
  updateOpenPondAccountConfigPayload: (payload: unknown) => Promise<unknown>;
  profileCurrentPayload: () => Promise<unknown>;
  profileCatalogPayload: () => Promise<unknown>;
  profileWorkflowsPayload: () => Promise<unknown>;
  profileEvaluationsPayload: (params?:unknown) => Promise<unknown>;
  profileEvaluationPreparePayload: (payload: unknown) => Promise<unknown>;
  profileEvaluationRunPayload: (payload: unknown) => Promise<unknown>;
  profileEvaluationRunSuitePayload: (payload: unknown) => Promise<unknown>;
  profileEvaluationComparePayload: (payload: unknown) => Promise<unknown>;
  profileEvaluationSaveReportPayload: (payload: unknown) => Promise<unknown>;
  profileSelectPayload: (payload: unknown) => Promise<unknown>;
  profileRemovePayload: (payload: unknown) => Promise<unknown>;
  profilePublicationPreviewPayload: (payload: unknown) => Promise<unknown>;
  profilePublicationPublishPayload: (payload: unknown) => Promise<unknown>;
  profileInstallPayload: (payload: unknown) => Promise<unknown>;
  profileUpdatePayload: (payload: unknown) => Promise<unknown>;
  profileInitPayload: (payload: unknown) => Promise<unknown>;
  profileLoadPayload: (payload: unknown) => Promise<unknown>;
  profileCheckPayload: (payload: unknown) => Promise<unknown>;
  profileRenameAgentPayload: (
    agentId: string,
    payload: unknown
  ) => Promise<unknown>;
  profileCommitPayload: (payload: unknown) => Promise<unknown>;
  profilePushPayload: (payload: unknown) => Promise<unknown>;
  profileRunPayload: (payload: unknown) => Promise<unknown>;
  updateAppPreferencesPayload: (payload: unknown) => Promise<unknown>;
  providerSettingsPayload: () => Promise<unknown>;
  desktopHistoryPayload?: () => Promise<unknown>;
  desktopProviderSnapshotPayload?: () => Promise<unknown>;
  codexModelCatalogPayload?: () => Promise<unknown>;
  providerPlanUsagePayload?: (provider: string) => Promise<unknown>;
  updateProviderSettingsPayload: (payload: unknown) => Promise<unknown>;
  listProviderModelsPayload: (
    providerId: string,
    payload: unknown
  ) => Promise<unknown>;
  refreshProviderModelsPayload: (
    providerId: string,
    payload: unknown
  ) => Promise<unknown>;
  writeProviderCredentialPayload: (
    providerId: string,
    payload: unknown
  ) => Promise<unknown>;
  deleteProviderCredentialPayload: (
    providerId: string,
    payload: unknown
  ) => Promise<unknown>;
  startOpenAiSubscriptionAuthPayload: (payload: unknown) => Promise<unknown>;
  validateProviderCredentialPayload: (
    providerId: string,
    payload: unknown
  ) => Promise<unknown>;
  providerDiagnosticsPayload: () => Promise<unknown>;
  recordClientDiagnosticPayload: (payload: unknown) => Promise<unknown>;
  updatePersonalizationPayload: (payload: unknown) => Promise<unknown>;
  reorderSidebarApps: (payload: unknown) => Promise<unknown>;
  patchSidebarAppPreference: (
    appId: string,
    payload: unknown
  ) => Promise<unknown>;
  listSidebarFileBookmarksPayload: () => Promise<unknown>;
  patchSidebarFileBookmarkPayload: (payload: unknown) => Promise<unknown>;
  workspaceStatePayload: (
    appId: string,
    ensureWorkspace: boolean
  ) => Promise<unknown>;
  createWorkspaceBranchPayload: (
    appId: string,
    payload: unknown
  ) => Promise<unknown>;
  checkoutWorkspaceBranchPayload: (
    appId: string,
    payload: unknown
  ) => Promise<unknown>;
  workspaceDiffResource: import("../workspace/server-workspace-payloads.js").ServerWorkspacePayloads["workspaceDiffResource"];
  workspaceLocalRunsPayload: (appId: string) => Promise<unknown>;
  workspaceLocalExperimentArtifactsPayload: (appId: string) => Promise<unknown>;
  htmlContentPreviewPayload: (payload: unknown) => Promise<{ url: string }>;
  sandboxHtmlPreviewPayload: (sandboxId: string, filePath: string | null) => Promise<{ url: string }>;
  workspaceHtmlPreviewPayload: (appId: string, filePath: string | null) => Promise<{ url: string }>;
  resolveWorkspaceFilePayload: (appId: string, filePath: string | null) => Promise<unknown>;
  workspaceFilePayload: (
    appId: string,
    filePath: string | null
  ) => Promise<unknown>;
  workspaceFileVersionPayload: (appId: string, filePath: string | null) => Promise<{ exists: boolean; revision: string | null }>;
  saveWorkspaceFilePayload: (
    appId: string,
    payload: unknown
  ) => Promise<unknown>;
  workspaceImagePayload: (
    appId: string,
    filePath: string | null
  ) => Promise<WorkspaceImagePayload>;
  localImagePayload: (filePath: string) => Promise<WorkspaceImagePayload>;
  localVideoPayload: (filePath: string) => Promise<LocalVideoPayload>;
  chatAttachmentImagePayload: (
    input: ChatAttachmentImagePayloadRequest
  ) => Promise<WorkspaceImagePayload>;
  chatAttachmentFilePayload: (input: unknown) => Promise<unknown>;
  workspaceLspTouchPayload: (
    appId: string,
    payload: unknown
  ) => Promise<unknown>;
  workspaceLspActionPayload: (
    appId: string,
    payload: unknown
  ) => Promise<unknown>;
  workspaceLspSettingsStatusPayload: () => Promise<unknown>;
  workspaceLspRuntimeStatusPayload: () => Promise<unknown>;
  restartWorkspaceLspPayload: () => Promise<unknown>;
  projectMemberships?: ReturnType<typeof import("../workspace/project-memberships.js").createProjectMemberships>;
  createLocalProjectPayload: (payload: unknown) => Promise<unknown>;
  changeLocalProjectFolderPayload: (projectId: string, payload: unknown) => Promise<unknown>;
  deleteLocalProjectPayload: (projectId: string) => Promise<unknown>;
  updateLocalProjectAgentSetupPayload: (
    projectId: string,
    payload: unknown
  ) => Promise<unknown>;
  previewLocalProjectCloudSourcePayload: (
    projectId: string,
    payload?: unknown
  ) => Promise<unknown>;
  uploadLocalProjectCloudSourcePayload: (
    projectId: string,
    payload: unknown
  ) => Promise<unknown>;
  localProjectActionCatalogPayload: (projectId: string) => Promise<unknown>;
  organizationPayload: (action: OrganizationRequestAction) => Promise<unknown>;
  sandboxPayload: (action: SandboxRequestAction) => Promise<unknown>;
  transferTaskFile?: (input: unknown) => Promise<unknown>;
  desktopLive?: (input: unknown, signal: AbortSignal) => Promise<unknown>;
  sessionReplies?: (input: unknown) => Promise<unknown>;
  shareTeamPdf?: (input: unknown) => Promise<unknown>;
  teamChatPayload: (action: TeamChatRequestAction) => Promise<unknown>;
  communityPayload: (action: CommunityRequestAction) => Promise<unknown>;
  executeTeamChatAiTurn: (turnId: string, teamId: string) => { accepted: true };
  cancelTeamChatAiTurnExecution: (
    turnId: string,
    teamId?: string
  ) => Promise<{ cancelled: boolean }>;
  gitAvailabilityPayload: () => Promise<unknown>;
  startGitInstallPayload: () => Promise<unknown>;
  watchPayload?: (payload: unknown) => Promise<unknown>;
  remoteAccessPayload: () => Promise<unknown>;
  accountRemoteAccessPayload?: (action: import("@openpond/contracts").RemoteAccessSettingsAction, payload?: unknown) => Promise<unknown>;
  enableRemoteAccessPayload: () => Promise<unknown>;
  disableRemoteAccessPayload: () => Promise<unknown>;
  voiceModelsPayload: (payload?: unknown) => Promise<unknown>;
  voiceTranscriptionStatusPayload: () => Promise<unknown>;
  transcribeVoicePayload: (payload: unknown) => Promise<unknown>;
  browserControlRegister: (payload: unknown) => unknown;
  browserControlNext: (request: IncomingMessage) => Promise<unknown>;
  browserControlComplete: (
    request: IncomingMessage,
    requestId: string,
    payload: unknown
  ) => unknown;
  browserControlStatus: () => unknown;
  agentRuntime: AgentRuntimeHost;
  createSessionResourceDraft?: (payload: unknown) => Promise<unknown>;
  renameResourceDraft?: (sessionId: string, payload: unknown) => Promise<unknown>;
  createSession: (payload: unknown) => Promise<unknown>;
  patchSession: (sessionId: string, payload: unknown) => Promise<unknown>;
  sendTurn: (sessionId: string, payload: unknown) => Promise<unknown>;
  runSessionCommand: (sessionId: string, payload: unknown) => Promise<unknown>;
  ensureCloudWorkspaceReady: (
    sessionId: string,
    payload: unknown
  ) => Promise<unknown>;
  recordPreflightTurnFailure: (
    sessionId: string,
    payload: unknown
  ) => Promise<unknown>;
  listCreateImproveRunsPayload: (requestUrl: URL) => Promise<unknown>;
  getCreateImproveRunPayload: (runId: string) => Promise<unknown>;
  getCreateImproveCandidateDiffPayload: (
    runId: string,
    candidateId: string
  ) => Promise<unknown>;
  applyCreateImproveAction: (
    runId: string,
    payload: unknown
  ) => Promise<unknown>;
  interruptSessionTurn: (sessionId: string) => Promise<unknown>;
  compactSession: (sessionId: string, payload: unknown) => Promise<unknown>;
  executeWorkspaceTool: (
    sessionId: string,
    payload: unknown
  ) => Promise<unknown>;
  runSubagentLifecycleAction: (
    runId: string,
    payload: unknown
  ) => Promise<unknown>;
  resolveApproval: (approvalId: string, payload: unknown) => Promise<unknown>;
} & ReturnType<typeof createHostedSavedWorkRoutePayloads>;

export type HttpRouteContext = {
  deps: HttpRouteDeps;
  request: IncomingMessage;
  requestUrl: URL;
  response: ServerResponse;
};

export type HttpRouteModule = {
  id: string;
  handle: (context: HttpRouteContext) => Promise<boolean>;
};
