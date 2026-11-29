import { rememberChatSelection } from "../lib/chat-selection-preference";
import { useToastPresentation } from "../hooks/useToastPresentation";
import { useThreadNotifications } from "../hooks/useThreadNotifications";
import { useThreadNotificationReveal } from "../hooks/useThreadNotificationReveal";
import { useManagedStartingModels } from "../hooks/useManagedStartingModels";
import { connectionQueryScope } from "../lib/query-scope";
import { hostedModelScope } from "../lib/hosted-model-scope";
import { sessionBenchmarkDraft } from "../lib/session-benchmark";
import { mainPaneAccountScopeKey } from "../components/app-shell/main-pane-account-scope";
import type { BenchmarkReviewRequest } from "../hooks/useTrainingSidebarContext";
import { sidebarActivityTimes, sidebarEventsBySession } from "../lib/sidebar-inbox";
import { usePonderActivity } from "../components/ponder/usePonderActivity";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type CloudProject,
  type Experience,
  type OpenPondApp,
  OpenPondExtension,
  type OutputRef,
  type ProductArea,
  SidebarFileBookmark,
  TerminalScope,
} from "@openpond/contracts";
import { api } from "../api";
import { ApiRequestError } from "../api/api-client";
import { CreateSessionResourceDraftRequestSchema, SessionResourceDraftSchema, type CreateSessionResourceDraftRequest } from "@openpond/contracts/requests";
import { DesktopNewContext, type DesktopNewKind } from "../components/chat/DesktopNewMenu";
import { HostedModelServingStatusProvider } from "../components/labs/HostedModelServingStatus";
import { newResourceSetup, selectModelSetupMethod, type ResourceSetupCandidate, type ResourceSetupMethod } from "../lib/resource-setup-prompt";
import {
  AppSettingsController,
  AppShellController,
} from "../components/app-shell/AppControllers";
import {
  isDesktopShell,
  isMacPlatform,
} from "../components/app-shell/WindowControls";
import {
  mergeLiveRuntimeEventLists,
  oldestRuntimeEventSequence,
} from "../lib/runtime-event-lists";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import { runtimeEventsForSession } from "../lib/runtime-indexes";
import type { AppPrimaryRuntime } from "./useAppPrimaryRuntime";
import type { AppSecondaryRuntime } from "./useAppSecondaryRuntime";
import {
  DEFAULT_APP_PREFERENCES,
  defaultModelForProvider,
  normalizeChatModel,
  projectSelectionKey,
  providerOptionsFromSettings,
} from "../lib/app-models";
import {
  clearHandledSidebarFileOpenRequest,
  sidebarFileOpenRequestMatchesConversation,
  type SidebarFileOpenRequest,
} from "../lib/sidebar-files";
import type { SkillSourceDocument } from "../components/app-shell/skill-source-document";
import type { SkillPackageSourceSelection } from "../components/app-shell/skill-package-source";
import type { MainPaneProps } from "../components/app-shell/main-pane-types";
import { extensionSourceSelection } from "../components/settings/extension-source-selection";
import { AppToastProvider } from "./AppToastContext";
import { composerSkillsForProfile } from "../lib/profile-selection";
import { buildExperienceHandoffMetadata } from "../lib/experience-handoff";
import {
  productAreaForAppView,
} from "../lib/product-area";
import { useTaskDraftActions } from "../hooks/useTaskDraftActions";
import {
  hasResourceSidebar,
  isBenchmarkCollectionRoute,
  navigateDesktopRoute,
  settingsReturnRoute,
  navigateModelsRoute,
  modelsLocation,
  useDesktopRoute,
} from "../components/labs/lab-primary-tab-state";

interface AppRuntimeViewProps {
  primary: AppPrimaryRuntime;
  secondary: AppSecondaryRuntime;
}

const EMPTY_CLOUD_PROJECTS: CloudProject[] = [];
const RESOURCE_DRAFT_PREVIEW_KEY = "openpond.resource-draft-preview.v1";

export function AppRuntimeView({ primary, secondary }: AppRuntimeViewProps) {
  const queryClient = useQueryClient();
  const [ponderMode, setPonderMode] = useState<"clean" | "activity" | null>(null);
  const [ponderNavigationVersion, setPonderNavigationVersion] = useState(0);
  const ponderModeRestored = useRef(new Set<string>());
  const [scheduledDetailOpen, setScheduledDetailOpen] = useState(false);
  const [evaluationSidebar, setEvaluationSidebar] = useState<import("../components/labs/workspace/WorkspacePanel").EvaluationSidebarControl | null>(null);
  const desktopRoute = useDesktopRoute();
  const workspaceSidebarActive = desktopRoute?.kind === "models" && (evaluationSidebar !== null || ["home", "inbox", "datasets", "graders", "experiments"].includes(desktopRoute.route.page));
  const {
    composerDraftStore,
    appDispatch,
    pendingTerminalCommand,
    setPendingTerminalCommand,
    terminalTabs,
    setTerminalTabs,
    trainingDetailTasksetId,
    setTrainingDetailTasksetId,
    mentionedAppId,
    setMentionedAppId,
    cloudSetupDialog,
    setCloudSetupDialog,
    rightPanelTabRequest,
    workspaceDiffPanelViewState,
    mainComposerFocusRequestId,
    requestMainComposerFocus,
    projectConfirmDialog,
    resolveProjectConfirmDialog,
    query,
    searchOpen,
    archivedChatsOpen,
    sectionMenuOpen,
    cloudProjectsExpanded,
    sidebarOpen,
    view,
    selectedAppId,
    selectedProjectId,
    selectedSessionId,
    codexPermissionMode,
    codexReasoningEffort,
    busy,
    diffPanelOpen,
    diffPanelExpanded,
    rightPanelMode,
    activeExperience,
    beginNewThread,
    terminalOpen,
    settingsSection,
    newProjectDialogOpen,
    newProjectMode,
    newProjectName,
    newProjectPath,
    newProjectBusy,
    commitDialogOpen,
    commitMessage,
    commitIncludeUnstaged,
    commitNextStep,
    commitDraft,
    branchDialogOpen,
    branchDialogName,
    toasts,
    labDetailNavigation,
    setQuery,
    setSearchOpen,
    setArchivedChatsOpen,
    setSectionMenuOpen,
    setCloudProjectsExpanded,
    setChatRowsVisibleCount,
    setSidebarOpen,
    setView,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
    setPrompt,
    setDraftProvider,
    setDraftModel,
    setDraftExperience,
    setDiffPanelOpen,
    setDiffPanelExpanded,
    setRightPanelMode,
    setTerminalOpen,
    setSettingsSection,
    setNewProjectDialogOpen,
    setNewProjectName,
    setNewProjectPath,
    setCommitDialogOpen,
    setCommitMessage,
    setCommitIncludeUnstaged,
    setCommitNextStep,
    setCommitDraft,
    setBranchDialogOpen,
    setBranchDialogName,
    setError,
    showToast,
    applyBootstrapPayload,
    applyPreferencesPayload,
    bootstrap,
    connection,
    startup,
    training,
    trainingNavigation,
    cloudProjectsCollapsed,
    chatsCollapsed,
    savedForLaterCollapsed,
    sidebarWidth,
    sidebarResizing,
    diffPanelWidth,
    diffPanelResizing,
    toggleCloudProjectsCollapsed,
    toggleChatsCollapsed,
    toggleSavedForLaterCollapsed,
    startSidebarResize,
    startDiffPanelResize,
    selectedApp,
    selectedCloudProject,
    selectedProject,
    selectedProjectLinkedApp,
    selectedSession,
    sidebarSessions,
    runtimeIndexes,
    runtimeEventStore,
    notificationAfterSequence,
    chatMentionApps,
    connectedAppMentions,
    pendingApproval,
    pendingChatUserMessages,
    account,
    activeModel,
    activeProvider,
    appDefaults,
    startMessage,
    organizations,
    resourceWorkspaceId,
    teamChatOrganization,
    teamChatTeamId,
    teamChat,
    publishTeamProfileAgent,
    communitySidebar,
    communityView,
    teamAiThreadId,
    toggleTeamAiSidebar,
    activeOpenPondCommandAccessMode,
    viewWorkspaceAppId,
    viewWorkspaceId,
    viewWorkspaceKind,
    viewWorkspaceName,
    selectedActionCatalog,
    expandedProjectIds,
    expandProject,
    toggleProjectExpanded,
    changeCodexPermissionMode,
    changeCodexReasoningEffort,
    changeOpenPondCommandAccessMode,
    resolveApproval,
    beginNewChat,
    beginNewChatWithTrainingModel,
    dismissTrainingChatHandoff,
    trainingChatHandoff,
    selectTrainingChatTaskForComposer,
    chatHistoryLoadStates,
    loadMoreSelectedChatHistory,
    selectedPagedSessionEvents,
    activeSessions,
    archivedSessions,
    pinnedSessions,
    savedForLaterSessions,
    savedForLaterFiles,
    sidebarFileBookmarks,
    setSidebarFileStatus,
    setSessions,
    projectRows,
    localProjectRows,
    cloudProjectRows,
    projectSessionRowsByProjectId,
    childSessionRowsByParentId,
    sidebarProjectIdBySessionId,
    chatRows,
    visibleChatRows,
    chatRowsVisibleCount,
    sessionEvents,
    goalRuntime,
    subagentRuntime,
    visibleChatMessages,
    activeTerminalScope,
    terminalSummaries,
    runningSessionIds,
    selectedSessionRunning,
    sidebarGoalRuntimeBySessionId,
    sidebarSubagentRuntimeBySessionId,
    taskDragSessionId,
    taskPreviewSessionIds,
    startTaskDrag,
    clearTaskDrag,
    previewTaskDrop,
    commitTaskDrop,
    commitTaskPreviewDrop,
    dragItem,
    startPinnedDrag,
    clearSidebarDrag,
    previewPinnedDrop,
    commitPinnedDrop,
    commitPinnedPreviewDrop,
    commandProjectRows,
    contextWindowStatus,
    pinnedRows,
    workspaceBusy,
    diffBusy,
    visibleWorkspaceState,
    visibleWorkspaceDiff,
    refreshVisibleWorkspaceDiff,
    managedWorkspace,
    canSyncActiveWorkspace,
    canPublishOpenPondProject,
    projectTarget,
    workspaceTarget,
  } = primary;
  const {
    title,
    browserConversationId,
    handleWorkspaceDiffPanelViewStateChange,
    openSessionInChat,
    changeProjectTarget,
    submitNewProjectDialog,
    changeWorkspaceBranch,
    openCommitDialog,
    openCreateWorkspaceBranchDialog,
    openDefaultsSettingsFromBranchDialog,
    runWorkspaceTool,
    submitCommitDialog,
    submitCreateWorkspaceBranch,
    syncWorkspaceLocally,
    answerCreateImproveQuestion,
    applyCreateImproveCandidate,
    approveCreateImproveRun,
    cancelCreateImproveRun,
    changeDraftProvider,
    openCreateImprovePullRequest,
    reconcileCreateImprovePullRequest,
    rejectCreateImproveCandidate,
    pauseCreateImproveRun,
    resumeCreateImproveRun,
    reviseCreateImproveRun,
    stopTurn,
    archiveSession,
    restoreSession,
    renameSession,
    toggleSessionPinned,
    toggleProjectPinned,
    toggleSessionSavedForLater,
    moveProjectToCloud,
    startCloudSetupUpload,
    changeWorkspaceTarget,
    sendPromptFromMainComposer,
    openSandboxWorkspace,
    openCloudProjectDialog,
    openExistingProjectPathDialog,
    openUrlInBrowserPanel,
    showBrowserPanel,
    showGoalSidebarTab,
    closeRightChatPanel,
    openRightChatPanel,
    rightChatPanelViews,
    showRightChatPanel,
    showRightPanelDiffTab,
    submitRightChatPrompt,
    activateRightChatPanel,
    updateRightChatModel,
    updateRightChatPrompt,
    updateRightChatProvider,
    updateRightChatScrollState,
    openProfileSettings,
    diagnosticEvents,
    toggleRightSidebar,
    removeProject,
  } = secondary;
  const notificationScope = JSON.stringify([connectionQueryScope(connection), bootstrap?.server.id,
    bootstrap?.account.activeProfile, bootstrap?.account.profile?.id, teamChatTeamId]);
  const dismissToast = useCallback((toastId: number) => appDispatch({ type: "clearToast", toastId }), [appDispatch]);
  const toastPresentation = useToastPresentation(toasts, dismissToast, notificationScope);
  useThreadNotificationReveal(notificationScope);
  const visibleNotificationSessionIds = useMemo(() => {
    const ids = new Set<string>();
    if (view === "chat" && selectedSessionId) ids.add(selectedSessionId);
    if (diffPanelOpen && rightPanelMode === "chat") {
      for (const panel of rightChatPanelViews) if (panel.sessionId) ids.add(panel.sessionId);
    }
    return ids;
  }, [view, selectedSessionId, diffPanelOpen, rightPanelMode, rightChatPanelViews]);
  const openNotificationThread = useCallback((target: import("../lib/app-toasts").ThreadToastTarget, isCurrent: () => boolean) =>
    openSessionInChat(target.sessionId, target, isCurrent), [openSessionInChat]);
  useThreadNotifications({ scope: notificationScope, afterSequence: notificationAfterSequence,
    store: runtimeEventStore, indexes: runtimeIndexes, sessions: sidebarSessions,
    visibleSessionIds: visibleNotificationSessionIds, toasts, showToast, dispatch: appDispatch,
    openThread: openNotificationThread });

  usePonderActivity(connection, bootstrap?.account.activeProfile && bootstrap.preferences.defaultTeamId
    ? JSON.stringify([bootstrap.account.baseUrl, bootstrap.account.activeProfile, bootstrap.account.profile?.id, bootstrap.account.state, bootstrap.preferences.defaultTeamId]) : null, () => {
      void navigateDesktopRoute({ kind: "chat", sessionId: null }).then(accepted => {
        if (!accepted) return;
        setSelectedSessionId(null); setView("chat"); setPonderMode("activity");
      });
    });
  const ponderIntroScope = bootstrap?.account.activeProfile && bootstrap?.preferences.defaultTeamId
    ? `${bootstrap.account.activeProfile.handle}:${bootstrap.preferences.defaultTeamId}` : null;
  useEffect(() => {
    if (!ponderIntroScope || view !== "chat" || desktopRoute?.kind !== "chat" || desktopRoute.sessionId
      || selectedSessionId || ponderModeRestored.current.has(ponderIntroScope)) return;
    ponderModeRestored.current.add(ponderIntroScope);
    try {
      const saved = localStorage.getItem(`openpond:ponder-mode:v1:${ponderIntroScope}`);
      if (saved === "clean" || saved === "activity") setPonderMode(saved);
    } catch { /* Optional device preference. */ }
  }, [ponderIntroScope, desktopRoute, view, selectedSessionId]);
  useEffect(() => {
    if (!ponderIntroScope || !ponderModeRestored.current.has(ponderIntroScope)) return;
    try { localStorage.setItem(`openpond:ponder-mode:v1:${ponderIntroScope}`, ponderMode ?? "off"); }
    catch { /* Optional device preference. */ }
  }, [ponderIntroScope, ponderMode]);
  const beginProjectChat = useCallback((projectId: string) => {
    setSelectedAppId(null);
    setSelectedProjectId(projectId);
    setSelectedSessionId(null);
    setView("chat");
    expandProject(projectId);
    requestMainComposerFocus();
  }, [expandProject, requestMainComposerFocus, setSelectedAppId, setSelectedProjectId, setSelectedSessionId, setView]);
  const beginContextualNewChat = useCallback(
    (app: OpenPondApp | null = null) => {
      setPonderMode(null);
      if (app) beginNewChat(app);
      else beginNewThread();
    },
    [
      beginNewChat,
      beginNewThread,
    ],
  );
  const [resourceDraftPreviewStatus, setResourceDraftPreviewStatus] = useState<"saving" | "failed" | null>(() => {
    try { return window.localStorage.getItem(RESOURCE_DRAFT_PREVIEW_KEY) ? "failed" : null; }
    catch { return null; }
  });
  const newResourceSequence = useRef(0);
  const [modelContextRequest, setModelContextRequest] = useState<MainPaneProps["modelContextRequest"]>(null);
  const newResourceRequests = useRef(new Map<string, CreateSessionResourceDraftRequest>());
  const pendingResourceNames = useRef(new Map<string, Promise<void>>());
  const refreshTrainingNavigation = trainingNavigation.refetch;
  const hostedModels = hostedModelScope(bootstrap?.account, resourceWorkspaceId);
  useManagedStartingModels(connection, hostedModels);
  const accountWebBase = bootstrap?.account.baseUrl;
  const accountWebUrl = accountWebBase && URL.canParse(accountWebBase) ? new URL(accountWebBase) : null;
  const creditsScope = hostedModels?.actorId && accountWebUrl && !accountWebUrl.username && !accountWebUrl.password &&
    (accountWebUrl.protocol === "https:" || accountWebUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(accountWebUrl.hostname))
    ? { ...hostedModels, actorId: hostedModels.actorId, baseUrl: accountWebUrl.origin } : null;
  const renameResourceDraft = useCallback((sessionId: string, value: string) => {
    const name = value.trim();
    if (!connection || !name) return;
    const previous = pendingResourceNames.current.get(sessionId) ?? Promise.resolve();
    const save = previous.then(async () => {
      const updated = await api.renameResourceDraft(connection, sessionId, name);
      setSessions(sessions => sessions.map(session => session.id === updated.id ? { ...session, title: updated.title, metadata: updated.metadata, updatedAt: updated.updatedAt } : session));
      window.dispatchEvent(new CustomEvent("openpond-resource-focus-changed", { detail: { sessionId } }));
      const draft = SessionResourceDraftSchema.safeParse(updated.metadata?.resourceDraft).data;
      if (draft?.kind === "model") {
        void queryClient.invalidateQueries({ queryKey: ["training", connectionQueryScope(connection), draft.profileId] });
        void refreshTrainingNavigation();
      }
    }).catch(error => { showToast(error instanceof Error ? error.message : String(error), "error"); });
    pendingResourceNames.current.set(sessionId, save);
    void save.then(() => { if (pendingResourceNames.current.get(sessionId) === save) pendingResourceNames.current.delete(sessionId); });
  }, [connection, queryClient, refreshTrainingNavigation, setSessions, showToast]);
  const openHomeChat = useCallback(() => {
    newResourceSequence.current++;
    setModelContextRequest({ id: crypto.randomUUID(), target: null });
    setResourceDraftPreviewStatus(null);
    try { window.localStorage.removeItem(RESOURCE_DRAFT_PREVIEW_KEY); } catch { /* The renderer also retains preview state. */ }
    setPonderMode(null);
    composerDraftStore.setResourceSetup("new-chat", () => null);
    beginNewChat(null);
  }, [beginNewChat, composerDraftStore]);
  const selectSidebarModelContext = useCallback(async (modelId: string) => {
    if (!await navigateDesktopRoute({ kind: "chat", sessionId: null })) return;
    if (selectedSessionId || resourceDraftPreviewStatus) openHomeChat();
    else {
      setPonderMode(null);
      beginNewChat(null);
    }
    setModelContextRequest({ id: crypto.randomUUID(), target: { kind: "model", id: modelId, location: "local" } });
  }, [beginNewChat, openHomeChat, resourceDraftPreviewStatus, selectedSessionId, setPonderMode]);
  const createDesktopResource = useCallback(async (kind: DesktopNewKind, candidate?: ResourceSetupCandidate,
    requestedModelSetup?: CreateSessionResourceDraftRequest["modelSetup"], initialMethod?: ResourceSetupMethod): Promise<boolean> => {
    if (kind === "chat") {
      if (!await navigateDesktopRoute({ kind: "chat", sessionId: null })) return false;
      openHomeChat();
      composerDraftStore.setForScope("new-chat", () => "");
      return true;
    }
    if (!connection || !bootstrap) {
      showToast("Wait for OpenPond to connect before creating a draft.", "info");
      return false;
    }
    const routePath = () => window.location.pathname + window.location.search;
    const profileId = bootstrap.profile.activeProfile ?? "default";
    let modelSetup = requestedModelSetup;
    if (!modelSetup && kind === "model" && resourceDraftPreviewStatus === "failed" && routePath() === "/chat/new") {
      try {
        const key = window.localStorage.getItem(RESOURCE_DRAFT_PREVIEW_KEY);
        const pending = key ? CreateSessionResourceDraftRequestSchema.safeParse(JSON.parse(window.localStorage.getItem(key) ?? "null")).data : undefined;
        if (pending?.kind === "model" && pending.profileId === profileId) modelSetup = pending.modelSetup;
      } catch { /* A new operation can still be started from the sidebar. */ }
    }
    let source: CreateSessionResourceDraftRequest["benchmarkVersion"];
    if (candidate) {
      const { label: _label, ...version } = candidate;
      if (version.location === "cloud") {
        const workspace = hostedModelScope(bootstrap.account, resourceWorkspaceId);
        if (!workspace?.actorId || workspace.teamId !== version.teamId) {
          showToast("Choose the OpenPond account and workspace that owns this saved Model.", "info");
          return false;
        }
        source = { ...version, owner: { actorId: workspace.actorId, apiOrigin: workspace.apiOrigin } };
      } else {
        source = version;
      }
    }
    const operationKey = JSON.stringify(source ? [profileId, kind, source] : [profileId, kind, null, modelSetup ?? null]);
    const storageKey = `openpond.resource-draft-creation.v1:${operationKey}`;
    const sequence = ++newResourceSequence.current;
    const isCurrent = () => newResourceSequence.current === sequence;
    const isPreviewCurrent = () => isCurrent() && routePath() === "/chat/new";
    try {
      const modelId = normalizeChatModel(activeProvider, activeModel, bootstrap.providers);
      let storedRequest: CreateSessionResourceDraftRequest | undefined;
      try {
        const saved = CreateSessionResourceDraftRequestSchema.safeParse(JSON.parse(window.localStorage.getItem(storageKey) ?? "null"));
        if (saved.success && saved.data.kind === kind && saved.data.profileId === profileId &&
          JSON.stringify(saved.data.benchmarkVersion ?? null) === JSON.stringify(source ?? null) &&
          JSON.stringify(saved.data.modelSetup ?? null) === JSON.stringify(modelSetup ?? null)) storedRequest = saved.data;
      } catch { /* In-flight requests are also retained in this renderer. */ }
      const retainedRequest = newResourceRequests.current.get(operationKey) ?? storedRequest;
      const request = retainedRequest ?? CreateSessionResourceDraftRequestSchema.parse({
        kind,
        operationId: crypto.randomUUID(),
        provider: activeProvider,
        modelRef: modelId ? { providerId: activeProvider, modelId } : null,
        profileId,
        ...(source ? { benchmarkVersion: source } : {}),
        ...(modelSetup ? { modelSetup } : {}),
      });
      if (!await navigateDesktopRoute({ kind: "chat", sessionId: null }, "push", isCurrent)) return false;
      setPonderMode(null);
      setModelContextRequest(null);
      beginNewChat(null);
      setResourceDraftPreviewStatus("saving");
      try { window.localStorage.setItem(RESOURCE_DRAFT_PREVIEW_KEY, storageKey); } catch { /* The renderer also retains preview state. */ }
      const seed = initialMethod ? selectModelSetupMethod(newResourceSetup(kind), initialMethod) : newResourceSetup(kind);
      if (modelSetup?.objective) seed.values.objective = modelSetup.objective;
      composerDraftStore.setResourceSetup("new-chat", current => {
        if (retainedRequest && current?.kind === kind && JSON.stringify(current.benchmarkModelVersion ?? null) === JSON.stringify(source ?? null)) return current;
        return kind === "benchmark" && source
          ? { ...seed, benchmarkModelVersion: source, values: { ...seed.values, candidate: candidate?.label,
              ...(source.location === "cloud" ? { destination: "OpenPond Managed" as const } : {}) } }
          : seed;
      });
      if (!retainedRequest) composerDraftStore.setForScope("new-chat", () => "");
      requestMainComposerFocus();
      newResourceRequests.current.set(operationKey, request);
      try { window.localStorage.setItem(storageKey, JSON.stringify(request)); } catch { /* In-flight requests remain available in this renderer. */ }
      const session = await api.createSessionResourceDraft(connection, request);
      if (kind === "model") void refreshTrainingNavigation();
      if (!isPreviewCurrent()) return false;
      const retainedSource = SessionResourceDraftSchema.safeParse(session.metadata?.resourceDraft).data?.benchmarkVersion;
      const edited = composerDraftStore.getResourceSetup("new-chat") ?? seed;
      const previewText = composerDraftStore.getDrafts()["new-chat"];
      const sessionScope = `session:${session.id}`;
      composerDraftStore.setResourceSetup(sessionScope, () => kind === "benchmark" && retainedSource
        ? { ...edited, benchmarkModelVersion: retainedSource } : edited);
      composerDraftStore.setForScope(sessionScope, () => typeof previewText === "string" ? previewText : previewText?.prompt ?? "");
      if (await openSessionInChat(session.id, undefined, () => isCurrent() &&
        (routePath() === "/chat/new" || window.location.pathname === `/chat/${session.id}`), session)) {
        newResourceRequests.current.delete(operationKey);
        try { window.localStorage.removeItem(storageKey); } catch { /* The retained operation remains idempotent. */ }
        try { window.localStorage.removeItem(RESOURCE_DRAFT_PREVIEW_KEY); } catch { /* The renderer also retains preview state. */ }
        setResourceDraftPreviewStatus(null);
        composerDraftStore.setResourceSetup("new-chat", () => null);
        composerDraftStore.setForScope("new-chat", () => "");
        if ((kind === "model" || kind === "benchmark") && edited.values.name) renameResourceDraft(session.id, edited.values.name);
        requestMainComposerFocus();
        return true;
      } else if (isPreviewCurrent()) {
        setResourceDraftPreviewStatus("failed");
        showToast("Draft saved. Choose New again to reopen it.", "info");
      }
    } catch (error) {
      if (!isCurrent()) return false;
      if (isPreviewCurrent()) setResourceDraftPreviewStatus("failed");
      showToast(error instanceof ApiRequestError && error.status === 404
        ? "This local server is older than the app. Restart pnpm dev, then choose New again to save the draft."
        : error instanceof Error ? error.message : String(error), "error");
    }
    return false;
  }, [activeModel, activeProvider, beginNewChat, bootstrap, composerDraftStore, connection, openHomeChat, openSessionInChat, refreshTrainingNavigation, renameResourceDraft, requestMainComposerFocus, resourceDraftPreviewStatus, resourceWorkspaceId, setPonderMode, showToast]);
  const openChatTrainingSetup = useCallback((objective: string | null, sourceSessionId: string | null) =>
    createDesktopResource("model", undefined, objective || sourceSessionId
      ? { objective: objective ?? undefined, sourceSessionId: sourceSessionId ?? undefined } : undefined), [createDesktopResource]);
  const [benchmarkReviewRequest, setBenchmarkReviewRequest] = useState<BenchmarkReviewRequest | null>(null);
  const benchmarkReviewSequence = useRef(0);
  const benchmarkReviewScope = mainPaneAccountScopeKey(bootstrap, hostedModelScope(account, resourceWorkspaceId)?.teamId ?? null);
  const openBenchmarkSetup = useCallback((sessionId: string) => {
    const id = ++benchmarkReviewSequence.current;
    const isCurrent = () => benchmarkReviewSequence.current === id;
    const session = sidebarSessions.find(item => item.id === sessionId);
    const scope = session && sessionBenchmarkDraft(session, hostedModelScope(account, resourceWorkspaceId));
    if (!scope) { showToast("The saved Benchmark is unavailable in this workspace.", "error"); return; }
    void openSessionInChat(sessionId, undefined, isCurrent).then(opened => {
      if (opened && isCurrent()) setBenchmarkReviewRequest({
        id, sessionId, scopeId: scope.id, accountScope: benchmarkReviewScope,
        consume: () => setBenchmarkReviewRequest(current => current?.id === id ? null : current),
      });
    }).catch(error => { if (isCurrent()) showToast(error instanceof Error ? error.message : String(error), "error"); });
  }, [account, benchmarkReviewScope, openSessionInChat, resourceWorkspaceId, showToast, sidebarSessions]);
  const managedResourcesAvailable = bootstrap?.account.state === "signed_in";
  const desktopNewAction = useMemo(() => ({
    create: createDesktopResource, managedAvailable: managedResourcesAvailable, renameResourceDraft,
  }), [createDesktopResource, managedResourcesAvailable, renameResourceDraft]);
  const selectSidebarTeam = useCallback(
    async (teamId: string | null) => {
      if (!connection || !bootstrap) return;
      try {
        const preferencesPayload = await api.savePreferences(connection, {
          defaultTeamId: teamId,
        });
        applyPreferencesPayload(preferencesPayload);
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(message);
        showToast("Could not switch teams", "error");
        throw caught;
      }
    },
    [applyPreferencesPayload, bootstrap, connection, setError, showToast],
  );
  const logOutOpenPondAccount = useCallback(async () => {
    if (!connection) return;
    try {
      const signedOutPayload = await api.signOutOpenPondAccount(connection);
      applyBootstrapPayload(signedOutPayload);
      showToast("Logged out", "success");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      showToast("Could not log out", "error");
      throw caught;
    }
  }, [applyBootstrapPayload, connection, setError, showToast]);
  const projectsTeamId = appDefaults.defaultTeamId ?? null;
  const projectsForActiveTeam = useMemo(
    () =>
      projectRows.filter(
        (project) =>
          project.kind === "local" ||
          (projectsTeamId !== null && project.project.teamId === projectsTeamId),
      ),
    [projectRows, projectsTeamId],
  );
  const projectTaskCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const session of activeSessions) {
      const projectId = sidebarProjectIdBySessionId[session.id];
      if (!projectId) continue;
      counts[projectId] = (counts[projectId] ?? 0) + 1;
    }
    for (const project of localProjectRows) {
      if (project.kind !== "local") continue;
      const linkedProjectId = project.project.linkedSandboxProject?.projectId;
      if (!linkedProjectId || !project.cloudLinkTrusted) continue;
      const cloudProjectKey = projectSelectionKey("cloud", linkedProjectId);
      counts[project.id] =
        (counts[project.id] ?? 0) + (counts[cloudProjectKey] ?? 0);
    }
    return counts;
  }, [activeSessions, localProjectRows, sidebarProjectIdBySessionId]);
  const [nativeSkillSidebar, setNativeSkillSidebar] =
    useState<SkillSourceDocument | null>(null);
  const [extensionSkillSidebar, setExtensionSkillSidebar] =
    useState<SkillPackageSourceSelection | null>(null);
  const harnessSkills = composerSkillsForProfile(
    bootstrap?.profile,
    bootstrap?.extensionCatalog
  );
  const [pendingNativeSkillSidebar, setPendingNativeSkillSidebar] =
    useState<SkillSourceDocument | null>(null);
  const [pendingExtensionSkillSidebar, setPendingExtensionSkillSidebar] =
    useState<SkillPackageSourceSelection | null>(null);
  const [sidebarFileOpenRequest, setSidebarFileOpenRequest] =
    useState<SidebarFileOpenRequest | null>(null);

  const openTeamChatFromHeader = useCallback(async () => {
    if (!await navigateDesktopRoute({ kind: "view", view: "team" })) return;
    setSelectedAppId(null);
    setSelectedProjectId(null);
    setSelectedSessionId(null);
    setSectionMenuOpen(null);
    setView("team");
  }, [
    setSectionMenuOpen,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
    setView,
  ]);

  const discoverCommunitiesFromHeader = useCallback(async () => {
    if (!await navigateDesktopRoute({ kind: "view", view: "community" })) return;
    setSelectedAppId(null);
    setSelectedProjectId(null);
    setSelectedSessionId(null);
    setSectionMenuOpen(null);
    communitySidebar.discoverCommunities();
  }, [
    communitySidebar.discoverCommunities,
    setSectionMenuOpen,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
  ]);

  const saveTaskDraft = useTaskDraftActions({
    activeExperience,
    activeModel,
    activeOpenPondCommandAccessMode,
    activeProvider,
    cloudProjects: bootstrap?.cloudProjects ?? EMPTY_CLOUD_PROJECTS,
    composerDraftStore,
    connection,
    requestComposerFocus: requestMainComposerFocus,
    selectedCloudProject,
    selectedProject,
    selectedSession,
    setMentionedAppId,
    setSelectedSessionId,
    setSessions,
    setView,
    showToast,
    workspaceTarget: workspaceTarget.value,
  });
  const handoffExperience = useCallback(
    async (input: {
      target: Experience;
      sourceSessionId: string;
      sourceMessageIds?: string[];
      sourceContext?: string;
      output?: OutputRef;
      prompt: string;
    }) => {
      if (!connection) throw new Error("OpenPond is not connected.");
      let provider = activeProvider;
      let model = activeModel;
      if (provider === "codex") {
        provider =
          providerOptionsFromSettings(bootstrap?.providers, {
            enabledOnly: true,
          }).find((option) => option.value !== "codex")?.value ??
          DEFAULT_APP_PREFERENCES.defaultChatProvider;
        model =
          defaultModelForProvider(provider, bootstrap?.providers) ??
          DEFAULT_APP_PREFERENCES.defaultChatModel;
      }
      const sourceSession = sidebarSessions.find(
        (session) => session.id === input.sourceSessionId
      );
      const session = await api.createSession(connection, {
        experience: input.target,
        provider,
        modelRef: { providerId: provider, modelId: model },
        openPondCommandAccessMode: activeOpenPondCommandAccessMode,
        appId: null,
        appName: null,
        workspaceId: null,
        workspaceName: null,
        localProjectId: null,
        cloudProjectId: null,
        cloudTeamId: null,
        cwd: null,
        title: `Continue ${sourceSession?.title ?? "task"}`.slice(0, 120),
        metadata: {
          experienceHandoff: buildExperienceHandoffMetadata({
            sourceTaskId: input.sourceSessionId,
            sourceExperience: sourceSession?.experience ?? null,
            targetExperience: input.target,
            sourceMessageIds: input.sourceMessageIds ?? [],
            sourceContext: input.sourceContext,
            output: input.output,
          }),
        },
      });
      setSessions((current) => [session, ...current]);
      setDraftExperience(input.target);
      setDraftProvider(provider);
      setDraftModel(model);
      composerDraftStore.set(input.prompt);
      navigateDesktopRoute({ kind: "chat", sessionId: session.id });
      appDispatch({
        type: "selectSession",
        sessionId: session.id,
        appId: null,
        projectId: null,
      });
      setSelectedAppId(null);
      setSelectedProjectId(null);
      setTerminalOpen(false);
      setView("chat");
      setRightPanelMode("home");
      setDiffPanelOpen(input.target === "work");
      setDiffPanelExpanded(false);
      return session;
    },
    [
      activeModel,
      activeOpenPondCommandAccessMode,
      activeProvider,
      appDispatch,
      bootstrap?.providers,
      composerDraftStore,
      connection,
      setDiffPanelExpanded,
      setDiffPanelOpen,
      setDraftExperience,
      setDraftModel,
      setDraftProvider,
      setRightPanelMode,
      setSelectedAppId,
      setSelectedProjectId,
      setSessions,
      setTerminalOpen,
      setView,
      sidebarSessions,
    ]
  );
  const openSkillFromSettings = useCallback(
    (skill: SkillSourceDocument) => {
      setPendingNativeSkillSidebar(skill);
      setPendingExtensionSkillSidebar(null);
      beginNewChat(null);
      setSidebarOpen(true);
    },
    [beginNewChat, setSidebarOpen]
  );
  useEffect(() => {
    const open = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: unknown }>).detail?.prompt;
      if (typeof prompt !== "string" || !prompt || prompt.length > 250000) return;
      beginNewChat(null);
      setDraftExperience("work");
      composerDraftStore.set(prompt);
      setView("chat");
      setSidebarOpen(true);
    };
    window.addEventListener("openpond:diagnostic-draft", open);
    return () => window.removeEventListener("openpond:diagnostic-draft", open);
  }, [beginNewChat, composerDraftStore, setDraftExperience, setSidebarOpen, setView]);
  const startRefinerAuthoring = useCallback((objective: string) => {
    beginNewChat(null);
    setDraftExperience("work");
    composerDraftStore.set(`$openpond-refiner-authoring ${objective}`);
    setView("chat");
    setSidebarOpen(true);
  }, [beginNewChat, composerDraftStore, setDraftExperience, setSidebarOpen, setView]);
  const openExtensionFromSettings = useCallback(
    (extension: OpenPondExtension) => {
      setPendingExtensionSkillSidebar(extensionSourceSelection(extension));
      setPendingNativeSkillSidebar(null);
      beginNewChat(null);
      setSidebarOpen(true);
    },
    [beginNewChat, setSidebarOpen]
  );
  useEffect(() => {
    if (
      (!pendingNativeSkillSidebar && !pendingExtensionSkillSidebar) ||
      view !== "chat" ||
      selectedSessionId ||
      selectedProjectId ||
      selectedAppId
    )
      return;
    setNativeSkillSidebar(pendingNativeSkillSidebar);
    setExtensionSkillSidebar(pendingExtensionSkillSidebar);
    setPendingNativeSkillSidebar(null);
    setPendingExtensionSkillSidebar(null);
    setRightPanelMode("home");
    setDiffPanelExpanded(false);
    setDiffPanelOpen(true);
  }, [
    pendingNativeSkillSidebar,
    pendingExtensionSkillSidebar,
    selectedAppId,
    selectedProjectId,
    selectedSessionId,
    setDiffPanelExpanded,
    setDiffPanelOpen,
    setRightPanelMode,
    view,
  ]);
  useEffect(() => {
    if (!nativeSkillSidebar && !extensionSkillSidebar) return;
    if (view === "chat" && diffPanelOpen && rightPanelMode === "home") return;
    setNativeSkillSidebar(null);
    setExtensionSkillSidebar(null);
  }, [
    diffPanelOpen,
    extensionSkillSidebar,
    nativeSkillSidebar,
    rightPanelMode,
    view,
  ]);
  const closeNativeSkillSidebar = useCallback(() => {
    setNativeSkillSidebar(null);
    setExtensionSkillSidebar(null);
    setDiffPanelExpanded(false);
    setDiffPanelOpen(false);
  }, [setDiffPanelExpanded, setDiffPanelOpen]);
  const openSidebarFile = useCallback(
    (file: SidebarFileBookmark) => {
      let destinationConversationId: string;
      if (file.workspaceKind === "local") {
        const projectId = projectSelectionKey("local", file.workspaceId);
        destinationConversationId = `draft:${projectId}`;
        setSelectedAppId(null);
        setSelectedProjectId(projectId);
        setSelectedSessionId(null);
        expandProject(projectId);
        setView("chat");
      } else {
        const sourceSession = sidebarSessions.find(
          (session) =>
            session.id === file.sourceSessionId ||
            session.workspaceId === file.workspaceId
        );
        if (!sourceSession) {
          showToast(
            "This saved file's cloud chat is no longer available.",
            "error"
          );
          return;
        }
        destinationConversationId = sourceSession.id;
        openSessionInChat(sourceSession.id);
      }
      setRightPanelMode("changes");
      setDiffPanelOpen(true);
      setSidebarFileOpenRequest({
        id: Date.now(),
        conversationId: destinationConversationId,
        file,
      });
      if (!file.available) showToast(`File unavailable: ${file.path}`, "error");
    },
    [
      expandProject,
      openSessionInChat,
      setDiffPanelOpen,
      setRightPanelMode,
      setSelectedAppId,
      setSelectedProjectId,
      setSelectedSessionId,
      setView,
      showToast,
      sidebarSessions,
    ]
  );
  useEffect(() => {
    if (!sidebarFileOpenRequestMatchesConversation(
      sidebarFileOpenRequest,
      browserConversationId,
    )) {
      return;
    }
    const timer = window.setTimeout(() => {
      setRightPanelMode("changes");
      setDiffPanelOpen(true);
      setSidebarFileOpenRequest((current) =>
        clearHandledSidebarFileOpenRequest(current, sidebarFileOpenRequest.id)
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    browserConversationId,
    setDiffPanelOpen,
    setRightPanelMode,
    sidebarFileOpenRequest,
  ]);
  const productArea = desktopRoute?.kind === "models" && desktopRoute.route.area === "console" ? "console" : productAreaForAppView(view, activeExperience);
  useEffect(() => {
    if (!desktopRoute) return;
    if (desktopRoute.kind === "models" || desktopRoute.kind === "models_unavailable") {
      if (view !== "labs") setView("labs");
      return;
    }
    if (desktopRoute.kind === "settings") {
      setSelectedAppId(null);
      setSelectedProjectId(null);
      setSelectedSessionId(null);
      setSettingsSection(desktopRoute.section);
      if (view !== "settings") setView("settings");
      return;
    }
    if (desktopRoute.kind === "view") {
      setSelectedAppId(null);
      setSelectedProjectId(null);
      setSelectedSessionId(null);
      if (view !== desktopRoute.view) setView(desktopRoute.view);
      return;
    }
    if (desktopRoute.sessionId !== null) {
      setPonderMode(null);
      setSelectedAppId(null);
      setSelectedProjectId(null);
    }
    setSelectedSessionId(desktopRoute.sessionId);
    if (view !== "chat") setView("chat");
  }, [
    desktopRoute,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
    setSettingsSection,
    setView,
    view,
  ]);
  const changeProductArea = useCallback(
    (nextProductArea: ProductArea) => {
      setSectionMenuOpen(null);
      setSelectedAppId(null);
      setSelectedProjectId(null);
      setSelectedSessionId(null);
      if (nextProductArea === "models" || nextProductArea === "console") {
        navigateModelsRoute(nextProductArea === "console" ? modelsLocation("datasets", null, { area: "console" }) : modelsLocation());
        setView("labs");
        return;
      }
      if (nextProductArea === "chat") {
        navigateDesktopRoute({ kind: "chat", sessionId: null });
      }
      beginNewThread();
    },
    [
      beginNewThread,
      navigateDesktopRoute,
      setSectionMenuOpen,
      setSelectedAppId,
      setSelectedProjectId,
      setSelectedSessionId,
      setView,
    ]
  );
  const acceptHarnessEvaluationReview = useCallback(async (
    workspaceId: string,
    review: { id: string; contentHash: string },
  ): Promise<boolean> => {
    const creation = await training.actions.acceptHarnessReview(
      workspaceId,
      review,
      { providerId: activeProvider, modelId: activeModel },
      codexReasoningEffort,
    );
    if (!creation) {
      showToast("Taskset review could not be opened.", "error");
      return false;
    }
    setTrainingDetailTasksetId(creation.materializedTasksetId ?? null);
    navigateModelsRoute(modelsLocation());
    setView("labs");
    return true;
  }, [
    activeModel,
    activeProvider,
    codexReasoningEffort,
    navigateModelsRoute,
  modelsLocation,
    setTrainingDetailTasksetId,
    setView,
    showToast,
    training.actions,
  ]);
  const sidebarActivity = useMemo(() => sidebarActivityTimes(sidebarEventsBySession(runtimeIndexes.eventsBySessionId)), [runtimeIndexes.eventsBySessionId]);
  if (!startup.ready) {
    return null;
  }

  if (view === "settings") {
    return (
      <AppToastProvider showToast={showToast}>
        <AppSettingsController
          settings={{
            payload: bootstrap,
            connection,
            diagnostics: diagnosticEvents,
            initialSection: settingsSection,
            onPayload: applyBootstrapPayload,
            onError: setError,
            onToast: showToast,
            onOpenSourceSession: openSessionInChat,
            onStartRefinerAuthoring: startRefinerAuthoring,
            onAcceptEvaluationReview: acceptHarnessEvaluationReview,
            onOpenSkill: openSkillFromSettings,
            onOpenExtension: openExtensionFromSettings,
            teamChatCurrentUserId: teamChat.currentUserId,
            teamChatEnabled: teamChatTeamId !== null,
            teamChatNotificationMode: teamChat.notificationMode,
            teamChatThreads: teamChat.threads,
            onTeamChatNotificationModeChange: teamChat.setNotificationMode,
            onTeamChatThreadMuteChange: teamChat.setThreadMuted,
            diffPanelWidth,
            diffPanelResizing,
            diffPanelExpanded,
            onDiffPanelResizeStart: startDiffPanelResize,
            onDiffPanelExpandedChange: setDiffPanelExpanded,
            onBack: () => {
              const destination = settingsReturnRoute(desktopRoute);
              void navigateDesktopRoute(destination);
              setView(destination.kind === "models" ? "labs" : "chat");
              setSidebarOpen(true);
            },
          }}
          toast={{
            ...toastPresentation,
          }}
        />
      </AppToastProvider>
    );
  }

  const desktopShell = isDesktopShell();
  const sidebarAvailable = view === "chat" || (view === "labs" && desktopRoute?.kind === "models" && hasResourceSidebar(desktopRoute.route.page));
  const visibleSidebarOpen = sidebarAvailable && sidebarOpen;
  const platform = connection?.platform ?? navigator.platform;
  const isMac = desktopShell && isMacPlatform(platform);
  const viewTerminalScope: TerminalScope = activeTerminalScope;
  const terminalCwd = visibleWorkspaceState?.initialized
    ? visibleWorkspaceState.repoPath
    : selectedSession?.cwd ?? null;
  const appShellStyle = {
    "--sidebar-width": `${sidebarWidth}px`,
    "--diff-panel-width": `${diffPanelWidth}px`,
  } as CSSProperties;
  const rightSidebarAvailableForView =
    view === "chat" ||
    view === "labs" ||
    (view === "scheduled" && scheduledDetailOpen) ||
    (view === "team" && Boolean(teamAiThreadId));
  const toggleChatAwareSidebar = () => {
    if (view === "chat" && !diffPanelOpen) {
      if (ponderMode) return showRightPanelDiffTab("outputs", "agents");
      const draft = SessionResourceDraftSchema.safeParse(selectedSession?.metadata?.resourceDraft).data;
      if (draft?.kind === "model" || draft?.kind === "benchmark" || (!selectedSessionId && modelContextRequest?.target)) {
        return showRightPanelDiffTab("outputs", "experiments");
      }
    }
    toggleRightSidebar();
  };
  const appShellClassName = [
    "app-shell",
    isMac ? "platform-macos" : "",
    visibleSidebarOpen ? "sidebar-open" : "sidebar-closed",
    sidebarResizing ? "sidebar-resizing" : "",
    diffPanelResizing ? "diff-panel-resizing" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const selectedChatHistoryLoadState = selectedSessionId
    ? chatHistoryLoadStates[selectedSessionId]
    : null;
  const selectedChatHistoryCursor = selectedSessionId
    ? selectedChatHistoryLoadState?.cursorSequence ??
      oldestRuntimeEventSequence(
        mergeLiveRuntimeEventLists(
          selectedPagedSessionEvents,
          runtimeEventsForSession(runtimeIndexes, selectedSessionId)
        )
      )
    : null;
  const selectedChatHistoryCanPage =
    Boolean(selectedSessionId) &&
    Boolean(connection) &&
    (isCodexHistorySessionId(selectedSessionId)
      ? true
      : Boolean(bootstrap?.eventWindow?.hasMoreBefore) &&
        Boolean(selectedChatHistoryCursor));
  const selectedChatHistoryHasMore =
    selectedChatHistoryCanPage &&
    (selectedChatHistoryLoadState?.hasMore ?? true);
  const selectedChatHistoryLoading = Boolean(
    selectedChatHistoryLoadState?.loading
  );


  return (
    <AppToastProvider showToast={showToast}>
      <DesktopNewContext.Provider value={desktopNewAction}>
      <HostedModelServingStatusProvider connection={connection} scope={hostedModels}
        actorId={bootstrap?.account.profile?.id ?? null} accountHandle={bootstrap?.account.activeProfile?.handle ?? null}
        visible={view === "labs" || visibleSidebarOpen}>
      <AppShellController
        className={appShellClassName}
        style={appShellStyle}
        benchmarkCollection={view === "labs" && desktopRoute?.kind === "models" &&
          isBenchmarkCollectionRoute(desktopRoute.route) ? desktopRoute.route : null}
        sidebar={{
          activityTimes: sidebarActivity,
          onOpenBenchmarkSetup: openBenchmarkSetup,
          onOpenPonder: () => {
            setPonderNavigationVersion(version => version + 1);
            navigateDesktopRoute({ kind: "chat", sessionId: null });
            setSelectedSessionId(null);
            setView("chat");
            setPonderMode("activity");
          },
          productArea,
          modelProjects: (trainingNavigation.data?.projects ?? []).filter((project) =>
            (!project.profileId || project.profileId === (bootstrap?.profile.activeProfile ?? "default")) &&
            (project.teamId === null || (hostedModels && project.teamId === hostedModels.teamId && project.apiOrigin === hostedModels.apiOrigin)),
          ),
          modelTrainingActivityByProjectId: trainingNavigation.data?.activityByProjectId ?? {},
          resourceWorkspaceId: hostedModels?.teamId ?? null,
          onSelectModelContext: selectSidebarModelContext,
          modelContextRequest,
          onProductAreaChange: changeProductArea,
          experience: activeExperience,
          view,
          selectedAppId,
          selectedProjectId,
          selectedSessionId,
          selectedTeamThreadId: teamChat.selectedThreadId,
          teamChatEnabled: teamChatTeamId !== null,
          organizations,
          selectedTeamId: appDefaults.defaultTeamId ?? null,
          teamChatOrganization,
          teamChatLoading: teamChat.loading,
          currentUserId: teamChat.currentUserId,
          teamMembers: teamChat.members,
          teamThreads: teamChat.threads,
          ...communitySidebar,
          onOpenTeamChat: openTeamChatFromHeader,
          discoverCommunities: discoverCommunitiesFromHeader,
          account,
          connection,
          profile: bootstrap?.profile,
          cloudProjectsCollapsed,
          chatsCollapsed,
          savedForLaterCollapsed,
          archivedChatsOpen,
          cloudProjectsExpanded,
          sectionMenuOpen,
          dragItem,
          taskDragSessionId,
          taskPreviewSessionIds,
          allSessions: sidebarSessions,
          activeSessions,
          archivedSessions,
          pinnedRows,
          pinnedSessions,
          savedForLaterSessions,
          savedForLaterFiles,
          projectRows,
          localProjectRows,
          cloudProjectRows,
          projectSessionRowsByProjectId,
          childSessionRowsByParentId,
          sidebarProjectIdBySessionId,
          terminalSummaries,
          runningSessionIds,
          goalRuntimeBySessionId: sidebarGoalRuntimeBySessionId,
          subagentRuntimeBySessionId: sidebarSubagentRuntimeBySessionId,
          visibleChatRows,
          chatRows,
          chatRowsVisibleCount,
          expandedProjectIds,
          currentVersion: bootstrap?.server.version ?? null,
          platform,
          arch: connection?.arch ?? null,
          onSidebarResizeStart: startSidebarResize,
          requestComposerFocus: requestMainComposerFocus,
          setSidebarOpen,
          setView,
          setSelectedAppId,
          setSelectedProjectId,
          setSelectedSessionId,
          setSearchOpen,
          setSectionMenuOpen,
          setSettingsSection,
          onSelectTeam: selectSidebarTeam,
          onLogOut: logOutOpenPondAccount,
          onToggleCloudProjectsCollapsed: toggleCloudProjectsCollapsed,
          onToggleChatsCollapsed: toggleChatsCollapsed,
          onToggleSavedForLaterCollapsed: toggleSavedForLaterCollapsed,
          setArchivedChatsOpen,
          setCloudProjectsExpanded,
          setChatRowsVisibleCount,
          beginNewChat: beginContextualNewChat,
          openHomeChat,
          beginProjectChat,
          onAddProject: openExistingProjectPathDialog,
          dockSessionRight: openRightChatPanel,
          selectTeamThread: (threadId) => {
            setView("team");
            void teamChat.selectThread(threadId);
          },
          openTeamDm: (userId) => {
            setView("team");
            void teamChat.openDm(userId);
          },
          toggleSessionPinned,
          toggleProjectPinned,
          toggleSessionSavedForLater,
          openSidebarFile,
          setSidebarFileStatus: (file, status) =>
            void setSidebarFileStatus(file, status),
          archiveSession,
          restoreSession,
          renameSession,
          removeProject,
          expandProject,
          toggleProjectExpanded,
          startPinnedDrag,
          clearSidebarDrag,
          previewPinnedDrop,
          commitPinnedDrop,
          commitPinnedPreviewDrop,
          startTaskDrag,
          clearTaskDrag,
          previewTaskDrop,
          commitTaskDrop,
          commitTaskPreviewDrop,
        }}
        topBar={{
          sidebarOpen: visibleSidebarOpen,
          sidebarAvailable,
          title: view === "chat" && ponderMode ? "Pal" : title,
          backAction: labDetailNavigation.backAction,
          breadcrumbs: view === "labs" && desktopRoute?.kind === "models" && desktopRoute.route.page === "experiments" &&
            (!desktopRoute.route.resourceId || labDetailNavigation.breadcrumbs?.length === 1)
            ? [{ label: "Benchmarks" }]
            : labDetailNavigation.breadcrumbs,
          workspaceName: viewWorkspaceName,
          workspaceId: viewWorkspaceId,
          busy,
          workspaceState: visibleWorkspaceState,
          workspaceKind: viewWorkspaceKind,
          selectedApp: selectedProjectLinkedApp ?? selectedApp,
          selectedProject,
          workspaceDiff: visibleWorkspaceDiff,
          managedWorkspace,
          workspaceBusy,
          defaultTeamId: appDefaults.defaultTeamId,
          creditsScope,
          showDiffControls:
            view === "chat" && activeExperience === "development",
          diffPanelOpen,
          terminalOpen,
          rightSidebarAvailable: rightSidebarAvailableForView,
          rightSidebarOpen: view === "labs" && workspaceSidebarActive ? evaluationSidebar?.open ?? false : view === "scheduled" ? scheduledDetailOpen : diffPanelOpen,
          onToggleDiffPanel: toggleChatAwareSidebar,
          onToggleRightSidebar:
            view === "labs" && workspaceSidebarActive ? evaluationSidebar?.toggle : view === "scheduled"
              ? () => setScheduledDetailOpen((open) => !open)
              : view === "team" && Boolean(teamAiThreadId)
              ? toggleTeamAiSidebar
              : toggleChatAwareSidebar,
          onOpenSearch: () => {
            setSectionMenuOpen(null);
            setSearchOpen(true);
          },
          onToggleTerminal: () => setTerminalOpen((open) => !open),
          onRunTerminalCommand: (command) => {
            setPendingTerminalCommand({
              id: Date.now(),
              scope: viewTerminalScope,
              command,
            });
            setTerminalOpen(true);
          },
          onWorkspaceToolAction: runWorkspaceTool,
          onOpenCommitDialog: openCommitDialog,
          onWorkspaceBranchChange: changeWorkspaceBranch,
          onWorkspaceBranchCreate: openCreateWorkspaceBranchDialog,
          connection,
          onBootstrap: applyBootstrapPayload,
          onOpenSandboxWorkspace: openSandboxWorkspace,
          onShowSidebar: () => setSidebarOpen(true),
          platform,
          showWorkspaceControls:
            view !== "team" &&
            view !== "community" &&
            view !== "labs" &&
            view !== "scheduled" &&
            view !== "outputs" &&
            view !== "projects" &&
            (
              activeExperience === "development" ||
              (
                activeExperience === "work" &&
                Boolean(
                  selectedProject ||
                  selectedSession?.localProjectId ||
                  selectedSession?.cloudProjectId ||
                  selectedSession?.workspaceKind === "local_project"
                )
              )
            ),
        }}
        mainPane={{
          resourceWorkspaceId: hostedModels?.teamId ?? null,
          resourceDraftPreviewStatus,
          modelContextRequest,
          ponderNavigationVersion,
          ponderMode,
          onPonderModeChange: setPonderMode,
          experience: activeExperience,
          view,
          teamChat: {
            currentUserId: teamChat.currentUserId,
            members: teamChat.members,
            agents: teamChat.agents,
            profile: bootstrap?.profile ?? null,
            teamId: teamChatTeamId,
            teamName: teamChatOrganization?.displayName ?? null,
            detail: teamChat.detail,
            aiThread: teamChat.aiThread,
            agentConversation: teamChat.agentConversation,
            loading: teamChat.loading,
            busy: teamChat.busy,
            error: teamChat.error,
            connection,
            providerSettings: bootstrap?.providers ?? null,
            provider: activeProvider,
            model: activeModel,
            codexPermissionMode,
            codexReasoningEffort,
            openPondCommandAccessMode: activeOpenPondCommandAccessMode,
            contextWindowStatus,
            showToast,
            onProviderChange: changeDraftProvider,
            onModelChange: (model: string) => {
              rememberChatSelection(activeProvider, model);
              setDraftModel(model);
            },
            onCodexPermissionModeChange: changeCodexPermissionMode,
            onCodexReasoningEffortChange: changeCodexReasoningEffort,
            onOpenPondCommandAccessModeChange: changeOpenPondCommandAccessMode,
            onOpenProviderSettings: () => {
              void navigateDesktopRoute({ kind: "view", view: "apps" });
            },
            onSendMessage: teamChat.sendMessage,
            onPublishProfileAgent: publishTeamProfileAgent,
            onOpenAiThread: async (conversationId) => {
              await teamChat.openAiThread(conversationId);
              setRightPanelMode("chat");
              setDiffPanelOpen(true);
            },
            onOpenAgentConversation: async (agentRunId) => {
              await teamChat.openAgentConversation(agentRunId);
              setRightPanelMode("chat");
              setDiffPanelOpen(true);
            },
            onCloseAiThread: () => setDiffPanelOpen(false),
            onCloseAgentConversation: () => {
              teamChat.closeAgentConversation();
              setDiffPanelOpen(false);
            },
            onSendAgentTurn: teamChat.sendAgentTurn,
            onSendAiTurn: teamChat.sendAiTurn,
            onStopAiTurn: teamChat.stopAiTurn,
            onEditMessage: teamChat.editMessage,
            onDeleteMessage: teamChat.deleteMessage,
            onRetryMessage: teamChat.retryMessage,
            onDismissFailedMessage: teamChat.dismissFailedMessage,
            onLoadMoreMessages: teamChat.loadMoreMessages,
            onRetryLoad: teamChat.refresh,
          },
          community: communityView,
          bootstrap,
          runtimeEvents: sessionEvents,
          chatMessages: visibleChatMessages,
          pendingUserMessage: selectedSessionId
            ? pendingChatUserMessages[selectedSessionId] ?? null
            : null,
          contextWindowStatus,
          goalRuntime,
          subagentRuntime,
          selectedSessionId,
          composerDraftStore,
          mainComposerFocusRequestId,
          labCloseDetailRequestId: labDetailNavigation.closeDetailRequestId,
          labCloseDetailKind: labDetailNavigation.closeDetailKind,
          onOpenChatTrainingSetup: openChatTrainingSetup,
          onOpenModelStarter: method => { void createDesktopResource("model", undefined, undefined, method); },
          mentionApps: chatMentionApps,
          connectedAppMentions,
          profileSkills: harnessSkills,
          selectedMentionAppId: mentionedAppId,
          busy,
          turnRunning: selectedSessionRunning,
          activeProvider,
          activeModel,
          codexPermissionMode,
          codexReasoningEffort,
          openPondCommandAccessMode: activeOpenPondCommandAccessMode,
          pendingApproval,
          activeWorkspaceAppId: viewWorkspaceAppId,
          activeWorkspaceId: viewWorkspaceId,
          activeWorkspaceKind: viewWorkspaceKind,
          projectTarget,
          actionCatalog: selectedActionCatalog,
          workspaceTarget,
          connection,
          workspaceName: viewWorkspaceName,
          workspaceState: visibleWorkspaceState,
          workspaceDiff: visibleWorkspaceDiff,
          workspaceBusy,
          diffBusy,
          forceChatThread: Boolean(selectedSessionId),
          diffPanelOpen,
          diffPanelExpanded,
          rightPanelMode,
          rightPanelTabRequest,
          rightChatPanels: rightChatPanelViews,
          runtimeEventStore,
          nativeSkillSidebar,
          extensionSkillSidebar,
          workspaceDiffPanelViewState,
          sidebarFileOpenRequest,
          sidebarFileBookmarks,
          onSetSidebarFileStatus: (file, status) =>
            void setSidebarFileStatus(file, status),
          browserConversationId,
          terminalScope: viewTerminalScope,
          terminalTabs,
          terminalCwd,
          pendingTerminalCommand,
          terminalOpen,
          onToggleTerminal: () => setTerminalOpen((open) => !open),
          onWorkspaceDiffPanelViewStateChange:
            handleWorkspaceDiffPanelViewStateChange,
          training,
          trainingSessions: sidebarSessions,
          trainingChatHandoff,
          trainingDetailTasksetId,
          onTrainingDetailTasksetIdChange: setTrainingDetailTasksetId,
          onTrainingChatTaskSelect: selectTrainingChatTaskForComposer,
          onTrainingChatHandoffDismiss: dismissTrainingChatHandoff,
          onOpenSession: openSessionInChat,
          onOpenBenchmarkSetup: openBenchmarkSetup,
          benchmarkReviewRequest,
          onExperienceHandoff: handoffExperience,
          cloudProjects: bootstrap?.cloudProjects ?? [],
          projects: projectsForActiveTeam,
          projectsAccountBaseUrl:
            account?.baseUrl ?? account?.activeProfile?.baseUrl ?? null,
          projectsTeamName: teamChatOrganization?.displayName ?? null,
          projectTaskCounts,
          onNewCloudProject: openCloudProjectDialog,
          onNewLocalProject: openExistingProjectPathDialog,
          onNewProjectTask: (project) => beginProjectChat(project.id),
          onToggleProjectPinned: toggleProjectPinned,
          onUploadLocalProject: moveProjectToCloud,
          chatHistoryHasMore: selectedChatHistoryHasMore,
          chatHistoryLoading: selectedChatHistoryLoading,
          onDiffPanelResizeStart: startDiffPanelResize,
          onToggleDiffPanelExpanded: () =>
            setDiffPanelExpanded((expanded) => !expanded),
          onShowDiffPanel: () => showRightPanelDiffTab("files"),
          onShowFilePreview: () => showRightPanelDiffTab("file"),
          onShowBrowserPanel: showBrowserPanel,
          onShowFilesPanel: () => showRightPanelDiffTab("files"),
          onShowExperimentsPanel: () => showRightPanelDiffTab("outputs", "experiments"),
          onShowAgentsPanel: () => showRightPanelDiffTab("outputs", "agents"),
          onShowGoalSidebarTab: showGoalSidebarTab,
          onShowTrainingDraftPanel: () => {
            setRightPanelMode("training");
            setDiffPanelOpen(true);
          },
          onShowRightChatPanel: showRightChatPanel,
          onAddRightChat: () => openRightChatPanel(null),
          onOpenRightChatForSession: (sessionId, providedSession) => {
            const session =
              providedSession ??
              sidebarSessions.find((candidate) => candidate.id === sessionId) ??
              null;
            if (session) openRightChatPanel(session, { preserveView: true });
          },
          onLabDetailOpenChange: labDetailNavigation.onDetailOpenChange,
          evaluationSidebarActive: view === "labs" && workspaceSidebarActive,
          onEvaluationSidebarControl: setEvaluationSidebar,
          scheduledDetailOpen,
          onScheduledDetailOpenChange: setScheduledDetailOpen,
          onTerminalTabsChange: setTerminalTabs,
          onCloseRightChatPanel: closeRightChatPanel,
          onCloseNativeSkillSidebar: closeNativeSkillSidebar,
          onActivateRightChatPanel: activateRightChatPanel,
          onRightChatModelChange: updateRightChatModel,
          onRightChatPromptChange: updateRightChatPrompt,
          onRightChatScrollStateChange: updateRightChatScrollState,
          onRightChatProviderChange: updateRightChatProvider,
          onSubmitRightChat: (panelId, attachments, action, command, options) =>
            submitRightChatPrompt(panelId, attachments, action, command, options, openChatTrainingSetup),
          onStopRightChat: (sessionId) => stopTurn(sessionId),
          onCloseTerminal: () => setTerminalOpen(false),
          onLoadMoreChatHistory: loadMoreSelectedChatHistory,
          canSyncWorkspace: canSyncActiveWorkspace,
          startMessage,
          onPayload: applyBootstrapPayload,
          onError: setError,
          setView,
          onOpenProfileSettings: openProfileSettings,
          onOpenProviderSettings: () => {
            void navigateDesktopRoute({ kind: "view", view: "apps" });
          },
          onOpenTrainingSettings: () => {
            void navigateDesktopRoute({ kind: "settings", section: "training" });
          },
          onOpenDatasetStorageSettings: () => {
            void navigateDesktopRoute({ kind: "settings", section: "dataset-storage" });
          },
          changeDraftProvider,
          changeProjectTarget,
          changeWorkspaceTarget,
          setDraftProvider,
          setDraftModel,
          onBeginNewChatWithModel: beginNewChatWithTrainingModel,
          changeCodexPermissionMode,
          changeCodexReasoningEffort,
          changeOpenPondCommandAccessMode,
          resolveApproval,
          answerCreateImproveQuestion,
          applyCreateImproveCandidate,
          approveCreateImproveRun,
          cancelCreateImproveRun,
          openCreateImprovePullRequest,
          reconcileCreateImprovePullRequest,
          rejectCreateImproveCandidate,
          pauseCreateImproveRun,
          resumeCreateImproveRun,
          reviseCreateImproveRun,
          setMentionedAppId,
          showToast,
          onSaveTaskDraft: saveTaskDraft,
          sendPrompt: sendPromptFromMainComposer,
          stopTurn: (reason) => stopTurn(undefined, reason),
          syncWorkspaceLocally,
          refreshWorkspaceDiff: refreshVisibleWorkspaceDiff,
        }}
        cloudSetup={{
          state: cloudSetupDialog,
          onClose: () => setCloudSetupDialog(null),
          onOpenBrowserUrl: openUrlInBrowserPanel,
          onStart: () => void startCloudSetupUpload(),
        }}
        projectConfirm={{
          state: projectConfirmDialog,
          onResolve: resolveProjectConfirmDialog,
        }}
        lazyPanels={{
          activeSessions,
          branchDialogName,
          branchDialogOpen,
          commitDialogOpen,
          commitDraft,
          commitIncludeUnstaged,
          commitMessage,
          commitNextStep,
          canPublishOpenPondProject,
          connection,
          expandProject,
          newProjectBusy,
          newProjectDialogOpen,
          newProjectDirectory: appDefaults.defaultNewProjectDirectory,
          newProjectMode,
          newProjectName,
          newProjectPath,
          projectRows: commandProjectRows,
          query,
          searchOpen,
          visibleWorkspaceDiff,
          visibleWorkspaceState,
          workspaceBusy,
          appDispatch,
          beginNewChat: () => beginNewChat(null),
          openDefaultsSettingsFromBranchDialog,
          setBranchDialogName,
          setBranchDialogOpen,
          setCommitDialogOpen,
          setCommitDraft,
          setCommitIncludeUnstaged,
          setCommitMessage,
          setCommitNextStep,
          setNewProjectDialogOpen,
          setNewProjectName,
          setNewProjectPath,
          setPrompt,
          setQuery,
          setSearchOpen,
          submitCommitDialog,
          submitCreateWorkspaceBranch,
          submitNewProjectDialog,
        }}
        toast={{
          ...toastPresentation,
        }}
      />
      </HostedModelServingStatusProvider>
      </DesktopNewContext.Provider>
    </AppToastProvider>
  );
}
