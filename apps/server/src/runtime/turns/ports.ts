import type { TaskCoordinationBridge } from "../task-inbox/codex-mcp.js";
import type {StoredTurnAdmission} from "./privileged-admission.js";
import type {
  Approval,
  AppPreferences,
  ChatProvider,
  CodexReasoningEffort,
  ConnectedAppConnectionLike,
  CreateImproveRun,
  CreateImproveRunAction,
  ModelUsageRecord,
  OpenPondActionCatalogEntry,
  OpenPondApp,
  OpenPondExtensionCatalog,
  OpenPondProfileSkill,
  OpenPondProfileState,
  OpenPondProfileLibrary,
  OpenPondProfileRef,
  ProviderSettings,
  RuntimeEvent,
  SendTurnRequest,
  Session,
  SubagentLifecycleActionResponse,
  SubagentMessage,
  SubagentRun,
  Turn,
  WorkspaceDiffSummary,
  WorkspaceToolResult,
} from "@openpond/contracts";
import type {
  HostedChatTool,
  HostedChatToolCall,
  HostedChatToolChoice,
  HostedChatContinuation,
  ProfileSkillCommandResult,
} from "@openpond/cloud";
import type { streamOpenPondHostedChatTurn } from "@openpond/runtime";
import type { BrowserHarnessToolExecutor } from "../../openpond/browser-tool-registry.js";
import type { OpenPondDatasetBuilderAction } from "../../openpond/capability-tool-registry.js";
import type {
  OpenPondCommandExecutionInput,
  OpenPondCommandRunResult,
} from "../../openpond/command-access.js";
import type { ConnectedAppToolExecutor } from "../../openpond/connected-app-tool-registry.js";
import type { ResolvedConnectedAppContext } from "../../openpond/connected-app-context.js";
import type { HostedToolInstructionMode } from "../../openpond/hosted-tool-protocol.js";
import type {
  HostedProfileSkillBody,
  ProfileSkillInstructionMode,
} from "../../openpond/hosted-turn-helpers.js";
import type { buildChatMessagesForProvider } from "../../openpond/hosted-chat.js";
import type { ProfileSkillReadResult } from "../../openpond/model-tool-registry.js";
import type { WebSearchExecutor } from "../../openpond/web-search.js";
import type { RuntimeCodexSession } from "../../types.js";
import type { BackgroundWorkerQueue } from "../background-worker-queue.js";
import type { CreateImprovePlanner } from "../create-pipeline-planner.js";
import type {
  LocalCreatePipelineCheckInput,
  LocalCreatePipelineCheckResult,
} from "../local-create-pipeline.js";
import type { HostedToolRolloutFlags } from "../hosted-turn/rollout.js";
import type { TaskInboxRepository } from "../task-inbox/repository.js";
import type { TaskInput, TaskInputMutation } from "@openpond/contracts";

export type HostedMessages = ReturnType<typeof buildChatMessagesForProvider>;

export type HostedToolLoopDelta = {
  text?: string;
  reasoningText?: string;
  continuation?: HostedChatContinuation;
  toolCalls?: HostedChatToolCall[];
  finishReason?: string | null;
  raw?: unknown;
  usage?: unknown;
};

export type CodexTurnInput = Pick<
  SendTurnRequest,
  | "approvalPolicy"
  | "sandbox"
  | "model"
  | "codexPermissionMode"
  | "codexReasoningEffort"
> & { coordination?: TaskCoordinationBridge; startupSignal?: AbortSignal };

export type SubagentSandboxForkRequest = {
  sandboxId: string;
  payload: Record<string, unknown>;
  parentSession: Session;
  role: AppPreferences["subagents"]["roles"][number];
  runId: string;
};

export type SubagentSandboxCleanupRequest = {
  sandboxId: string;
  run: SubagentRun;
};

export type TurnRepository = TaskInboxRepository & {
  latestPonderHistoryRequest?: import("../../store/store-ponder-history.js").SqlitePonderHistoryStore["latestPonderHistoryRequest"];
  pendingPonderHistorySessions?: import("../../store/store-ponder-history.js").SqlitePonderHistoryStore["pendingPonderHistorySessions"];
  getPonderHistoryRequest?: import("../../store/store-ponder-history.js").SqlitePonderHistoryStore["getPonderHistoryRequest"];
  readPonderHistory?: import("../../store/store-ponder-history.js").SqlitePonderHistoryStore["readPonderHistory"];
  savePonderHistory?: import("../../store/store-ponder-history.js").SqlitePonderHistoryStore["savePonderHistory"];
  admitPonderHistoryRequest?: import("../../store/store-ponder-history.js").SqlitePonderHistoryStore["admitPonderHistoryRequest"];
  getPonderDesktopResult?(operationId: string, turnId: string): Promise<import("@openpond/contracts").PonderDesktopResult | null>;
  sessionShells(): Promise<Session[]>;
  getTaskset?(
    id: string
  ): Promise<import("@openpond/contracts").Taskset | null>;
  runtimeEventPageRows?(query:{sessionId:string|null;afterSequence:number;beforeSequence:number|null;limit:number}):Promise<{
    entries:Array<{sequence:number;event:RuntimeEvent}>;totalMatchingEvents:number;remainingMatchingEvents:number}>;
  runtimeEventsForSession(
    sessionId: string,
    query?: {
      afterSequence?: number | null;
      names?: readonly RuntimeEvent["name"][];
      limit?: number | null;
      excludeReasoningDeltas?: boolean;
    }
  ): Promise<RuntimeEvent[]>;
  persistedRuntimeEventsForSession?(
    sessionId: string,
    query?: {
      afterSequence?: number | null;
      names?: readonly RuntimeEvent["name"][];
      limit?: number | null;
      excludeReasoningDeltas?: boolean;
    }
  ): Promise<RuntimeEvent[]>;
  latestAssistantTextForSession(sessionId: string): Promise<string | null>;
  latestTurnForSession(
    sessionId: string,
    status?: Turn["status"]
  ): Promise<Turn | null>;
  latestPersistedTurnForSession(
    sessionId: string,
    status?: Turn["status"]
  ): Promise<Turn | null>;
  countTurnsForSession(sessionId: string): Promise<number>;
  hasSubagentParentWakeTurn(
    sessionId: string,
    messageId: string
  ): Promise<boolean>;
  countSubagentParentWakeTurns(
    sessionId: string,
    fromRunId: string
  ): Promise<number>;
  getTurn(turnId: string): Promise<Turn | null>;
  insertTurn(turn: Turn): Promise<void>;
  updateTurn(
    turnId: string,
    updater: (turn: Turn) => Turn
  ): Promise<Turn | null>;
  getCreateImproveRun(runId: string): Promise<CreateImproveRun | null>;
  listCreateImproveRuns(query?: {
    profileId?: string | null;
    conversationId?: string | null;
    targetKind?: CreateImproveRun["target"]["kind"] | null;
    targetId?: string | null;
    state?:
      | CreateImproveRun["state"]
      | readonly CreateImproveRun["state"][]
      | null;
    limit?: number;
  }): Promise<CreateImproveRun[]>;
  upsertCreateImproveRun(run: CreateImproveRun): Promise<CreateImproveRun>;
  mutateCreateImproveRun(
    action: CreateImproveRunAction,
    updater: (run: CreateImproveRun) => CreateImproveRun
  ): Promise<{ run: CreateImproveRun; replayed: boolean }>;
  getApproval(approvalId: string): Promise<Approval | null>;
  upsertModelUsageRecord?(record: ModelUsageRecord): Promise<ModelUsageRecord>;
  listModelUsageRecords?(query?: {
    sessionId?: string | null;
    turnId?: string | null;
    provider?: ModelUsageRecord["provider"] | null;
    model?: string | null;
    startedAtFrom?: string | null;
    startedAtTo?: string | null;
    visibility?: ModelUsageRecord["visibility"] | "all" | null;
    status?: ModelUsageRecord["status"] | "missing" | "all" | null;
    limit?: number;
  }): Promise<ModelUsageRecord[]>;
  upsertSubagentRun?(run: SubagentRun): Promise<SubagentRun>;
  upsertPersistedSubagentRun?(run: SubagentRun): Promise<SubagentRun>;
  getSubagentRun?(runId: string): Promise<SubagentRun | null>;
  getPersistedSubagentRun?(runId: string): Promise<SubagentRun | null>;
  listSubagentRuns?(query?: SubagentRunQuery): Promise<SubagentRun[]>;
  listActiveSubagentRuns?(query?: SubagentRunQuery): Promise<SubagentRun[]>;
  listStaleSubagentRuns?(
    query: SubagentRunQuery & {
      olderThanMs: number;
      nowIso?: string | null;
    }
  ): Promise<SubagentRun[]>;
  appendSubagentMessage?(message: SubagentMessage): Promise<SubagentMessage>;
  listSubagentMessages?(query?: {
    fromRunId?: string | null;
    toRunId?: string | null;
    toRole?: string | null;
    limit?: number;
  }): Promise<SubagentMessage[]>;
};

export type SubagentRunQuery = {
  parentSessionId?: string | null;
  childSessionId?: string | null;
  status?: SubagentRun["status"] | readonly SubagentRun["status"][] | null;
  limit?: number;
};

export type TurnEventSink = {
  appendRuntimeEvent(runtimeEvent: RuntimeEvent): Promise<void>;
  appendAssistantText(
    session: Session,
    turnId: string,
    text: string,
    providerRequestId?: string
  ): Promise<void>;
  appendHostedContextUsage(input: {
    session: Session;
    turnId: string;
    provider: ChatProvider;
    model: string;
    messages: HostedMessages;
    maxContextTokens?: number | null;
    usage?: unknown;
    includeCompletion?: boolean;
  }): Promise<void>;
};

export type SessionWorkspaceResolver = {
  defaultSessionCwd(appId?: string | null): string;
  findOpenPondApp(appId: string): Promise<OpenPondApp>;
  resolveSessionWorkspaceCwd(
    session: Pick<
      Session,
      | "appId"
      | "cwd"
      | "metadata"
      | "subagentRunId"
      | "workspaceId"
      | "workspaceKind"
      | "nativeAgent"
    >,
    options?: { ensureOpenPond?: boolean }
  ): Promise<string | null>;
  maybeCreateScaffoldForTurn(
    session: Session,
    turnId: string,
    prompt: string
  ): Promise<Session>;
  workspaceDiffBaseline(session: Session): Promise<WorkspaceDiffSummary | null>;
  appendWorkspaceDiffEvent(
    session: Session,
    turnId: string,
    options?: { baseline?: WorkspaceDiffSummary | null }
  ): Promise<void>;
};

export type ProviderRuntime = {
  getPonderHistoryCredential?: (providerId:ChatProvider) => Promise<string>;
  ensureCodexRuntime(
    session: Session,
    turnInput: CodexTurnInput
  ): Promise<RuntimeCodexSession>;
  streamLocalByokChatTurn?: (input: {
    providerId: ChatProvider;
    modelId?: string | null;
    messages: HostedMessages;
    tools?: HostedChatTool[];
    toolChoice?: HostedChatToolChoice;
    maxOutputTokens?: number;
    requestId: string;
    promptCacheKey?: string;
    expectedPonderHistoryCredential?: string;
    reasoningEffort?: CodexReasoningEffort;
    signal: AbortSignal;
  }) => AsyncGenerator<HostedToolLoopDelta, void, unknown>;
  streamOpenPondHostedChatTurn?: typeof streamOpenPondHostedChatTurn;
};

export type WorkspaceToolExecutorPort = {
  executeWorkspaceTool(
    sessionId: string,
    payload: unknown,
    options?: {
      turnId?: string;
      workspaceDiffBaseline?: WorkspaceDiffSummary | null;
    }
  ): Promise<WorkspaceToolResult>;
};

export type SubagentRepository = Pick<
  TurnRepository,
  | "upsertSubagentRun"
  | "getSubagentRun"
  | "listSubagentRuns"
  | "listActiveSubagentRuns"
  | "listStaleSubagentRuns"
  | "appendSubagentMessage"
  | "listSubagentMessages"
>;

export type SubagentWorkspacePort = {
  forkSandboxForSubagent?(input: SubagentSandboxForkRequest): Promise<unknown>;
  cleanupSandboxForSubagent?(
    input: SubagentSandboxCleanupRequest
  ): Promise<unknown>;
};

export type CreatePipelineRepository = Pick<
  TurnRepository,
  "getTurn" | "updateTurn" | "getApproval"
> & {
  upsertApproval(approval: Approval): Promise<void>;
};

/** Internal execution-owner limits, never parsed from a public turn payload. */
export type TurnExecutionLimits = { nativeTimeoutMs: number; nativeStartupTimeoutMs?: number };

export type TurnDispatcherPort = {
  sendTurn(sessionId: string, payload: unknown, reservedTurnId?:string, admission?:StoredTurnAdmission, executionLimits?: TurnExecutionLimits): Promise<Turn>;
};

export type TurnRunnerDependencies = {
  teamMessaging?: Pick<ReturnType<typeof import("../../openpond/team-messaging.js").createDesktopTeamMessaging>, "tools" | "setTurnFiles" | "confirm">;
  lookupProjectWorkspaceResources?: ReturnType<typeof import("../../workspace/project-memberships.js").createProjectMemberships>["chatWorkspaceResources"];
  isRemoteAgentModel?: (providerId: string, modelId: string) => Promise<boolean>;
  enclaveChat?: (modelId: string, prompt: string, signal: AbortSignal) => Promise<import("@openpond/contracts/enclave").EnclaveReply>;
  attachmentRootDir: string;
  store: TurnRepository;
  inboxStore?: TaskInboxRepository;
  resolveCreateImproveTaskset?: (
    tasksetId: string,
    revision: number,
    contentHash: string
  ) => Promise<import("@openpond/contracts").Taskset | null>;
  gradeCreateImproveTaskAttempt?: (input: {
    tasksetId: string;
    taskId: string;
    attempt: import("@openpond/contracts").TaskAttemptResult;
  }) => Promise<import("@openpond/contracts").GradeResult>;
  upsertApproval: (approval: Approval) => Promise<void>;
  createSession?: (payload: unknown) => Promise<Session>;
  createReservedSession?: ReturnType<typeof import("../../store/session-store.js").createSessionStore>["createReservedSession"];
  localPonderProjects?: () => Promise<Array<{id:string;name:string;workspacePath:string}>>;
  requireProjectAgentTurn?: (session: Session, turnId: string, request: SendTurnRequest) => Promise<void>;
  localPonderHosted?:ReturnType<typeof import("../../openpond/ponder-hosted-service.js").createPonderHostedService>;
  localPonderProviderSettings?: () => Promise<ProviderSettings>;
  getSession: (sessionId: string) => Promise<Session>;
  updateSession: (
    sessionId: string,
    patch: Partial<Session>
  ) => Promise<Session>;
  completeTurn: (
    sessionId: string,
    turnId: string,
    providerTurnId?: string | null
  ) => Promise<Turn>;
  failTurn: (
    session: Session,
    turnId: string,
    message: string
  ) => Promise<Turn>;
  interruptTurn: (
    session: Session,
    turnId: string,
    message?: string
  ) => Promise<Turn>;
  defaultSessionCwd: SessionWorkspaceResolver["defaultSessionCwd"];
  findOpenPondApp: SessionWorkspaceResolver["findOpenPondApp"];
  resolveSessionWorkspaceCwd: SessionWorkspaceResolver["resolveSessionWorkspaceCwd"];
  ensureCodexRuntime: ProviderRuntime["ensureCodexRuntime"];
  flushCodexRuntimeEvents?:(sessionId:string)=>Promise<void>;
  stopCodexRuntime?:(sessionId:string)=>Promise<void>;
  appendWorkspaceDiffEvent: SessionWorkspaceResolver["appendWorkspaceDiffEvent"];
  workspaceDiffBaseline: SessionWorkspaceResolver["workspaceDiffBaseline"];
  appendRuntimeEvent: TurnEventSink["appendRuntimeEvent"];
  processHarnessImprovementBoundary?: (input: {
    session: Session;
    turn: Turn;
    boundaryKind: import("@openpond/contracts").ImprovementSafeBoundaryKind;
  }) => Promise<void>;
  executeWorkspaceTool: WorkspaceToolExecutorPort["executeWorkspaceTool"];
  forkSandboxForSubagent?: SubagentWorkspacePort["forkSandboxForSubagent"];
  cleanupSandboxForSubagent?: SubagentWorkspacePort["cleanupSandboxForSubagent"];
  finalizeWorkTurn?: (input: {
    session: Session;
    turnId: string;
    outcome: "completed" | "failed" | "interrupted";
  }) => Promise<Session>;
  workInputsForSession?: (session: Session) => Promise<
    ReadonlyArray<{
      localPath?: string;
      storageName?: string;
      bytes?: Uint8Array;
      sha256?: string;
      sizeBytes?: number;
    }>
  >;
  executeOpenPondCommand?: (
    input: OpenPondCommandExecutionInput
  ) => Promise<OpenPondCommandRunResult>;
  executeProfileAction?: (payload: unknown) => Promise<unknown>;
  executeProjectAction?: (payload: unknown) => Promise<unknown>;
  assertChatTrainingWatch?: (scope: unknown) => Promise<void>;
  executeChatResourceAction?: import("../../openpond/chat-resource-action.js").ChatResourceAction;
  executeDatasetBuilderAction?: (input: {
    session: Session;
    turnId: string;
    callId: string;
    signal: AbortSignal;
    provider: ChatProvider;
    model: string;
    action: OpenPondDatasetBuilderAction;
    payload: Record<string, unknown>;
  }) => Promise<unknown>;
  loadOpenPondProfileState?: () => Promise<OpenPondProfileState>;
  loadOpenPondProfileStateForRef?: (
    ref: OpenPondProfileRef | null | undefined
  ) => Promise<OpenPondProfileState>;
  /** Durable admission checks owner, session, turn and isolated candidate state on every call. */
  resolveCandidateProfile?: (context: import("../../openpond/model-tool-registry.js").ModelToolExecutionContext) => Promise<OpenPondProfileState>;
  executeCandidateAgentCommand?: (input: import("../../openpond/authoring-tool-registry.js").CandidateAgentCommandInput) => ReturnType<typeof import("@openpond/cloud").runAgentSdkProjectCommand>;
  candidateAuthoringForTurn?: (sessionId:string,turnId:string)=>Promise<boolean>;
  authorizeCandidateTool?: (input:{sessionId:string;turnId:string;name:string})=>Promise<boolean>;
  executeCandidateImage?: import("../../openpond/model-tool-registry.js").ModelToolDefinition["execute"];
  executeCandidateCommand?: NonNullable<Parameters<typeof import("../../openpond/model-tool-registry.js").createCommandModelToolDefinition>[0]["executeCandidateCommand"]>;
  loadOpenPondProfileLibrary?: () => Promise<OpenPondProfileLibrary>;
  readOpenPondProfileSkill?: (input: {
    profileSourcePath: string;
    name: string;
  }) => Promise<ProfileSkillReadResult>;
  loadSelectedHarnessRuntime?: (session: Session) => Promise<{
    workspace: import("@openpond/contracts").HarnessWorkspace;
    release: {
      harnessRelease: import("@openpond/harness").HarnessRelease;
      agentSnapshot?: import("@openpond/harness").AgentSnapshot;
      bundlePath?: string;
    };
    instructionContext: string;
    skillRuntime: import("../hosted-turn/native-tools-runtime.js").ProfileSkillRuntime;
    workflow?: import("@openpond/harness").ProfileWorkflow;
    workflowAction?: import("@openpond/harness").ProfileWorkflowAction;
  } | null>;
  ensureHarnessRunOverlay?: (input: {
    runId: string;
    workspace: import("@openpond/contracts").HarnessWorkspace;
    harnessRelease: import("@openpond/harness").ImmutableReleaseRef;
    admittedAt: string;
  }) => Promise<import("@openpond/contracts").HarnessRunOverlay>;
  isolatedProfileEvaluationForTurn?:(session:Session,turn:Turn)=>Promise<boolean>;
  executeProfileEvaluationAction?:(input:{session:Session;turn:Turn;action:import("@openpond/harness").ProfileWorkflowAction;value:unknown;signal:AbortSignal})=>Promise<{output:string;agentSourcePath:string;runPath:string}>;
  /** Set by trusted runtime composition, never by a session or turn payload. */
  executionHost?: "local" | "embedded";
  resolveModelTools?: import("../app-server-embedding.js").ResolveAppServerModelTools;
  harnessModelTools?: import("../../openpond/model-tool-registry.js").ModelToolDefinition[];
  loadBuiltInOpenPondSkills?: () => Promise<OpenPondProfileSkill[]>;
  readBuiltInOpenPondSkill?: (name: string) => Promise<ProfileSkillReadResult>;
  loadOpenPondExtensionCatalog?: () => Promise<OpenPondExtensionCatalog>;
  readOpenPondExtensionSkill?: (
    name: string
  ) => Promise<ProfileSkillReadResult>;
  executeProfileSkillCommand?: (input: {
    prompt: string;
    profileRef: OpenPondProfileRef | null;
  }) => Promise<ProfileSkillCommandResult | null>;
  executeWebSearch?: WebSearchExecutor;
  createScheduledWork?: (
    input: import("@openpond/contracts").CreateHostedSavedWorkRequest
  ) => Promise<Record<string, unknown>>;
  executeConnectedAppTool?: ConnectedAppToolExecutor;
  browserToolExecutor?: BrowserHarnessToolExecutor;
  htmlVisuals?: import("../../visuals/visual-service.js").HtmlVisualService;
  manageSidebarFile?: (input: {
    session: Session;
    action: "pin" | "save_for_later" | "remove" | "list";
    path?: string | null;
  }) => Promise<{
    items: import("@openpond/contracts").SidebarFileBookmark[];
    changed: import("@openpond/contracts").SidebarFileBookmark | null;
    nextStep: string;
  }>;
  listIntegrationConnections?: (input: {
    teamId?: string;
    status?: "active" | "revoked" | "error" | "all";
  }) => Promise<{
    teamId: string | null;
    connections: ConnectedAppConnectionLike[];
    remoteMcpTools?: import("@openpond/contracts").RemoteMcpTool[];
  }>;
  loadPersonalizationSoul: () => Promise<string>;
  storageHome?: string;
  loadAppPreferences?: () => Promise<AppPreferences>;
  loadProviderSettings?: () => Promise<ProviderSettings>;
  loadSubagentProviderSettings?: () => Promise<ProviderSettings>;
  maybeCreateScaffoldForTurn: SessionWorkspaceResolver["maybeCreateScaffoldForTurn"];
  hostedSystemPrompt: (
    basePrompt: string,
    personalizationSoul: string,
    session: Session,
    options?: {
      mentionedApps?: OpenPondApp[];
      openPondActionCatalog?: OpenPondActionCatalogEntry[];
      openPondProfileSkills?: OpenPondProfileSkill[];
      loadedProfileSkills?: HostedProfileSkillBody[];
      connectedApps?: ResolvedConnectedAppContext[];
      toolInstructionMode?: HostedToolInstructionMode;
      actionCatalogInstructionMode?: "text_fallback" | "native_tool" | "none";
      profileSkillInstructionMode?: ProfileSkillInstructionMode;
      browserControlAvailable?: boolean;
      userInstructionContext?: string;
      repositoryInstructionSnapshot?: import("../../openpond/repository-instructions.js").RepositoryInstructionResolution | null;
      extraSystemContext?: string | null;
    }
  ) => Promise<string>;
  appendAssistantText: TurnEventSink["appendAssistantText"];
  appendHostedContextUsage: TurnEventSink["appendHostedContextUsage"];
  getPonderHistoryCredential?: ProviderRuntime["getPonderHistoryCredential"];
  streamLocalByokChatTurn?: ProviderRuntime["streamLocalByokChatTurn"];
  streamOpenPondHostedChatTurn?: ProviderRuntime["streamOpenPondHostedChatTurn"];
  /** A trusted execution owner can bind a fresh evaluation session to its
   * durable admission and budget. This is never a renderer request field. */
  resolveSessionModelStream?: (session: Session, turn: Turn) =>
    Promise<NonNullable<ProviderRuntime["streamOpenPondHostedChatTurn"]> | null>;
  runLocalCreatePipelineChecks?: (
    input: LocalCreatePipelineCheckInput
  ) => Promise<LocalCreatePipelineCheckResult>;
  planCreateImprove?: CreateImprovePlanner;
  turnFollowUpQueue: BackgroundWorkerQueue;
  subagentQueue?: BackgroundWorkerQueue;
  notifySubagentRunStateChanged?: (run: SubagentRun) => void;
  maxHostedWorkspaceToolRounds: number;
  maxRepeatedInvalidToolRequests: number;
  hostedToolFlags?: Partial<HostedToolRolloutFlags>;
};

export type TurnRunner = TurnDispatcherPort & {
  notifyHostedPonderCompletion?:(job:import("../../store/store-ponder-hosted.js").HostedPonderJob)=>Promise<string>;
  notifyLocalPonderControl?(relationship: import("../../openpond/local-ponder-contract.js").LocalPonderRelationship): Promise<void>;
  admitUserLocalMessage(input: import("@openpond/contracts").TaskInputAdmission): Promise<TaskInput>;
  admitPonderLocalMessage(input: import("@openpond/contracts").TaskInputAdmission): Promise<TaskInput>;
  steerSessionTurn(sessionId: string, payload: unknown): Promise<TaskInput>;
  readTaskInbox(sessionId: string): Promise<import("@openpond/contracts").TaskInboxSnapshot>;
  queueTaskInput(sessionId: string, payload: unknown, idempotencyKey: string): Promise<TaskInput>;
  updateTaskInput(sessionId: string, inputId: string, mutation: TaskInputMutation): Promise<TaskInput>;
  queueChatTrainingFollowup(sessionId: string, key: string, notice: string,
    scope: import("../../training/chat-training-watch-state.js").TrainingWatchOwner): Promise<unknown>;
  recoverTaskInbox(): Promise<void>;
  isSessionTurnActive(sessionId: string): boolean;
  waitForSessionTurnSettlement(sessionId: string): Promise<void>;
  interruptSessionTurn(sessionId: string, reason?: string, expectedTurnId?: string): Promise<Turn>;
  interruptAll(reason?: string): Promise<Turn[]>;
  close(): Promise<void>;
  applyCreateImproveAction(
    runId: string,
    payload: unknown
  ): Promise<CreateImproveRun>;
  getCreateImproveRun(runId: string): Promise<CreateImproveRun | null>;
  listCreateImproveRuns(query?: {
    profileId?: string | null;
    conversationId?: string | null;
    targetKind?: CreateImproveRun["target"]["kind"] | null;
    targetId?: string | null;
    state?:
      | CreateImproveRun["state"]
      | readonly CreateImproveRun["state"][]
      | null;
    limit?: number;
  }): Promise<CreateImproveRun[]>;
  resolveCreateImproveApproval(
    approvalId: string,
    payload: unknown
  ): Promise<Approval | null>;
  resolveSubagentPatchApplyApproval(
    approvalId: string,
    payload: unknown
  ): Promise<Approval | null>;
  resolveNativeAgentApproval(approvalId: string, payload: unknown): Promise<Approval | null>;
  runSubagentLifecycleAction(
    runId: string,
    payload: unknown
  ): Promise<SubagentLifecycleActionResponse>;
  recoverPendingSubagentCompletions(): Promise<number>;
  cleanupExpiredRetainedSubagentWorkspace(
    runId: string,
    payload?: unknown
  ): Promise<SubagentLifecycleActionResponse>;
};

export type ActiveTurn = {
  turnPermissions?: Pick<SendTurnRequest, "approvalPolicy" | "sandbox" | "codexPermissionMode" | "codexReasoningEffort">;
  session: Session;
  turn: Turn;
  controller: AbortController;
  settled: Promise<void>;
  settle(): void;
  interruptionReason?: string;
  codexRuntime?: RuntimeCodexSession;
  codexTurnId?: string;
};

export type CreatePipelineStatePort = {
  snapshot: CreateImproveRun;
};
