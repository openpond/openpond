import { useFilePreviewRequests } from "../../hooks/useFilePreviewRequests";
import { PonderAgentsView } from "../ponder/PonderAgentsView";
import { AGENTS_OVERVIEW_TAB_ID } from "../workspace-diff/workspace-diff-panel-model";
import { useTrainingSidebarContext } from "../../hooks/useTrainingSidebarContext";
import { ChatContextAccountScope } from "../../hooks/useChatContextSelection";
import { rememberChatSelection } from "../../lib/chat-selection-preference";
import { captureSubmittedDraftClear } from "../../lib/composer-draft-store";
import type { HtmlVisualReference } from "@openpond/contracts/html-visuals";
import { OpenHtmlVisualContext, SelectHtmlResourceContext } from "../visuals/html-visual-context";
import { chatResourceRequest } from "../../api/chat-resource-api";
import { sessionApi } from "../../api/session-api";
import type { ChatResourceFocus } from "../../hooks/useChatResourceFocus";
import type { HtmlVisualResourceSelection } from "@openpond/contracts/html-visuals";
import { SendTurnRequestSchema, SessionResourceDraftSchema } from "@openpond/contracts/requests";
import { ownsHostedBenchmarkVersion } from "@openpond/contracts/resource-setup";
import { useHtmlVisualTabs } from "../../hooks/useHtmlVisualTabs";
import { htmlContentPreviewUrl, isHtmlFilePath } from "../../lib/html-preview";
import {
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ChatAttachment,
  ChatAttachmentSummary,
  ChatProvider,
  SidebarFileBookmark,
  WorkspaceDiffFile,
} from "@openpond/contracts";
import { api } from "../../api";
import { normalizePreferences } from "../../lib/app-models";
import { isCodexHistorySessionId } from "../../lib/sidebar-session-projects";
import { IncrementalChatProjector } from "../../lib/incremental-chat-projector";
import { mergeRuntimeEventLists } from "../../lib/runtime-event-lists";
import { appendPendingUserChatMessage } from "../../lib/pending-chat-messages";
import { useRuntimeEventSession } from "../../hooks/useRuntimeEventSession";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import type { ComposerSubmitOptions } from "../chat/Composer";
import { DraftBoundComposer } from "../chat/DraftBoundComposer";
import { ModelTrainingStarterCards } from "../chat/ModelTrainingStarterCards";
import type {
  ComposerCreateImproveActions,
  ComposerCreateImproveRuntime,
} from "../chat/ComposerCreateImproveStrip";
import { ApprovalRequestCard } from "../chat/ApprovalRequestCard";
import type { CreateImproveReviewActionInput } from "../chat/create-pipeline-types";
import { openBrowserLink } from "../../lib/browser-sidebar-links";
import { resolveChatWorkspaceRootPath } from "../../lib/chat-file-links";
import { ChatFileResolutionDialog } from "../chat/ChatFileResolutionDialog";
import { useChatFileOpen } from "../../hooks/useChatFileOpen";
import { shouldShowThinkingIndicator } from "../../lib/chat-timeline-rows";
import {
  composerSlashCommandAllowedInExperience,
  parseComposerSlashCommandPrompt,
  type ComposerSlashCommand,
} from "../../lib/composer-slash-commands";
import {
  buildOpenPondProfileActionCatalog,
  buildOpenPondProfileActionCommand,
  isOpenPondProfileAction,
} from "../../lib/openpond-action-run";
import {
  resolveRightSidebarFileSource,
  type RightSidebarFileSource,
} from "../../lib/right-sidebar-file-source";
import {
  buildSubmitIssueSlashPrompt,
  hasGitHubIssueSubmitConnection,
} from "../../lib/submit-issue-command";
import { isCloudWorkspaceKind } from "../../lib/workspace-location";
import { skillPromptForComposer } from "../../lib/profile-skill-composer";
import {
  composerSkillsForProfile,
  openPondProfileRefFromKey,
  profileStateForRef,
} from "../../lib/profile-selection";
import { selectComposerProfileTransaction } from "../../lib/profile-selection-transaction";
import { trainingCreationForSession } from "../training/training-flow";
import type { TrainingLaunchRequest } from "../training/training-workspace-types";
import type { TrainingSidebarSummary } from "../training/TrainingRunSidebarSummary";
import type {
  WorkspaceDiffOpenFileRequest,
  WorkspaceFileSourceSwitcher,
} from "../workspace-diff/workspace-diff-panel-model";
import { useLabCandidateReview } from "../../hooks/useLabCandidateReview";
import { useLabAgentAuthoring } from "../../hooks/useLabAgentAuthoring";
import {
  billingTargetForContext,
  latestCreatePipelineRuntime,
  promptForAppSlashCommand,
  sandboxIdFromWorkspaceName,
  shouldSubmitComposerSlashCommandToChat,
  usageAttributionForComposerSlashCommand,
} from "./main-pane-helpers";
import {
  ActiveTrainingChatHandoffBar,
  WorkspaceSyncButton,
  mainPaneViewClass,
  shouldShowRightSidebarHomePanel,
} from "./MainPaneControls";
import type { MainPaneProps } from "./main-pane-types";
import {
  sidebarFileOpenRequestMatchesConversation,
  type ComposerAttachmentRequest,
} from "../../lib/sidebar-files";
import type { LabSkillSourceSelection } from "../labs/lab-skill-source";
import { ConversationSurface } from "../chat/ConversationSurface";
import { MainPanePonder } from "./MainPanePonder";
import { mainPaneAccountScopeKey } from "./main-pane-account-scope";
import { RightSidebarHomeActions } from "./RightSidebarHomePanel";
import { RightSidebarOverview } from "./RightSidebarOverview";
import { ChatExperimentWorkspaceContext } from "../chat/ChatExperimentWorkspaceContext";
import { activeRun } from "../chat/dataset-workspace-data";
import { useBrowserSidebar } from "../../hooks/useBrowserSidebar";
import { BrowserTabButtons } from "../browser/BrowserTabs";

import {
  AppsView,
  AppTerminalPanel,
  BrowserSidebar,
  GetStartedView,
  LabsRoute,
  LabSkillSidebar,
  NativeSkillSidebar,
  OutputsPage,
  ProjectsPage,
  RightSidebarHomePanel,
  ScheduledWorkPage,
  RightChatPanelStack,
  TeamAiThreadPanel,
  TeamAgentConversationPanel,
  TeamChatProView,
  TeamChatView,
  CollaborationTabs,
  CommunityView,
  WorkspaceDiffPanel,
} from "./MainPaneLazyViews";

const ChatDatasetSidebar = lazy(() =>
  import("../chat/ChatDatasetSidebar").then((module) => ({ default: module.ChatDatasetSidebar }))
);
const TrainingDraftPanel = lazy(() =>
  import("../training/TrainingDraftPanel").then((module) => ({
    default: module.TrainingDraftPanel,
  }))
);
const TrainingCreationPanel = lazy(() =>
  import("../training/TrainingCreationPanel").then((module) => ({
    default: module.TrainingCreationPanel,
  }))
);
export function MainPane({
  hideForBenchmarkCollection = false,
  ponderNavigationVersion = 0,
  ponderMode = null,
  onPonderModeChange,
  experience,
  view,
  resourceWorkspaceId,
  resourceDraftPreviewStatus,
  modelContextRequest,
  teamChat,
  community,
  bootstrap,
  runtimeEvents: suppliedRuntimeEvents,
  chatMessages: suppliedChatMessages,
  pendingUserMessage,
  contextWindowStatus,
  goalRuntime,
  subagentRuntime,
  selectedSessionId,
  composerDraftStore,
  mainComposerFocusRequestId,
  labCloseDetailRequestId,
  labCloseDetailKind,
  onOpenChatTrainingSetup,
  onOpenModelStarter,
  mentionApps,
  connectedAppMentions,
  profileSkills,
  selectedMentionAppId,
  busy,
  turnRunning,
  activeProvider,
  activeModel,
  codexPermissionMode,
  codexReasoningEffort,
  openPondCommandAccessMode,
  pendingApproval,
  activeWorkspaceAppId,
  activeWorkspaceId,
  activeWorkspaceKind,
  projectTarget,
  actionCatalog,
  workspaceTarget,
  connection,
  workspaceName,
  workspaceState,
  workspaceDiff,
  workspaceBusy,
  diffBusy,
  forceChatThread = false,
  diffPanelOpen,
  diffPanelExpanded,
  rightPanelMode,
  rightPanelTabRequest,
  rightChatPanels,
  runtimeEventStore,
  nativeSkillSidebar,
  extensionSkillSidebar,
  workspaceDiffPanelViewState,
  sidebarFileOpenRequest,
  sidebarFileBookmarks,
  onSetSidebarFileStatus,
  browserConversationId,
  terminalScope,
  terminalTabs,
  terminalCwd,
  pendingTerminalCommand,
  terminalOpen,
  onToggleTerminal,
  onWorkspaceDiffPanelViewStateChange,
  training,
  trainingSessions,
  trainingChatHandoff,
  trainingDetailTasksetId,
  onTrainingDetailTasksetIdChange,
  onTrainingChatTaskSelect,
  onTrainingChatHandoffDismiss,
  onOpenSession,
  onOpenBenchmarkSetup,
  benchmarkReviewRequest,
  cloudProjects,
  projects,
  projectsAccountBaseUrl,
  projectsTeamName,
  projectTaskCounts,
  onNewCloudProject,
  onNewLocalProject,
  onNewProjectTask,
  onToggleProjectPinned,
  onUploadLocalProject,
  chatHistoryHasMore = false,
  chatHistoryLoading = false,
  onDiffPanelResizeStart,
  canSyncWorkspace,
  startMessage,
  onPayload,
  onError,
  setView,
  onOpenProfileSettings,
  onOpenProviderSettings,
  onOpenTrainingSettings,
  onOpenDatasetStorageSettings,
  changeDraftProvider,
  changeProjectTarget,
  changeWorkspaceTarget,
  setDraftProvider,
  setDraftModel,
  onBeginNewChatWithModel,
  changeCodexPermissionMode,
  changeCodexReasoningEffort,
  changeOpenPondCommandAccessMode,
  resolveApproval,
  answerCreateImproveQuestion,
  approveCreateImproveRun,
  applyCreateImproveCandidate,
  cancelCreateImproveRun,
  openCreateImprovePullRequest,
  pauseCreateImproveRun,
  reconcileCreateImprovePullRequest,
  rejectCreateImproveCandidate,
  resumeCreateImproveRun,
  reviseCreateImproveRun,
  setMentionedAppId,
  showToast,
  onSaveTaskDraft,
  sendPrompt,
  stopTurn,
  syncWorkspaceLocally,
  refreshWorkspaceDiff,
  onToggleDiffPanelExpanded,
  onShowDiffPanel,
  onShowFilePreview,
  onShowBrowserPanel,
  onShowTrainingDraftPanel,
  onShowFilesPanel,
  onShowExperimentsPanel,
  onShowAgentsPanel,
  onShowRightChatPanel,
  onAddRightChat,
  onOpenRightChatForSession,
  onLabDetailOpenChange,
  evaluationSidebarActive,
  onEvaluationSidebarControl,
  scheduledDetailOpen,
  onScheduledDetailOpenChange,
  onTerminalTabsChange,
  onCloseRightChatPanel,
  onCloseNativeSkillSidebar,
  onActivateRightChatPanel,
  onRightChatModelChange,
  onRightChatPromptChange,
  onRightChatScrollStateChange,
  onRightChatProviderChange,
  onSubmitRightChat,
  onStopRightChat,
  onCloseTerminal,
  onLoadMoreChatHistory,
}: MainPaneProps & { hideForBenchmarkCollection?: boolean }) {
  const sidebarBrowser = useBrowserSidebar(browserConversationId);
  const [agentSelectionRequest, setAgentSelectionRequest] = useState<{sessionId:string; version:number} | undefined>();
  const [chatProjector] = useState(() => new IncrementalChatProjector());
  const seenWorkspaceRun = useRef<{sessionId:string|null;eventId:string|null}|null>(null);
  const liveSessionId = selectedSessionId && !isCodexHistorySessionId(selectedSessionId)
    ? selectedSessionId
    : null;
  const liveSessionSnapshot = useRuntimeEventSession(runtimeEventStore, liveSessionId);
  const runtimeEvents = useMemo(
    () => liveSessionId
      ? mergeRuntimeEventLists(suppliedRuntimeEvents, liveSessionSnapshot.events)
      : suppliedRuntimeEvents,
    [liveSessionId, liveSessionSnapshot.events, suppliedRuntimeEvents],
  );
  const chatMessages = useMemo(
    () => liveSessionId
      ? appendPendingUserChatMessage(
          chatProjector.project(runtimeEvents),
          pendingUserMessage,
        )
      : suppliedChatMessages,
    [chatProjector, liveSessionId, pendingUserMessage, runtimeEvents, suppliedChatMessages],
  );
  const [composerAttachmentRequest, setComposerAttachmentRequest] =
    useState<ComposerAttachmentRequest | null>(null);
  const [chatSubmissionVersion, setChatSubmissionVersion] = useState(0);
  const [starterFocusVersion, setStarterFocusVersion] = useState(0);
  const currentComposerSubmissionScopeKeyRef = useRef("");
  const getCurrentComposerSubmissionScopeKey = useCallback(
    () => currentComposerSubmissionScopeKeyRef.current,
    [],
  );
  const [openDiffFileRequest, setOpenDiffFileRequest] =
    useState<WorkspaceDiffOpenFileRequest | null>(null);
  const htmlVisualTabs = useHtmlVisualTabs(browserConversationId);
  const [rightSidebarSourceOverride, setRightSidebarSourceOverride] =
    useState<RightSidebarFileSource | null>(null);
  const [labSkillSource, setLabSkillSource] =
    useState<LabSkillSourceSelection | null>(null);
  const [trainingLaunchRequest, setTrainingLaunchRequest] =
    useState<TrainingLaunchRequest | null>(null);
  const [selectedTrainingTasksetId, setSelectedTrainingTasksetId] = useState<
    string | null
  >(null);
  const [selectedTrainingJobId, setSelectedTrainingJobId] = useState<
    string | null
  >(null);
  const [requestedComposerAction, setRequestedComposerAction] = useState<{
    actionId: string;
    requestId: number;
  } | null>(null);
  const [profileActionCatalogOverride, setProfileActionCatalogOverride] =
    useState<SandboxActionCatalogEntry[]>([]);
  useEffect(() => {
    setOpenDiffFileRequest(null);
  }, [browserConversationId]);
  const selectedProfileSession = useMemo(
    () =>
      bootstrap?.sessions.find((session) => session.id === selectedSessionId) ??
      null,
    [bootstrap?.sessions, selectedSessionId]
  );
  const selectedNativeSession = trainingSessions.find(session => session.id === selectedSessionId) ?? selectedProfileSession;
  const selectedResourceDraft = SessionResourceDraftSchema.safeParse(selectedNativeSession?.metadata?.resourceDraft).data;
  const modelSourceChatId = selectedResourceDraft?.sourceSessionId;
  const selectedProfileRef =
    selectedProfileSession?.currentProfile ??
    bootstrap?.profileLibrary?.lastUsed ??
    null;
  const accountTeamScopeKey = mainPaneAccountScopeKey(bootstrap, resourceWorkspaceId);
  const experimentTeamId = resourceWorkspaceId;
  const experimentAccount = bootstrap?.account;
  const experimentActorId = experimentAccount?.state === "signed_in" ? experimentAccount.profile?.id ?? null : null;
  const experimentApiUrl = experimentAccount?.apiBaseUrl;
  const experimentApiOrigin = experimentActorId && experimentApiUrl && URL.canParse(experimentApiUrl) ? new URL(experimentApiUrl).origin : null;
  const experimentWebBaseUrl = bootstrap?.account.activeProfile?.baseUrl ?? bootstrap?.account.baseUrl ?? null;
  const experimentWorkspaceScope = useMemo(() => ({ accountKey: accountTeamScopeKey, teamId: experimentTeamId,
    actorId: experimentActorId, apiOrigin: experimentApiOrigin, webBaseUrl: experimentWebBaseUrl }),
  [accountTeamScopeKey, experimentTeamId, experimentActorId, experimentApiOrigin, experimentWebBaseUrl]);
  const draftKind = selectedResourceDraft?.kind;
  const draftBenchmarkVersion = selectedResourceDraft?.benchmarkVersion;
  const draftResourceKind = (draftKind === "model" || draftKind === "benchmark") &&
    (draftBenchmarkVersion?.location !== "cloud" || ownsHostedBenchmarkVersion(draftBenchmarkVersion, experimentWorkspaceScope))
    ? draftKind : undefined;
  const trainingLabel = useTrainingSidebarContext({ connection, sessionId: selectedSessionId, accountScope: accountTeamScopeKey,
    active: view === "chat", onOpen: onShowExperimentsPanel, selectionRequest: modelContextRequest, benchmarkReviewRequest, showToast });
  const selectedProfileState =
    profileStateForRef(
      bootstrap?.profileLibrary ?? { lastUsed: null, profiles: [] },
      selectedProfileRef
    ) ??
    bootstrap?.profile ??
    null;
  const selectedProfileSkills = useMemo(
    () =>
      composerSkillsForProfile(
        selectedProfileState,
        bootstrap?.extensionCatalog
      ),
    [bootstrap?.extensionCatalog, selectedProfileState]
  );
  const selectedProfileActionCatalog = useMemo(
    () => buildOpenPondProfileActionCatalog(selectedProfileState),
    [selectedProfileState]
  );
  const changeComposerProfile = useCallback(
    async (
      value: string,
      targetSessionId: string | null = selectedSessionId
    ) => {
      if (!connection || !bootstrap) return;
      const ref = openPondProfileRefFromKey(
        bootstrap.profileLibrary ?? { lastUsed: null, profiles: [] },
        value
      );
      if (!ref) return;
      try {
        const targetSession =
          targetSessionId && !isCodexHistorySessionId(targetSessionId)
            ? bootstrap.sessions.find(
                (session) => session.id === targetSessionId
              ) ?? null
            : null;
        const result = await selectComposerProfileTransaction({
          ref,
          session: targetSession,
          selectProfile: (nextRef) => api.profileSelect(connection, nextRef),
          patchSession: (sessionId, currentProfile) =>
            api.patchSession(connection, sessionId, { currentProfile }),
        });
        let sessions = bootstrap.sessions;
        if (result.session) {
          sessions = sessions.map((session) =>
            session.id === result.session!.id ? result.session! : session
          );
        }
        onPayload({
          ...bootstrap,
          profile: result.selected.profile,
          profileLibrary: result.selected.library,
          sessions,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onError(message);
        showToast(message, "error");
      }
    },
    [bootstrap, connection, onError, onPayload, selectedSessionId, showToast]
  );
  useEffect(() => {
    if (!sidebarFileOpenRequestMatchesConversation(
      sidebarFileOpenRequest,
      browserConversationId,
    )) {
      return;
    }
    const { file, id } = sidebarFileOpenRequest;
    setOpenDiffFileRequest({ id, path: file.path });
    if (!connection) return;
    let cancelled = false;
    const loadFile =
      file.workspaceKind === "local"
        ? api
            .workspaceFile(connection, file.workspaceId, file.path)
            .then((response) => response.content ?? "")
        : api
            .sandboxDownloadFile(connection, file.workspaceId, file.path)
            .then((response) => {
              if (response.file.isBinary)
                throw new Error("Binary files cannot be attached to chat.");
              return response.contents;
            });
    void loadFile
      .then((contents) => {
        if (cancelled) return;
        const filename = file.path.split("/").at(-1) ?? file.path;
        setComposerAttachmentRequest({
          id,
          file: new File([contents], filename, {
            type: sidebarFileMediaType(file),
          }),
        });
      })
      .catch((fileError) => {
        if (!cancelled) {
          showToast(
            fileError instanceof Error ? fileError.message : String(fileError),
            "error"
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [browserConversationId, connection, showToast, sidebarFileOpenRequest]);
  const repositoryWork =
    experience === "development" ||
    (experience === "work" && projectTarget.value !== "none");
  const composerActionCatalog = useMemo(() => {
    if (!repositoryWork) return [];
    const byId = new Map(
      actionCatalog
        .filter((action) => !isOpenPondProfileAction(action))
        .map((action) => [action.id, action])
    );
    for (const action of selectedProfileActionCatalog)
      byId.set(action.id, action);
    for (const action of profileActionCatalogOverride)
      byId.set(action.id, action);
    return [...byId.values()];
  }, [
    actionCatalog,
    experience,
    repositoryWork,
    profileActionCatalogOverride,
    selectedProfileActionCatalog,
  ]);
  const labCandidateReview = useLabCandidateReview(connection);
  const handleLabCandidateReviewChange = useCallback(
    (
      input: {
        run: CreateImproveReviewActionInput["run"];
        candidate: CreateImproveReviewActionInput["run"]["candidates"][number];
        fileRootPath: string | null;
        initialPath: string | null;
      } | null
    ) => {
      if (!input) {
        labCandidateReview.activate(null);
        return;
      }
      labCandidateReview.activate({
        runId: input.run.id,
        candidateId: input.candidate.id,
        title: input.run.objective,
        fileRootPath: input.fileRootPath,
        initialPath: input.initialPath,
      });
    },
    [labCandidateReview.activate]
  );
  const handleOpenLabCandidateFiles = useCallback(() => {
    if (labCandidateReview.selection?.initialPath) {
      labCandidateReview.openFile(labCandidateReview.selection.initialPath);
    }
    onShowDiffPanel();
  }, [
    labCandidateReview.openFile,
    labCandidateReview.selection?.initialPath,
    onShowDiffPanel,
  ]);
  const handleLabSkillSelectionChange = useCallback(
    (selection: LabSkillSourceSelection | null) => {
      setLabSkillSource(selection);
      if (selection) onShowDiffPanel();
    },
    [onShowDiffPanel]
  );
  const handleCloseLabSkillSource = useCallback(() => {
    setLabSkillSource(null);
    if (diffPanelExpanded) onToggleDiffPanelExpanded();
  }, [diffPanelExpanded, onToggleDiffPanelExpanded]);
  useEffect(() => {
    if (view !== "labs") setLabSkillSource(null);
  }, [view]);
  const handleUseAgent = useCallback(
    (actionId: string, agentName: string) => {
      const requestId = Date.now();
      const existingAction =
        actionCatalog.find((action) => action.id === actionId) ?? null;
      composerDraftStore.set("");
      setMentionedAppId(null);
      setView("chat");

      const selectActionAfterCatalogCommit = (
        actions: SandboxActionCatalogEntry[]
      ) => {
        const selected =
          actions.find((action) => action.id === actionId) ?? null;
        if (!selected) return false;
        const labeledActions = actions.map((action) =>
          action.id === actionId ? { ...action, label: agentName } : action
        );
        setProfileActionCatalogOverride(labeledActions);
        window.requestAnimationFrame(() => {
          setRequestedComposerAction({
            actionId,
            requestId: Math.max(Date.now(), requestId + 1),
          });
        });
        return true;
      };

      if (!connection) {
        if (existingAction) {
          selectActionAfterCatalogCommit([existingAction]);
        } else {
          showToast(
            "The Agent action catalog is still loading. Try Use again.",
            "error"
          );
        }
        return;
      }

      void api
        .profileCurrent(connection)
        .then((profile) => {
          const freshActions = profile.actionCatalog.map((action) =>
            buildOpenPondProfileActionCommand(action)
          );
          if (!selectActionAfterCatalogCommit(freshActions) && existingAction) {
            selectActionAfterCatalogCommit([existingAction]);
          } else if (!freshActions.some((action) => action.id === actionId)) {
            showToast(
              "This Agent is ready, but its default chat action is unavailable.",
              "error"
            );
          }
        })
        .catch((error) => {
          if (!existingAction) {
            showToast(
              error instanceof Error ? error.message : String(error),
              "error"
            );
          }
        });
    },
    [
      actionCatalog,
      composerDraftStore,
      connection,
      setMentionedAppId,
      setView,
      showToast,
    ]
  );
  const openProfileSkillCommand = useCallback(
    (command: string, provider?: ChatProvider) => {
      composerDraftStore.set(command);
      setMentionedAppId(null);
      if (provider) changeDraftProvider(provider);
      setView("chat");
    },
    [
      changeDraftProvider,
      composerDraftStore,
      setMentionedAppId,
      setView,
    ]
  );
  const appPreferences = useMemo(
    () => normalizePreferences(bootstrap?.preferences),
    [bootstrap?.preferences]
  );
  const trainingPreferences = appPreferences.training;
  const { createAgentFromLab, improveAgentFromLab } = useLabAgentAuthoring({
    activeModel,
    activeProvider,
    bootstrap,
    codexPermissionMode,
    codexReasoningEffort,
    connection,
    onOpenRightChatForSession,
    onPayload,
  });
  const activeTrainingTasksetId = useMemo(() => {
    const tasksets = training.payload?.tasksets ?? [];
    return tasksets.some((taskset) => taskset.id === selectedTrainingTasksetId)
      ? selectedTrainingTasksetId
      : tasksets[0]?.id ?? null;
  }, [selectedTrainingTasksetId, training.payload?.tasksets]);
  const trainingTasksetRootPath =
    view === "labs" && activeTrainingTasksetId
      ? `profiles/${
          bootstrap?.profile.activeProfile ?? "default"
        }/tasksets/${activeTrainingTasksetId}`
      : null;
  const trainingSidebarSummary = useMemo<TrainingSidebarSummary | null>(() => {
    if (view !== "labs" || !activeTrainingTasksetId || !training.payload)
      return null;
    const taskset = training.payload.tasksets.find(
      (item) => item.id === activeTrainingTasksetId
    );
    if (!taskset) return null;
    const plans = training.payload.plans.filter(
      (plan) => plan.tasksetId === taskset.id
    );
    const planIds = new Set(plans.map((plan) => plan.id));
    const jobs = training.payload.jobs
      .filter((item) => planIds.has(item.planId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const job =
      jobs.find((item) => item.id === selectedTrainingJobId) ?? jobs[0] ?? null;
    const plan = job
      ? plans.find((item) => item.id === job.planId) ?? null
      : plans.sort((left, right) =>
          right.createdAt.localeCompare(left.createdAt)
        )[0] ?? null;
    const lineage = job
      ? training.payload.models.find((item) => item.jobId === job.id) ?? null
      : null;
    const artifacts = job
      ? training.payload.artifacts.filter((item) => item.jobId === job.id)
      : [];
    return { taskset, plan, job, lineage, artifacts };
  }, [activeTrainingTasksetId, selectedTrainingJobId, training.payload, view]);
  const selectedTrainingCreation = useMemo(
    () => trainingCreationForSession(training.payload, selectedSessionId),
    [selectedSessionId, training.payload]
  );
  const latestCreateRuntime = useMemo(
    () => latestCreatePipelineRuntime(chatMessages),
    [chatMessages]
  );
  const hasGoalDetails =
    Boolean(goalRuntime) ||
    Boolean(latestCreateRuntime) ||
    Boolean(subagentRuntime);
  const showLabCandidateDiffPanel =
    view === "labs" && Boolean(labCandidateReview.selection);
  const showLabSkillPanel =
    view === "labs" &&
    diffPanelOpen &&
    rightPanelMode === "changes" &&
    Boolean(labSkillSource);
  const showLocalDiffPanel =
    (view === "chat" || view === "labs") && Boolean(activeWorkspaceAppId || openDiffFileRequest?.file);
  const showEmptyRightChatFallbackPanel =
    view === "chat" &&
    diffPanelOpen &&
    rightPanelMode === "chat" &&
    rightChatPanels.length === 0;
  const chatSandboxId = isCloudWorkspaceKind(activeWorkspaceKind)
    ? activeWorkspaceId ?? sandboxIdFromWorkspaceName(workspaceName)
    : null;
  const showChatSandboxDiffPanel = view === "chat" && Boolean(chatSandboxId);
  const rightSidebarSandboxId = chatSandboxId;
  const rightSidebarSandboxSourceAvailable =
    Boolean(rightSidebarSandboxId) ||
    workspaceTarget.value === "cloud" ||
    workspaceTarget.value === "hybrid";
  const rightSidebarSourceState = useMemo(
    () =>
      resolveRightSidebarFileSource({
        workspaceTarget: workspaceTarget.value,
        localWorkspaceId: activeWorkspaceAppId,
        sandboxSourceAvailable: rightSidebarSandboxSourceAvailable,
        sandboxWorkspaceId: rightSidebarSandboxId,
        override: rightSidebarSourceOverride,
      }),
    [
      activeWorkspaceAppId,
      rightSidebarSandboxSourceAvailable,
      rightSidebarSandboxId,
      rightSidebarSourceOverride,
      workspaceTarget.value,
    ]
  );
  const rightSidebarSource = rightSidebarSourceState.source;
  const rightSidebarUsesSandbox = rightSidebarSource === "sandbox";
  const rightSidebarSourceSwitcher =
    useMemo<WorkspaceFileSourceSwitcher | null>(
      () =>
        rightSidebarSource && rightSidebarSourceState.options.length > 1
          ? {
              value: rightSidebarSource,
              options: rightSidebarSourceState.options,
              onChange: setRightSidebarSourceOverride,
            }
          : null,
      [rightSidebarSource, rightSidebarSourceState.options]
    );
  useEffect(() => {
    setRightSidebarSourceOverride(null);
  }, [
    activeWorkspaceAppId,
    browserConversationId,
    rightSidebarSandboxId,
    workspaceTarget.value,
  ]);
  const showDiffPanel =
    !showLabSkillPanel &&
    (showLabCandidateDiffPanel ||
      (view === "chat") ||
      showLocalDiffPanel ||
      showChatSandboxDiffPanel) &&
    diffPanelOpen &&
    (rightPanelMode === "changes" ||
      (rightPanelMode === "home" && view === "chat") ||
      (rightPanelMode === "goal" && hasGoalDetails) ||
      showEmptyRightChatFallbackPanel);
  const showBrowserPanel =
    view === "chat" && diffPanelOpen && rightPanelMode === "browser";
  const showRightChatPanel =
    (view === "chat" || view === "labs") &&
    diffPanelOpen &&
    rightPanelMode === "chat" &&
    rightChatPanels.length > 0;
  const showTrainingDraftPanel =
    view === "chat" && diffPanelOpen && rightPanelMode === "training";
  const showNativeSkillPanel =
    view === "chat" && diffPanelOpen && Boolean(nativeSkillSidebar);
  const showExtensionSkillPanel =
    view === "chat" && diffPanelOpen && Boolean(extensionSkillSidebar);
  const showTeamAiThreadPanel =
    view === "team" &&
    diffPanelOpen &&
    rightPanelMode === "chat" &&
    Boolean(teamChat.aiThread);
  const showTeamAgentConversationPanel =
    view === "team" &&
    diffPanelOpen &&
    rightPanelMode === "chat" &&
    Boolean(teamChat.agentConversation);
  const showRightHomePanel = shouldShowRightSidebarHomePanel({
    supportedView:
      (view === "chat" && repositoryWork) || view === "labs",
    open: diffPanelOpen,
    hasContentPanel:
      showDiffPanel ||
      showLabSkillPanel ||
      showBrowserPanel ||
      showRightChatPanel ||
      showTrainingDraftPanel ||
      showNativeSkillPanel ||
      showTeamAiThreadPanel ||
      showTeamAgentConversationPanel,
  });
  const showRightPanel = !evaluationSidebarActive && (
    showDiffPanel ||
    showLabSkillPanel ||
    showBrowserPanel ||
    showRightChatPanel ||
    showTrainingDraftPanel ||
    showNativeSkillPanel ||
    showTeamAiThreadPanel ||
    showTeamAgentConversationPanel ||
    showRightHomePanel);
  const rightPanelExpanded =
    showRightPanel && rightPanelMode !== "chat" && diffPanelExpanded;
  const accountBaseUrl =
    bootstrap?.account.baseUrl ??
    bootstrap?.account.activeProfile?.baseUrl ??
    null;
  const billingTarget = billingTargetForContext({
    activeWorkspaceId,
    cloudProjects,
  });
  const showThinkingIndicator =
    view === "chat" &&
    turnRunning &&
    !pendingApproval &&
    shouldShowThinkingIndicator(chatMessages);
  const showChatThread = Boolean((forceChatThread && !selectedResourceDraft) ||
    chatMessages.length || pendingUserMessage || showThinkingIndicator);
  const composerSubmissionScopeKey =
    selectedSessionId ??
    `draft:${view}:${activeWorkspaceKind ?? "none"}:${
      activeWorkspaceId ?? activeWorkspaceAppId ?? "none"
    }`;
  currentComposerSubmissionScopeKeyRef.current = composerSubmissionScopeKey;
  const trainingChatHandoffBar = (
    <ActiveTrainingChatHandoffBar
      activeModel={activeModel}
      activeProvider={activeProvider}
      busy={turnRunning}
      handoff={trainingChatHandoff}
      onDismiss={onTrainingChatHandoffDismiss}
      onSelectTask={onTrainingChatTaskSelect}
    />
  );
  const createImproveActions = useMemo<ComposerCreateImproveActions>(
    () => ({
      onAnswerQuestion: answerCreateImproveQuestion,
      onApprove: approveCreateImproveRun,
      onApplyCandidate: applyCreateImproveCandidate,
      onCancel: cancelCreateImproveRun,
      onOpenPullRequest: openCreateImprovePullRequest,
      onPause: pauseCreateImproveRun,
      onReconcilePullRequest: reconcileCreateImprovePullRequest,
      onRejectCandidate: rejectCreateImproveCandidate,
      onResume: resumeCreateImproveRun,
      onRevise: reviseCreateImproveRun,
    }),
    [
      answerCreateImproveQuestion,
      approveCreateImproveRun,
      applyCreateImproveCandidate,
      cancelCreateImproveRun,
      openCreateImprovePullRequest,
      pauseCreateImproveRun,
      reconcileCreateImprovePullRequest,
      rejectCreateImproveCandidate,
      resumeCreateImproveRun,
      reviseCreateImproveRun,
    ]
  );
  const createImproveRuntime =
    useMemo<ComposerCreateImproveRuntime | null>(() => {
      return latestCreateRuntime
        ? {
            ...latestCreateRuntime,
            ...createImproveActions,
          }
        : null;
    }, [createImproveActions, latestCreateRuntime]);
  const viewClass = mainPaneViewClass(view, showChatThread);
  const submitComposerPrompt = useCallback(
    async (
      attachments: ChatAttachment[] = [],
      action: SandboxActionCatalogEntry | null = null,
      selectedCommand: ComposerSlashCommand | null = null,
      options: ComposerSubmitOptions = {}
    ) => {
      if (!selectedSessionId && resourceDraftPreviewStatus) {
        showToast(resourceDraftPreviewStatus === "saving"
          ? "The draft is still saving. Try sending again in a moment."
          : "Choose the same resource from New to retry saving this draft.", "info");
        return false;
      }
      const promptForSubmit =
        options.promptOverride ?? composerDraftStore.getSnapshot();
      const clearSubmittedDraft = captureSubmittedDraftClear(composerDraftStore);
      const clearMainPrompt = () => {
        if (options.preservePrompt) return;
        if (clearSubmittedDraft()) setMentionedAppId(null);
      };
      if (!action) {
        const command = selectedCommand
          ? { command: selectedCommand.id, args: promptForSubmit.trim() }
          : parseComposerSlashCommandPrompt(promptForSubmit);
        if (command) {
          const commandAllowed = composerSlashCommandAllowedInExperience(
            { id: command.command },
            experience,
          );
          if (!commandAllowed) {
            showToast(
              `/${command.command} isn't available in ${experience}.`,
              "info"
            );
            return false;
          }
          if (command.command === "train") {
            if (attachments.length > 0) {
              showToast(
                "/train uses the selected chat without attachments.",
                "error"
              );
              return false;
            }
            const opened = await onOpenChatTrainingSetup(command.args.trim() || null, selectedSessionId);
            if (opened) clearMainPrompt();
            return opened;
          }
          if (
            !command.args &&
            command.command !== "skill" &&
            command.command !== "workflow" &&
            command.command !== "sync-cloud"
          ) {
            showToast(`Add instructions after /${command.command}.`, "info");
            return false;
          }
          if (attachments.length > 0) {
            showToast(
              `/${command.command} tasks do not accept attachments yet. Add file context in the task thread.`,
              "error"
            );
            return false;
          }
          if (command.command === "submit-issue") {
            if (!hasGitHubIssueSubmitConnection(connectedAppMentions)) {
              showToast(
                "Connect the GitHub app before using /submit-issue.",
                "error"
              );
              return false;
            }
            setChatSubmissionVersion((version) => version + 1);
            return sendPrompt(
              [],
              null,
              buildSubmitIssueSlashPrompt(command.args),
              {
                clearPrompt: clearMainPrompt,
                usageAttribution: usageAttributionForComposerSlashCommand(
                  command,
                  selectedCommand ? "composer_selection" : "prompt_parse"
                ),
              }
            );
          }
          if (shouldSubmitComposerSlashCommandToChat(command)) {
            const skillPrompt =
              command.command === "skill"
                ? skillPromptForComposer(
                    command.args,
                    activeProvider,
                    bootstrap?.profile.sourcePath ?? null
                  )
                : promptForAppSlashCommand(command);
            setChatSubmissionVersion((version) => version + 1);
            return sendPrompt([], null, skillPrompt, {
              clearPrompt: clearMainPrompt,
              usageAttribution: usageAttributionForComposerSlashCommand(
                command,
                selectedCommand ? "composer_selection" : "prompt_parse"
              ),
            });
          }
          setChatSubmissionVersion((version) => version + 1);
          return sendPrompt([], null, promptForAppSlashCommand(command), {
            clearPrompt: clearMainPrompt,
            usageAttribution: usageAttributionForComposerSlashCommand(
              command,
              selectedCommand ? "composer_selection" : "prompt_parse"
            ),
          });
        }
      }
      setChatSubmissionVersion((version) => version + 1);
      return sendPrompt(attachments, action, options.promptOverride, {
        clearPrompt: clearMainPrompt,
        displayPrompt: options.displayPrompt,
        turnMetadata: options.turnMetadata,
        sessionMetadata: options.sessionMetadata,
        onSessionCreated: options.onSessionCreated,
      });
    },
    [
      activeModel,
      activeProvider,
      activeWorkspaceKind,
      bootstrap?.profile,
      connectedAppMentions,
      composerDraftStore,
      experience,
      onOpenChatTrainingSetup,
      resourceDraftPreviewStatus,
      sendPrompt,
      selectedSessionId,
      setMentionedAppId,
      setView,
      showToast,
      training,
      view,
    ]
  );
  const changeMainComposerModel = useCallback(
    (model: string) => {
      if (trainingChatHandoff && model !== trainingChatHandoff.model.modelId) {
        onTrainingChatHandoffDismiss();
      }
      rememberChatSelection(activeProvider, model);
      setDraftProvider(activeProvider);
      setDraftModel(model);
    },
    [
      activeProvider,
      onTrainingChatHandoffDismiss,
      setDraftModel,
      setDraftProvider,
      trainingChatHandoff,
    ]
  );
  const changeMainComposerProvider = useCallback(
    (provider: ChatProvider, model?: string) => {
      if (
        trainingChatHandoff &&
        provider !== trainingChatHandoff.model.providerId
      ) {
        onTrainingChatHandoffDismiss();
      }
      changeDraftProvider(provider, model);
    },
    [changeDraftProvider, onTrainingChatHandoffDismiss, trainingChatHandoff]
  );
  const handleOpenBrowserLink = useCallback(
    (href: string, options?: { explicitFile?: boolean; newTab?: boolean }) => {
      void openBrowserLink({
        conversationId: browserConversationId,
        href,
        explicitFile: options?.explicitFile,
        newTab: options?.newTab,
      }).then((opened) => {
        if (opened && window.openpond?.browser) {
          htmlVisualTabs.showBrowser();
          onShowBrowserPanel();
        }
      }).catch((error) => showToast(error instanceof Error ? error.message : "Could not open browser.", "error"));
    },
    [browserConversationId, htmlVisualTabs.showBrowser, onShowBrowserPanel, showToast]
  );
  const workspaceRootPath = resolveChatWorkspaceRootPath({
    projectTargetDetail: projectTarget.detail,
    projectTargetValue: projectTarget.value,
    workspaceRepoPath: workspaceState?.repoPath,
    workspaceTargetValue: workspaceTarget.value,
  });
  const { handleOpenFileInSidebar, fileResolution, dismissFileResolution, selectFileResolution } = useChatFileOpen({
    conversationKey: browserConversationId,
    connection,
    handleOpenBrowserLink,
    activeWorkspaceAppId,
    rightSidebarUsesSandbox,
    rightSidebarSandboxId,
    onShowDiffPanel: onShowFilePreview,
    showToast,
    workspaceRootPath,
    setOpenDiffFileRequest,
  });
  useFilePreviewRequests(runtimeEventStore, view === "chat" ? liveSessionId : null, handleOpenFileInSidebar);
  const handleOpenAttachmentInSidebar = useCallback(
    async (attachment: ChatAttachmentSummary) => {
      if (
        !connection ||
        (!attachment.filePreview && !attachment.imagePreview)
      ) {
        showToast("File content is not available for this attachment.", "error");
        return;
      }
      try {
        const displayName =
          attachment.name.trim().replace(/[\\/]+/g, "-") || "attachment.txt";
        const attachmentId = attachment.id.replace(/[^a-zA-Z0-9._-]+/g, "-");
        const path = `Attachments/${attachmentId || "file"}/${displayName}`;
        const file: WorkspaceDiffFile = {
          path,
          status: "",
          additions: 0,
          deletions: 0,
          patch: "",
          content: null,
        };
        let imageUrl: string | undefined;
        let htmlUrl: string | undefined;
        if (attachment.filePreview) {
          const payload = await api.chatAttachmentFile(
            connection,
            attachment.filePreview,
          );
          file.content = payload.content;
          if (isHtmlFilePath(displayName)) {
            htmlUrl = await htmlContentPreviewUrl(connection, displayName, payload.content);
          }
        } else if (attachment.imagePreview) {
          const payload = await api.signChatAttachmentImageUrl(
            connection,
            attachment.imagePreview,
          );
          imageUrl = payload.url;
        }
        if (htmlUrl) handleOpenBrowserLink(htmlUrl);
        else onShowFilePreview();
        setOpenDiffFileRequest({
          id: Date.now(),
          path,
          source: Boolean(htmlUrl),
          file,
          ...(imageUrl ? { imageUrl } : {}),
        });
      } catch (error) {
        showToast(
          error instanceof Error
            ? error.message
            : "Could not open this attachment.",
          "error",
        );
      }
    },
    [connection, handleOpenBrowserLink, onShowFilePreview, showToast],
  );
  const workspaceStatusLoading =
    workspaceBusy && Boolean(activeWorkspaceAppId) && !workspaceState;
  useEffect(()=>{
    const event=runtimeEvents.filter(item=>item.sessionId===selectedSessionId&&item.source==="server"&&item.name==="workspace_action_result").at(-1);
    const id=event?`${selectedSessionId}:${event.id}`:null;
    if(!seenWorkspaceRun.current||seenWorkspaceRun.current.sessionId!==selectedSessionId){seenWorkspaceRun.current={sessionId:selectedSessionId,eventId:id};return;}
    if(id===seenWorkspaceRun.current.eventId)return;
    seenWorkspaceRun.current={sessionId:selectedSessionId,eventId:id};
    const data=event?.data as {chatResource?:{kind?:string;state?:string};chatResourcePresentation?:string}|undefined;
    if(diffPanelOpen&&view==="chat"&&data?.chatResourcePresentation!=="context"&&data?.chatResource?.kind==="experiment"&&activeRun(data.chatResource.state??"")){
      onShowExperimentsPanel();
    }
  },[runtimeEvents,selectedSessionId,view,diffPanelOpen,onShowExperimentsPanel]);
  const candidateSidebarId = labCandidateReview.selection
    ? `candidate:${labCandidateReview.selection.runId}:${labCandidateReview.selection.candidateId}`
    : null;
  const workPanel = view === "chat" ? (openFile: () => void, tabId: number) => {
    if (tabId === AGENTS_OVERVIEW_TAB_ID && connection) return <PonderAgentsView selectionRequest={ponderMode ? agentSelectionRequest : undefined} connection={connection} accountScopeKey={accountTeamScopeKey} ponder={Boolean(ponderMode)} parentSessionId={selectedSessionId} sessions={trainingSessions} onOpenChat={onOpenSession}/>;
    if (tabId === -1) return <ChatDatasetSidebar connection={connection} sessionId={selectedSessionId} events={runtimeEvents}
      sourceChatId={modelSourceChatId} onOpenChat={onOpenSession} />;
    return <RightSidebarOverview conversationId={browserConversationId} onOpenBrowser={onShowBrowserPanel} sessionId={selectedSessionId} connection={connection} workspaceId={activeWorkspaceAppId} sandboxId={rightSidebarUsesSandbox ? rightSidebarSandboxId : null} messages={chatMessages} events={runtimeEvents} onOpenFile={handleOpenFileInSidebar}
      actions={<RightSidebarHomeActions terminalOpen={terminalOpen} sideChatAvailable
        onOpenFile={openFile} onOpenFiles={onShowFilesPanel} onOpenAgents={onShowAgentsPanel} onOpenExperiments={onShowExperimentsPanel}
        onOpenReview={onShowDiffPanel} onOpenSideChat={onAddRightChat}
        onOpenTrainingDraft={onShowTrainingDraftPanel} trainingDraftAvailable={Boolean(selectedSessionId)}
        onToggleTerminal={onToggleTerminal} />}
    />;
  } : null;
  const workOutputsTabRequest = useMemo(() =>
    rightPanelMode === "home" && view === "chat" ? { id: -1, tab: "outputs" as const, overview: "new" as const } : rightPanelTabRequest,
    [view, rightPanelMode, rightPanelTabRequest]);
  const diffPanel = showDiffPanel ? (
    <WorkspaceDiffPanel
      appId={
        showLabCandidateDiffPanel
          ? candidateSidebarId
          : rightSidebarUsesSandbox
          ? null
          : activeWorkspaceAppId
      }
      workspaceId={
        showLabCandidateDiffPanel
          ? candidateSidebarId
          : rightSidebarUsesSandbox
          ? rightSidebarSandboxId
          : activeWorkspaceAppId
      }
      workspaceKind={
        showLabCandidateDiffPanel
          ? "local_project"
          : rightSidebarUsesSandbox
          ? null
          : "local_project"
      }
      connection={connection}
      runtimeEvents={runtimeEvents}
      diff={
        showLabCandidateDiffPanel
          ? labCandidateReview.diff
          : rightSidebarUsesSandbox
          ? null
          : workspaceDiff
      }
      fileRootPath={
        showLabCandidateDiffPanel
          ? labCandidateReview.selection?.fileRootPath ?? null
          : rightSidebarUsesSandbox
          ? null
          : trainingTasksetRootPath
      }
      filesWithPreview={showLabCandidateDiffPanel}
      editorPreferences={bootstrap?.preferences.editor ?? null}
      loading={
        showLabCandidateDiffPanel
          ? labCandidateReview.loading
          : rightSidebarUsesSandbox
          ? workspaceBusy
          : diffBusy || workspaceStatusLoading
      }
      openFileRequest={
        showLabCandidateDiffPanel
          ? labCandidateReview.openFileRequest
          : rightPanelMode === "home" ? null : openDiffFileRequest
      }
      sidebarFileBookmarks={sidebarFileBookmarks}
      sidebarFileSourceSessionId={selectedSessionId}
      onSetSidebarFileStatus={onSetSidebarFileStatus}
      readOnly={showLabCandidateDiffPanel}
      sideChatTabs={rightChatPanels.map((panel) => ({
        id: panel.id,
        title: panel.title,
        running: panel.running,
      }))}
      sourceSwitcher={
        showLabCandidateDiffPanel ? null : rightSidebarSourceSwitcher
      }
      tabRequest={workOutputsTabRequest}
      additionalTabs={view === "chat" ? <BrowserTabButtons tabs={sidebarBrowser.state.tabs} activeTabId={null} onSelectTab={id=>{void sidebarBrowser.selectTab(id);htmlVisualTabs.showBrowser();onShowBrowserPanel();}} onCloseTab={id=>void sidebarBrowser.closeTab(id)}/> : undefined}
      renderOutputs={workPanel ?? undefined}
      outputsLabel={trainingLabel}
      viewState={workspaceDiffPanelViewState}
      workspaceName={
        showLabCandidateDiffPanel
          ? labCandidateReview.selection?.title ?? "Change"
          : rightSidebarUsesSandbox
          ? workspaceName ?? "Sandbox"
          : workspaceName
      }
      workspaceInitialized={
        showLabCandidateDiffPanel
          ? true
          : rightSidebarUsesSandbox
          ? Boolean(rightSidebarSandboxId)
          : Boolean(workspaceState?.initialized)
      }
      workspaceError={
        showLabCandidateDiffPanel
          ? labCandidateReview.error
          : rightSidebarUsesSandbox
          ? null
          : workspaceState?.error ?? workspaceDiff?.error ?? null
      }
      expanded={diffPanelExpanded}
      onResizeStart={onDiffPanelResizeStart}
      onRefresh={(options) =>
        void (showLabCandidateDiffPanel
          ? labCandidateReview.refresh(options)
          : refreshWorkspaceDiff(options))
      }
      onToggleExpanded={onToggleDiffPanelExpanded}
      onOpenBrowser={onShowBrowserPanel}
      onOpenBrowserUrl={handleOpenBrowserLink}
      onViewStateChange={onWorkspaceDiffPanelViewStateChange}
      onCloseSideChat={onCloseRightChatPanel}
      onOpenSideChat={view === "chat" ? onAddRightChat : undefined}
      onSelectSideChat={(panelId) => {
        onActivateRightChatPanel(panelId);
        onShowRightChatPanel();
      }}
      goalDetails={{
        active: rightPanelMode === "goal",
        createRuntime: createImproveRuntime,
        goalRuntime,
        subagentRuntime,
      }}
      sandboxFileSource={
        rightSidebarUsesSandbox
          ? {
              sandboxId: rightSidebarSandboxId,
              emptyMessage: "No sandbox filesystem yet.",
            }
          : null
      }
      trainingSummary={trainingSidebarSummary}
    />
  ) : null;
  const openHtmlVisual = useCallback((visual: HtmlVisualReference) => {
    htmlVisualTabs.open(visual);
    onShowBrowserPanel();
  }, [htmlVisualTabs.open, onShowBrowserPanel]);
  const selectHtmlResource = useCallback(async (visual:HtmlVisualReference,resource:HtmlVisualResourceSelection,operationId:string) => {
    if(!connection || visual.sessionId!==selectedSessionId)throw new Error("Open the originating conversation to select this resource.");
    const context=await chatResourceRequest<{focus:ChatResourceFocus}>(connection,"dataset",{action:"context",payload:{sessionId:visual.sessionId}});
    const focus=await chatResourceRequest<ChatResourceFocus>(connection,"dataset",{action:"set_focus",payload:{sessionId:visual.sessionId,kind:resource.kind,id:resource.id,
      ...resource.revision ? {revision:resource.revision} : {},operationId,visualPublicationId:visual.publicationId,
      expectedSelectionVersion:context.focus.scopeContext?.selectionVersion}});
    const selected=resource.kind==="dataset" ? focus.dataset : focus.experiment;
    if(!selected)throw new Error("Selected resource is unavailable.");
    const message=`Selected ${resource.kind}: ${selected.name}${resource.kind==="dataset" ? ` V${selected.revision}` : ""}.`;
    await sessionApi.queueTaskInput(connection,visual.sessionId,SendTurnRequestSchema.parse({prompt:message,
      metadata:{chatExperimentScopeId:focus.scopeContext?.activeScopeId,chatExperimentSelectionVersion:focus.scopeContext?.selectionVersion,chatResourceFocus:{dataset:focus.dataset,experiment:focus.experiment},resourceSelection:{kind:resource.kind,id:selected.id,revision:selected.revision,visualPublicationId:visual.publicationId}}}),operationId);
    window.dispatchEvent(new CustomEvent("openpond-resource-focus-changed",{detail:{sessionId:visual.sessionId}}));
    return message;
  },[connection,selectedSessionId]);
  const browserPanel = showBrowserPanel ? (
    <BrowserSidebar
      conversationId={browserConversationId}
      connection={connection}
      visualTabs={htmlVisualTabs}
      expanded={diffPanelExpanded}
      onResizeStart={onDiffPanelResizeStart}
    />
  ) : null;
  const teamAiThreadPanel = showTeamAiThreadPanel ? (
    <TeamAiThreadPanel
      {...teamChat}
      key={teamChat.aiThread?.conversationId}
      onResizeStart={onDiffPanelResizeStart}
    />
  ) : null;
  const teamAgentConversationPanel = showTeamAgentConversationPanel ? (
    <TeamAgentConversationPanel
      {...teamChat}
      key={teamChat.agentConversation?.run.id}
      onResizeStart={onDiffPanelResizeStart}
    />
  ) : null;
  const rightChatPanel = showRightChatPanel ? (
    <RightChatPanelStack
      panels={rightChatPanels}
      runtimeEventStore={runtimeEventStore}
      actionCatalog={composerActionCatalog}
      createImproveActions={createImproveActions}
      contextCompaction={appPreferences.contextCompaction}
      busy={busy}
      codexPermissionMode={codexPermissionMode}
      codexReasoningEffort={codexReasoningEffort}
      openPondCommandAccessMode={openPondCommandAccessMode}
      connection={connection}
      connectedAppMentions={connectedAppMentions}
      mentionApps={mentionApps}
      codexPersonalSkills={bootstrap?.codexPersonalSkills ?? []}
      profileSkills={profileSkills}
      profileLibrary={
        bootstrap?.profileLibrary ?? { lastUsed: null, profiles: [] }
      }
      extensionCatalog={bootstrap?.extensionCatalog ?? null}
      projectTarget={projectTarget}
      providerSettings={bootstrap?.providers ?? null}
      accountBaseUrl={accountBaseUrl}
      billingOrganizationSlug={billingTarget.organizationSlug}
      billingTeamId={billingTarget.teamId}
      showToast={showToast}
      workspaceTarget={workspaceTarget}
      onAddChat={onAddRightChat}
      onActivatePanel={onActivateRightChatPanel}
      onClosePanel={onCloseRightChatPanel}
      onCodexPermissionModeChange={changeCodexPermissionMode}
      onCodexReasoningEffortChange={changeCodexReasoningEffort}
      onOpenPondCommandAccessModeChange={changeOpenPondCommandAccessMode}
      onModelChange={onRightChatModelChange}
      onOpenAttachmentInSidebar={handleOpenAttachmentInSidebar}
      onOpenFileInSidebar={handleOpenFileInSidebar}
      onOpenProfileSettings={onOpenProfileSettings}
      onOpenSession={onOpenSession}
      onOpenPonder={() => onPonderModeChange?.("clean")}
      onProviderChange={onRightChatProviderChange}
      onProviderSetupOpen={onOpenProviderSettings}
      onPromptChange={onRightChatPromptChange}
      onProfileTargetChange={(sessionId, value) =>
        void changeComposerProfile(value, sessionId)
      }
      onScrollStateChange={onRightChatScrollStateChange}
      onProjectTargetChange={changeProjectTarget}
      onResolveApproval={resolveApproval}
      onResizeStart={onDiffPanelResizeStart}
      onSelectFiles={onShowFilesPanel}
      onShowBrowserPanel={onShowBrowserPanel}
      onStop={onStopRightChat}
      onSubmit={onSubmitRightChat}
      onWorkspaceTargetChange={(target) => void changeWorkspaceTarget(target)}
    />
  ) : null;
  const homePanel = showRightHomePanel ? (
    <RightSidebarHomePanel
      expanded={diffPanelExpanded}
      terminalOpen={terminalOpen}
      sideChatAvailable={view === "chat" || view === "labs"}
      onOpenFiles={onShowFilesPanel}
      onOpenAgents={onShowAgentsPanel}
      onOpenReview={onShowDiffPanel}
      onOpenSideChat={onAddRightChat}
      onOpenTrainingDraft={onShowTrainingDraftPanel}
      trainingDraftAvailable={Boolean(selectedSessionId)}
      onResizeStart={onDiffPanelResizeStart}
      onToggleExpanded={onToggleDiffPanelExpanded}
      onToggleTerminal={onToggleTerminal}
    />
  ) : null;
  const trainingDraftPanel = showTrainingDraftPanel ? (
    <Suspense fallback={null}>
      <TrainingDraftPanel
        training={training}
        sessionId={selectedSessionId}
        expanded={diffPanelExpanded}
        onOpenTraining={() => setView("labs")}
        onResizeStart={onDiffPanelResizeStart}
        onToggleExpanded={onToggleDiffPanelExpanded}
      />
    </Suspense>
  ) : null;
  const nativeSkillPanel =
    showNativeSkillPanel && nativeSkillSidebar ? (
      <NativeSkillSidebar
        expanded={diffPanelExpanded}
        skill={nativeSkillSidebar}
        onClose={onCloseNativeSkillSidebar}
        onResizeStart={onDiffPanelResizeStart}
        onToggleExpanded={onToggleDiffPanelExpanded}
      />
    ) : null;
  const extensionSkillPanel =
    showExtensionSkillPanel && extensionSkillSidebar ? (
      <LabSkillSidebar
        connection={connection}
        expanded={diffPanelExpanded}
        selection={extensionSkillSidebar}
        onClose={onCloseNativeSkillSidebar}
        onResizeStart={onDiffPanelResizeStart}
        onToggleExpanded={onToggleDiffPanelExpanded}
      />
    ) : null;
  const labSkillPanel =
    showLabSkillPanel && labSkillSource ? (
      <LabSkillSidebar
        connection={connection}
        expanded={diffPanelExpanded}
        selection={labSkillSource}
        onClose={handleCloseLabSkillSource}
        onResizeStart={onDiffPanelResizeStart}
        onToggleExpanded={onToggleDiffPanelExpanded}
      />
    ) : null;
  const rightPanel =
    teamAgentConversationPanel ??
    teamAiThreadPanel ??
    rightChatPanel ??
    nativeSkillPanel ??
    extensionSkillPanel ??
    labSkillPanel ??
    diffPanel ??
    browserPanel ??
    trainingDraftPanel ??
    homePanel;
  const loadingResourceReview = showDiffPanel && workOutputsTabRequest?.tab === "outputs" &&
    workOutputsTabRequest.overview === "experiments";
  const rightPanelContent = (
    <Suspense fallback={loadingResourceReview ? (
      <aside className={`workspace-diff-panel${diffPanelExpanded ? " expanded" : ""}`} aria-label="Resource review" aria-busy="true">
        <div className="workspace-diff-empty" role="status">Loading resource review…</div>
      </aside>
    ) : null}>
      {rightPanel}
    </Suspense>
  );
  const terminalPanel = (
    <Suspense fallback={null}>
      <AppTerminalPanel
        open={terminalOpen}
        connection={connection}
        scope={terminalScope}
        tabs={terminalTabs}
        onTabsChange={onTerminalTabsChange}
        cwd={terminalCwd}
        appId={activeWorkspaceAppId}
        workspaceName={workspaceName}
        queuedCommand={pendingTerminalCommand}
        onClose={onCloseTerminal}
      />
    </Suspense>
  );
  if (hideForBenchmarkCollection) return null;

  return (
    <ChatContextAccountScope.Provider value={accountTeamScopeKey}><ChatExperimentWorkspaceContext.Provider value={experimentWorkspaceScope}><OpenHtmlVisualContext.Provider value={openHtmlVisual}><SelectHtmlResourceContext.Provider value={selectHtmlResource}>
    <main tabIndex={-1} data-thread-session={view === "chat" && !ponderMode ? selectedSessionId ?? undefined : undefined}
      className={`main-pane ${viewClass} ${
        terminalOpen ? "terminal-open" : ""
      } ${showRightPanel ? "diff-open" : ""} ${
        rightPanelExpanded ? "diff-expanded" : ""
      }`}
    >
      {fileResolution ? <ChatFileResolutionDialog resolution={fileResolution} onClose={dismissFileResolution} onSelect={selectFileResolution} /> : null}
      {view === "team" || view === "community" ? (
        <Suspense fallback={null}>
          <CollaborationTabs onSelect={setView} view={view} />
        </Suspense>
      ) : null}
      {view === "chat" && ponderMode && connection && bootstrap ? (
        <><MainPanePonder navigationVersion={ponderNavigationVersion} messageContext={{accountBaseUrl,activeWorkspaceAppId,
          billingOrganizationSlug:billingTarget.organizationSlug,billingTeamId:billingTarget.teamId,
          onOpenBrowserLink:handleOpenBrowserLink,onOpenAttachmentInSidebar:handleOpenAttachmentInSidebar,
          onOpenFileInSidebar:handleOpenFileInSidebar,onOpenProfileSettings,workspaceRootPath}}
          onOpenAgents={sessionId => {if(sessionId)setAgentSelectionRequest(current=>({sessionId,version:(current?.version??0)+1}));onShowAgentsPanel();}} contextCompaction={appPreferences.contextCompaction} key={accountTeamScopeKey} accountScopeKey={accountTeamScopeKey} connection={connection} presentation={ponderMode} localSessions={trainingSessions} composer={{
          contextWindowStatus, providerSettings: bootstrap.providers ?? null,
          provider: activeProvider, model: activeModel, projectTarget, workspaceTarget,
          codexPermissionMode, codexReasoningEffort, openPondCommandAccessMode,
          onProviderChange: changeMainComposerProvider, onProviderSetupOpen: onOpenProviderSettings,
          onProjectTargetChange: changeProjectTarget,
          onWorkspaceTargetChange: (target) => { void changeWorkspaceTarget(target); },
          onModelChange: changeMainComposerModel,
          onCodexPermissionModeChange: changeCodexPermissionMode,
          onCodexReasoningEffortChange: changeCodexReasoningEffort,
          onOpenPondCommandAccessModeChange: changeOpenPondCommandAccessMode,
          showToast,
        }} accountBaseUrl={projectsAccountBaseUrl} onOpenBrowserLink={handleOpenBrowserLink} onOpenLocalWork={onOpenSession} />{terminalPanel}{rightPanelContent}</>
      ) : view === "apps" ? (
        <Suspense fallback={null}>
          <AppsView
            payload={bootstrap}
            onPayload={onPayload}
            account={bootstrap?.account ?? null}
            connection={connection}
            defaultTeamId={bootstrap?.preferences.defaultTeamId ?? null}
            onToast={showToast}
          />
        </Suspense>
      ) : view === "team" ? (
        <Suspense fallback={null}>
          {teamChat.teamId ? (
            <TeamChatView {...teamChat} />
          ) : (
            <TeamChatProView />
          )}
          {showRightPanel ? rightPanel : null}
        </Suspense>
      ) : view === "community" ? (
        <Suspense fallback={null}>
          <CommunityView {...community} />
        </Suspense>
      ) : view === "get-started" ? (
        <Suspense fallback={null}>
          <GetStartedView />
        </Suspense>
      ) : view === "scheduled" ? (
        <Suspense fallback={null}>
          <ScheduledWorkPage
            key={accountTeamScopeKey}
            connection={connection}
            hostedAvailable={bootstrap?.account.state === "signed_in"}
            selectedProfileKey={selectedProfileRef ? JSON.stringify(selectedProfileRef) : null}
            onOpenSession={onOpenSession}
            detailOpen={scheduledDetailOpen}
            detailExpanded={diffPanelExpanded}
            onDetailOpenChange={onScheduledDetailOpenChange}
            onDetailResizeStart={onDiffPanelResizeStart}
            onToggleDetailExpanded={onToggleDiffPanelExpanded}
          />
        </Suspense>
      ) : view === "outputs" ? (
        <Suspense fallback={null}>
          <OutputsPage connection={connection} onViewChat={onOpenSession} />
        </Suspense>
      ) : view === "projects" ? (
        <Suspense fallback={null}>
          <ProjectsPage
            key={accountTeamScopeKey}
            accountBaseUrl={projectsAccountBaseUrl}
            connection={connection}
            onNewCloudProject={onNewCloudProject}
            onNewLocalProject={onNewLocalProject}
            onNewTask={onNewProjectTask}
            onTogglePinned={onToggleProjectPinned}
            onUploadLocalProject={onUploadLocalProject}
            projects={projects}
            taskCountByProjectId={projectTaskCounts}
            teamName={projectsTeamName}
          />
        </Suspense>
      ) : view === "labs" ? (
        rightPanelExpanded ? rightPanelContent : (
          <>
            <Suspense fallback={<p className="labs-table-empty" role="status">Loading workspace…</p>}>
              <LabsRoute
                resourceSessions={trainingSessions}
                onOpenResourceChat={onOpenBenchmarkSetup}
                account={bootstrap?.account ?? null}
                closeDetailRequestId={labCloseDetailRequestId}
                closeDetailKind={labCloseDetailKind}
                onNewModel={(initialTasksetId, learnedPreferenceReward, initialModelId) => {
                  setTrainingLaunchRequest({
                    id: Date.now(),
                    objective: null,
                    initialTasksetId,
                    learnedPreferenceReward,
                    initialModelId,
                  });
                }}
                onUseAgent={handleUseAgent}
                onCreateAgent={createAgentFromLab}
                onImproveAgent={improveAgentFromLab}
                onDetailOpenChange={onLabDetailOpenChange}
                onEvaluationSidebarControl={onEvaluationSidebarControl}
                onSkillSelectionChange={handleLabSkillSelectionChange}
                onOpenRunConversation={onOpenRightChatForSession}
                onAnswerQuestion={answerCreateImproveQuestion}
                onApplyCandidate={applyCreateImproveCandidate}
                onApprove={approveCreateImproveRun}
                onCancel={cancelCreateImproveRun}
                candidateReview={{
                  diff: labCandidateReview.diff,
                  error: labCandidateReview.error,
                  loading: labCandidateReview.loading,
                }}
                onCandidateReviewChange={handleLabCandidateReviewChange}
                onOpenPullRequest={openCreateImprovePullRequest}
                onOpenCandidateFiles={handleOpenLabCandidateFiles}
                onPause={pauseCreateImproveRun}
                onReconcilePullRequest={reconcileCreateImprovePullRequest}
                onRejectCandidate={rejectCreateImproveCandidate}
                onResume={resumeCreateImproveRun}
                onRevise={reviseCreateImproveRun}
                profileView={{
                  payload: bootstrap,
                  connection,
                  onPayload,
                  onError,
                  onToast: showToast,
                  onSkillCommand: openProfileSkillCommand,
                }}
                training={{
                  training,
                  sessions: trainingSessions,
                  localProjects: bootstrap?.localProjects ?? [],
                  connection,
                  defaultModel: {
                    providerId: activeProvider,
                    modelId: activeModel,
                  },
                  onError,
                  onToast: showToast,
                  onSettingsPreferences: (payload) => {
                    if (bootstrap)
                      onPayload({
                        ...bootstrap,
                        preferences: payload.preferences,
                      });
                  },
                  onOpenTrainingSettings,
                  onOpenProviderSettings,
                  onOpenDatasetStorageSettings,
                  onOpenChat: onOpenSession,
                  onChatWithModel: onBeginNewChatWithModel,
                  onOpenTasksetFiles: onShowFilesPanel,
                  launchRequest: trainingLaunchRequest,
                  onLaunchHandled: (id) => {
                    setTrainingLaunchRequest((current) =>
                      current?.id === id ? null : current
                    );
                  },
                  preferences: trainingPreferences,
                  workspaceTeamId: resourceWorkspaceId,
                  providerSettings: bootstrap?.providers ?? null,
                  reasoningEffort: codexReasoningEffort,
                  selectedTasksetId: activeTrainingTasksetId,
                  onSelectedTasksetIdChange: setSelectedTrainingTasksetId,
                  onSelectedTrainingJobIdChange: setSelectedTrainingJobId,
                  detailTasksetId: trainingDetailTasksetId,
                  onDetailTasksetIdChange: onTrainingDetailTasksetIdChange,
                }}
              />
            </Suspense>
            {terminalPanel}
            {showRightPanel ? rightPanelContent : null}
          </>
        )
      ) : rightPanelExpanded ? (
        rightPanelContent
      ) : showChatThread ? (
        <>
          <ConversationSurface hasApproval={Boolean(pendingApproval)} scroll={{
            browserConversationId, chatSubmissionVersion, chatHistoryHasMore, chatHistoryLoading, chatMessages,
            onLoadMoreChatHistory, pendingApproval, showChatThread, showThinkingIndicator, turnRunning, view,
          }} thread={{formalReviewTeamId: appPreferences.defaultTeamId ?? null,
                formalReviewActorId: bootstrap?.account.profile?.id ?? null,
                formalReviewScopeKey: accountTeamScopeKey,
                onFormalReviewOpen: () => setView("labs"),
                accountBaseUrl: accountBaseUrl,
                activeWorkspaceAppId: activeWorkspaceAppId,
                billingOrganizationSlug: billingTarget.organizationSlug,
                billingTeamId: billingTarget.teamId,
                connection: connection,
                creation: selectedTrainingCreation,
                onOpenBrowserLink: handleOpenBrowserLink,
                onOpenAttachmentInSidebar: handleOpenAttachmentInSidebar,
                onOpenFileInSidebar: handleOpenFileInSidebar,
                onOpenProfileSettings: onOpenProfileSettings,
                onResolveUserQuestion: async (_question, resolution) => {
                  const displayPrompt =
                    resolution.action === "answer"
                      ? resolution.text
                      : "Dismiss this question";
                  const sent = await sendPrompt([], null, displayPrompt, {
                    clearPrompt: () => undefined,
                    displayPrompt,
                    turnMetadata: { userQuestionResolution: resolution },
                  });
                  if (!sent)
                    throw new Error("The question response could not be sent.");
                },
                onOpenSession: onOpenSession,
                onOpenPonder: () => onPonderModeChange?.("clean"),
                userAttachmentDisplay: activeProvider === "codex" ? "compact" : "full",
                workspaceRootPath: workspaceRootPath}} composerPrefix={<>
              {selectedTrainingCreation ? (
                <Suspense fallback={null}>
                  <TrainingCreationPanel
                    compact
                    creation={selectedTrainingCreation}
                    training={training}
                    onOpenTraining={() => setView("labs")}
                  />
                </Suspense>
              ) : null}
              {trainingChatHandoffBar}
              <ApprovalRequestCard connection={connection} showToast={showToast}
                approval={pendingApproval}
                onResolve={resolveApproval}
              />
            </>} composer={
              <DraftBoundComposer
                experience={experience}
                readOnlyReason={typeof selectedNativeSession?.metadata?.nativeReadOnlyReason === "string" ? selectedNativeSession.metadata.nativeReadOnlyReason : null}
                readOnlySession={selectedNativeSession}
                onOpenNativeParent={onOpenSession}
                draftStore={composerDraftStore}
                attachmentRequest={composerAttachmentRequest}
                mode="dock"
                focusRequestId={mainComposerFocusRequestId}
                mentionApps={repositoryWork ? mentionApps : []}
                connectedAppMentions={connectedAppMentions}
                profileSkills={
                  activeProvider === "codex"
                    ? bootstrap?.codexPersonalSkills ?? []
                    : selectedProfileSkills
                }
                selectedMentionAppId={selectedMentionAppId}
                contextWindowStatus={contextWindowStatus}
                goalRuntime={goalRuntime}
                subagentRuntime={
                  subagentRuntime
                }
                createImproveRuntime={
                  repositoryWork ? createImproveRuntime : null
                }
                busy={turnRunning}
                running={turnRunning}
                taskSessionId={liveSessionId}
                conversationId={selectedSessionId}
                draftResourceKind={draftResourceKind}
                draftResourceName={selectedNativeSession?.title}
                goalSessionId={selectedSessionId}
                taskEvents={runtimeEvents}
                submissionScopeKey={composerSubmissionScopeKey}
                composerDraftStore={composerDraftStore}
                getCurrentSubmissionScopeKey={
                  getCurrentComposerSubmissionScopeKey
                }
                voiceInputChannelKey={`main-composer:${composerSubmissionScopeKey}`}
                showProjectFooter
                connection={connection}
                providerSettings={bootstrap?.providers ?? null}
                provider={activeProvider}
                model={activeModel}
                projectTarget={projectTarget}
                profileTarget={null}
                actionCatalog={composerActionCatalog}
                requestedAction={requestedComposerAction}
                workspaceTarget={workspaceTarget}
                codexPermissionMode={codexPermissionMode}
                codexReasoningEffort={codexReasoningEffort}
                openPondCommandAccessMode={openPondCommandAccessMode}
                onProviderChange={changeMainComposerProvider}
                onProviderSetupOpen={onOpenProviderSettings}
                onProjectTargetChange={changeProjectTarget}
                onProfileTargetChange={(value) =>
                  void changeComposerProfile(value)
                }
                onWorkspaceTargetChange={(target) =>
                  void changeWorkspaceTarget(target)
                }
                onModelChange={changeMainComposerModel}
                onCodexPermissionModeChange={changeCodexPermissionMode}
                onCodexReasoningEffortChange={changeCodexReasoningEffort}
                onOpenPondCommandAccessModeChange={
                  changeOpenPondCommandAccessMode
                }
                onMentionAppSelect={setMentionedAppId}
                onSaveTaskDraft={onSaveTaskDraft}
                showToast={showToast}
                onSubmit={submitComposerPrompt}
                onStop={stopTurn}
              />
            }/>
          {terminalPanel}
          {rightPanelContent}
        </>
      ) : (
        <>
          <section className="start-panel">
            <div className="start-welcome">
              <h1>{startMessage}</h1>
              {canSyncWorkspace && (
                <WorkspaceSyncButton
                  busy={workspaceBusy}
                  onSync={() => void syncWorkspaceLocally()}
                />
              )}
            </div>
            <ModelTrainingStarterCards
              draftStore={composerDraftStore}
              scopeKey={composerDraftStore.getScopeKey()}
              submissionScopeKey={composerSubmissionScopeKey}
              getCurrentSubmissionScopeKey={getCurrentComposerSubmissionScopeKey}
              disabled={turnRunning}
              resourceKind={selectedResourceDraft?.kind}
              onOpenModel={onOpenModelStarter}
              onFocus={() => setStarterFocusVersion(current => current + 1)}
            />
            <div className="composer-stack start">
              {trainingChatHandoffBar}
              <ApprovalRequestCard connection={connection} showToast={showToast}
                approval={pendingApproval}
                onResolve={resolveApproval}
              />
              <DraftBoundComposer
                experience={experience}
                draftStore={composerDraftStore}
                attachmentRequest={composerAttachmentRequest}
                mode="start"
                autoFocus
                focusRequestId={mainComposerFocusRequestId + starterFocusVersion}
                mentionApps={repositoryWork ? mentionApps : []}
                connectedAppMentions={connectedAppMentions}
                profileSkills={
                  activeProvider === "codex"
                    ? bootstrap?.codexPersonalSkills ?? []
                    : selectedProfileSkills
                }
                selectedMentionAppId={selectedMentionAppId}
                contextWindowStatus={contextWindowStatus}
                goalRuntime={goalRuntime}
                subagentRuntime={
                  subagentRuntime
                }
                createImproveRuntime={
                  repositoryWork ? createImproveRuntime : null
                }
                busy={turnRunning}
                running={turnRunning}
                taskSessionId={liveSessionId}
                conversationId={selectedSessionId}
                draftResourceKind={draftResourceKind}
                draftResourceName={selectedNativeSession?.title}
                goalSessionId={selectedSessionId}
                taskEvents={runtimeEvents}
                submissionScopeKey={composerSubmissionScopeKey}
                composerDraftStore={composerDraftStore}
                getCurrentSubmissionScopeKey={
                  getCurrentComposerSubmissionScopeKey
                }
                voiceInputChannelKey={`main-composer:${composerSubmissionScopeKey}`}
                connection={connection}
                providerSettings={bootstrap?.providers ?? null}
                provider={activeProvider}
                model={activeModel}
                showProjectFooter
                projectTarget={projectTarget}
                profileTarget={null}
                actionCatalog={composerActionCatalog}
                requestedAction={requestedComposerAction}
                workspaceTarget={workspaceTarget}
                codexPermissionMode={codexPermissionMode}
                codexReasoningEffort={codexReasoningEffort}
                openPondCommandAccessMode={openPondCommandAccessMode}
                onProviderChange={changeMainComposerProvider}
                onProviderSetupOpen={onOpenProviderSettings}
                onProjectTargetChange={changeProjectTarget}
                onProfileTargetChange={(value) =>
                  void changeComposerProfile(value)
                }
                onWorkspaceTargetChange={(target) =>
                  void changeWorkspaceTarget(target)
                }
                onModelChange={changeMainComposerModel}
                onCodexPermissionModeChange={changeCodexPermissionMode}
                onCodexReasoningEffortChange={changeCodexReasoningEffort}
                onOpenPondCommandAccessModeChange={
                  changeOpenPondCommandAccessMode
                }
                onMentionAppSelect={setMentionedAppId}
                onSaveTaskDraft={onSaveTaskDraft}
                showToast={showToast}
                onSubmit={submitComposerPrompt}
                onStop={stopTurn}
              />
            </div>
          </section>
          {terminalPanel}
          {rightPanelContent}
        </>
      )}
    </main>
    </SelectHtmlResourceContext.Provider></OpenHtmlVisualContext.Provider></ChatExperimentWorkspaceContext.Provider></ChatContextAccountScope.Provider>
  );
}

export { shouldShowRightSidebarHomePanel };

function sidebarFileMediaType(file: SidebarFileBookmark): string {
  const lowerPath = file.path.toLowerCase();
  if (lowerPath.endsWith(".md") || lowerPath.endsWith(".mdx"))
    return "text/markdown";
  if (lowerPath.endsWith(".json")) return "application/json";
  if (lowerPath.endsWith(".yaml") || lowerPath.endsWith(".yml"))
    return "application/yaml";
  return "text/plain";
}
