import { workspaceLayoutScope } from "../components/workspace/dock/layout-store";
import { observeLongTasks, recordNavigation } from "../lib/runtime-performance";
import type { ComponentProps } from "react";
import { ReportWorkspaceInspection } from "../components/labs/workspace/workspace-relations";
import { useChatWorkspaceRelations } from "../hooks/useChatWorkspaceRelations";
import { DesktopWorkspaceScope } from "../components/navigation/DesktopWorkspaceScope";
import { ProjectLearningEvidenceProvider } from "../hooks/ProjectLearningEvidenceProvider";
import { chatWorkspaceProject, useDefaultChatProject, useDesktopWorkspaceSelection } from "../hooks/useDesktopWorkspaceSelection";
import { ProjectMembershipProvider, projectMembershipQueryKey, projectMembershipScope, type ProjectInventoryBlock } from "../hooks/useProjectMemberships";
import { retainedProjectScopeKey, useDesktopTrainingProjects } from "../hooks/useDesktopTrainingProjects";
import { usePersistedWorkspaceFocus } from "../hooks/usePersistedWorkspaceFocus";
import { canManageOpenPondOrganization } from "../lib/organization-types";
import { rememberChatSelection } from "../lib/chat-selection-preference";
import { useToastPresentation } from "../hooks/useToastPresentation";
import { useThreadNotifications } from "../hooks/useThreadNotifications";
import { useThreadNotificationReveal } from "../hooks/useThreadNotificationReveal";
import { connectionQueryScope } from "../lib/query-scope";
import { hostedModelScope } from "../lib/hosted-model-scope";
import { sessionBenchmarkDraft } from "../lib/session-benchmark";
import { TeamPdfContext } from "../components/team-chat/TeamPdf";
import { AppShellController } from "../components/app-shell/AppControllers";
import { mainPaneAccountScopeKey } from "../components/app-shell/main-pane-account-scope";
import type { BenchmarkReviewRequest } from "../hooks/useTrainingSidebarContext";
import { sidebarActivityBySession } from "../lib/sidebar-inbox";
import { usePonderActivity } from "../components/ponder/usePonderActivity";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type CloudProject,
  type Experience,
  type OutputRef,
  projectFolderFromWorkspaceId,
  projectFolderWorkspaceId,
  type ProjectMembershipOrigin,
  SidebarFileBookmark,
  TerminalScope,
} from "@openpond/contracts";
import { api } from "../api";
import { ApiRequestError } from "../api/api-client";
import { pendingResourceDraft } from "../lib/chat-resources";
import { CreateSessionResourceDraftRequestSchema, readSessionProjectOrigin, SessionResourceDraftSchema, type CreateSessionResourceDraftRequest } from "@openpond/contracts/requests";
import { DesktopNewContext, type DesktopNewKind } from "../components/chat/DesktopNewMenu";
import { HostedModelServingStatusProvider } from "../components/labs/HostedModelServingStatus";
import { newResourceSetup, selectModelSetupMethod, type ResourceSetupCandidate, type ResourceSetupMethod } from "../lib/resource-setup-prompt";
import type { AppSettingsController } from "../components/app-shell/AppControllers";
import {
  isDesktopShell,
  isMacPlatform,
} from "../components/navigation/WindowControls";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import { useRunningChats } from "../hooks/useRunningSessionState";
import type { AppPrimaryRuntime } from "./useAppPrimaryRuntime";
import type { AppSecondaryRuntime } from "./useAppSecondaryRuntime";
import { useProjectsDialog } from "./useProjectsDialog";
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
import { AppToastProvider } from "./AppToastContext";
import { composerSkillsForProfile } from "../lib/profile-selection";
import { buildExperienceHandoffMetadata } from "../lib/experience-handoff";
import {
  productAreaForAppView,
} from "../lib/product-area";
import { useTaskDraftActions } from "../hooks/useTaskDraftActions";
import {
  navigateDesktopRoute,
  settingsReturnRoute,
  navigateModelsRoute,
  modelsLocation,
  requestDesktopViewChange,
  useDesktopRoute,
} from "../components/labs/lab-primary-tab-state";
import { toolForModelRoute, workspaceTool } from "../components/workspace/dock/workspace-tools";
import { useNativeAgentAutoUpdate } from "../hooks/useNativeAgentAutoUpdate";

const DesktopHostedProjectDialog = lazy(() =>
  import("../components/projects/DesktopHostedProjects").then(module => ({ default: module.DesktopHostedProjectDialog })),
);
const NewLearningResourceDialog = lazy(() =>
  import("../components/labs/NewLearningResourceDialog").then(module => ({ default: module.NewLearningResourceDialog })),
);

interface AppRuntimeViewProps {
  primary: AppPrimaryRuntime;
  secondary: AppSecondaryRuntime;
}

const EMPTY_CLOUD_PROJECTS: CloudProject[] = [];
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
    sectionMenuOpen,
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
    setSectionMenuOpen,
    setChatRowsVisibleCount,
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
    setBootstrap,
    applyPreferencesPayload,
    bootstrap,
    connection,
    startup,
    training,
    trainingNavigation,
    diffPanelWidth,
    diffPanelResizing,
    startDiffPanelResize,
    selectedApp,
    selectedCloudProject,
    selectedProject,
    selectedProjectLinkedApp,
    selectedSession,
    sidebarSessions,
    locallyActiveCodexHistorySessionIds,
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
    accountScopeKey,
    resourceWorkspaceId,
    projectOrganization,
    teamChatOrganization,
    teamChatTeamId,
    teamChat,
    publishTeamProfileAgent,
    communityView,
    activeOpenPondCommandAccessMode,
    viewWorkspaceAppId,
    viewWorkspaceId,
    viewWorkspaceKind,
    viewWorkspaceName,
    selectedActionCatalog,
    expandProject,
    changeCodexPermissionMode,
    changeCodexReasoningEffort,
    changeOpenPondCommandAccessMode,
    resolveApproval,
    beginNewChat,
    beginNewChatWithTrainingModel,
    dismissTrainingChatHandoff,
    trainingChatHandoff,
    selectTrainingChatTaskForComposer,
    selectedChatHistoryLoadState,
    loadMoreSelectedChatHistory,
    selectedChatHistoryCursor,
    activeSessions,
    archivedSessions,
    sidebarFileBookmarks,
    setSidebarFileStatus,
    setSessions,
    projectRows,
    localProjectRows,
    cloudProjectRows,
    childSessionRowsByParentId,
    sidebarProjectIdBySessionId: assignedChatProjects,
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
  const showFilePreview = useCallback(() => showRightPanelDiffTab("file"), [showRightPanelDiffTab]);
  const notificationScope = JSON.stringify([connectionQueryScope(connection), bootstrap?.server.id,
    bootstrap?.account.activeProfile, bootstrap?.account.profile?.id, teamChatTeamId]);
  const dismissToast = useCallback((toastId: number) => appDispatch({ type: "clearToast", toastId }), [appDispatch]);
  const toastPresentation = useToastPresentation(toasts, dismissToast, notificationScope);
  useThreadNotificationReveal(notificationScope);
  const visibleNotificationSessionIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedSessionId) ids.add(selectedSessionId);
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

  useNativeAgentAutoUpdate(connection, bootstrap?.providers ?? null, showToast);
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
  const resourceDraftPreviewKey = "openpond.resource-draft-preview.v2:" + JSON.stringify([
    connection?.serverUrl, accountScopeKey, resourceWorkspaceId, bootstrap?.profile.repoPath, bootstrap?.profile.activeProfile,
  ]);
  const [resourceDraftPreview, setResourceDraftPreview] = useState<{
    key: string;
    draftKey: string;
    projectKey: string | null;
    status: "saving" | "failed";
  } | null>(null);
  const resourceDraftPreviewStatus = resourceDraftPreview?.key === resourceDraftPreviewKey ? resourceDraftPreview.status : null;
  const setResourceDraftPreviewStatus = useCallback((status: "saving" | "failed" | null, request?: CreateSessionResourceDraftRequest) => {
    setResourceDraftPreview(status && request ? { key: resourceDraftPreviewKey, draftKey: `setup:${request.operationId}`,
      projectKey: request.projectOrigin?.projectKey ?? null, status } : null);
  }, [resourceDraftPreviewKey]);
  useEffect(() => {
    const pending = pendingResourceDraft(resourceDraftPreviewKey);
    setResourceDraftPreviewStatus(pending ? "failed" : null, pending);
  }, [resourceDraftPreviewKey, setResourceDraftPreviewStatus]);
  const newResourceSequence = useRef(0);
  const resourceProjectOrigin = useRef<ProjectMembershipOrigin | null | undefined>(undefined);
  const selectedProjectAwaitingVerification = useRef(false);
  const preserveResourceProject = useRef<(key: string) => void>(() => {});
  const [modelContextRequest, setModelContextRequest] = useState<MainPaneProps["modelContextRequest"]>(null);
  const newResourceRequests = useRef(new Map<string, CreateSessionResourceDraftRequest>());
  const pendingResourceNames = useRef(new Map<string, Promise<void>>());
  const refreshTrainingNavigation = trainingNavigation.refetch;
  const hostedModels = hostedModelScope(bootstrap?.account, resourceWorkspaceId);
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
  const openHomeChat = useCallback((projectKey: string | null = null) => {
    newResourceSequence.current++;
    setModelContextRequest({ id: crypto.randomUUID(), target: null });
    setResourceDraftPreviewStatus(null);
    try { window.localStorage.removeItem(resourceDraftPreviewKey); } catch { /* The renderer also retains preview state. */ }
    setPonderMode(null);
    beginNewChat(null, projectKey);
  }, [beginNewChat, resourceDraftPreviewKey, setResourceDraftPreviewStatus]);
  const [researchRequest, setResearchRequest] = useState<{ id: number; tool: "models" | "benchmarks"; newDraft: boolean } | null>(null);
  const openResearch = useCallback((tool: "models" | "benchmarks", newDraft = false) => {
    setResearchRequest(current => ({ id: (current?.id ?? 0) + 1, tool, newDraft }));
  }, []);
  const createDesktopResource = useCallback(async (kind: Exclude<DesktopNewKind, "chat">, candidate?: ResourceSetupCandidate,
    requestedModelSetup?: CreateSessionResourceDraftRequest["modelSetup"], initialMethod?: ResourceSetupMethod,
    starterFields?: { name: string; instructions: string }): Promise<boolean> => {
    if (!connection || !bootstrap) {
      showToast("Wait for OpenPond to connect before creating a draft.", "info");
      return false;
    }
    if (selectedProjectAwaitingVerification.current) {
      showToast("Reconnect to verify this project's destination, or choose Home to work locally.", "info");
      return false;
    }
    const routePath = () => window.location.pathname + window.location.search;
    const profileId = bootstrap.profile.activeProfile ?? "default";
    const projectOrigin = resourceProjectOrigin.current ?? undefined;
    const ownerAtStart = workspaceOwnerRef.current;
    const originAtStart = JSON.stringify(projectOrigin ?? null);
    const pending = resourceDraftPreviewStatus === "failed" && routePath() === "/chat/new"
      ? pendingResourceDraft(resourceDraftPreviewKey) : undefined;
    const retry = pending?.kind === kind && pending.profileId === profileId &&
      JSON.stringify(pending.projectOrigin ?? null) === originAtStart ? pending : undefined;
    let source = retry?.benchmarkVersion;
    const modelSetup = requestedModelSetup ?? retry?.modelSetup;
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
    const operationKey = JSON.stringify([resourceDraftPreviewKey, kind, source ?? null, modelSetup ?? null, projectOrigin]);
    const storageKey = `openpond.resource-draft-creation.v1:${operationKey}`;
    const sequence = ++newResourceSequence.current;
    const isSameRequest = () => newResourceSequence.current === sequence && workspaceOwnerRef.current === ownerAtStart;
    const isCurrent = () => isSameRequest() && JSON.stringify(resourceProjectOrigin.current ?? null) === originAtStart;
    let previewRequest: CreateSessionResourceDraftRequest | undefined;
    const isPreviewCurrent = () => isCurrent() && routePath() === "/chat/new";
    try {
      const modelId = normalizeChatModel(activeProvider, activeModel, bootstrap.providers);
      let storedRequest: CreateSessionResourceDraftRequest | undefined;
      try {
        const saved = CreateSessionResourceDraftRequestSchema.safeParse(JSON.parse(window.localStorage.getItem(storageKey) ?? "null"));
        if (saved.success && saved.data.kind === kind && saved.data.profileId === profileId &&
          JSON.stringify(saved.data.benchmarkVersion ?? null) === JSON.stringify(source ?? null) &&
          JSON.stringify(saved.data.modelSetup ?? null) === JSON.stringify(modelSetup ?? null) &&
          JSON.stringify(saved.data.projectOrigin ?? null) === JSON.stringify(projectOrigin ?? null)) storedRequest = saved.data;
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
        ...(projectOrigin ? { projectOrigin } : {}),
      });
      if (!await navigateDesktopRoute({ kind: "chat", sessionId: null }, "push", isCurrent)) return false;
      if (kind === "model" || kind === "benchmark") openResearch(kind === "model" ? "models" : "benchmarks", true);
      setPonderMode(null);
      setModelContextRequest(null);
      if (request.projectOrigin) preserveResourceProject.current(request.projectOrigin.projectKey);
      beginNewChat(null);
      previewRequest = request;
      const previewScope = `setup:${request.operationId}`;
      setResourceDraftPreviewStatus("saving", request);
      const seed = initialMethod ? selectModelSetupMethod(newResourceSetup(kind), initialMethod) : newResourceSetup(kind);
      if (modelSetup?.objective) seed.values.objective = modelSetup.objective;
      composerDraftStore.setResourceSetup(previewScope, current => {
        const setup = retainedRequest && current?.kind === kind && JSON.stringify(current.benchmarkModelVersion ?? null) === JSON.stringify(source ?? null)
          ? current : kind === "benchmark" && source
          ? { ...seed, benchmarkModelVersion: source, values: { ...seed.values, candidate: candidate?.label,
              ...(source.location === "cloud" ? { destination: "OpenPond Managed" as const } : {}) } }
          : seed;
        if (!starterFields?.name && !starterFields?.instructions) return setup;
        return { ...setup, values: { ...setup.values,
          ...(starterFields.name ? { name: starterFields.name } : {}),
          ...(starterFields.instructions ? { [kind === "grader" ? "criterion" : "objective"]: starterFields.instructions } : {}),
        } };
      });
      if (!retainedRequest) composerDraftStore.setForScope(previewScope, () => "");
      requestMainComposerFocus();
      newResourceRequests.current.set(operationKey, request);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(request));
        window.localStorage.setItem(resourceDraftPreviewKey, storageKey);
      } catch { /* In-flight requests remain available in this renderer. */ }
      const session = await api.createSessionResourceDraft(connection, request);
      if (request.projectOrigin) void queryClient.invalidateQueries({ queryKey: projectMembershipQueryKey(connection) });
      if (kind === "model") void refreshTrainingNavigation();
      if (!isPreviewCurrent()) {
        if (isSameRequest()) setResourceDraftPreviewStatus("failed", previewRequest);
        return false;
      }
      const retainedSource = SessionResourceDraftSchema.safeParse(session.metadata?.resourceDraft).data?.benchmarkVersion;
      const edited = composerDraftStore.getResourceSetup(previewScope) ?? seed;
      const previewText = composerDraftStore.getDrafts()[previewScope];
      const sessionScope = `session:${session.id}`;
      composerDraftStore.setResourceSetup(sessionScope, () => kind === "benchmark" && retainedSource
        ? { ...edited, benchmarkModelVersion: retainedSource } : edited);
      composerDraftStore.setForScope(sessionScope, () => typeof previewText === "string" ? previewText : previewText?.prompt ?? "");
      if (await openSessionInChat(session.id, undefined, () => isCurrent() &&
        (routePath() === "/chat/new" || window.location.pathname === `/chat/${session.id}`), session)) {
        newResourceRequests.current.delete(operationKey);
        try { window.localStorage.removeItem(storageKey); } catch { /* The retained operation remains idempotent. */ }
        try { window.localStorage.removeItem(resourceDraftPreviewKey); } catch { /* The renderer also retains preview state. */ }
        setResourceDraftPreviewStatus(null);
        composerDraftStore.setResourceSetup(previewScope, () => null);
        composerDraftStore.setForScope(previewScope, () => "");
        if ((kind === "model" || kind === "benchmark") && edited.values.name) renameResourceDraft(session.id, edited.values.name);
        requestMainComposerFocus();
        return true;
      } else if (isPreviewCurrent()) {
        setResourceDraftPreviewStatus("failed", previewRequest);
        showToast("Draft saved. Choose New again to reopen it.", "info");
      }
    } catch (error) {
      if (isSameRequest()) setResourceDraftPreviewStatus("failed", previewRequest);
      if (!isCurrent()) return false;
      showToast(error instanceof ApiRequestError && error.status === 404 && !error.code
        ? "This local server is older than the app. Restart pnpm dev, then choose New again to save the draft."
        : error instanceof Error ? error.message : String(error), "error");
    }
    return false;
  }, [activeModel, activeProvider, beginNewChat, bootstrap, composerDraftStore, connection, openResearch, openSessionInChat, queryClient, refreshTrainingNavigation, renameResourceDraft, requestMainComposerFocus, resourceDraftPreviewKey, resourceDraftPreviewStatus, resourceWorkspaceId, setPonderMode, setResourceDraftPreviewStatus, showToast]);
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
      if (!opened || !isCurrent()) return;
      openResearch("benchmarks");
      setBenchmarkReviewRequest({
        id, sessionId, scopeId: scope.id, accountScope: benchmarkReviewScope,
        consume: () => setBenchmarkReviewRequest(current => current?.id === id ? null : current),
      });
    }).catch(error => { if (isCurrent()) showToast(error instanceof Error ? error.message : String(error), "error"); });
  }, [account, benchmarkReviewScope, openResearch, openSessionInChat, resourceWorkspaceId, showToast, sidebarSessions]);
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
  const projectsTeamId = projectOrganization?.teamId ?? null;
  const projectsTeamName = appDefaults.defaultTeamId
    ? projectOrganization?.displayName ?? "Workspace unavailable"
    : "Personal";
  const projectCloudDestination = canManageOpenPondOrganization(projectOrganization) ? projectOrganization?.displayName ?? null : null;
  const workspaceProjects = useMemo(() => {
    const visibleTeamIds = new Set(organizations.filter(org => org.status === "active").map(org => org.teamId));
    return projectRows.filter(item => item.kind === "local" ||
      account?.state === "signed_in" && visibleTeamIds.has(item.project.teamId));
  }, [account?.state, organizations, projectRows]);
  const visibleWorkspaceProjects = useMemo(() => workspaceProjects.filter(item =>
    item.kind === "local" || item.project.teamId === projectsTeamId), [workspaceProjects, projectsTeamId]);
  const [resetHome, setResetHome] = useState(false);
  const pickerSelection = useRef(0);
  const workspaceOwner = JSON.stringify([accountScopeKey, appDefaults.defaultTeamId, resourceWorkspaceId,
    bootstrap?.profile.activeProfile, bootstrap?.profile.repoPath, connectionQueryScope(connection)]);
  const workspaceOwnerRef = useRef(workspaceOwner);
  workspaceOwnerRef.current = workspaceOwner;
  const scopedModelProjects = useMemo(() => (trainingNavigation.data?.projects ?? []).filter(project =>
    (!project.profileId || project.profileId === (bootstrap?.profile.activeProfile ?? "default")) &&
    (project.teamId === null || (hostedModels && project.teamId === hostedModels.teamId && project.apiOrigin === hostedModels.apiOrigin))
  ), [trainingNavigation.data?.projects, bootstrap?.profile.activeProfile, hostedModels?.teamId, hostedModels?.apiOrigin]);
  const chatWorkspaceLinks = useChatWorkspaceRelations({
    connection, owner: workspaceOwner, session: selectedSession,
    modelProjects: scopedModelProjects,
    actorId: hostedModels?.actorId, teamId: hostedModels?.teamId, apiOrigin: hostedModels?.apiOrigin,
  });
  const membershipScope = projectMembershipScope(bootstrap?.account, bootstrap?.profile, resourceWorkspaceId);
  const membershipOwner = JSON.stringify(membershipScope);
  const retainedProjectScope = retainedProjectScopeKey(account, bootstrap?.profile, appDefaults.defaultTeamId);
  const trainingProjects = useDesktopTrainingProjects(connection, membershipScope, retainedProjectScope);
  const savedProjectFocus = trainingProjects.savedFocus?.focus;
  const [newHostedProjectOwner, setNewHostedProjectOwner] = useState<string | null>(null);
  const openHostedProjectDialog = () => setNewHostedProjectOwner(workspaceOwner);
  const hostedProjects = trainingProjects.catalog?.projects ?? [];
  const hostedFolders = trainingProjects.catalog?.folders ?? [];
  const [homeDestinationPreference, setHomeDestinationPreference] = useState<{ owner: string; id: string } | null>(null);
  const savedHomeDestination = savedProjectFocus?.projectKey === null ? savedProjectFocus.destination?.origin.projectKey : null;
  // Older snapshots did not distinguish the automatic personal starter from a
  // chosen destination. Preserve other saved Projects as explicit choices.
  const rememberedHomeDestination = savedHomeDestination && (savedProjectFocus?.destinationExplicit ??
    savedHomeDestination !== `training:${trainingProjects.catalog?.personalProjectId}`) ? savedHomeDestination : null;
  const preferredHomeDestination = homeDestinationPreference?.owner === workspaceOwner
    ? `training:${homeDestinationPreference.id}` : rememberedHomeDestination;
  const defaultHomeProjectId = trainingProjects.catalog?.workspaceKind === "shared"
    ? trainingProjects.catalog.sharedProjectId : trainingProjects.catalog?.personalProjectId;
  const homeDestination = hostedProjects.find(project => `training:${project.id}` === preferredHomeDestination && !project.archived)
    ?? hostedProjects.find(project => project.id === defaultHomeProjectId);
  const sidebarProjectIdBySessionId = useMemo(() => {
    const projects = { ...assignedChatProjects };
    for (const session of sidebarSessions) {
      const origin = readSessionProjectOrigin(session);
      if (!origin || !origin.projectKey.startsWith("training:") && (session.localProjectId || session.cloudProjectId)) continue;
      // Authoring has its own cwd. Its originating chat stays with the creating
      // project even if the resulting resource is shared with another one.
      delete projects[session.id];
      if (JSON.stringify(origin.scope) !== membershipOwner) continue;
      const source = visibleWorkspaceProjects.find(item => item.id === origin.projectKey);
      const hosted = hostedProjects.find(item => `training:${item.id}` === origin.projectKey);
      if (source && (source.project.createdAt ?? null) === origin.projectCreatedAt || hosted?.createdAt === origin.projectCreatedAt) {
        projects[session.id] = origin.projectKey;
      }
    }
    return projects;
  }, [assignedChatProjects, sidebarSessions, membershipOwner, visibleWorkspaceProjects, hostedProjects]);
  const chatProjectKey = projectTarget.value !== "none" ? projectTarget.value
    : selectedSessionId ? sidebarProjectIdBySessionId[selectedSessionId] ?? null : null;
  const workspaceSelection = useDesktopWorkspaceSelection({
    owner: workspaceOwner,
    storageKey: "openpond:project-focus:v1:" + JSON.stringify([accountScopeKey, appDefaults.defaultTeamId,
      resourceWorkspaceId, bootstrap?.profile.activeProfile, bootstrap?.profile.repoPath, connection?.serverUrl]),
    retainedFocus: trainingProjects.savedFocus === undefined ? undefined : savedProjectFocus ?? null,
    chatProjectKey,
    projects: visibleWorkspaceProjects,
    hostedProjects,
    chatLinks: chatWorkspaceLinks,
    connection, models: scopedModelProjects, teamId: hostedModels?.teamId, actorId: hostedModels?.actorId,
    currentRoute: desktopRoute?.kind === "models" ? desktopRoute.route : null,
  });
  const projectSelectionBlock: ProjectInventoryBlock = workspaceSelection.restoringFocus
    ? trainingProjects.savedFocusError ? "unavailable" : "pending"
    : workspaceSelection.pendingProjectKey
      ? trainingProjects.loading ? "pending" : "unavailable"
      : null;
  const [openedProjectOwner, setOpenedProjectOwner] = useState<string | null>(null);
  useEffect(() => {
    if (!openedProjectOwner) return;
    setOpenedProjectOwner(null);
    if (openedProjectOwner === workspaceOwner && selectedProjectId) workspaceSelection.selectProject(selectedProjectId);
  }, [openedProjectOwner, workspaceOwner, selectedProjectId, workspaceSelection.selectProject]);
  const membershipProject = workspaceSelection.project;
  const composerProjectKey = workspaceSelection.projectKey ?? workspaceSelection.pendingProjectKey ?? chatProjectKey;
  const pairedSource = membershipProject?.kind === "local"
    ? hostedFolders.find(folder => folder.localProjectKey === membershipProject.id) : undefined;
  const pairedProject = hostedProjects.find(project => `training:${project.id}` === pairedSource?.projectKey);
  const hostedDestination = workspaceSelection.hostedProject ?? pairedProject ??
    (!membershipProject && !workspaceSelection.pendingProjectKey && !workspaceSelection.restoringFocus ? homeDestination : undefined);
  const destinationFocus = workspaceSelection.pendingProjectKey ?? workspaceSelection.projectKey;
  const retainedDestination = !hostedDestination && savedProjectFocus?.projectKey === destinationFocus &&
    account?.state === "signed_in" && (trainingProjects.offline || !trainingProjects.available || trainingProjects.loading)
    ? savedProjectFocus.destination : null;
  const offlineDestination = retainedDestination &&
    (!workspaceSelection.pendingHostedKey || workspaceSelection.pendingHostedKey === retainedDestination.origin.projectKey) &&
    (!membershipProject || retainedDestination.origin.sourceProjectKey === membershipProject.id) &&
    (!membershipScope?.actorId || membershipScope.actorId === retainedDestination.origin.scope.actorId) &&
    (!resourceWorkspaceId || resourceWorkspaceId === retainedDestination.origin.scope.teamId)
    ? retainedDestination : null;
  const hostedOrigin = hostedDestination && membershipScope && !workspaceSelection.pendingHostedKey
    ? { projectKey: `training:${hostedDestination.id}`, projectCreatedAt: hostedDestination.createdAt, scope: membershipScope,
      ...(pairedSource ? { sourceProjectKey: pairedSource.localProjectKey } : {}) }
    : offlineDestination?.origin;
  selectedProjectAwaitingVerification.current = Boolean(workspaceSelection.pendingProjectKey && !hostedOrigin);
  const destinationName = hostedDestination?.name ?? offlineDestination?.name ?? membershipProject?.project.name;
  const destinationProjectKey = hostedOrigin?.projectKey ?? workspaceSelection.projectKey;
  const hostedChatDraftKey = destinationFocus?.startsWith("training:") && hostedOrigin
    ? `hosted-project:${JSON.stringify([hostedOrigin.scope, destinationFocus, hostedOrigin.projectCreatedAt])}` : null;
  const currentResourceDraftPreviewStatus = !selectedProjectId && !selectedSessionId && !selectedAppId &&
    destinationProjectKey === resourceDraftPreview?.projectKey
    ? resourceDraftPreviewStatus : null;
  // A pending setup must never borrow or overwrite the ordinary Home draft.
  const previewDraftKey = currentResourceDraftPreviewStatus ? resourceDraftPreview?.draftKey ?? null : null;
  useLayoutEffect(() => {
    composerDraftStore.setSetupPreview(previewDraftKey);
    composerDraftStore.setHostedProjectDraft(hostedChatDraftKey);
  }, [composerDraftStore, hostedChatDraftKey, previewDraftKey]);
  usePersistedWorkspaceFocus({
    ready: startup.ready, owner: workspaceOwner, projectId: workspaceSelection.project?.id,
    canRestore: !selectedSessionId && !selectedAppId && !selectedProjectId && !currentResourceDraftPreviewStatus,
    restore: setSelectedProjectId, hasFocus: Boolean(workspaceSelection.focus),
    routeOverridesSelection: workspaceSelection.routeOverridesSelection, trainingProjects,
    destinationProjectKey: destinationFocus, destinationName, destinationOrigin: hostedOrigin,
    preferredHomeDestination, signedIn: account?.state === "signed_in",
  });
  preserveResourceProject.current = key => {
    if (workspaceSelection.projectKey === key) workspaceSelection.selectProject(key);
  };
  resourceProjectOrigin.current = hostedOrigin ?? (membershipProject
    ? membershipScope && (membershipProject.kind === "local" || membershipProject.project.teamId === membershipScope.teamId)
      ? { projectKey: membershipProject.id, projectCreatedAt: membershipProject.project.createdAt ?? null, scope: membershipScope }
      : null
    : undefined);
  const submitProjectChatPrompt = useCallback(async (...args: Parameters<typeof sendPromptFromMainComposer>) => {
    if (!selectedSessionId && selectedProjectAwaitingVerification.current) {
      showToast("Reconnect to verify this project, or choose Home to work locally.", "info");
      return false;
    }
    const [attachments, action, prompt, options] = args;
    const origin = resourceProjectOrigin.current;
    return sendPromptFromMainComposer(attachments, action, prompt, !selectedSessionId && origin
      ? { ...options, sessionMetadata: { ...options?.sessionMetadata, desktopProjectOrigin: origin } }
      : options);
  }, [selectedSessionId, sendPromptFromMainComposer, showToast]);
  const defaultChatProject = useDefaultChatProject();
  const openWorkspaceChatDraft = useCallback((projectKey: string | null) => {
    if (projectKey && projectKey !== workspaceSelection.projectKey) workspaceSelection.selectProject(projectKey);
    openHomeChat(chatWorkspaceProject(projectKey, visibleWorkspaceProjects, hostedFolders, chatProjectKey, defaultChatProject));
  }, [openHomeChat, workspaceSelection.projectKey, workspaceSelection.selectProject, visibleWorkspaceProjects, hostedFolders, chatProjectKey, defaultChatProject]);
  const startProjectChat = useCallback(async (projectKey: string | null) => {
    const isCurrent = () => workspaceOwnerRef.current === workspaceOwner;
    if (!await navigateDesktopRoute({ kind: "chat", sessionId: null }, "push", isCurrent) || !isCurrent()) return false;
    openWorkspaceChatDraft(projectKey);
    return true;
  }, [openWorkspaceChatDraft, workspaceOwner]);
  const newChatProjectKey = workspaceSelection.projectKey ?? workspaceSelection.pendingProjectKey ?? chatProjectKey ??
    visibleWorkspaceProjects.find(project => project.id === defaultChatProject)?.id ?? null;
  const selectSidebarModelContext = useCallback(async (modelId: string) => {
    if (!await startProjectChat(newChatProjectKey)) return;
    setModelContextRequest({ id: crypto.randomUUID(), target: { kind: "model", id: modelId, location: "local" } });
  }, [startProjectChat, newChatProjectKey]);
  const managedResourcesAvailable = bootstrap?.account.state === "signed_in";
  const learningCreationScope = JSON.stringify([
    workspaceOwner, destinationProjectKey, resourceProjectOrigin.current === undefined ? "home" : resourceProjectOrigin.current,
  ]);
  const [newLearningResource, setNewLearningResource] = useState<{
    scope: string;
    kind: Exclude<DesktopNewKind, "chat">;
    candidate?: ResourceSetupCandidate;
  } | null>(null);
  useLayoutEffect(() => {
    setNewLearningResource(current => current?.scope === learningCreationScope ? current : null);
  }, [learningCreationScope]);
  const desktopNewAction = useMemo(() => ({
    create(kind: DesktopNewKind, candidate?: ResourceSetupCandidate) {
      if (kind === "chat") {
        void startProjectChat(newChatProjectKey).then(opened => {
          if (opened) composerDraftStore.setForScope(hostedChatDraftKey ?? (newChatProjectKey ? `project:${newChatProjectKey}` : "new-chat"), () => "");
        });
      } else {
        setNewLearningResource({ scope: learningCreationScope, kind, candidate });
      }
    },
    managedAvailable: managedResourcesAvailable,
    destinationName,
    destinationId: hostedDestination?.id,
    chooseDestination: !workspaceSelection.projectKey && trainingProjects.catalog ? {
      choices: hostedProjects.filter(project => !project.archived).map(project => ({
        id: project.id, name: project.name, ownerScope: project.ownerScope,
      })),
      select(id: string) { setHomeDestinationPreference({ owner: workspaceOwner, id }); },
    } : undefined,
    renameResourceDraft,
  }), [composerDraftStore, hostedChatDraftKey, learningCreationScope, managedResourcesAvailable, newChatProjectKey, renameResourceDraft, startProjectChat,
    destinationName, hostedDestination?.id, workspaceSelection.projectKey, trainingProjects.catalog, hostedProjects, workspaceOwner]);
  const logProject = workspaceSelection.project;
  const logModelId = workspaceSelection.focus?.kind === "model" ? workspaceSelection.focus.route.modelId : null;
  const logModel = scopedModelProjects.find(item => item.id === logModelId);
  const logBenchmark = workspaceSelection.focus?.kind === "benchmark" ? workspaceSelection.focus.route : null;
  const logFocus = workspaceSelection.focus;
  const deviceLogConnection = !projectSelectionBlock && !workspaceSelection.projectKey &&
    (!logFocus || (logFocus.kind === "project" && logFocus.key === null)) ? connection : null;
  const navigateWorkspaceTool = async (route: ReturnType<typeof modelsLocation>) => {
    const owner = workspaceOwner;
    if (!await navigateDesktopRoute({ kind: "models", route }, "push", () => workspaceOwnerRef.current === owner)) return false;
    setView("labs");
    return true;
  };
  const scopedHistoryProject = workspaceSelection.projectKey ?? undefined;
  const scopedFolderKeys = new Set(hostedFolders.filter(folder => folder.projectKey === scopedHistoryProject).map(folder => folder.localProjectKey));
  const belongsToHistoryScope = (session: { id: string }) => scopedHistoryProject === undefined ||
    sidebarProjectIdBySessionId[session.id] === scopedHistoryProject ||
    scopedFolderKeys.has(sidebarProjectIdBySessionId[session.id] ?? "");
  const bookmarkChat = useCallback((file: SidebarFileBookmark) => sidebarSessions.find(session =>
    (scopedHistoryProject === undefined || sidebarProjectIdBySessionId[session.id] === scopedHistoryProject) &&
    (file.sourceSessionId ? session.id === file.sourceSessionId : session.workspaceId === file.workspaceId)
  ), [scopedHistoryProject, sidebarProjectIdBySessionId, sidebarSessions]);
  const bookmarkInScope = (file: SidebarFileBookmark) => scopedHistoryProject === undefined ||
    (file.workspaceKind === "local"
      ? projectSelectionKey("local", file.workspaceId) === scopedHistoryProject || scopedFolderKeys.has(projectSelectionKey("local", file.workspaceId))
      : Boolean(bookmarkChat(file)));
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
    return counts;
  }, [activeSessions, sidebarProjectIdBySessionId]);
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

  useEffect(() => {
    function notify(event: Event) {
      const receipt = (event as CustomEvent).detail;
      if (!receipt?.sent || receipt.teamId !== teamChatTeamId || receipt.actorId !== teamChat.currentUserId) return;
      showToast("Sent · " + receipt.destination, "success", {
        dedupeKey: "team-message:" + receipt.messageId,
        actionLabel: "Open in Team Chat",
        onAction: async () => { await openTeamChatFromHeader(); await teamChat.selectThread(receipt.threadId); },
      });
    }
    window.addEventListener("openpond:team-message-sent", notify);
    return () => window.removeEventListener("openpond:team-message-sent", notify);
  }, [teamChatTeamId, teamChat.currentUserId, teamChat.selectThread, openTeamChatFromHeader, showToast]);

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
    },
    [beginNewChat]
  );
  useEffect(() => {
    const open = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: unknown }>).detail?.prompt;
      if (typeof prompt !== "string" || !prompt || prompt.length > 250000) return;
      beginNewChat(null);
      setDraftExperience("work");
      composerDraftStore.set(prompt);
      setView("chat");
    };
    window.addEventListener("openpond:diagnostic-draft", open);
    return () => window.removeEventListener("openpond:diagnostic-draft", open);
  }, [beginNewChat, composerDraftStore, setDraftExperience, setView]);
  const startRefinerAuthoring = useCallback((objective: string) => {
    beginNewChat(null);
    setDraftExperience("work");
    composerDraftStore.set(`$openpond-refiner-authoring ${objective}`);
    setView("chat");
  }, [beginNewChat, composerDraftStore, setDraftExperience, setView]);
  const openSkillPackageFromSettings = useCallback(
    (skill: SkillPackageSourceSelection) => {
      setPendingExtensionSkillSidebar(skill);
      setPendingNativeSkillSidebar(null);
      beginNewChat(null);
    },
    [beginNewChat]
  );
  useEffect(() => {
    if (
      (!pendingNativeSkillSidebar && !pendingExtensionSkillSidebar) ||
      desktopRoute?.kind !== "chat" ||
      desktopRoute.sessionId !== null ||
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
    desktopRoute,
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
    async (file: SidebarFileBookmark) => {
      let destinationConversationId: string;
      if (file.workspaceKind === "local") {
        if (desktopRoute && !await navigateDesktopRoute(desktopRoute, "replace",
          () => workspaceOwnerRef.current === workspaceOwner, true)) return;
        destinationConversationId = browserConversationId;
        const source = localProjectRows.find(item => item.kind === "local" && item.project.id === file.workspaceId);
        if (!projectFolderFromWorkspaceId(file.workspaceId) && source?.kind === "local") {
          file = { ...file, workspaceId: projectFolderWorkspaceId(source.project.id, source.project.workspacePath) };
        }
      } else {
        const sourceSession = bookmarkChat(file);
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
        browseOnly: file.workspaceKind === "local",
      });
      if (!file.available) showToast(`File unavailable: ${file.path}`, "error");
    },
    [
      browserConversationId,
      desktopRoute,
      localProjectRows,
      openSessionInChat,
      setDiffPanelOpen,
      setRightPanelMode,
      showToast,
      bookmarkChat,
      workspaceOwner,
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
  useEffect(observeLongTasks, []);
  useEffect(() => recordNavigation(desktopRoute?.kind ?? "home", view), [desktopRoute, view]);
  const productArea = desktopRoute?.kind === "models" && desktopRoute.route.area === "console" ? "console" : productAreaForAppView(view, activeExperience);
  // Apply an accepted navigation once. A local pane changing the view is
  // not another navigation and must not replay the last URL selection.
  useEffect(() => {
    if (!desktopRoute) return;
    if (desktopRoute.kind === "models" || desktopRoute.kind === "models_unavailable") {
      setView("labs");
      return;
    }
    if (desktopRoute.kind === "settings") {
      setSettingsSection(desktopRoute.section);
      setView("settings");
      return;
    }
    if (desktopRoute.kind === "view") {
      if (desktopRoute.view === "apps" || desktopRoute.view === "projects") return;
      setView(desktopRoute.view);
      return;
    }
    if (desktopRoute.sessionId !== null) {
      setPonderMode(null);
      setSelectedAppId(null);
      setSelectedProjectId(null);
    }
    setSelectedSessionId(desktopRoute.sessionId);
    setView("chat");
  }, [
    desktopRoute,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
    setSettingsSection,
    setView,
  ]);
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
  const lastWorkspaceRoute = useRef<typeof desktopRoute>(null);
  if (desktopRoute && desktopRoute.kind !== "settings" &&
      (desktopRoute.kind !== "view" || !["apps", "projects"].includes(desktopRoute.view))) {
    lastWorkspaceRoute.current = desktopRoute;
  }
  const layoutScope = !workspaceSelection.restoringFocus && bootstrap
    ? workspaceLayoutScope(bootstrap, destinationFocus) : "";
  const sidebarActivity = useMemo(() => sidebarActivityBySession(runtimeIndexes.eventsBySessionId), [runtimeIndexes.eventsBySessionId]);
  const runningChats = useRunningChats(sidebarSessions, childSessionRowsByParentId, runtimeIndexes, locallyActiveCodexHistorySessionIds);
  const openPickerHome = async () => {
    const sequence = ++pickerSelection.current;
    if (!await navigateDesktopRoute({ kind: "chat", sessionId: null }, "push",
      () => workspaceOwnerRef.current === workspaceOwner && pickerSelection.current === sequence,
      Boolean(workspaceSelection.projectKey))) return;
    workspaceSelection.selectProject(null);
    setResetHome(true);
    openHomeChat();
  };
  const selectWorkspaceProject = (id: string) => {
    workspaceSelection.selectProject(id);
    if (id.startsWith("training:")) return;
    if (!visibleWorkspaceProjects.some(project => project.id === id)) return;
    if (chatProjectKey !== id) {
      setModelContextRequest(null);
      // Never repoint an existing conversation at another working directory.
      setSelectedSessionId(null);
      setSelectedAppId(null);
      setSelectedProjectId(id);
      setPonderMode(null);
    }
  };
  const selectPickerProject = async (id: string, onSelected?: () => void) => {
    const sequence = ++pickerSelection.current;
    const isCurrent = () => workspaceOwnerRef.current === workspaceOwner && pickerSelection.current === sequence;
    const changing = id !== workspaceSelection.projectKey;
    const select = () => {
      if (!isCurrent()) return;
      if (selectedSessionId) workspaceSelection.selectProject(id);
      else selectWorkspaceProject(id);
      onSelected?.();
    };
    if (!changing) { select(); return; }
    if (desktopRoute?.kind === "models" && desktopRoute.route.projectId !== undefined) {
      const base = workspaceTool(toolForModelRoute(desktopRoute.route)).route;
      if (base?.kind === "models") {
        if (await navigateDesktopRoute(base, "replace", isCurrent, true)) select();
        return;
      }
    }
    await requestDesktopViewChange(select, true);
  };
  const projectsDialog = useProjectsDialog({ owner: workspaceOwner, route: desktopRoute,
    training: trainingProjects, selectProject: selectPickerProject, showToast });
  const openProjectManager = projectsDialog.open;
  const startManagedProjectChat = (id: string) => void selectPickerProject(id, () => {
    void startProjectChat(id).then(opened => { if (opened) projectsDialog.close(); });
  });
  if (!startup.ready) {
    return null;
  }

  const settingsProps = {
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
    onOpenSkillPackage: openSkillPackageFromSettings,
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
      const destination = lastWorkspaceRoute.current ?? settingsReturnRoute(desktopRoute);
      void navigateDesktopRoute(destination);
    },
  } satisfies ComponentProps<typeof AppSettingsController>["settings"];

  const desktopShell = isDesktopShell();
  const platform = connection?.platform ?? navigator.platform;
  const isMac = desktopShell && isMacPlatform(platform);
  const selectedScope = workspaceSelection.focus;
  const fileProject = workspaceSelection.project;
  const viewTerminalScope: TerminalScope = activeTerminalScope;
  const terminalCwd = visibleWorkspaceState?.initialized
    ? visibleWorkspaceState.repoPath
    : selectedSessionId ? selectedSession?.cwd ?? null : selectedProject?.workspacePath ?? null;
  const appShellStyle = {
    "--diff-panel-width": `${diffPanelWidth}px`,
  } as CSSProperties;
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
    diffPanelResizing ? "diff-panel-resizing" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const selectedChatHistoryCanPage =
    Boolean(selectedSessionId) &&
    Boolean(connection) &&
    (isCodexHistorySessionId(selectedSessionId)
      ? true
      : Boolean(selectedChatHistoryLoadState?.hasMore ?? bootstrap?.eventWindow?.hasMoreBefore) &&
        Boolean(selectedChatHistoryCursor));
  const selectedChatHistoryHasMore =
    selectedChatHistoryCanPage &&
    (selectedChatHistoryLoadState?.hasMore ?? true);
  const selectedChatHistoryLoading = Boolean(
    selectedChatHistoryLoadState?.loading
  );


  return (
    <AppToastProvider showToast={showToast}>
      <ProjectMembershipProvider connection={connection} scope={membershipScope}
        workspaceName={organizations.find(item => item.teamId === membershipScope?.teamId && item.status === "active")?.displayName ?? null}
        projectKey={workspaceSelection.projectKey} trainingFolders={hostedFolders}
        pendingHostedProjectKey={trainingProjects.loading ? workspaceSelection.pendingHostedKey : null}
        selectionBlock={projectSelectionBlock}
        unavailableFolders={trainingProjects.unavailableFolders} recheckFolders={() => void trainingProjects.refresh()}
        localProjects={visibleWorkspaceProjects.flatMap(item => item.kind === "local" ? [item.project] : [])}
        collectionVisible={false} scopedModelProjects={scopedModelProjects}>
      <DesktopNewContext.Provider value={desktopNewAction}>
      <HostedModelServingStatusProvider connection={connection} scope={hostedModels}
        actorId={bootstrap?.account.profile?.id ?? null} accountHandle={bootstrap?.account.activeProfile?.handle ?? null}>
      <ProjectLearningEvidenceProvider connection={connection} sessions={sidebarSessions}
        accountKey={`${account?.apiBaseUrl ?? ""}:${account?.activeProfile?.handle ?? ""}`}
        teamId={resourceWorkspaceId} actorId={account?.profile?.id ?? null} apiOrigin={hostedModels?.apiOrigin ?? null}>
      <ReportWorkspaceInspection.Provider value={workspaceSelection.reportInspection}>
      <TeamPdfContext.Provider value={{
        connection, teamId: teamChatTeamId, teamName: teamChatOrganization?.displayName ?? null,
        actorId: teamChat.currentUserId, members: teamChat.members,
        sender: account?.profile?.name || account?.profile?.handle || "You",
        openThread: id => { void openTeamChatFromHeader().then(() => teamChat.selectThread(id)); },
      }}>
      <AppShellController
        className={appShellClassName}
        style={appShellStyle}
        layoutScope={layoutScope}
        resetHome={resetHome && !destinationFocus && !workspaceSelection.restoringFocus ? () => setResetHome(false) : undefined}
        trail={{
          workspace: projectsTeamName,
          project: workspaceSelection.hostedProject?.name ?? workspaceSelection.project?.project.name,
          focus: workspaceSelection.focusLabel,
        }}
        workspaceHidden={view === "settings"}
        deviceLogConnection={deviceLogConnection}
        logScope={connection && hostedModels?.actorId && !projectSelectionBlock ? {
          connection, teamId: hostedModels.teamId, actorId: hostedModels.actorId,
          accountKey: workspaceOwner, projectId: workspaceSelection.hostedProject?.id ?? null,
          modelIds: logModelId ? { local: logModel?.id ?? null, hosted: logModel?.hostedProjectId ?? null } : undefined,
          benchmark: logBenchmark?.resourceId ? { id: logBenchmark.resourceId, location: logBenchmark.executionLocation ?? "hosted" } : undefined,
          label: workspaceSelection.focusLabel ?? workspaceSelection.hostedProject?.name ?? logProject?.project.name ?? projectOrganization?.displayName ?? "Workspace logs",
        } : null}
        settings={settingsProps}
        researchRequest={researchRequest}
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
          modelProjects: scopedModelProjects,
          modelTrainingActivityByProjectId: trainingNavigation.data?.activityByProjectId ?? {},
          resourceWorkspaceId: hostedModels?.teamId ?? null,
          isWorkspaceToolFixed: workspaceSelection.hasFixed,
          workspaceToolRoute: workspaceSelection.routeFor,
          relatedWorkspaceTools: workspaceSelection.relatedLinks,
          onSelectModelContext: selectSidebarModelContext,
          modelContextRequest,
          view,
          selectedProjectId,
          selectedSessionId,
          teamChatEnabled: teamChatTeamId !== null,
          organizations,
          selectedTeamId: appDefaults.defaultTeamId ?? null,
          teamChatOrganization,
          currentUserId: teamChat.currentUserId,
          teamMembers: teamChat.members,
          onOpenTeamChat: openTeamChatFromHeader,
          account,
          connection,
          profile: bootstrap?.profile,
          sectionMenuOpen,
          dragItem,
          taskDragSessionId,
          taskPreviewSessionIds,
          allSessions: sidebarSessions.filter(belongsToHistoryScope),
          activeSessions: activeSessions.filter(belongsToHistoryScope),
          archivedSessions: archivedSessions.filter(belongsToHistoryScope),
          pinnedRows: pinnedRows.filter(row => row.type === "project"
            ? scopedHistoryProject === undefined || row.item.id === scopedHistoryProject
            : row.type === "session" ? belongsToHistoryScope(row.session) : bookmarkInScope(row.file)),
          projectRows,
          localProjectRows,
          cloudProjectRows,
          childSessionRowsByParentId,
          sidebarProjectIdBySessionId,
          terminalSummaries,
          runningSessionIds,
          goalRuntimeBySessionId: sidebarGoalRuntimeBySessionId,
          subagentRuntimeBySessionId: sidebarSubagentRuntimeBySessionId,
          chatRowsVisibleCount,
          requestComposerFocus: requestMainComposerFocus,
          setView,
          setSelectedAppId,
          setSelectedProjectId,
          setSelectedSessionId,
          setSectionMenuOpen,
          onSelectTeam: selectSidebarTeam,
          onLogOut: logOutOpenPondAccount,
          setChatRowsVisibleCount,
          openHomeChat: () => openWorkspaceChatDraft(newChatProjectKey),
          beginProjectChat,
          onAddProject: openExistingProjectPathDialog,
          onViewProjects: () => void openProjectManager(null),
          dockSessionRight: openRightChatPanel,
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
          accountScope: workspaceOwner,
          projectActions: { addFolder: openExistingProjectPathDialog, createCloud: trainingProjects.available ? openHostedProjectDialog : undefined,
            manage: () => void openProjectManager(null) },
          scopeActions: [
            { id: "follow-chat", label: "Follow chat project", active: !workspaceSelection.focus, action: workspaceSelection.followChat },
            ...(workspaceSelection.project ? [{
              id: "project-chat", label: `New chat in ${workspaceSelection.project.project.name}`,
              action: () => void startProjectChat(workspaceSelection.projectKey),
            }] : []),
            ...(workspaceSelection.focusable ? [{
              id: "focus-resource", label: `Focus this ${workspaceSelection.focusable}`, action: workspaceSelection.focusCurrent,
            }] : []),
            ...(selectedScope && selectedScope.kind !== "project" ? [{
              id: "open-focused-resource", label: `Open focused ${selectedScope.kind}`,
              action: () => void navigateWorkspaceTool(selectedScope.route),
            }] : []),
            ...(workspaceSelection.inspection ? [{
              id: "clear-inspection", label: "Clear inspection", action: workspaceSelection.clearInspection,
            }] : []),
            ...(workspaceSelection.currentRoute && workspaceSelection.hasRecord ? [
              ...(!workspaceSelection.hasFixed(workspaceSelection.currentRoute.page) || workspaceSelection.fixedCurrent ? [{
                id: "fix-resource", label: workspaceSelection.fixedCurrent ? "Unfix view" : "Fix view", action: workspaceSelection.toggleFixed,
              }] : []),
              { id: "browse-resource", label: "Browse all in this tool", action: () => {
                const page = workspaceSelection.currentRoute?.page;
                if (page) void navigateWorkspaceTool(workspaceSelection.routeFor(page, true));
              } },
            ] : []),
            ...workspaceSelection.relatedLinks.map((link, index) => ({
              id: `related-${index}`, label: link.label, action: () => void navigateWorkspaceTool(link.route),
            })),
          ],
          scopeControls: <DesktopWorkspaceScope
            key={workspaceOwner}
            activeProject={workspaceSelection.project}
            activeHostedProject={workspaceSelection.hostedProject}
            restoring={workspaceSelection.restoringFocus}
            pendingProject={workspaceSelection.pendingProjectKey ? { key: workspaceSelection.pendingProjectKey,
              name: offlineDestination?.name } : undefined}
            projects={visibleWorkspaceProjects}
            hostedProjects={hostedProjects}
            hostedFolders={hostedFolders}
            accountBaseUrl={bootstrap?.account.baseUrl ?? null}
            onOpen={openExistingProjectPathDialog}
            onHome={() => void openPickerHome()}
            onProject={id => void selectPickerProject(id)}
            onManage={() => void openProjectManager(null)}
            onProjectDetails={id => void openProjectManager(id)}
            onCreate={trainingProjects.available ? openHostedProjectDialog : undefined}
          />,
          backAction: labDetailNavigation.backAction,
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
          onToggleDiffPanel: toggleChatAwareSidebar,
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
          platform,
          showWorkspaceControls:
            view !== "team" &&
            view !== "community" &&
            view !== "labs" &&
            view !== "scheduled" &&
            view !== "outputs" &&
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
          sessionProjectIds: sidebarProjectIdBySessionId,
          resourceDraftPreviewStatus: currentResourceDraftPreviewStatus,
          modelContextRequest,
          ponderNavigationVersion,
          ponderMode,
          onPonderModeChange: setPonderMode,
          experience: activeExperience,
          view,
          teamChat: {
            threads: teamChat.threads,
            selectedThreadId: teamChat.selectedThreadId,
            onSelectThread: teamChat.selectThread,
            onOpenDm: teamChat.openDm,
            onViewed: teamChat.markViewed,
            drafts: teamChat.drafts,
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
          projectTarget: composerProjectKey ? { ...projectTarget, projectScopeKey: composerProjectKey } : projectTarget,
          actionCatalog: selectedActionCatalog,
          workspaceTarget,
          connection,
          fileProject,
          onOpenProjectResources: id => void openProjectManager(id),
          projectResourceCatalog: {
            teamId: resourceWorkspaceId, actorId: account?.profile?.id ?? null,
            accountKey: `${account?.apiBaseUrl ?? ""}:${account?.activeProfile?.handle ?? ""}`, models: scopedModelProjects,
          },
          onChangeProjectFolder: async (project, path, action) => {
            if (!connection || project.kind !== "local") throw new Error("Choose a connected local project.");
            const updated = await api.changeLocalProjectFolder(connection, project.project.id, path, action);
            if (workspaceOwnerRef.current !== workspaceOwner) return;
            setBootstrap(current => current && ({
              ...current,
              localProjects: current.localProjects.map(item => item.id === updated.id
                ? { ...item, sourceFolders: updated.sourceFolders, updatedAt: updated.updatedAt } : item),
            }));
            void trainingProjects.refresh();
            return updated;
          },
          fileProjectAction: fileProject?.kind === "local" ? {
            name: fileProject.project.name,
            open: () => void startProjectChat(fileProject.id),
          } : undefined,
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
          runningChats,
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
          projectsTeamName,
          projectCloudDestination,
          trainingProjects,
          onNewHostedProject: openHostedProjectDialog,
          onNewHostedProjectChat: id => startManagedProjectChat(`training:${id}`),
          projectDetailId: projectsDialog.projectId,
          projectsDialogOpen: projectsDialog.shown,
          onCloseProjectsDialog: projectsDialog.close,
          projectBrowseRequest: projectsDialog.browseRequest,
          onBrowseProjectFolder: projectsDialog.browseInProject,
          onFinishProjectBrowse: projectsDialog.finishBrowse,
          onProjectDetail: id => void openProjectManager(id),
          projectsScopeKey: JSON.stringify([accountScopeKey, projectsTeamId]),
          projectTaskCounts,
          onNewCloudProject: openCloudProjectDialog,
          onNewLocalProject: openExistingProjectPathDialog,
          onNewProjectTask: (project) => startManagedProjectChat(project.id),
          onToggleProjectPinned: toggleProjectPinned,
          onUploadLocalProject: moveProjectToCloud,
          chatHistoryHasMore: selectedChatHistoryHasMore,
          chatHistoryLoading: selectedChatHistoryLoading,
          onDiffPanelResizeStart: startDiffPanelResize,
          onToggleDiffPanelExpanded: () =>
            setDiffPanelExpanded((expanded) => !expanded),
          onShowDiffPanel: () => showRightPanelDiffTab("summary"),
          onShowFilePreview: showFilePreview,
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
          onAddRightChat: () => openRightChatPanel(null, { preserveView: true, draftProjectKey: workspaceSelection.project?.id ?? null }),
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
            submitRightChatPrompt(panelId, attachments, action, command, options, openChatTrainingSetup, visibleWorkspaceProjects),
          onStopRightChat: (sessionId) => stopTurn(sessionId),
          onCloseTerminal: () => setTerminalOpen(false),
          onLoadMoreChatHistory: loadMoreSelectedChatHistory,
          canSyncWorkspace: canSyncActiveWorkspace,
          startMessage,
          onPayload: applyBootstrapPayload,
          onError: setError,
          setView,
          onOpenProfileSettings: openProfileSettings,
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
          sendPrompt: submitProjectChatPrompt,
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
          activeSessions: activeSessions.filter(belongsToHistoryScope),
          branchDialogName,
          branchDialogOpen,
          commitDialogOpen,
          commitDraft,
          commitIncludeUnstaged,
          commitMessage,
          commitNextStep,
          canPublishOpenPondProject,
          connection,
          openProject: openProjectManager,
          newProjectBusy,
          newProjectDialogOpen,
          newProjectDirectory: appDefaults.defaultNewProjectDirectory,
          projectCloudDestination,
          newProjectMode,
          newProjectName,
          newProjectPath,
          projectRows: visibleWorkspaceProjects,
          query,
          searchOpen,
          visibleWorkspaceDiff,
          visibleWorkspaceState,
          workspaceBusy,
          openSession: (id: string) => { void openSessionInChat(id); },
          beginNewChat: () => openWorkspaceChatDraft(newChatProjectKey),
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
          submitNewProjectDialog: async collection => {
            const keepScope = newProjectMode === "existing-local" &&
              (Boolean(selectedSessionId || workspaceSelection.projectKey) || projectsDialog.shown);
            const opened = await submitNewProjectDialog(collection, !keepScope);
            if (opened && workspaceOwnerRef.current === workspaceOwner) {
              void trainingProjects.refresh();
              if (!keepScope) setOpenedProjectOwner(workspaceOwner);
            }
            return opened;
          },
        }}
        toast={{
          ...toastPresentation,
        }}
      />
      <Suspense fallback={null}>
      {newHostedProjectOwner === workspaceOwner && trainingProjects.available ? <DesktopHostedProjectDialog
        key={newHostedProjectOwner} training={trainingProjects} onClose={() => setNewHostedProjectOwner(null)}
        onSaved={project => { setNewHostedProjectOwner(null); void openProjectManager(`training:${project.id}`); }} /> : null}
      {newLearningResource?.scope === learningCreationScope ? <NewLearningResourceDialog key={newLearningResource.kind}
        kind={newLearningResource.kind} candidate={newLearningResource.candidate?.label}
        onClose={() => setNewLearningResource(null)}
        onContinue={async (fields) => {
          const opened = await createDesktopResource(newLearningResource.kind, newLearningResource.candidate, undefined, undefined, fields);
          if (opened) window.requestAnimationFrame(requestMainComposerFocus);
          return opened;
        }} /> : null}
      </Suspense>
      </TeamPdfContext.Provider>
      </ReportWorkspaceInspection.Provider>
      </ProjectLearningEvidenceProvider>
      </HostedModelServingStatusProvider>
      </DesktopNewContext.Provider>
      </ProjectMembershipProvider>
    </AppToastProvider>
  );
}
