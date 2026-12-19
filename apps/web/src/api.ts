import { DesktopHostedSavedWorkResponseSchema } from "@openpond/contracts/saved-work";
import type { TrainingEvaluationTaskPage, TrainingCandidateDecision, TrainingCandidateDecisionRequest } from "openpond-sdk/training";
import type { ChatModelRef, ImmutableReleaseRef, ProfileWorkflow, ProfileWorkflowBinding } from "@openpond/harness";
import type { ProfileEvaluationComparison, ProfileEvaluationReport, TasksetMetricResult, TasksetRunManifest } from "@openpond/evals";
import type {
  SessionFilesResponse,
  AutomationActionOption,
  Approval,
  AppPreferences,
  BootstrapPayload,
  ChatAttachment,
  ChatAttachmentSummary,
  ChatWorkflowsResponse,
  CreateChatWorkflowRequest,
  CreateLocalProjectRequest,
  CreateSessionRequest,
  TrainingStateResponse,
  TrainingActivityResponse,
  TrainingCatalog,
  TrainingRunDetail,
  DatasetCatalogResponse,
  DatasetStorageState,
  OpenPondExtension,
  OpenPondExtensionCatalog,
  OpenPondExtensionPreview,
  OpenPondProfileLibrary,
  OpenPondProfileRef,
  OpenPondProfilePublicationPreview,
  OpenPondProfilePublicationPreviewRequest,
  OpenPondProfilePublicationPublishRequest,
  OpenPondProfilePublicationResult,
  LocalAgentSchedulesResponse,
  LocalAgentScheduleRunsResponse,
  LocalAgentScheduleRunResponse,
  PatchLocalAgentScheduleRequest,
  LocalAgentScheduleRunNowRequest,
  AutomationDraft,
  PublishAutomationDraftRequest,
  CreateAutomationDraftRequest,
  SaveAutomationDraftRequest,
  HarnessHistoryPayload,
  HarnessBackgroundReviewRequest,
  HarnessBackgroundReviewResponse,
  HarnessEvaluationReviewRequest,
  HarnessEvaluationReviewResponse,
  HarnessEvaluationReviewScheduleRequest,
  HarnessEvaluationReviewScheduleResponse,
  HarnessReleaseDiffPayload,
  HarnessReleaseDiffRequest,
  HarnessProposalReviewRequest,
  HarnessProposalReviewResponse,
  HarnessRollbackRequest,
  HarnessRollbackResponse,
  RefinerHistoryPayload,
  ActivateRefinerReleaseRequest,
  UpdateRefinerProfileRequest,
  CreateHostedSavedWorkRequest,
  UpdateHostedSavedWorkRequest,
  UpdateChatWorkflowRequest,
  LocalProject,
  OpenPondActionCatalogEntry,
  UpdateLocalProjectAgentSetupRequest,
  PatchSessionRequest,
  PatchSidebarAppPreferenceRequest,
  PatchSidebarFileBookmarkRequest,
  ProviderCredentialDeleteRequest,
  ProviderCredentialWriteRequest,
  ProviderModelsRefreshRequest,
  ProviderSettings,
  ProviderValidationRequest,
  ReorderSidebarAppsRequest,
  RecordClientDiagnosticRequest,
  RemoveOpenPondAccountRequest,
  ResolveApprovalRequest,
  RemoteAccessStatus,
  RemoteAccessToggleResponse,
  RuntimeEvent,
  SaveWorkspaceFileRequest,
  SaveOpenPondAccountRequest,
  SendTurnRequest,
  Session,
  SkillSourceFile,
  SkillSourceScope,
  SidebarAppPreference,
  SidebarAppPreferences,
  SidebarFileBookmarksResponse,
  SwitchOpenPondAccountRequest,
  SubagentLifecycleActionRequest,
  SubagentLifecycleActionResponse,
  UpdateOpenPondAccountConfigRequest,
  UploadLocalProjectCloudSourceRequest,
  UpdateAppPreferencesRequest,
  UpdatePersonalizationRequest,
  UpdateProviderSettingsRequest,
  UsageRecordsResponse,
  UsageStatusFilter,
  UsageSummaryResponse,
  UsageTurnCacheResponse,
  UsageVisibilityFilter,
  WorkspaceBranchRequest,
  WorkspaceDiffFile,
  WorkspaceDiffSummary,
  WorkspaceLspActionRequest,
  WorkspaceLspActionResponse,
  WorkspaceLspDiagnosticsResponse,
  WorkspaceLspRuntimeStatusResponse,
  WorkspaceLspSettingsStatusResponse,
  WorkspaceLspTouchRequest,
  WorkspaceState,
  WorkspaceTemplateConfigView,
  WorkOutputsResponse,
  TeamChatHostedAiThread,
  TeamChatAgentCatalogEntry,
  TeamChatAgentConversation,
  TeamChatAgentRunResult,
  TeamChatAttachment,
  TeamChatAttachmentDownload,
  TeamChatEventPage,
  TeamChatMember,
  TeamChatMessage,
  TeamChatRealtimeSession,
  TeamChatThread,
  TeamChatThreadDetail,
  TeamChatThreadMuteResult,
} from "@openpond/contracts";

export type ProfileWorkflowDiscovery = {
  profileRef: OpenPondProfileRef;
  sourceRevision: string;
  harnessRelease: { id: string; contentHash: string };
  workflows: Array<{ workflow: ProfileWorkflow; binding: ProfileWorkflowBinding }>;
};
export type ProfileEvaluationDiscovery = {
  profileRef: OpenPondProfileRef;
  sourceRevision: string;
  harnessRelease: { id: string; contentHash: string };
  catalogHash: string | null;
  definitions: import("@openpond/evals").ProfileEvaluationCatalog["definitions"];
  suites: import("@openpond/evals").ProfileEvaluationCatalog["suites"];
  runs: Array<{
    profileRef: OpenPondProfileRef;
    manifest: TasksetRunManifest;
    metric: TasksetMetricResult;
    gradeRefs: ImmutableReleaseRef[];
    receiptRefs: ImmutableReleaseRef[];
    passRate: number;
    passed: boolean;
    completedAt: string;
    contentHash: string;
  }>;
  comparisons: ProfileEvaluationComparison[];
  suiteRuns: import("@openpond/evals").ProfileEvaluationSuiteRun[];
  reports: ProfileEvaluationReport[];
};
export type ProfileEvaluationRunRequest = {
  id: string;
  createdAt: string;
  definitionId: string;
  modelRef: ChatModelRef;
  expectedManifestHash?: string;
};
export type ProfileEvaluationSuiteRunRequest = {
  id: string;
  createdAt: string;
  suiteId: string;
  modelRef: ChatModelRef;
};
export type ProfileEvaluationPreparedRun = {
  manifest: TasksetRunManifest;
  taskset: { id: string; contentHash: string; connectedAppScopes: string[] };
};
import { apiFetch, apiFetchRevalidated, type ClientConnection, type RevalidatedApiData } from "./api/api-client";
import { readDesktopBootstrap } from "./startup/desktop-bootstrap";
import { organizationApi } from "./api/organization-api";
import { sessionApi } from "./api/session-api";
import { sandboxApi } from "./api/sandbox";
import { communityApi } from "./api/community-api";
import type {
  GitAvailability,
  LocalProjectCloudSourcePreviewResponse,
  LocalProjectCloudSourceUploadResponse,
  VoiceTranscriptionRequest,
  VoiceTranscriptionResponse,
  VoiceTranscriptionStatus,
} from "./api/types";

type ProviderModelsResponse = {
  providerId: string;
  models: ProviderSettings["modelCaches"][string]["models"];
  cache: ProviderSettings["modelCaches"][string];
  query: string | null;
  providers: ProviderSettings;
};

export type OpenAiSubscriptionAuthResponse =
  | {
      providerId: "openai";
      method: "browser";
      url: string;
      redirectUri: string;
      expiresAt: number;
    }
  | {
      providerId: "openai";
      method: "device";
      url: string;
      userCode: string;
      expiresAt: number;
    };

type CodexHistoryTurnInterruptResponse =
  | { interrupted: true }
  | {
      interrupted: false;
      reason: "no_active_openpond_turn" | "turn_not_ready";
    };

export type PreferencesPayload = {
  preferences: AppPreferences;
};

export type RuntimeEventPagePayload = {
  events: Array<{ sequence: number; event: RuntimeEvent }>;
  sessionId: string | null;
  afterSequence: number;
  beforeSequence: number | null;
  nextSequence: number;
  previousSequence: number;
  limit: number;
  hasMore: boolean;
  totalMatchingEvents: number;
  remainingMatchingEvents: number;
};

export type ExtensionMutationPayload = {
  extension: OpenPondExtension;
  catalog: OpenPondExtensionCatalog;
};

export type ExtensionRemovalPayload = {
  removed: OpenPondExtension;
  catalog: OpenPondExtensionCatalog;
};

export {
  openEventStream,
  terminalWebSocketProtocols,
  terminalWebSocketUrl,
} from "./api/api-client";
export { resolveConnection } from "./api/connection";
export type { ClientConnection } from "./api/api-client";
export type {
  GitAvailability,
  LocalProjectCloudSourcePreviewResponse,
  LocalProjectCloudSourceUploadResponse,
  VoiceTranscriptionRequest,
  VoiceTranscriptionResponse,
  VoiceTranscriptionStatus,
} from "./api/types";


export type AutomationOwner = { actorId: string; teamId: string };

function automationPath(scope: AutomationOwner, taskId?: string, publish = false) {
  const task = taskId ? `/${encodeURIComponent(taskId)}` : "";
  return `/v1/saved-work/drafts${task}${publish ? "/publish" : ""}?${new URLSearchParams(scope)}`;
}

export const api = {
  ...communityApi,
  bootstrap: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<BootstrapPayload>(connection, "/v1/bootstrap?refreshCodex=1", { signal }),
  desktopStartup: readDesktopBootstrap,
  desktopProviderSnapshot: (connection: ClientConnection, signal: AbortSignal) =>
    apiFetch<Pick<BootstrapPayload, "account" | "codex" | "providers"> & { workspaceTeamId: string | null }>(
      connection, "/v1/providers/desktop-snapshot", { signal }
    ),
  accountScopeSnapshot: (connection: ClientConnection) =>
    apiFetch<BootstrapPayload>(connection, "/v1/bootstrap?ensureProfile=0&projection=workspace"),
  localProjectActions: (connection: ClientConnection, projectId: string) =>
    apiFetch<{ projectId: string; actions: OpenPondActionCatalogEntry[] }>(
      connection,
      `/v1/projects/${encodeURIComponent(projectId)}/actions`,
    ),
  extensionCatalog: (connection: ClientConnection) =>
    apiFetch<OpenPondExtensionCatalog>(connection, "/v1/extensions"),
  extensionPreview: (
    connection: ClientConnection,
    input: { source: string; ref?: string }
  ) =>
    apiFetch<OpenPondExtensionPreview>(connection, "/v1/extensions/preview", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  extensionAdd: (
    connection: ClientConnection,
    input: { source: string; ref?: string }
  ) =>
    apiFetch<ExtensionMutationPayload>(connection, "/v1/extensions", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  extensionUpdate: (
    connection: ClientConnection,
    extension: Pick<OpenPondExtension, "owner" | "repo">,
    input: { ref?: string } = {}
  ) =>
    apiFetch<ExtensionMutationPayload>(
      connection,
      `/v1/extensions/github/${encodeURIComponent(
        extension.owner
      )}/${encodeURIComponent(extension.repo)}/update`,
      { method: "POST", body: JSON.stringify(input) }
    ),
  extensionUpdateAll: (connection: ClientConnection) =>
    apiFetch<{
      updated: OpenPondExtension[];
      unchanged: OpenPondExtension[];
      failed: Array<{ id: string; error: string }>;
      catalog: OpenPondExtensionCatalog;
    }>(connection, "/v1/extensions/update-all", { method: "POST" }),
  extensionRemove: (
    connection: ClientConnection,
    extension: Pick<OpenPondExtension, "owner" | "repo">
  ) =>
    apiFetch<ExtensionRemovalPayload>(
      connection,
      `/v1/extensions/github/${encodeURIComponent(
        extension.owner
      )}/${encodeURIComponent(extension.repo)}`,
      { method: "DELETE" }
    ),
  skillSourceFile: (
    connection: ClientConnection,
    scope: SkillSourceScope,
    skillName: string,
    filePath: string
  ) =>
    apiFetch<SkillSourceFile>(
      connection,
      `/v1/skills/${scope}/${encodeURIComponent(
        skillName
      )}/source?path=${encodeURIComponent(filePath)}`
    ),
  teamChatMembers: (connection: ClientConnection, teamId: string, signal?: AbortSignal) =>
    apiFetch<{ members: TeamChatMember[] }>(
      connection,
      `/v1/team-chat/members?teamId=${encodeURIComponent(teamId)}`,
      { signal },
    ),
  teamChatAgents: (connection: ClientConnection, teamId: string) =>
    apiFetch<{ agents: TeamChatAgentCatalogEntry[] }>(
      connection,
      `/v1/team-chat/agents?teamId=${encodeURIComponent(teamId)}`
    ),
  teamChatThreads: (connection: ClientConnection, teamId: string) =>
    apiFetch<{ threads: TeamChatThread[] }>(
      connection,
      `/v1/team-chat/threads?teamId=${encodeURIComponent(teamId)}`
    ),
  teamChatRealtimeSession: (connection: ClientConnection, teamId: string) =>
    apiFetch<TeamChatRealtimeSession>(
      connection,
      `/v1/team-chat/realtime-session?teamId=${encodeURIComponent(teamId)}`
    ),
  teamChatEvents: (
    connection: ClientConnection,
    teamId: string,
    input: { after?: number; limit?: number; signal?: AbortSignal } = {}
  ) => {
    const query = new URLSearchParams({ teamId });
    if (input.after != null) query.set("after", String(input.after));
    if (input.limit != null) query.set("limit", String(input.limit));
    return apiFetch<TeamChatEventPage>(
      connection,
      `/v1/team-chat/events?${query.toString()}`,
      { signal: input.signal }
    );
  },
  teamChatGeneral: (connection: ClientConnection, teamId: string) =>
    apiFetch<TeamChatThreadDetail>(
      connection,
      "/v1/team-chat/threads/general",
      {
        method: "POST",
        body: JSON.stringify({ teamId }),
      }
    ),
  teamChatDm: (
    connection: ClientConnection,
    teamId: string,
    otherUserId: string
  ) =>
    apiFetch<TeamChatThreadDetail>(connection, "/v1/team-chat/threads/dm", {
      method: "POST",
      body: JSON.stringify({ teamId, otherUserId }),
    }),
  teamChatThread: (
    connection: ClientConnection,
    teamId: string,
    threadId: string,
    input: { beforeSequence?: number; limit?: number } = {}
  ) => {
    const query = new URLSearchParams({ teamId });
    if (input.beforeSequence != null)
      query.set("beforeSequence", String(input.beforeSequence));
    if (input.limit != null) query.set("limit", String(input.limit));
    return apiFetch<TeamChatThreadDetail>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(
        threadId
      )}?${query.toString()}`
    );
  },
  uploadTeamChatAttachment: (
    connection: ClientConnection,
    threadId: string,
    input: { teamId: string; attachment: ChatAttachment }
  ) =>
    apiFetch<TeamChatAttachment>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(
        threadId
      )}/attachments/upload`,
      { method: "POST", body: JSON.stringify(input) }
    ),
  teamChatAttachmentDownload: (
    connection: ClientConnection,
    teamId: string,
    attachmentId: string
  ) =>
    apiFetch<TeamChatAttachmentDownload>(
      connection,
      `/v1/team-chat/attachments/${encodeURIComponent(
        attachmentId
      )}/download?teamId=${encodeURIComponent(teamId)}`
    ),
  sendTeamChatMessage: (
    connection: ClientConnection,
    threadId: string,
    input: {
      teamId: string;
      body: string;
      clientRequestId: string;
      mentionUserIds?: string[];
      attachmentIds?: string[];
      replyToMessageId?: string | null;
    }
  ) =>
    apiFetch<TeamChatMessage>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(threadId)}/messages`,
      { method: "POST", body: JSON.stringify(input) }
    ),
  createTeamChatAgentRun: (
    connection: ClientConnection,
    threadId: string,
    input: {
      teamId: string;
      body: string;
      clientRequestId: string;
      selectedActionKey?: string | null;
      selectedAgentId?: string | null;
      conversationId?: string | null;
      targetProjectId?: string | null;
      approvalId?: string | null;
    }
  ) =>
    apiFetch<TeamChatAgentRunResult>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(threadId)}/agent-runs`,
      { method: "POST", body: JSON.stringify(input) }
    ),
  teamChatAgentConversation: (
    connection: ClientConnection,
    teamId: string,
    agentRunId: string
  ) =>
    apiFetch<TeamChatAgentConversation>(
      connection,
      `/v1/team-chat/agent-runs/${encodeURIComponent(
        agentRunId
      )}?teamId=${encodeURIComponent(teamId)}`
    ),
  editTeamChatMessage: (
    connection: ClientConnection,
    threadId: string,
    messageId: string,
    input: { teamId: string; body: string }
  ) =>
    apiFetch<TeamChatMessage>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(
        threadId
      )}/messages/${encodeURIComponent(messageId)}`,
      { method: "PATCH", body: JSON.stringify(input) }
    ),
  deleteTeamChatMessage: (
    connection: ClientConnection,
    threadId: string,
    messageId: string,
    teamId: string
  ) =>
    apiFetch<TeamChatMessage>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(
        threadId
      )}/messages/${encodeURIComponent(messageId)}`,
      { method: "DELETE", body: JSON.stringify({ teamId }) }
    ),
  markTeamChatRead: (
    connection: ClientConnection,
    threadId: string,
    teamId: string,
    sequence: number
  ) =>
    apiFetch<{ sequence: number }>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(threadId)}/read`,
      { method: "POST", body: JSON.stringify({ teamId, sequence }) }
    ),
  setTeamChatThreadMuted: (
    connection: ClientConnection,
    threadId: string,
    teamId: string,
    muted: boolean
  ) =>
    apiFetch<TeamChatThreadMuteResult>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(threadId)}/mute`,
      { method: "POST", body: JSON.stringify({ teamId, muted }) }
    ),
  createTeamChatAiThread: (
    connection: ClientConnection,
    threadId: string,
    input: {
      teamId: string;
      body: string;
      clientRequestId: string;
      providerId: string;
      modelId: string;
    }
  ) =>
    apiFetch<TeamChatHostedAiThread>(
      connection,
      `/v1/team-chat/threads/${encodeURIComponent(threadId)}/ai-threads`,
      { method: "POST", body: JSON.stringify(input) }
    ),
  teamChatAiThread: (
    connection: ClientConnection,
    teamId: string,
    conversationId: string
  ) =>
    apiFetch<TeamChatHostedAiThread>(
      connection,
      `/v1/team-chat/ai-threads/${encodeURIComponent(
        conversationId
      )}?teamId=${encodeURIComponent(teamId)}`
    ),
  sendTeamChatAiTurn: (
    connection: ClientConnection,
    conversationId: string,
    input: {
      teamId: string;
      body: string;
      clientRequestId: string;
      providerId: string;
      modelId: string;
    }
  ) =>
    apiFetch<TeamChatHostedAiThread>(
      connection,
      `/v1/team-chat/ai-threads/${encodeURIComponent(conversationId)}/turns`,
      { method: "POST", body: JSON.stringify(input) }
    ),
  executeTeamChatAiTurn: (
    connection: ClientConnection,
    turnId: string,
    teamId: string
  ) =>
    apiFetch<{ accepted: true }>(
      connection,
      `/v1/team-chat/ai-turns/${encodeURIComponent(turnId)}/execute`,
      { method: "POST", body: JSON.stringify({ teamId }) }
    ),
  cancelTeamChatAiTurnExecution: (
    connection: ClientConnection,
    turnId: string,
    teamId: string
  ) =>
    apiFetch<{ cancelled: boolean }>(
      connection,
      `/v1/team-chat/ai-turns/${encodeURIComponent(turnId)}/execute/cancel`,
      { method: "POST", body: JSON.stringify({ teamId }) }
    ),
  usage: (
    connection: ClientConnection,
    input: {
      range?: "7d" | "30d" | "90d" | "all";
      visibility?: UsageVisibilityFilter;
      status?: UsageStatusFilter;
      provider?: UsageSummaryResponse["filters"]["provider"];
      model?: string | null;
    } = {},
    signal?: AbortSignal,
  ) => {
    const params = usageSearchParams(input);
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<UsageSummaryResponse>(connection, `/v1/usage${query}`, { signal });
  },
  usageRecords: (
    connection: ClientConnection,
    input: {
      range?: "7d" | "30d" | "90d" | "all";
      visibility?: UsageVisibilityFilter;
      status?: UsageStatusFilter;
      provider?: UsageSummaryResponse["filters"]["provider"];
      model?: string | null;
      sessionId?: string | null;
      turnId?: string | null;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) => {
    const params = usageSearchParams(input);
    if (input.sessionId) params.set("sessionId", input.sessionId);
    if (input.turnId) params.set("turnId", input.turnId);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<UsageRecordsResponse>(
      connection,
      `/v1/usage/records${query}`,
      { signal },
    );
  },
  usageTurnCache: (
    connection: ClientConnection,
    sessionId: string,
  ) => apiFetch<UsageTurnCacheResponse>(
    connection,
    `/v1/usage/turn-cache?sessionId=${encodeURIComponent(sessionId)}`,
  ),
  runtimeEventsPage: (
    connection: ClientConnection,
    input: {
      sessionId?: string | null;
      afterSequence?: number;
      beforeSequence?: number | null;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams();
    if (input.sessionId) params.set("sessionId", input.sessionId);
    if (input.afterSequence !== undefined)
      params.set("afterSequence", String(input.afterSequence));
    if (input.beforeSequence !== undefined && input.beforeSequence !== null) {
      params.set("beforeSequence", String(input.beforeSequence));
    }
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<RuntimeEventPagePayload>(
      connection,
      `/v1/events/page${query}`,
      { signal },
    );
  },
  sessionFiles: (connection: ClientConnection, sessionId: string) =>
    apiFetch<SessionFilesResponse>(connection, `/v1/sessions/${encodeURIComponent(sessionId)}/files`),
  workOutputs: (connection: ClientConnection) =>
    apiFetch<WorkOutputsResponse>(connection, "/v1/work/outputs"),
  trainingHarnessReleases: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<Array<{ id: string; contentHash: string; workspaceName: string }>>(connection, "/v1/harness/training-releases", { signal }),
  harnessHistory: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<HarnessHistoryPayload>(connection, "/v1/harness", { signal }),
  refinerHistory: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<RefinerHistoryPayload>(connection, "/v1/refiner", { signal }),
  updateRefinerProfile: (connection: ClientConnection, input: UpdateRefinerProfileRequest) =>
    apiFetch<RefinerHistoryPayload>(connection, "/v1/refiner/update", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  activateRefinerRelease: (connection: ClientConnection, input: ActivateRefinerReleaseRequest) =>
    apiFetch<RefinerHistoryPayload>(connection, "/v1/refiner/activate", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  rollbackRefinerRelease: (connection: ClientConnection, input: ActivateRefinerReleaseRequest) =>
    apiFetch<RefinerHistoryPayload>(connection, "/v1/refiner/rollback", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateHarnessBackgroundReview: (
    connection: ClientConnection,
    input: HarnessBackgroundReviewRequest,
  ) => apiFetch<HarnessBackgroundReviewResponse>(connection, "/v1/harness/background-review", {
    method: "POST",
    body: JSON.stringify(input),
  }),
  reviewHarnessEvaluation: (
    connection: ClientConnection,
    input: HarnessEvaluationReviewRequest,
  ) => apiFetch<HarnessEvaluationReviewResponse>(connection, "/v1/harness/evaluation-review", {
    method: "POST",
    body: JSON.stringify(input),
  }),
  updateHarnessEvaluationReviewSchedule: (
    connection: ClientConnection,
    input: HarnessEvaluationReviewScheduleRequest,
  ) => apiFetch<HarnessEvaluationReviewScheduleResponse>(
    connection,
    "/v1/harness/evaluation-review/settings",
    { method: "POST", body: JSON.stringify(input) },
  ),
  harnessReleaseDiff: (
    connection: ClientConnection,
    input: HarnessReleaseDiffRequest,
  ) => apiFetch<HarnessReleaseDiffPayload>(connection, "/v1/harness/diff", {
    method: "POST",
    body: JSON.stringify(input),
  }),
  rollbackHarness: (
    connection: ClientConnection,
    input: HarnessRollbackRequest,
  ) => apiFetch<HarnessRollbackResponse>(connection, "/v1/harness/rollback", {
    method: "POST",
    body: JSON.stringify(input),
  }),
  reviewHarnessProposal: (
    connection: ClientConnection,
    input: HarnessProposalReviewRequest,
  ) => apiFetch<HarnessProposalReviewResponse>(connection, "/v1/harness/review", {
    method: "POST",
    body: JSON.stringify(input),
  }),
  runSubagentLifecycleAction: (
    connection: ClientConnection,
    runId: string,
    input: SubagentLifecycleActionRequest
  ) =>
    apiFetch<SubagentLifecycleActionResponse>(
      connection,
      `/v1/subagents/${encodeURIComponent(runId)}/lifecycle`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  trainingState: async (connection: ClientConnection, profileId: string, signal: AbortSignal, selection: string) => {
    const [{ TrainingStateResponseSchema }, response] = await Promise.all([
      import("./api/chat-training-state"),
      apiFetch<TrainingStateResponse>(
        connection,
        `/v1/training?profileId=${encodeURIComponent(profileId)}&${selection}&tasksets=library`,
        { signal },
      ),
    ]);
    const state = TrainingStateResponseSchema.parse(response);
    state.tasksets = state.modelTasksets.filter(taskset => taskset.profileId === profileId);
    return state;
  },
  chatTrainingCreation: async (connection: ClientConnection, profileId: string, sessionId: string, signal: AbortSignal) => {
    const [{ ChatTrainingStateSchema }, response] = await Promise.all([
      import("./api/chat-training-state"),
      apiFetch(connection, `/v1/training?profileId=${encodeURIComponent(profileId)}&chatSessionId=${encodeURIComponent(sessionId)}`, { signal }),
    ]);
    return ChatTrainingStateSchema.parse(response);
  },
  trainingActivity: (connection: ClientConnection, profileId: string, signal?: AbortSignal) =>
    apiFetch<TrainingActivityResponse>(
      connection,
      `/v1/training/activity?profileId=${encodeURIComponent(profileId)}`,
      { signal }
    ),
  portableTrainingCatalog: (
    connection: ClientConnection,
    query = "",
    method?: "sft" | "dpo" | "grpo" | "ppo"
  ) => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("query", query.trim());
    if (method) params.set("method", method);
    return apiFetch<TrainingCatalog>(
      connection,
      `/v1/training/catalog${params.size ? `?${params.toString()}` : ""}`
    );
  },
  datasetCatalog: (connection: ClientConnection, profileId: string, signal?: AbortSignal) =>
    apiFetch<DatasetCatalogResponse>(
      connection,
      `/v1/training/datasets?profileId=${encodeURIComponent(profileId)}`, { signal },
    ),
  trainingRunDetail: (
    connection: ClientConnection,
    jobId: string,
    options: { includeEvaluation?: boolean; refresh?: boolean; signal?: AbortSignal } = {},
  ) =>
    apiFetch<TrainingRunDetail>(
      connection,
      `/v1/training/jobs/${encodeURIComponent(jobId)}/detail?evaluation=${
        options.includeEvaluation === false ? "false" : "true"
      }&refresh=${options.refresh === false ? "false" : "true"}`,
      { signal: options.signal },
    ),
  candidateReview: (connection: ClientConnection, id: string, refresh = false, scope: "models" | "jobs" = "models") => apiFetch<ManagedCandidateReview | null>(connection, `/v1/training/${scope}/${encodeURIComponent(id)}/candidate-decision?refresh=${refresh}`),
  recordCandidateReview: (connection: ClientConnection, id: string, review: TrainingCandidateDecisionRequest, scope: "models" | "jobs" = "models") => apiFetch<ManagedCandidateReview>(connection, `/v1/training/${scope}/${encodeURIComponent(id)}/candidate-decision`, { method: "POST", body: JSON.stringify(review) }),
  candidateReviewHistory: (connection: ClientConnection, id: string, decision: { id: string; contentHash: string }, scope: "models" | "jobs" = "models") => apiFetch<TrainingCandidateDecision>(connection, `/v1/training/${scope}/${encodeURIComponent(id)}/candidate-decision-history?decisionId=${encodeURIComponent(decision.id)}&decisionHash=${decision.contentHash}`),
  trainingEvaluationTasks: async (
    connection: ClientConnection,
    jobId: string,
    evaluation: { id: string; contentHash: string },
    cursor?: string,
  ): Promise<TrainingEvaluationTaskPage> => {
    const query = new URLSearchParams({ limit: "25" });
    if (cursor) query.set("cursor", cursor);
    return apiFetch<TrainingEvaluationTaskPage>(connection,
      `/v1/training/jobs/${encodeURIComponent(jobId)}/evaluations/${encodeURIComponent(evaluation.id)}/tasks?${query}`,
    );
  },
  trainingRequest: <T>(
    connection: ClientConnection,
    path: string,
    input: unknown,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "POST"
  ) =>
    apiFetch<T>(connection, `/v1/training${path}`, {
      method,
      body:
        method === "GET" || method === "DELETE"
          ? undefined
          : JSON.stringify(input),
    }),
  datasetStorageState: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<DatasetStorageState>(connection, "/v1/settings/dataset-storage", { signal }),
  updateDatasetStorage: (connection: ClientConnection, datasetStorePath: string) =>
    apiFetch<DatasetStorageState>(connection, "/v1/settings/dataset-storage", {
      method: "PATCH",
      body: JSON.stringify({ datasetStorePath }),
    }),
  hostedSavedWork: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<unknown>(connection, "/v1/saved-work", { signal }).then(DesktopHostedSavedWorkResponseSchema.parse),
  automationActions: (connection: ClientConnection, owner: AutomationOwner, signal: AbortSignal) =>
    apiFetch<{ actions: AutomationActionOption[] }>(connection, "/v1/saved-work/actions?" + new URLSearchParams(owner), { signal }),
  automationDrafts: (connection: ClientConnection, owner: AutomationOwner, signal?: AbortSignal) =>
    apiFetch<{ drafts: AutomationDraft[] }>(connection, automationPath(owner), { signal }),
  automationDraft: (connection: ClientConnection, owner: AutomationOwner, taskId: string) =>
    apiFetch<{ draft: AutomationDraft }>(
      connection, automationPath(owner, taskId),
    ),
  createAutomationDraft: (connection: ClientConnection, owner: AutomationOwner, input: CreateAutomationDraftRequest) =>
    apiFetch<{ draft: AutomationDraft }>(connection, automationPath(owner), {
      method: "POST",
      body: JSON.stringify(input),
    }),
  saveAutomationDraft: (connection: ClientConnection, owner: AutomationOwner, taskId: string, input: SaveAutomationDraftRequest) =>
    apiFetch<{ draft: AutomationDraft }>(
      connection, automationPath(owner, taskId),
      { method: "PATCH", body: JSON.stringify(input) },
    ),
  publishAutomationDraft: (connection: ClientConnection, owner: AutomationOwner, taskId: string, input: PublishAutomationDraftRequest) =>
    apiFetch<{ draft: AutomationDraft; definitionId: string; scheduleId: string | null; webhookSecretAccepted: boolean }>(
      connection, automationPath(owner, taskId, true),
      { method: "POST", body: JSON.stringify(input) },
    ),
  runPublishedAutomation: (connection: ClientConnection, definitionId: string, clientRequestId: string) =>
    apiFetch<{ runId: string; conversationId: string }>(
      connection, `/v1/saved-work/definitions/${encodeURIComponent(definitionId)}/run`,
      { method: "POST", body: JSON.stringify({ clientRequestId }) },
    ),
  createHostedSavedWork: (
    connection: ClientConnection,
    input: CreateHostedSavedWorkRequest
  ) =>
    apiFetch<Record<string, unknown>>(connection, "/v1/saved-work", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateHostedSavedWork: (
    connection: ClientConnection,
    teamId: string,
    scheduleId: string,
    input: UpdateHostedSavedWorkRequest
  ) =>
    apiFetch<Record<string, unknown>>(
      connection,
      `/v1/saved-work/schedules/${encodeURIComponent(scheduleId)}?teamId=${encodeURIComponent(teamId)}`,
      { method: "PATCH", body: JSON.stringify(input) }
    ),
  deleteHostedSavedWork: (
    connection: ClientConnection,
    teamId: string,
    scheduleId: string
  ) =>
    apiFetch<Record<string, unknown>>(
      connection,
      `/v1/saved-work/schedules/${encodeURIComponent(scheduleId)}?teamId=${encodeURIComponent(teamId)}`,
      { method: "DELETE" }
    ),
  runHostedSavedWork: (
    connection: ClientConnection,
    teamId: string,
    scheduleId: string,
    clientRequestId: string
  ) =>
    apiFetch<Record<string, unknown>>(
      connection,
      `/v1/saved-work/schedules/${encodeURIComponent(scheduleId)}/run?teamId=${encodeURIComponent(teamId)}`,
      { method: "POST", body: JSON.stringify({ clientRequestId }) }
    ),
  chatWorkflows: (
    connection: ClientConnection,
    sessionId?: string | null,
    signal?: AbortSignal,
  ) => {
    const query = sessionId
      ? `?sessionId=${encodeURIComponent(sessionId)}`
      : "";
    return apiFetch<ChatWorkflowsResponse>(
      connection,
      `/v1/chat-workflows${query}`,
      { signal },
    );
  },
  createChatWorkflow: (
    connection: ClientConnection,
    input: CreateChatWorkflowRequest,
  ) =>
    apiFetch<{ workflow: ChatWorkflowsResponse["workflows"][number] }>(connection, "/v1/chat-workflows", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateChatWorkflow: (
    connection: ClientConnection,
    workflowId: string,
    input: UpdateChatWorkflowRequest,
  ) =>
    apiFetch<Record<string, unknown>>(
      connection,
      `/v1/chat-workflows/${encodeURIComponent(workflowId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),
  deleteChatWorkflow: (
    connection: ClientConnection,
    workflowId: string,
  ) =>
    apiFetch<Record<string, unknown>>(
      connection,
      `/v1/chat-workflows/${encodeURIComponent(workflowId)}`,
      { method: "DELETE" },
    ),
  runChatWorkflow: (
    connection: ClientConnection,
    workflowId: string,
  ) =>
    apiFetch<Record<string, unknown>>(
      connection,
      `/v1/chat-workflows/${encodeURIComponent(workflowId)}/run`,
      { method: "POST", body: JSON.stringify({}) },
    ),
  retryChatWorkflowDelivery: (connection: ClientConnection, workflowId: string, runId: string) =>
    apiFetch<Record<string, unknown>>(
      connection, `/v1/chat-workflows/${encodeURIComponent(workflowId)}/runs/${encodeURIComponent(runId)}/retry-delivery`,
      { method: "POST" },
    ),
  localAgentSchedules: (
    connection: ClientConnection,
    input: { localProjectId?: string | null } = {},
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams();
    if (input.localProjectId)
      params.set("localProjectId", input.localProjectId);
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<LocalAgentSchedulesResponse>(
      connection,
      `/v1/local-agent-schedules${query}`,
      { signal },
    );
  },
  syncLocalAgentSchedules: (connection: ClientConnection) =>
    apiFetch<LocalAgentSchedulesResponse>(
      connection,
      "/v1/local-agent-schedules/sync",
      {
        method: "POST",
        body: JSON.stringify({}),
      }
    ),
  patchLocalAgentSchedule: (
    connection: ClientConnection,
    scheduleId: string,
    input: PatchLocalAgentScheduleRequest
  ) =>
    apiFetch<{ schedule: LocalAgentSchedulesResponse["schedules"][number] }>(
      connection,
      `/v1/local-agent-schedules/${encodeURIComponent(scheduleId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  runLocalAgentSchedule: (
    connection: ClientConnection,
    scheduleId: string,
    input: LocalAgentScheduleRunNowRequest = {}
  ) =>
    apiFetch<LocalAgentScheduleRunResponse>(
      connection,
      `/v1/local-agent-schedules/${encodeURIComponent(scheduleId)}/run`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  localAgentScheduleRuns: (
    connection: ClientConnection,
    scheduleId: string,
    input: { limit?: number } = {},
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams();
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<LocalAgentScheduleRunsResponse>(
      connection,
      `/v1/local-agent-schedules/${encodeURIComponent(scheduleId)}/runs${query}`,
      { signal },
    );
  },
  refreshOpenPondAccounts: (connection: ClientConnection) =>
    apiFetch<BootstrapPayload>(connection, "/v1/openpond/accounts/refresh", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  refreshOpenPondAccount: (connection: ClientConnection) =>
    apiFetch<{
      account: BootstrapPayload["account"];
      accountMeta: BootstrapPayload["accountMeta"];
    }>(connection, "/v1/openpond/account?refresh=1"),
  loadMoreOpenPondApps: (
    connection: ClientConnection,
    input: { offset: number; limit: number }
  ) =>
    apiFetch<{
      bootstrap: BootstrapPayload;
      addedCount: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    }>(
      connection,
      `/v1/openpond/apps/more?offset=${encodeURIComponent(
        String(input.offset)
      )}&limit=${encodeURIComponent(String(input.limit))}`
    ),
  switchOpenPondAccount: (
    connection: ClientConnection,
    input: SwitchOpenPondAccountRequest
  ) =>
    apiFetch<BootstrapPayload>(connection, "/v1/openpond/accounts/switch", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  removeOpenPondAccount: (
    connection: ClientConnection,
    input: RemoveOpenPondAccountRequest
  ) =>
    apiFetch<BootstrapPayload>(connection, "/v1/openpond/accounts", {
      method: "DELETE",
      body: JSON.stringify(input),
    }),
  signOutOpenPondAccount: (connection: ClientConnection) =>
    apiFetch<BootstrapPayload>(connection, "/v1/openpond/accounts/logout", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  saveOpenPondAccount: (
    connection: ClientConnection,
    input: SaveOpenPondAccountRequest
  ) =>
    apiFetch<BootstrapPayload>(connection, "/v1/openpond/accounts/login", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateOpenPondAccountConfig: (
    connection: ClientConnection,
    input: UpdateOpenPondAccountConfigRequest
  ) =>
    apiFetch<BootstrapPayload>(connection, "/v1/openpond/accounts/config", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  savePreferences: (
    connection: ClientConnection,
    input: UpdateAppPreferencesRequest
  ) =>
    apiFetch<PreferencesPayload>(connection, "/v1/preferences", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  saveProviderSettings: (
    connection: ClientConnection,
    input: UpdateProviderSettingsRequest
  ) =>
    apiFetch<ProviderSettings>(connection, "/v1/providers", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  providerSettings: (connection: ClientConnection) =>
    apiFetch<ProviderSettings>(connection, "/v1/providers"),
  codexModelCatalog: (connection: ClientConnection) =>
    apiFetch<{ cache: ProviderSettings["modelCaches"][string] | null }>(connection, "/v1/providers/codex/catalog"),
  loadProviderModels: (
    connection: ClientConnection,
    providerId: string,
    input: { query?: string | null; limit?: number } = {}
  ) => {
    const params = new URLSearchParams();
    if (input.query?.trim()) params.set("query", input.query.trim());
    if (input.limit) params.set("limit", String(input.limit));
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<ProviderModelsResponse>(
      connection,
      `/v1/providers/${encodeURIComponent(providerId)}/models${query}`
    );
  },
  refreshProviderModels: (
    connection: ClientConnection,
    providerId: string,
    input: ProviderModelsRefreshRequest
  ) =>
    apiFetch<ProviderModelsResponse>(
      connection,
      `/v1/providers/${encodeURIComponent(providerId)}/models`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  saveProviderCredential: (
    connection: ClientConnection,
    providerId: string,
    input: ProviderCredentialWriteRequest
  ) =>
    apiFetch<ProviderSettings>(
      connection,
      `/v1/providers/${encodeURIComponent(providerId)}/credential`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      }
    ),
  deleteProviderCredential: (
    connection: ClientConnection,
    providerId: string,
    input: ProviderCredentialDeleteRequest
  ) =>
    apiFetch<ProviderSettings>(
      connection,
      `/v1/providers/${encodeURIComponent(providerId)}/credential`,
      {
        method: "DELETE",
        body: JSON.stringify(input),
      }
    ),
  startOpenAiSubscriptionAuth: (
    connection: ClientConnection,
    input: { method: "browser" | "device" }
  ) =>
    apiFetch<OpenAiSubscriptionAuthResponse>(
      connection,
      "/v1/providers/openai/subscription-auth",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  validateProviderCredential: (
    connection: ClientConnection,
    providerId: string,
    input: ProviderValidationRequest
  ) =>
    apiFetch<{
      providerId: string;
      ok: boolean;
      live: boolean;
      baseUrl: string | null;
      modelId: string | null;
      credential: ProviderSettings["statuses"][string]["credential"];
      errors: string[];
      providers: ProviderSettings;
    }>(connection, `/v1/providers/${encodeURIComponent(providerId)}/validate`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  savePersonalization: (
    connection: ClientConnection,
    input: UpdatePersonalizationRequest
  ) =>
    apiFetch<BootstrapPayload>(connection, "/v1/personalization", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  recordClientDiagnostic: (
    connection: ClientConnection,
    input: RecordClientDiagnosticRequest
  ) =>
    apiFetch<{ diagnostic: RuntimeEvent }>(
      connection,
      "/v1/diagnostics/client",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  profileCurrent: (connection: ClientConnection) =>
    apiFetch<BootstrapPayload["profile"]>(connection, "/v1/profile"),
  profileCatalog: (connection: ClientConnection) =>
    apiFetch<OpenPondProfileLibrary>(connection, "/v1/profile/catalog"),
  availableProfileWorkflows: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<ProfileWorkflowDiscovery | null>(connection, "/v1/profile/workflows?optional=true", { signal }),
  profileWorkflows: (connection: ClientConnection) =>
    apiFetch<ProfileWorkflowDiscovery>(connection, "/v1/profile/workflows"),
  profileEvaluations: (connection: ClientConnection) =>
    apiFetch<ProfileEvaluationDiscovery>(connection, "/v1/profile/evaluations"),
  profileEvaluationDiscovery: (connection:ClientConnection,profileRef:OpenPondProfileRef,signal?:AbortSignal) =>
    apiFetch<ProfileEvaluationDiscovery>(connection,"/v1/profile/evaluations/discover",{
      method:"POST",body:JSON.stringify({profileRef}),signal,
    }),
  profileEvaluationPrepare: (connection: ClientConnection, request: ProfileEvaluationRunRequest) =>
    apiFetch<ProfileEvaluationPreparedRun>(connection, "/v1/profile/evaluations/prepare", {
      method: "POST",
      body: JSON.stringify(request),
    }),
  profileEvaluationRun: (connection: ClientConnection, request: ProfileEvaluationRunRequest) =>
    apiFetch<ProfileEvaluationDiscovery["runs"][number]>(connection, "/v1/profile/evaluations/run", {
      method: "POST",
      body: JSON.stringify(request),
    }),
  profileEvaluationRunSuite: (connection: ClientConnection, request: ProfileEvaluationSuiteRunRequest) =>
    apiFetch<ProfileEvaluationDiscovery["suiteRuns"][number]>(connection, "/v1/profile/evaluations/run-suite", {
      method: "POST",
      body: JSON.stringify(request),
    }),
  profileEvaluationCompare: (connection: ClientConnection, runIds: string[]) =>
    apiFetch<ProfileEvaluationComparison>(connection, "/v1/profile/evaluations/compare", {
      method: "POST",
      body: JSON.stringify({ id: `comparison-${crypto.randomUUID()}`, runIds }),
    }),
  profileEvaluationSaveReport: (connection: ClientConnection, evidenceKind: "run" | "suite" | "comparison", evidenceId: string) =>
    apiFetch<ProfileEvaluationReport>(connection, "/v1/profile/evaluations/reports", {
      method: "POST",
      body: JSON.stringify({ id: `report-${crypto.randomUUID()}`, evidenceKind, evidenceId }),
    }),
  profileSelect: (connection: ClientConnection, ref: OpenPondProfileRef) =>
    apiFetch<{
      profile: BootstrapPayload["profile"];
      library: OpenPondProfileLibrary;
    }>(connection, "/v1/profile/select", {
      method: "POST",
      body: JSON.stringify({ ref }),
    }),
  profileRemove: (connection: ClientConnection, ref: OpenPondProfileRef) =>
    apiFetch<OpenPondProfileLibrary>(connection, "/v1/profile/remove", {
      method: "POST",
      body: JSON.stringify({ ref }),
    }),
  profilePublicationPreview: (
    connection: ClientConnection,
    input: OpenPondProfilePublicationPreviewRequest
  ) =>
    apiFetch<OpenPondProfilePublicationPreview>(
      connection,
      "/v1/profile/publication/preview",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  profilePublicationPublish: (
    connection: ClientConnection,
    input: OpenPondProfilePublicationPublishRequest
  ) =>
    apiFetch<OpenPondProfilePublicationResult>(
      connection,
      "/v1/profile/publication/publish",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  profileInstall: (
    connection: ClientConnection,
    input: {
      source: "github" | "openpond_git";
      repositoryId: string;
      url?: string | null;
      profile?: string | null;
    }
  ) =>
    apiFetch<{
      profile: BootstrapPayload["profile"];
      library: OpenPondProfileLibrary;
    }>(connection, "/v1/profile/install", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  profileUpdate: (connection: ClientConnection, ref: OpenPondProfileRef) =>
    apiFetch<{
      profile: BootstrapPayload["profile"];
      library: OpenPondProfileLibrary;
    }>(connection, "/v1/profile/update", {
      method: "POST",
      body: JSON.stringify({ ref }),
    }),
  profileInit: (
    connection: ClientConnection,
    input: {
      path?: string | null;
      profile?: string | null;
      template?: string | null;
      force?: boolean;
    }
  ) =>
    apiFetch<BootstrapPayload["profile"]>(connection, "/v1/profile/init", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  profileLoad: (
    connection: ClientConnection,
    input: { path: string; profile?: string | null }
  ) =>
    apiFetch<BootstrapPayload["profile"]>(connection, "/v1/profile/load", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  profileCheck: (
    connection: ClientConnection,
    input: { kind?: string | null }
  ) =>
    apiFetch<BootstrapPayload["profile"]>(connection, "/v1/profile/check", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  profileAgentRename: (
    connection: ClientConnection,
    agentId: string,
    input: { name: string }
  ) =>
    apiFetch<BootstrapPayload["profile"]>(
      connection,
      `/v1/profile/agents/${encodeURIComponent(agentId)}/name`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  profileCommit: (
    connection: ClientConnection,
    input: { message?: string | null }
  ) =>
    apiFetch<{
      committed: boolean;
      stdout: string;
      stderr: string;
      state: BootstrapPayload["profile"];
    }>(connection, "/v1/profile/commit", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  profilePush: (
    connection: ClientConnection,
    input: {
      teamId: string;
      trainingSourceRevision?: string;
      ensureHosted?: boolean;
      force?: boolean;
      message?: string | null;
      hostedSourceAgentId?: string | null;
      hostedSourceProjectId?: string | null;
      hostedSourceChecks?: boolean;
      hostedSourceDispatch?: "request_only" | "coding_core" | null;
      publishHostedSource?: boolean;
      hostedCheckKind?: string | null;
      hostedRunAgentId?: string | null;
      hostedRunIdempotencyKey?: string | null;
      hostedRunInput?: Record<string, unknown> | null;
      hostedRunRetry?: boolean;
      expectedManifestHash?: string | null;
    }
  ) =>
    apiFetch<{
      profile: unknown;
      localProfile: BootstrapPayload["profile"];
      trainingRelease?: { harnessRelease: ImmutableReleaseRef };
      uploaded?: unknown;
    }>(connection, "/v1/profile/push", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  workspaceLspSettingsStatus: (connection: ClientConnection) =>
    apiFetch<WorkspaceLspSettingsStatusResponse>(
      connection,
      "/v1/lsp/settings-status"
    ),
  workspaceLspRuntimeStatus: (connection: ClientConnection) =>
    apiFetch<WorkspaceLspRuntimeStatusResponse>(connection, "/v1/lsp/status"),
  restartWorkspaceLsp: (connection: ClientConnection) =>
    apiFetch<{ ok: boolean; updatedAt: string }>(
      connection,
      "/v1/lsp/restart",
      {
        method: "POST",
      }
    ),
  remoteAccess: (connection: ClientConnection, signal?: AbortSignal) =>
    apiFetch<RemoteAccessStatus>(connection, "/v1/remote-access", { signal }),
  enableRemoteAccess: (connection: ClientConnection) =>
    apiFetch<RemoteAccessToggleResponse>(
      connection,
      "/v1/remote-access/enable",
      {
        method: "POST",
      }
    ),
  disableRemoteAccess: (connection: ClientConnection) =>
    apiFetch<RemoteAccessToggleResponse>(
      connection,
      "/v1/remote-access/disable",
      {
        method: "POST",
      }
    ),
  voiceTranscriptionStatus: (
    connection: ClientConnection,
    options: { signal?: AbortSignal } = {}
  ) =>
    apiFetch<VoiceTranscriptionStatus>(
      connection,
      "/v1/audio/transcriptions/status",
      { signal: options.signal }
    ),
  transcribeVoice: (
    connection: ClientConnection,
    input: VoiceTranscriptionRequest,
    options: { signal?: AbortSignal } = {}
  ) =>
    apiFetch<VoiceTranscriptionResponse>(
      connection,
      "/v1/audio/transcriptions",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options.signal,
      }
    ),
  createSession: (connection: ClientConnection, input: CreateSessionRequest) =>
    apiFetch<Session>(connection, "/v1/sessions", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  patchSession: (
    connection: ClientConnection,
    sessionId: string,
    input: PatchSessionRequest
  ) =>
    apiFetch<Session>(connection, `/v1/sessions/${sessionId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  codexHistoryThread: (
    connection: ClientConnection,
    sessionId: string,
    input: { limit?: number; tail?: boolean } = {}
  ) => {
    const params = new URLSearchParams();
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    if (input.tail) params.set("tail", "1");
    const query = params.size ? `?${params.toString()}` : "";
    return apiFetch<{ session: Session; events: RuntimeEvent[] }>(
      connection,
      `/v1/codex-history/${encodeURIComponent(sessionId)}${query}`
    );
  },
  codexHistoryThreadIncremental: (
    connection: ClientConnection,
    sessionId: string,
    input: {
      afterEventId?: string;
      limit?: number;
      revision?: string;
      tail?: boolean;
      priority?: RequestPriority;
      projection?: "sidebar";
    } = {}
  ) => {
    const params = new URLSearchParams({ incremental: "1" });
    if (input.projection) params.set("projection", input.projection);
    if (input.afterEventId) params.set("afterEventId", input.afterEventId);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    if (input.revision) params.set("revision", input.revision);
    if (input.tail) params.set("tail", "1");
    return apiFetch<
      | { unchanged: true; revision: string; watching?: boolean }
      | {
          unchanged: false;
          watching?: boolean;
          revision: string;
          reset: boolean;
          session: Session;
          events: RuntimeEvent[];
        }
    >(
      connection,
      `/v1/codex-history/${encodeURIComponent(sessionId)}?${params.toString()}`,
      { priority: input.priority },
    );
  },
  sendCodexHistoryTurn: (
    connection: ClientConnection,
    sessionId: string,
    input: SendTurnRequest
  ) =>
    apiFetch<{ session: Session; events: RuntimeEvent[] }>(
      connection,
      `/v1/codex-history/${encodeURIComponent(sessionId)}/turns`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  interruptCodexHistoryTurn: (
    connection: ClientConnection,
    sessionId: string
  ) =>
    apiFetch<CodexHistoryTurnInterruptResponse>(
      connection,
      `/v1/codex-history/${encodeURIComponent(sessionId)}/turns/interrupt`,
      {
        method: "POST",
      }
    ),
  patchSidebarAppPreference: (
    connection: ClientConnection,
    appId: string,
    input: PatchSidebarAppPreferenceRequest
  ) =>
    apiFetch<SidebarAppPreference>(
      connection,
      `/v1/sidebar/apps/${encodeURIComponent(appId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  reorderSidebarApps: (
    connection: ClientConnection,
    input: ReorderSidebarAppsRequest
  ) =>
    apiFetch<SidebarAppPreferences>(connection, "/v1/sidebar/apps/reorder", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  sidebarFiles: (connection: ClientConnection) =>
    apiFetch<SidebarFileBookmarksResponse>(connection, "/v1/sidebar/files"),
  patchSidebarFile: (
    connection: ClientConnection,
    input: PatchSidebarFileBookmarkRequest
  ) =>
    apiFetch<SidebarFileBookmarksResponse>(connection, "/v1/sidebar/files", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  workspaceStatus: (
    connection: ClientConnection,
    appId: string,
    ensure = false,
    options: { signal?: AbortSignal } = {}
  ) =>
    apiFetch<WorkspaceState>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}${ensure ? "?ensure=1" : ""}`,
      { signal: options.signal }
    ),
  createWorkspaceBranch: (
    connection: ClientConnection,
    appId: string,
    input: WorkspaceBranchRequest
  ) =>
    apiFetch<WorkspaceState>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/branches`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  checkoutWorkspaceBranch: (
    connection: ClientConnection,
    appId: string,
    input: WorkspaceBranchRequest
  ) =>
    apiFetch<WorkspaceState>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/branch`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  workspaceDiff: (
    connection: ClientConnection,
    appId: string,
    options: { signal?: AbortSignal; refresh?: boolean } = {}
  ) =>
    apiFetch<WorkspaceDiffSummary>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/diff${options.refresh ? "?refresh=1" : ""}`,
      { signal: options.signal }
    ),
  revalidateWorkspaceDiff: (
    connection: ClientConnection,
    appId: string,
    previous: RevalidatedApiData<WorkspaceDiffSummary> | undefined,
    options: { signal?: AbortSignal; refresh?: boolean } = {},
  ) =>
    apiFetchRevalidated(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/diff${options.refresh ? "?refresh=1" : ""}`,
      previous,
      options.signal,
    ),
  resolveWorkspaceFile: (connection: ClientConnection, appId: string, path: string) =>
    apiFetch<import("@openpond/contracts").WorkspaceFileResolution>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/resolve-file?path=${encodeURIComponent(path)}`,
    ),
  workspaceFileVersion: (connection: ClientConnection, appId: string, path: string) =>
    apiFetch<{ exists: boolean; revision: string | null }>(connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/file-version?path=${encodeURIComponent(path)}`),
  workspaceFile: (connection: ClientConnection, appId: string, path: string) =>
    apiFetch<WorkspaceDiffFile>(
      connection,
      `/v1/workspaces/${encodeURIComponent(
        appId
      )}/file?path=${encodeURIComponent(path)}`
    ),
  saveWorkspaceFile: (
    connection: ClientConnection,
    appId: string,
    input: SaveWorkspaceFileRequest
  ) =>
    apiFetch<WorkspaceDiffFile>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/file`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  signWorkspaceImageUrl: (
    connection: ClientConnection,
    input: { appId: string; path: string }
  ) =>
    apiFetch<{ url: string; expiresAt: number }>(
      connection,
      "/v1/assets/workspace-image-url",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  signLocalImageUrl: (connection: ClientConnection, input: { path: string }) =>
    apiFetch<{ url: string; expiresAt: number }>(
      connection,
      "/v1/assets/local-image-url",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  signLocalVideoUrl: (connection: ClientConnection, input: { path: string }) =>
    apiFetch<{ url: string; expiresAt: number }>(
      connection,
      "/v1/assets/local-video-url",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  signChatAttachmentImageUrl: (
    connection: ClientConnection,
    input: NonNullable<ChatAttachmentSummary["imagePreview"]>,
    options: { signal?: AbortSignal } = {}
  ) =>
    apiFetch<{ url: string; expiresAt: number }>(
      connection,
      "/v1/assets/chat-attachment-image-url",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options.signal,
      }
    ),
  chatAttachmentFile: (
    connection: ClientConnection,
    input: NonNullable<ChatAttachmentSummary["filePreview"]>,
    options: { signal?: AbortSignal } = {}
  ) =>
    apiFetch<{
      path: string;
      contentType: string;
      content: string;
      sizeBytes: number;
    }>(connection, "/v1/assets/chat-attachment-file", {
      method: "POST",
      body: JSON.stringify(input),
      signal: options.signal,
    }),
  workspaceLspTouch: (
    connection: ClientConnection,
    appId: string,
    input: WorkspaceLspTouchRequest,
    options: { signal?: AbortSignal } = {}
  ) =>
    apiFetch<WorkspaceLspDiagnosticsResponse>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/lsp/touch`,
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options.signal,
      }
    ),
  workspaceLspAction: (
    connection: ClientConnection,
    appId: string,
    input: WorkspaceLspActionRequest
  ) =>
    apiFetch<WorkspaceLspActionResponse>(
      connection,
      `/v1/workspaces/${encodeURIComponent(appId)}/lsp/action`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  workspaceTemplateConfig: (connection: ClientConnection, appId: string) =>
    apiFetch<WorkspaceTemplateConfigView>(
      connection,
      `/v1/openpond/apps/${encodeURIComponent(appId)}/template-config`
    ),
  ...organizationApi,
  ...sandboxApi,
  createLocalProject: (
    connection: ClientConnection,
    input: CreateLocalProjectRequest
  ) =>
    apiFetch<{
      project: LocalProject;
      bootstrap: BootstrapPayload;
      created?: boolean;
    }>(connection, "/v1/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  changeLocalProjectFolder: (connection: ClientConnection, projectId: string, path: string, action: "add" | "remove") =>
    apiFetch<LocalProject>(connection, `/v1/projects/${encodeURIComponent(projectId)}/folders`, {
      method: "PATCH", body: JSON.stringify({ path, action }),
    }),
  updateLocalProjectAgentSetup: (
    connection: ClientConnection,
    projectId: string,
    input: UpdateLocalProjectAgentSetupRequest
  ) =>
    apiFetch<{ project: LocalProject; bootstrap: BootstrapPayload }>(
      connection,
      `/v1/projects/${encodeURIComponent(projectId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  uploadLocalProjectCloudSource: (
    connection: ClientConnection,
    projectId: string,
    input: UploadLocalProjectCloudSourceRequest
  ) =>
    apiFetch<LocalProjectCloudSourceUploadResponse>(
      connection,
      `/v1/projects/${encodeURIComponent(projectId)}/cloud-source`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  previewLocalProjectCloudSource: async (
    connection: ClientConnection,
    projectId: string,
    input: { branch?: string | null; teamId?: string } = {}
  ) => {
    const query = new URLSearchParams();
    if (input.branch?.trim()) query.set("branch", input.branch.trim());
    if (input.teamId) query.set("teamId", input.teamId);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    const response = await apiFetch<LocalProjectCloudSourcePreviewResponse>(
      connection,
      `/v1/projects/${encodeURIComponent(
        projectId
      )}/cloud-source/preview${suffix}`
    );
    if (!/^[a-f0-9]{64}$/.test(response.preview?.reviewHash ?? ""))
      throw new Error("This server did not return a current upload review.");
    return response;
  },
  deleteLocalProject: (connection: ClientConnection, projectId: string) =>
    apiFetch<BootstrapPayload>(
      connection,
      `/v1/projects/${encodeURIComponent(projectId)}`,
      {
        method: "DELETE",
      }
    ),
  gitAvailability: (connection: ClientConnection) =>
    apiFetch<GitAvailability>(connection, "/v1/system/git"),
  installMacOSCommandLineTools: (connection: ClientConnection) =>
    apiFetch<{ ok: true; message: string }>(
      connection,
      "/v1/system/git/install-command-line-tools",
      {
        method: "POST",
        body: JSON.stringify({}),
      }
    ),
  ...sessionApi,
  resolveApproval: (
    connection: ClientConnection,
    approvalId: string,
    input: ResolveApprovalRequest
  ) =>
    apiFetch<Approval>(connection, `/v1/approvals/${approvalId}`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
};

function usageSearchParams(input: {
  range?: "7d" | "30d" | "90d" | "all";
  visibility?: UsageVisibilityFilter;
  status?: UsageStatusFilter;
  provider?: UsageSummaryResponse["filters"]["provider"];
  model?: string | null;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (input.range) params.set("range", input.range);
  if (input.visibility) params.set("visibility", input.visibility);
  if (input.status) params.set("status", input.status);
  if (input.provider) params.set("provider", input.provider);
  if (input.model) params.set("model", input.model);
  return params;
}

export type ManagedCandidateReview = { target: Pick<TrainingCandidateDecisionRequest, "teamId" | "jobId" | "artifact" | "evaluation" | "executionReceipt">; decision: TrainingCandidateDecision | null; syncedAt: string };
