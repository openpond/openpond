import type {
  Approval,
  BootstrapPayload,
  ChatAttachment,
  ChatContextTarget,
  ChatProvider,
  CloudProject,
  CodexPermissionMode,
  CodexReasoningEffort,
  Experience,
  OpenPondApp,
  OpenPondCommandAccessMode,
  OpenPondProfileSkill,
  OutputRef,
  ResolveApprovalRequest,
  RuntimeEvent,
  Session,
  SidebarFileBookmark,
  TerminalScope,
  UsageRequestAttribution,
  WorkspaceDiffSummary,
  WorkspaceKind,
  WorkspaceState,
} from "@openpond/contracts";
import type {
  Dispatch,
  PointerEvent as ReactPointerEvent,
  SetStateAction,
} from "react";
import type { ClientConnection } from "../../api";
import type { useTraining } from "../../hooks/useTraining";
import type { AppView, ChatMessage, SidebarProjectItem } from "../../lib/app-models";
import type { ComposerDraftStore } from "../../lib/composer-draft-store";
import type { ConnectedAppMentionOption } from "../../lib/connected-app-mentions";
import type { ContextWindowStatus } from "../../lib/context-window";
import type { GoalRuntimeStatus } from "../../lib/goal-runtime";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import type { RuntimeEventStore } from "../../lib/runtime-event-store";
import type { PendingChatUserMessage } from "../../lib/pending-chat-messages";
import type { SubagentRuntimeStatus } from "../../lib/subagent-runtime";
import type { TrainingModelChatHandoff } from "../../lib/training-model-chat-handoff";
import type {
  WorkspaceTargetState,
  WorkspaceTargetValue,
} from "../../lib/workspace-location";
import type { RightPanelMode, ShowAppToast } from "../../app/app-state";
import type {
  ComposerProjectTargetState,
  ComposerSubmitOptions,
} from "../chat/Composer";
import type { ComposerSlashCommand } from "../../lib/composer-slash-commands";
import type { CreateImproveReviewActionInput } from "../chat/create-pipeline-types";
import type { CommunityViewProps } from "../community/CommunityView";
import type { LabDetailLocation } from "../labs/lab-detail-navigation";
import type { TeamChatViewProps } from "../team-chat/TeamChatView";
import type {
  TerminalQueuedCommand,
  TerminalTab,
} from "../terminal/terminal-overlay-types";
import type {
  WorkspaceDiffPanelViewState,
  WorkspaceDiffTabRequest,
} from "../workspace-diff/workspace-diff-panel-model";
import type { RightChatPanelView } from "./RightChatPanelStack";
import type { SidebarFileOpenRequest } from "../../lib/sidebar-files";
import type { SkillSourceDocument } from "./skill-source-document";
import type { SkillPackageSourceSelection } from "./skill-package-source";
import type { ProjectResourceCatalogScope } from "../projects/project-resource-catalog";
import type { ChangeProjectFolder } from "../projects/ProjectFolders";
import type { DesktopTrainingProjects } from "../../hooks/useDesktopTrainingProjects";

export type MainPaneProps = {
  evaluationSidebarActive?: boolean;
  onEvaluationSidebarControl?: (control: import("../labs/workspace/WorkspacePanel").EvaluationSidebarControl | null) => void;
  ponderNavigationVersion?: number;
  ponderMode?: "clean" | "activity" | null;
  onPonderModeChange?: (mode: "clean" | "activity" | null) => void;
  experience: Experience;
  view: AppView;
  resourceWorkspaceId: string | null;
  sessionProjectIds: Readonly<Record<string, string | null | undefined>>;
  resourceDraftPreviewStatus: "saving" | "failed" | null;
  modelContextRequest: { id: string; target: import("@openpond/contracts").ChatContextTarget | null } | null;
  teamChat: TeamChatViewProps;
  teamWorkspace: Pick<import("../sidebar/Sidebar.types").SidebarProps, "organizations" | "selectedTeamId" | "onSelectTeam">;
  community: CommunityViewProps;
  bootstrap: BootstrapPayload | null;
  runtimeEvents: RuntimeEvent[];
  chatMessages: ChatMessage[];
  pendingUserMessage: PendingChatUserMessage | null;
  contextWindowStatus: ContextWindowStatus;
  goalRuntime: GoalRuntimeStatus | null;
  subagentRuntime: SubagentRuntimeStatus | null;
  selectedSessionId: string | null;
  composerDraftStore: ComposerDraftStore;
  mainComposerFocusRequestId: number;
  labCloseDetailRequestId: number;
  labCloseDetailKind: LabDetailLocation["kind"] | null;
  onOpenChatTrainingSetup: (objective: string | null, sourceSessionId: string | null) => Promise<boolean>;
  onOpenModelStarter: (method: NonNullable<import("../../lib/resource-setup-prompt").ResourceSetupMethod>) => void;
  mentionApps: OpenPondApp[];
  connectedAppMentions: ConnectedAppMentionOption[];
  profileSkills: OpenPondProfileSkill[];
  selectedMentionAppId: string | null;
  busy: boolean;
  turnRunning: boolean;
  activeProvider: ChatProvider;
  activeModel: string;
  codexPermissionMode: CodexPermissionMode;
  codexReasoningEffort: CodexReasoningEffort;
  openPondCommandAccessMode: OpenPondCommandAccessMode;
  pendingApproval: Approval | null;
  activeWorkspaceAppId: string | null;
  activeWorkspaceId: string | null;
  activeWorkspaceKind: WorkspaceKind | null;
  projectTarget: ComposerProjectTargetState;
  actionCatalog: SandboxActionCatalogEntry[];
  workspaceTarget: WorkspaceTargetState;
  connection: ClientConnection | null;
  fileProjectAction?: { name: string; open: () => void };
  fileProject?: SidebarProjectItem;
  trainingProjects: DesktopTrainingProjects;
  onNewHostedProject(): void;
  onNewHostedProjectChat(id: string): void;
  onOpenProjectResources?: (id: string) => void;
  workspaceName: string | null;
  workspaceState: WorkspaceState | null;
  workspaceDiff: WorkspaceDiffSummary | null;
  workspaceBusy: boolean;
  diffBusy: boolean;
  forceChatThread?: boolean;
  diffPanelOpen: boolean;
  diffPanelExpanded: boolean;
  rightPanelMode: RightPanelMode;
  rightPanelTabRequest: WorkspaceDiffTabRequest | null;
  rightChatPanels: RightChatPanelView[];
  runtimeEventStore: RuntimeEventStore;
  nativeSkillSidebar: SkillSourceDocument | null;
  extensionSkillSidebar: SkillPackageSourceSelection | null;
  workspaceDiffPanelViewState: WorkspaceDiffPanelViewState;
  sidebarFileOpenRequest: SidebarFileOpenRequest | null;
  sidebarFileBookmarks: SidebarFileBookmark[];
  onSetSidebarFileStatus: (
    file: SidebarFileBookmark,
    status: "pinned" | "saved_for_later" | "none"
  ) => void;
  browserConversationId: string;
  terminalScope: TerminalScope;
  terminalTabs: TerminalTab[];
  terminalCwd: string | null;
  pendingTerminalCommand: TerminalQueuedCommand | null;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onWorkspaceDiffPanelViewStateChange: (
    state: WorkspaceDiffPanelViewState
  ) => void;
  training: ReturnType<typeof useTraining>;
  trainingSessions: Session[];
  runningChats: readonly Pick<Session, "id" | "title">[];
  trainingChatHandoff: TrainingModelChatHandoff | null;
  trainingDetailTasksetId: string | null;
  onTrainingDetailTasksetIdChange: (tasksetId: string | null) => void;
  onTrainingChatTaskSelect: (index: number) => void;
  onTrainingChatHandoffDismiss: () => void;
  onOpenSession: (sessionId: string) => void | Promise<boolean>;
  onOpenBenchmarkSetup: (sessionId: string) => void;
  benchmarkReviewRequest: import("../../hooks/useTrainingSidebarContext").BenchmarkReviewRequest | null;
  onExperienceHandoff: (input: {
    target: Experience;
    sourceSessionId: string;
    sourceMessageIds?: string[];
    sourceContext?: string;
    output?: OutputRef;
    prompt: string;
  }) => Promise<Session>;
  cloudProjects: CloudProject[];
  projects: SidebarProjectItem[];
  projectsAccountBaseUrl: string | null;
  projectsTeamName: string;
  projectCloudDestination: string | null;
  projectDetailId: string | null;
  projectsDialogOpen: boolean;
  onCloseProjectsDialog: () => void;
  projectBrowseRequest: import("../../app/useProjectsDialog").ProjectFolderBrowse | null;
  onBrowseProjectFolder: import("../projects/ProjectFolders").BrowseProjectFolder;
  onFinishProjectBrowse: () => void;
  onProjectDetail: (id: string | null) => void;
  projectsScopeKey: string;
  projectTaskCounts: Record<string, number>;
  onNewCloudProject: () => void;
  onNewLocalProject: () => void;
  onNewProjectTask: (project: SidebarProjectItem) => void;
  onToggleProjectPinned: (project: SidebarProjectItem) => void;
  onUploadLocalProject: (project: SidebarProjectItem) => void;
  projectResourceCatalog?: ProjectResourceCatalogScope;
  onChangeProjectFolder?: ChangeProjectFolder;
  chatHistoryHasMore?: boolean;
  chatHistoryLoading?: boolean;
  onDiffPanelResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  canSyncWorkspace: boolean;
  startMessage: string;
  onPayload: (payload: BootstrapPayload) => void;
  onError: (message: string | null) => void;
  setView: (view: AppView) => void;
  onOpenProfileSettings: () => void;
  onOpenProviderSettings: () => void;
  onOpenTrainingSettings: () => void;
  onOpenDatasetStorageSettings: () => void;
  changeDraftProvider: (provider: ChatProvider, model?: string, sessionId?: string | null) => void;
  changeProjectTarget: (target: string) => void;
  changeWorkspaceTarget: (target: WorkspaceTargetValue) => Promise<void>;
  setDraftProvider: (provider: ChatProvider) => void;
  setDraftModel: (model: string) => void;
  onBeginNewChatWithModel: (handoff: TrainingModelChatHandoff) => void;
  changeCodexPermissionMode: (mode: CodexPermissionMode) => void;
  changeCodexReasoningEffort: (effort: CodexReasoningEffort) => void;
  changeOpenPondCommandAccessMode: (
    mode: OpenPondCommandAccessMode,
    session?: Session | null
  ) => void;
  resolveApproval: (
    approvalId: string,
    decision: ResolveApprovalRequest["decision"],
    answers?: ResolveApprovalRequest["answers"],
  ) => Promise<void>;
  answerCreateImproveQuestion: (
    input: CreateImproveReviewActionInput,
    questionId: string,
    answerValue: string
  ) => Promise<void>;
  approveCreateImproveRun: (
    input: CreateImproveReviewActionInput
  ) => Promise<void>;
  applyCreateImproveCandidate: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  cancelCreateImproveRun: (
    input: CreateImproveReviewActionInput
  ) => Promise<void>;
  openCreateImprovePullRequest: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  pauseCreateImproveRun: (
    input: CreateImproveReviewActionInput
  ) => Promise<void>;
  reconcileCreateImprovePullRequest: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  rejectCreateImproveCandidate: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  resumeCreateImproveRun: (
    input: CreateImproveReviewActionInput
  ) => Promise<void>;
  reviseCreateImproveRun: (
    input: CreateImproveReviewActionInput,
    revision: string
  ) => Promise<void>;
  setMentionedAppId: (appId: string | null) => void;
  showToast: ShowAppToast;
  onSaveTaskDraft: (prompt: string, context?: ChatContextTarget) => Promise<boolean>;
  sendPrompt: (
    attachments?: ChatAttachment[],
    action?: SandboxActionCatalogEntry | null,
    promptOverride?: string,
    options?: {
      clearPrompt?: () => void;
      displayPrompt?: string;
      usageAttribution?: UsageRequestAttribution;
      turnMetadata?: Record<string, unknown>;
      sessionMetadata?: Record<string, unknown>;
      onSessionCreated?: (session: Session) => void;
    }
  ) => Promise<boolean>;
  stopTurn: (reason?: string) => Promise<boolean>;
  syncWorkspaceLocally: () => Promise<void>;
  refreshWorkspaceDiff: (options?: { silent?: boolean }) => Promise<void>;
  onToggleDiffPanelExpanded: () => void;
  onShowDiffPanel: () => void;
  onShowFilePreview: () => void;
  onShowBrowserPanel: () => void;
  onShowGoalSidebarTab: () => void;
  onShowTrainingDraftPanel: () => void;
  onShowFilesPanel: () => void;
  onShowExperimentsPanel: () => void;
  onShowAgentsPanel: () => void;
  onShowRightChatPanel: () => void;
  onAddRightChat: () => void;
  onOpenRightChatForSession: (sessionId: string, session?: Session) => void;
  onLabDetailOpenChange: (location: LabDetailLocation | null) => void;
  scheduledDetailOpen: boolean;
  onScheduledDetailOpenChange: (open: boolean) => void;
  onTerminalTabsChange: Dispatch<SetStateAction<TerminalTab[]>>;
  onCloseRightChatPanel: (panelId: string) => void;
  onCloseNativeSkillSidebar: () => void;
  onActivateRightChatPanel: (panelId: string) => void;
  onRightChatModelChange: (panelId: string, model: string) => void;
  onRightChatPromptChange: (panelId: string, prompt: string) => void;
  onRightChatScrollStateChange: (
    panelId: string,
    state: { scrollTop: number; stickyToBottom: boolean }
  ) => void;
  onRightChatProviderChange: (panelId: string, provider: ChatProvider, model?: string) => void;
  onSubmitRightChat: (
    panelId: string,
    attachments?: ChatAttachment[],
    action?: SandboxActionCatalogEntry | null,
    command?: ComposerSlashCommand | null,
    options?: ComposerSubmitOptions
  ) => Promise<boolean>;
  onStopRightChat: (sessionId: string | null) => Promise<boolean>;
  onCloseTerminal: () => void;
  onLoadMoreChatHistory?: () => Promise<boolean>;
};
