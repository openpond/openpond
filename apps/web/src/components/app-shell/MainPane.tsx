import { useDockedBrowser } from "./useDockedBrowser";
import { useDockedFilePanes } from "./useDockedFilePanes";
import { WorkspaceProjects } from "./WorkspaceProjects";
import { MainConversationPane } from "./MainConversationPane";
import { DockedResearchPanes } from "./DockedResearchPanes";
import { DockedWorkspacePages } from "./DockedWorkspacePages";
import { useMainComposerSubmit } from "./useMainComposerSubmit";
import { useWorkspaceSourceRequests, useAttachmentPreview } from "./useWorkspaceSourceRequests";
import { WorkspaceSourceContext } from "../workspace-diff/workspace-source-context";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import type { WorkspaceToolId } from "../workspace/dock/workspace-tools";
import type { DesktopRoute, ModelsRoute } from "../labs/lab-primary-tab-state";
import { useFilePreviewRequests } from "../../hooks/useFilePreviewRequests";
import { PonderAgentsView } from "../ponder/PonderAgentsView";
import { AGENTS_OVERVIEW_TAB_ID } from "../workspace-diff/workspace-diff-panel-model";
import { useTrainingSidebarContext } from "../../hooks/useTrainingSidebarContext";
import { ChatContextAccountScope } from "../../hooks/useChatContextSelection";
import { rememberChatSelection } from "../../lib/chat-selection-preference";
import { OpenHtmlVisualContext, SelectHtmlResourceContext } from "../visuals/html-visual-context";
import { SessionResourceDraftSchema } from "@openpond/contracts/requests";
import { ownsHostedBenchmarkVersion } from "@openpond/contracts/resource-setup";
import {
    Suspense,
    useEffect,
    useCallback,
    useMemo,
    useRef,
    useState,
    type ComponentProps,
} from "react";
import { projectFolderFromWorkspaceId, type ChatProvider, type SidebarFileBookmark } from "@openpond/contracts";
import { api } from "../../api";
import { normalizePreferences } from "../../lib/app-models";
import { isCodexHistorySessionId } from "../../lib/sidebar-session-projects";
import { IncrementalChatProjector } from "../../lib/incremental-chat-projector";
import { mergeRuntimeEventLists } from "../../lib/runtime-event-lists";
import { appendPendingUserChatMessage } from "../../lib/pending-chat-messages";
import { useRuntimeEventSession } from "../../hooks/useRuntimeEventSession";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import type {
    ComposerCreateImproveActions,
    ComposerCreateImproveRuntime,
} from "../chat/ComposerCreateImproveStrip";
import type { CreateImproveReviewActionInput } from "../chat/create-pipeline-types";
import { resolveChatWorkspaceRootPath } from "../../lib/chat-file-links";
import { useChatFileOpen } from "../../hooks/useChatFileOpen";
import { shouldShowThinkingIndicator } from "../../lib/chat-timeline-rows";
import {
    buildOpenPondProfileActionCatalog,
    buildOpenPondProfileActionCommand,
    isOpenPondProfileAction,
} from "../../lib/openpond-action-run";
import {
    resolveRightSidebarFileSource,
    type RightSidebarFileSource,
} from "../../lib/right-sidebar-file-source";
import { isCloudWorkspaceKind } from "../../lib/workspace-location";
import {
    composerSkillsForProfile,
    openPondProfileRefFromKey,
    profileStateForRef,
} from "../../lib/profile-selection";
import { selectComposerProfileTransaction } from "../../lib/profile-selection-transaction";
import { trainingCreationForSession } from "../training/training-flow";
import type { TrainingSidebarSummary } from "../training/TrainingRunSidebarSummary";
import type {
    WorkspaceDiffOpenFileRequest,
    WorkspaceFileSourceSwitcher,
} from "../workspace-diff/workspace-diff-panel-model";
import { useLabCandidateReview } from "../../hooks/useLabCandidateReview";
import {
    billingTargetForContext,
    latestCreatePipelineRuntime, sandboxIdFromWorkspaceName
} from "./main-pane-helpers";
import {
    ActiveTrainingChatHandoffBar,
    shouldShowRightSidebarHomePanel,
} from "./MainPaneControls";
import type { MainPaneProps } from "./main-pane-types";
import {
    sidebarFileOpenRequestMatchesConversation,
    type ComposerAttachmentRequest,
} from "../../lib/sidebar-files";
import type { LabSkillSourceSelection } from "../labs/lab-skill-source";
import { MainPanePonder } from "./MainPanePonder";
import { mainPaneAccountScopeKey } from "./main-pane-account-scope";
import { RightSidebarHomeActions } from "./RightSidebarHomePanel";
import { RightSidebarOverview } from "./RightSidebarOverview";
import { ChatExperimentWorkspaceContext } from "../chat/ChatExperimentWorkspaceContext";
import { activeRun } from "../chat/dataset-workspace-data";

import {
    ChatDatasetSidebar, TrainingDraftPanel,
    LabSkillSidebar,
    NativeSkillSidebar,
    RightSidebarHomePanel,
    RightChatPanelStack,
    TeamAiThreadPanel,
    TeamAgentConversationPanel,
} from "./MainPaneLazyViews";

type DockedMainPaneProps = MainPaneProps & {
  forgetModelRoute: (tool: WorkspaceToolId, route: ModelsRoute) => void;
  dockedModelRoutes: Partial<Record<WorkspaceToolId, ModelsRoute>>;
  activeDockRoute: DesktopRoute | null;
  workspaceHidden?: boolean;
  chatHistorySessions?: ComponentProps<typeof MainConversationPane>["historySessions"];
  onResearchSetup: (tool: "models" | "benchmarks") => void;
};

export function MainPane(pane: DockedMainPaneProps) {
  const {
    dockedModelRoutes,
    forgetModelRoute,
    activeDockRoute,
    workspaceHidden,
    onResearchSetup,
    ponderNavigationVersion = 0,
    ponderMode = null,
    onPonderModeChange,
    experience,
    view,
    resourceWorkspaceId,
    resourceDraftPreviewStatus,
    modelContextRequest,
    teamChat,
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
    workspaceBusy,
    forceChatThread = false,
    diffPanelOpen,
    diffPanelExpanded,
    terminalOpen,
    rightPanelMode,
    rightPanelTabRequest,
    rightChatPanels,
    runtimeEventStore,
    nativeSkillSidebar,
    extensionSkillSidebar,
    sidebarFileOpenRequest,
    browserConversationId,
    onToggleTerminal,
    training,
    trainingSessions,
    trainingChatHandoff,
    onTrainingChatTaskSelect,
    onTrainingChatHandoffDismiss,
    onOpenSession,
    benchmarkReviewRequest,
    cloudProjects,
    projectsAccountBaseUrl,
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
    changeDraftProvider,
    changeProjectTarget,
    changeWorkspaceTarget,
    setDraftProvider,
    setDraftModel,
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
    onToggleDiffPanelExpanded,
    onShowDiffPanel,
    onShowFilePreview,
    onShowBrowserPanel,
    onShowTrainingDraftPanel,
    onShowFilesPanel,
    onShowExperimentsPanel,
    onShowAgentsPanel,
    onAddRightChat,
    onCloseRightChatPanel,
    onCloseNativeSkillSidebar,
    onActivateRightChatPanel,
    onRightChatModelChange,
    onRightChatPromptChange,
    onRightChatScrollStateChange,
    onRightChatProviderChange,
    onSubmitRightChat,
    onStopRightChat,
    onLoadMoreChatHistory,
  } = pane;
  const dock = useWorkspaceDock();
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
  const currentComposerSubmissionScopeKeyRef = useRef("");
  const getCurrentComposerSubmissionScopeKey = useCallback(
    () => currentComposerSubmissionScopeKeyRef.current,
    [],
  );
  const [openDiffFileRequest, setOpenDiffFileRequest] =
    useState<WorkspaceDiffOpenFileRequest | null>(null);
  const [rightSidebarSourceOverride, setRightSidebarSourceOverride] =
    useState<RightSidebarFileSource | null>(null);
  const [labSkillSource, setLabSkillSource] =
    useState<LabSkillSourceSelection | null>(null);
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
  const browser = useDockedBrowser(pane, accountTeamScopeKey, workspaceHidden);
  const { handleOpenBrowserLink } = browser;
  const { sourceRequestId, openWorkspaceSource, requestWorkspaceSource } = useWorkspaceSourceRequests(
    accountTeamScopeKey, activeDockRoute, setOpenDiffFileRequest, showToast,
  );
  const experimentTeamId = resourceWorkspaceId;
  const experimentAccount = bootstrap?.account;
  const experimentActorId = experimentAccount?.state === "signed_in" ? experimentAccount.profile?.id ?? null : null;
  const experimentApiUrl = experimentAccount?.apiBaseUrl;
  const experimentApiOrigin = experimentActorId && experimentApiUrl && URL.canParse(experimentApiUrl) ? new URL(experimentApiUrl).origin : null;
  const experimentWebBaseUrl = bootstrap?.account.activeProfile?.baseUrl ?? bootstrap?.account.baseUrl ?? null;
  const capturedProject = selectedResourceDraft?.projectOrigin;
  const trainingProject = capturedProject?.projectKey.startsWith("training:") ? capturedProject : undefined;
  const projectUnavailable = Boolean(trainingProject && (
    trainingProject.scope.teamId !== experimentTeamId || trainingProject.scope.actorId !== experimentActorId ||
    !trainingProject.scope.apiBaseUrl || !URL.canParse(trainingProject.scope.apiBaseUrl) ||
    new URL(trainingProject.scope.apiBaseUrl).origin !== experimentApiOrigin ||
    trainingProject.scope.profileId !== (bootstrap?.profile.activeProfile ?? "default") ||
    trainingProject.scope.profileRepoPath !== (bootstrap?.profile.repoPath ?? null)));
  const trainingProjectId = trainingProject && !projectUnavailable ? trainingProject.projectKey.slice("training:".length) : null;
  const experimentWorkspaceScope = useMemo(() => ({ accountKey: accountTeamScopeKey, teamId: experimentTeamId,
    actorId: experimentActorId, apiOrigin: experimentApiOrigin, webBaseUrl: experimentWebBaseUrl, trainingProjectId, projectUnavailable }),
  [accountTeamScopeKey, experimentTeamId, experimentActorId, experimentApiOrigin, experimentWebBaseUrl, trainingProjectId, projectUnavailable]);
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
    dock.reveal("editor");
    setOpenDiffFileRequest({ id, path: file.path,
      projectFolderWorkspaceId: projectFolderFromWorkspaceId(file.workspaceId) ? file.workspaceId : undefined,
      workingSource: { kind: file.workspaceKind === "sandbox" ? "sandbox" : "local", workspaceId: file.workspaceId } });
    if (!connection || sidebarFileOpenRequest.browseOnly) return;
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
        revision: input.candidate.git?.headCommit || undefined,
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
              onChange: value => {
                if (value === "local" || value === "sandbox") setRightSidebarSourceOverride(value);
              },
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
  const submitComposerPrompt = useMainComposerSubmit({
    activeProvider, bootstrap, connectedAppMentions, composerDraftStore, experience, onOpenChatTrainingSetup,
    resourceDraftPreviewStatus, sendPrompt, selectedSessionId, setMentionedAppId, showToast, setChatSubmissionVersion,
  });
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
  const handleOpenAttachmentInSidebar = useAttachmentPreview(
    connection, handleOpenBrowserLink, onShowFilePreview, setOpenDiffFileRequest, showToast,
  );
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
  const filePanes = useDockedFilePanes({
    pane, workspaceHidden, accountTeamScopeKey, runtimeEvents, openDiffFileRequest, setOpenDiffFileRequest,
    rightSidebarSourceState, rightSidebarSandboxId, rightSidebarSourceSwitcher, setRightSidebarSourceOverride,
    showLabCandidateDiffPanel, labCandidateReview, trainingTasksetRootPath, trainingSidebarSummary, trainingLabel,
    createImproveRuntime, onOpenBrowserUrl: handleOpenBrowserLink,
    browserTabs: browser.tabs,
  });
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
  const rightChatPanel = rightChatPanels.length ? (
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
      onPreviewFile={(conversationId, request) => {
        if (!request.file || !browser.hasSideConversation(conversationId)) return;
        const filename = request.path.split(/[\\/]/).at(-1) ?? "file";
        const path = `openpond-source:/${encodeURIComponent(JSON.stringify([conversationId, request.path]))}/${filename}`;
        setOpenDiffFileRequest({ ...request, id: ++sourceRequestId.current, path, file: { ...request.file, path } });
        dock.reveal("editor");
      }}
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
      onShowBrowserPanel={browser.showSideBrowser}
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
  const content = <>
    <MainConversationPane
      session={selectedNativeSession}
      sessionId={selectedSessionId}
      onOpenSession={onOpenSession}
      historySessions={pane.chatHistorySessions}
      focusRequestId={mainComposerFocusRequestId}
      ponderMode={Boolean(ponderMode)}
      ponder={ponderMode && connection && bootstrap ? (
        <MainPanePonder navigationVersion={ponderNavigationVersion} messageContext={{accountBaseUrl,activeWorkspaceAppId,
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
        }} accountBaseUrl={projectsAccountBaseUrl} onOpenBrowserLink={handleOpenBrowserLink} onOpenLocalWork={onOpenSession} />
      ) : null}
      conversation={{
        scroll: {
          browserConversationId, chatSubmissionVersion, chatHistoryHasMore, chatHistoryLoading, chatMessages,
          onLoadMoreChatHistory, pendingApproval, showChatThread, showThinkingIndicator, turnRunning, view,
        },
        thread: {
          formalReviewTeamId: appPreferences.defaultTeamId ?? null,
          formalReviewActorId: bootstrap?.account.profile?.id ?? null,
          formalReviewScopeKey: accountTeamScopeKey,
          onFormalReviewOpen: () => setView("labs"),
          accountBaseUrl,
          activeWorkspaceAppId,
          billingOrganizationSlug: billingTarget.organizationSlug,
          billingTeamId: billingTarget.teamId,
          connection,
          creation: selectedTrainingCreation,
          onOpenBrowserLink: handleOpenBrowserLink,
          onOpenAttachmentInSidebar: handleOpenAttachmentInSidebar,
          onOpenFileInSidebar: handleOpenFileInSidebar,
          onOpenProfileSettings,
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
          onOpenSession,
          onOpenPonder: () => onPonderModeChange?.("clean"),
          userAttachmentDisplay: activeProvider === "codex" ? "compact" : "full",
          workspaceRootPath,
        },
      }}
      composer={{
        experience,
        draftStore: composerDraftStore,
        attachmentRequest: composerAttachmentRequest,
        mentionApps: repositoryWork ? mentionApps : [],
        connectedAppMentions,
        profileSkills: activeProvider === "codex" ? bootstrap?.codexPersonalSkills ?? [] : selectedProfileSkills,
        selectedMentionAppId,
        contextWindowStatus,
        goalRuntime,
        subagentRuntime,
        createImproveRuntime: repositoryWork ? createImproveRuntime : null,
        busy: turnRunning,
        running: turnRunning,
        taskSessionId: liveSessionId,
        chatTitle: selectedNativeSession?.title,
        conversationId: selectedSessionId,
        draftResourceKind,
        draftResourceName: selectedNativeSession?.title,
        goalSessionId: selectedSessionId,
        taskEvents: runtimeEvents,
        submissionScopeKey: composerSubmissionScopeKey,
        composerDraftStore,
        getCurrentSubmissionScopeKey: getCurrentComposerSubmissionScopeKey,
        voiceInputChannelKey: `main-composer:${composerSubmissionScopeKey}`,
        showProjectFooter: true,
        connection,
        providerSettings: bootstrap?.providers ?? null,
        provider: activeProvider,
        model: activeModel,
        projectTarget,
        profileTarget: null,
        actionCatalog: composerActionCatalog,
        requestedAction: requestedComposerAction,
        workspaceTarget,
        codexPermissionMode,
        codexReasoningEffort,
        openPondCommandAccessMode,
        onProviderChange: changeMainComposerProvider,
        onProviderSetupOpen: onOpenProviderSettings,
        onProjectTargetChange: changeProjectTarget,
        onProfileTargetChange: (value) => void changeComposerProfile(value),
        onWorkspaceTargetChange: (target) => void changeWorkspaceTarget(target),
        onModelChange: changeMainComposerModel,
        onCodexPermissionModeChange: changeCodexPermissionMode,
        onCodexReasoningEffortChange: changeCodexReasoningEffort,
        onOpenPondCommandAccessModeChange: changeOpenPondCommandAccessMode,
        onMentionAppSelect: setMentionedAppId,
        onSaveTaskDraft,
        showToast,
        onSubmit: submitComposerPrompt,
        onStop: stopTurn,
      }}
      fileResolution={fileResolution ? { resolution: fileResolution, onClose: dismissFileResolution, onSelect: selectFileResolution } : null}
      creation={selectedTrainingCreation ? { creation: selectedTrainingCreation, training, onOpenTraining: () => setView("labs") } : null}
      approval={{ connection, showToast, approval: pendingApproval, onResolve: resolveApproval }}
      trainingHandoff={trainingChatHandoffBar}
      start={{
        message: startMessage,
        sync: canSyncWorkspace ? { busy: workspaceBusy, onSync: () => void syncWorkspaceLocally() } : null,
        resourceKind: selectedResourceDraft?.kind,
        onOpenModel: onOpenModelStarter,
      }}
    />
    <DockedWorkspacePages pane={pane} workspaceHidden={workspaceHidden}
      accountTeamScopeKey={accountTeamScopeKey}
      runningAgents={<Suspense fallback={null}>{connection ? <PonderAgentsView docked
        selectionRequest={ponderMode ? agentSelectionRequest : undefined} connection={connection}
        accountScopeKey={accountTeamScopeKey} ponder={Boolean(ponderMode)} parentSessionId={selectedSessionId}
        sessions={trainingSessions} onOpenChat={onOpenSession} /> : null}</Suspense>} />
    {pane.projectsDialogOpen && bootstrap ? <WorkspaceProjects pane={pane} projectId={pane.projectDetailId}
      onClose={pane.onCloseProjectsDialog} projectFileActions={filePanes.projectFileActions} /> : null}
    <DockedResearchPanes pane={pane} dockedModelRoutes={dockedModelRoutes} activeDockRoute={activeDockRoute}
      workspaceHidden={workspaceHidden} forgetModelRoute={forgetModelRoute} onResearchSetup={onResearchSetup}
      liveSessionId={liveSessionId} selectedNativeSession={selectedNativeSession} activeTrainingTasksetId={activeTrainingTasksetId}
      onSelectedTrainingTasksetIdChange={setSelectedTrainingTasksetId} onSelectedTrainingJobIdChange={setSelectedTrainingJobId}
      trainingPreferences={trainingPreferences} onUseAgent={handleUseAgent} onSkillSelectionChange={handleLabSkillSelectionChange}
      onSkillCommand={openProfileSkillCommand} candidateReview={{
        candidateReview: { diff: labCandidateReview.diff, error: labCandidateReview.error, loading: labCandidateReview.loading },
        onCandidateReviewChange: handleLabCandidateReviewChange, onOpenCandidateFiles: handleOpenLabCandidateFiles,
      }} />

    {filePanes.panes}
    {browser.pane}
    <WorkspaceDockBody tool="beside"><Suspense fallback={null}>{rightChatPanel ?? <div className="workspace-empty-tool"><p>Open another conversation alongside Chat.</p><button className="training-button" onClick={onAddRightChat}>New chat</button></div>}</Suspense></WorkspaceDockBody>
    <WorkspaceDockBody tool="details">
      <Suspense fallback={null}>
        {teamAgentConversationPanel ?? teamAiThreadPanel ?? nativeSkillPanel ?? extensionSkillPanel ?? labSkillPanel ??
          trainingDraftPanel ?? (showDiffPanel ? filePanes.renderDetails(workOutputsTabRequest, workPanel ?? undefined) : homePanel) ?? <p className="workspace-empty-tool">Select a source, draft or review in Chat to see its details here.</p>}
      </Suspense>
    </WorkspaceDockBody>
  </>;
  return (
    <WorkspaceSourceContext.Provider value={{ open: openWorkspaceSource, request: requestWorkspaceSource }}>
      <ChatContextAccountScope.Provider value={accountTeamScopeKey}>
        <ChatExperimentWorkspaceContext.Provider value={experimentWorkspaceScope}>
          <OpenHtmlVisualContext.Provider value={browser.openHtmlVisual}>
            <SelectHtmlResourceContext.Provider value={browser.selectHtmlResource}>{content}</SelectHtmlResourceContext.Provider>
          </OpenHtmlVisualContext.Provider>
        </ChatExperimentWorkspaceContext.Provider>
      </ChatContextAccountScope.Provider>
    </WorkspaceSourceContext.Provider>
  );
}

function sidebarFileMediaType(file: SidebarFileBookmark): string {
  const lowerPath = file.path.toLowerCase();
  if (lowerPath.endsWith(".md") || lowerPath.endsWith(".mdx"))
    return "text/markdown";
  if (lowerPath.endsWith(".json")) return "application/json";
  if (lowerPath.endsWith(".yaml") || lowerPath.endsWith(".yml"))
    return "application/yaml";
  return "text/plain";
}
