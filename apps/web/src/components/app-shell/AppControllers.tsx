import { chatSetupUrl } from "./CollaborationHome";
import { ResultsEvidenceFollow } from "../labs/workspace/results-evidence-follow";
import { EditorStatusSlot } from "../workspace-diff/editor-status";
import { ActivityStatusSlot } from "../schedules/ActivityMonitor";
import { WorkspaceStatusBar, type WorkspaceTrail } from "../navigation/WorkspaceStatusBar";
import { WorkspaceTrainingControl } from "../navigation/WorkspaceTrainingControl";
import { WorkspaceCreditsProvider } from "../navigation/WorkspaceCreditsControl";
import { TrainingCardWorkspace } from "../../hooks/useChatTrainingCards";
import { requestThreadNotificationReveal } from "../../hooks/useThreadNotificationReveal";
import { trainingCardAnchor } from "../chat/ChatTrainingCard";
import { PythonWorkspace } from "../terminal/PythonWorkspace";
import type { WorkspaceLogScope } from "../labs/workspace/logs/WorkspaceLogCatalog";
import { LogSources, WorkspaceLogs, type LogWorkspaceSession } from "../labs/workspace/logs/WorkspaceLogs";
import { chatResumeReference, modelResumeReference, restoreModelRoute } from "../workspace/dock/dock-resume";
import { AppTerminalPanel } from "./MainPaneLazyViews";
import type { ConnectionsSection } from "./WorkspaceConnections";
import { DesktopWorkspaceMenus, DesktopWorkspacePeople } from "../navigation/DesktopWorkspaceMenus";
import { WorkspaceCommandsContext, workspaceCommands, type LiveTool } from "../workspace/ui/workspace-commands";
import { WorkspaceDockBody, WorkspaceDockGrid, useWorkspaceDockController } from "../workspace/dock/WorkspaceDock";
import { useWorkspaceToolLaunch } from "../workspace/dock/useWorkspaceToolLaunch";
import { WorkspaceDockProvider } from "../workspace/dock/workspace-dock-context";
import { toolForModelRoute, toolForRoute, workspaceTool, workspaceToolIds, workspaceTools, type WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { clearDesktopRouteForLayout, navigateDesktopRoute, useDesktopRoute, type DesktopRoute, type ModelsRoute } from "../labs/lab-primary-tab-state";
import { isNativeTrainingResource } from "../labs/models-route";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { Sidebar } from "../sidebar/Sidebar";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { DesktopNavigationRail } from "../navigation/DesktopNavigationRail";
import { RenderCommitBoundary } from "../../lib/render-commit-metrics";
import { AppLazyPanels, AppSettingsRoute } from "./AppLazyPanels";
import { AppToastHost } from "../../app/AppToastContext";
import { AppToast as AppToastView } from "./AppToast";
import { AppTopBar } from "../navigation/AppTopBar";
import { MainPane } from "./MainPane";
import type { MainPaneProps } from "./main-pane-types";
import { useChatTabs } from "./useChatTabs";
import { ProjectConfirmDialog } from "./ProjectConfirmDialog";

const CloudSetupDialog = lazy(() => import("../workspace/CloudSetupDialog").then(module => ({ default: module.CloudSetupDialog })));
const WorkspaceConnections = lazy(() => import("./WorkspaceConnections").then(module => ({ default: module.WorkspaceConnections })));

export type AppShellControllerProps = {
  className: string;
  style: CSSProperties;
  sidebar: import("../sidebar/Sidebar.types").SidebarProps;
  topBar: ComponentProps<typeof AppTopBar>;
  mainPane: Omit<MainPaneProps, "onOpenProviderSettings" | "teamChat"> & {
    teamChat: Omit<MainPaneProps["teamChat"], "onOpenProviderSettings">;
  };
  layoutScope: string;
  resetHome?: () => void;
  trail: WorkspaceTrail;
  workspaceHidden?: boolean;
  deviceLogConnection: MainPaneProps["connection"];
  logScope: WorkspaceLogScope | null;
  settings: ComponentProps<typeof AppSettingsRoute>;
  researchRequest: { id: number; tool: "models" | "benchmarks"; newDraft: boolean } | null;
  cloudSetup: ComponentProps<typeof CloudSetupDialog>;
  projectConfirm: ComponentProps<typeof ProjectConfirmDialog>;
  lazyPanels: ComponentProps<typeof AppLazyPanels>;
  toast: ComponentProps<typeof AppToastView>;
};

export function AppShellController({
  className,
  style,
  sidebar,
  topBar,
  mainPane,
  layoutScope,
  resetHome,
  trail,
  workspaceHidden,
  deviceLogConnection,
  logScope,
  settings,
  researchRequest,
  cloudSetup,
  projectConfirm,
  lazyPanels,
  toast,
}: AppShellControllerProps) {
  const logSession = useMemo<LogWorkspaceSession>(() => ({ pin: null, link: null, preferences: new Map(), agentTails: new Map() }), [topBar.accountScope]);
  return <DesktopShell
      resetHome={resetHome} key={layoutScope || "loading"} className={className} style={style} sidebar={sidebar} topBar={topBar}
      mainPane={mainPane} trail={trail} layoutScope={layoutScope} workspaceHidden={workspaceHidden} deviceLogConnection={deviceLogConnection} logScope={logScope} logSession={logSession} settings={settings} researchRequest={researchRequest} cloudSetup={cloudSetup}
      projectConfirm={projectConfirm} lazyPanels={lazyPanels} toast={toast} />;
}

function DesktopShell({
  className, style, sidebar, topBar, mainPane, layoutScope, resetHome, trail, workspaceHidden, deviceLogConnection, logScope, logSession, settings, researchRequest, cloudSetup, projectConfirm, lazyPanels, toast,
}: AppShellControllerProps & { logSession: LogWorkspaceSession }) {
  const route = useDesktopRoute();
  // Selecting another dock tab can leave /team/tasks in the address bar.
  // A new task selection must reveal Team even when the URL is unchanged.
  const tasks = useTeamTasks();
  const taskPage = route?.kind === "view" && route.view === "team" && route.section === "tasks" ? tasks?.page : undefined;
  const destination = toolForRoute(route);
  const selected = destination;
  const [modelRoutes, rememberRoutes] = useState<Partial<Record<WorkspaceToolId, ModelsRoute>>>({});
  const owner = useRef(topBar.accountScope);
  owner.current = topBar.accountScope;
  useLayoutEffect(() => () => { owner.current = undefined; }, []);
  const isCurrentOwner = () => owner.current !== undefined && owner.current === topBar.accountScope;
  const [activityStatus, setActivityStatus] = useState<HTMLSpanElement | null>(null);
  const [editorStatus, setEditorStatus] = useState<HTMLSpanElement | null>(null);
  const sideRequest = mainPane.rightPanelTabRequest;
  const explicitDetails = mainPane.rightPanelMode === "training" || mainPane.rightPanelMode === "goal" ||
    Boolean(mainPane.nativeSkillSidebar || mainPane.extensionSkillSidebar) ||
    mainPane.rightPanelMode === "changes" && (Boolean(sideRequest) || mainPane.view === "labs");
  const sideTool: WorkspaceToolId | null = !mainPane.diffPanelOpen ? null
    : mainPane.rightPanelMode === "browser" ? "browser"
    : mainPane.rightPanelMode === "chat" ? "beside"
    : mainPane.rightPanelMode === "changes" && sideRequest?.overview === "agents" ? "agents"
    : mainPane.rightPanelMode === "changes" && sideRequest?.tab === "file" ? "editor"
    : mainPane.rightPanelMode === "changes" && sideRequest?.tab === "files" ? "editor"
    : explicitDetails ? "details" : null;
  const openHiddenTool = useWorkspaceToolLaunch(sidebar, isCurrentOwner);
  async function startChat() {
    if (!await commands.open({ kind: "route", route: { kind: "chat", sessionId: null } })) return false;
    sidebar.openHomeChat();
    return true;
  }
  const dock = useWorkspaceDockController({
    scope: layoutScope,
    conversations: true,
    onOpenHiddenTool: openHiddenTool,
    onNewChat: startChat,
    onArrangementApplied(open) {
      if (sideTool && !open.has(sideTool)) topBar.onToggleDiffPanel();
      if (selected && !open.has(selected)) {
        clearDesktopRouteForLayout();
        sidebar.setView("chat");
      }
    },
    onToolActivation(id, shown) {
      if (!isCurrentOwner()) return;
      if (id === "terminal") {
        if (shown !== mainPane.terminalOpen) mainPane.onToggleTerminal();
        return;
      }
      if (!shown) {
        if (id === sideTool) topBar.onToggleDiffPanel();
        if (id === selected) {
          clearDesktopRouteForLayout();
          sidebar.setView("chat");
        }
        return;
      }
      if (id === "browser") mainPane.onShowBrowserPanel();
      else if (id === "chat") {
        if (mainPane.view !== "chat") void commands.open({ kind: "route", route: { kind: "chat", sessionId: mainPane.selectedSessionId } });
      } else if (id === "team" && route?.kind !== "view") {
        sidebar.onOpenTeamChat();
      } else {
        const toolRoute = workspaceTool(id).route;
        if (toolRoute && workspaceTool(id).launcher) void commands.open({ kind: "route", route: toolRoute });
        else if (toolRoute?.kind === "models") {
          if (!modelRoutes[id]) {
            const scoped = sidebar.workspaceToolRoute?.(toolRoute.route.page);
            void commands.openResource(id === "results" || id === "architecture"
              ? { ...toolRoute.route, projectId: scoped?.projectId }
              : scoped ?? toolRoute.route);
          }
        } else if (toolRoute?.kind === "view" && mainPane.view !== toolRoute.view) {
          void commands.open({ kind: "route", route: toolRoute });
        }
      }
    },
  });

  const resultsOpen = dock.isOpen("results");
  useLayoutEffect(() => {
    if (!dock.ready || !resultsOpen) return;
    // A saved layout can open Results directly. Keep its route for the next rail activation.
    rememberRoutes(current => current.results ? current : { ...current, results: workspaceTools.results.route.route });
  }, [dock.ready, resultsOpen]);

  const [followedRoutes, setFollowedRoutes] = useState<Partial<Record<WorkspaceToolId, ModelsRoute>>>({});
  const evidenceOwner = useRef({ dock, workspaceHidden, isFixed: sidebar.isWorkspaceToolFixed, selected });
  evidenceOwner.current = { dock, workspaceHidden, isFixed: sidebar.isWorkspaceToolFixed, selected };
  const followEvidence = useCallback((routes: readonly ModelsRoute[]) => {
    const owner = evidenceOwner.current;
    const next: Partial<Record<WorkspaceToolId, ModelsRoute>> = {};
    for (const candidate of routes) {
      const tool = toolForModelRoute(candidate);
      if (!owner.workspaceHidden && owner.dock.isVisible(tool) && owner.selected !== tool &&
          !owner.isFixed?.(candidate.page) && !(tool === "models" && owner.isFixed?.("models"))) {
        next[tool] = candidate;
      }
    }
    setFollowedRoutes(previous => Object.keys(previous).length || Object.keys(next).length ? next : previous);
  }, []);
  const followingModelRoutes = { ...modelRoutes };
  for (const tool of ["datasets", "graders", "models"] as const) {
    const candidate = followedRoutes[tool];
    if (candidate && dock.isVisible(tool) && selected !== tool && !sidebar.isWorkspaceToolFixed?.(candidate.page) &&
        !(tool === "models" && sidebar.isWorkspaceToolFixed?.("models"))) followingModelRoutes[tool] = candidate;
  }

  const [connectionsRoute, setConnectionsRoute] = useState<{ route: DesktopRoute | null } | null>(null);
  const canOpenConnections = dock.ready && Boolean(settings.connection && settings.payload);
  const connectionsOpen = canOpenConnections && connectionsRoute?.route === route;
  const connectionsSection = dock.resume["connections.section"] === "providers" ? "providers" : "apps";
  const isAppsRoute = route?.kind === "view" && route.view === "apps";
  function selectConnectionsSection(section: ConnectionsSection) {
    dock.setResume("connections", { section });
  }
  function openConnections(section?: ConnectionsSection) {
    if (!canOpenConnections) return;
    if (section) selectConnectionsSection(section);
    setConnectionsRoute({ route });
  }
  function closeConnections() {
    setConnectionsRoute(null);
    if (isAppsRoute) {
      clearDesktopRouteForLayout();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-connections-trigger]")?.focus();
      });
    }
  }
  useEffect(() => {
    if (isAppsRoute && canOpenConnections) openConnections("apps");
    else setConnectionsRoute(null);
  }, [route, canOpenConnections]);
  const openProviders = () => openConnections("providers");

  const previousResume = useRef(dock.resume);
  useEffect(() => {
    if (!dock.ready || previousResume.current === dock.resume) return;
    previousResume.current = dock.resume;
    const refs = dock.resume;
    rememberRoutes(current => {
      let next = current;
      for (const id of workspaceToolIds) {
        if (id === selected && route?.kind === "models") continue;
        const restored = restoreModelRoute(id, refs);
        if (restored) next = { ...next, [id]: restored };
      }
      return next;
    });
  }, [dock.ready, dock.resume]);
  // Explicit Home clears resource inspections even when the same dock stays mounted.
  useEffect(() => {
    if (!resetHome || !dock.ready) return;
    for (const id of ["models", "benchmarks"] as const) dock.setResume(id, {});
    rememberRoutes(current => ({ ...current, models: undefined, benchmarks: undefined }));
    resetHome();
  }, [resetHome, dock.ready]);
  const attemptedChatResume = useRef(false);
  useEffect(() => {
    if (!dock.ready || !dock.isOpen("chat") || attemptedChatResume.current || route || sidebar.selectedSessionId) return;
    const id = dock.resume["chat.session"];
    if (!id || !sidebar.allSessions?.some(session => session.id === id)) return;
    attemptedChatResume.current = true;
    void navigateDesktopRoute({ kind: "chat", sessionId: id }, "replace", isCurrentOwner);
  }, [dock.ready, dock.resume, route, sidebar.allSessions, sidebar.selectedSessionId]);
  useEffect(() => {
    if (route?.kind === "models" && selected) {
      rememberRoutes(current => current[selected] === route.route ? current : { ...current, [selected]: route.route });
      if (dock.ready) dock.setResume(selected, modelResumeReference(route.route));
    }
    if (route?.kind === "chat" && dock.ready && (route.sessionId === null || sidebar.allSessions?.some(session => session.id === route.sessionId))) {
      dock.setResume("chat", chatResumeReference(route.sessionId));
    }
    if (dock.ready && route?.kind === "view") {
      if (route.view === "team" && route.section === "tasks") {
        dock.setResume("team", { section: "tasks" });
        dock.revealTasks();
        return;
      }
      if (route.view === "community" || route.view === "team") dock.setResume("team", { section: route.view });
      if (route.view === "scheduled") dock.setResume("agents", {section:"scheduled"});
    }
    if (selected) dock.reveal(selected);
  }, [route, selected, dock.ready, taskPage]);

  const sideIntent = sideTool ? `${sideTool}:${sideRequest?.id ?? ""}:${sideRequest?.tab ?? ""}` : null;
  const lastSideIntent = useRef(sideIntent);
  useEffect(() => {
    if (lastSideIntent.current === sideIntent) return;
    lastSideIntent.current = sideIntent;
    if (dock.ready && sideTool === "editor" && sideRequest?.tab === "files") dock.setFileSidebarOpen(true);
    if (dock.ready && sideTool === "agents") dock.setResume("agents", {section:"agents"});
    if (dock.ready && sideTool) dock.reveal(sideTool);
  }, [sideIntent, dock.ready]);
  const lastTerminalIntent = useRef(mainPane.terminalOpen);
  useEffect(() => {
    if (lastTerminalIntent.current === mainPane.terminalOpen) return;
    lastTerminalIntent.current = mainPane.terminalOpen;
    if (dock.ready && mainPane.terminalOpen) dock.reveal("terminal");
  }, [mainPane.terminalOpen, dock.ready]);
  useEffect(() => {
    function toggleTerminal(event: KeyboardEvent) {
      if (!dock.ready || event.defaultPrevented || !(event.ctrlKey || event.metaKey) ||
        event.altKey || event.shiftKey || event.key !== "`") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) dock.toggle("terminal");
    }
    // Capture before the focused terminal can handle the key as input.
    window.addEventListener("keydown", toggleTerminal, true);
    return () => window.removeEventListener("keydown", toggleTerminal, true);
  }, [dock.ready, dock.toggle]);
  function openResearch(tool: "models" | "benchmarks", newDraft = false) {
    const catalogs = [tool, tool === "models" ? "benchmarks" : "models", "datasets", "graders"] as const;
    // A new draft has no verified inputs yet. Offer both catalogs without
    // following links from the chat that was active before navigation.
    if (newDraft) {
      dock.startResearch(catalogs);
      return;
    }
    const related = sidebar.relatedWorkspaceTools ?? [];
    const inputs = related.map(link => toolForModelRoute(link.route)).filter(id => id === "datasets" || id === "graders");
    if (!dock.startResearch(catalogs)) return;
    const exact = new Map<WorkspaceToolId, ModelsRoute>();
    for (const id of inputs) {
      const matches = related.filter(link => toolForModelRoute(link.route) === id);
      if (matches.length !== 1 || modelRoutes[id]) continue;
      exact.set(id, matches[0]!.route);
      dock.setResume(id, modelResumeReference(matches[0]!.route));
    }
    if (exact.size) rememberRoutes(current => ({ ...current, ...Object.fromEntries(exact) }));
  }
  const handledResearch = useRef<number | null>(null);
  useEffect(() => {
    if (!dock.ready || !researchRequest || handledResearch.current === researchRequest.id) return;
    handledResearch.current = researchRequest.id;
    openResearch(researchRequest.tool, researchRequest.newDraft);
  }, [dock.ready, researchRequest]);

  function openReview() {
    mainPane.onShowDiffPanel();
    dock.reveal("details");
  }
  function openRunningAgents() {
    dock.setResume("agents", { section: "agents" });
    dock.reveal("agents");
  }
  const actions = {
    files: { show: dock.showFiles, hide: () => dock.setFileSidebarOpen(false) },
    browser: { show: () => dock.open("browser"), hide: () => dock.close("browser") },
    agents: { show: openRunningAgents, hide: () => dock.close("agents") },
    terminal: { show: () => dock.open("terminal"), hide: () => dock.close("terminal") },
  } satisfies Record<LiveTool, { show: () => void; hide: () => void }>;
  const visible = {
    files: dock.isVisible("editor") && dock.fileSidebarOpen, browser: dock.isOpen("browser"), agents: dock.isOpen("agents"),
    terminal: dock.isOpen("terminal"),
  };
  const commands = workspaceCommands({
    sidebar, actions, visible, isCurrentOwner,
    openBeside: (sessionId, session) => {
      if (sessionId) mainPane.onOpenRightChatForSession(sessionId, session);
      else mainPane.onAddRightChat();
      dock.reveal("beside");
    },
  });
  const openDockTool = useRef(dock.open);
  useLayoutEffect(() => { openDockTool.current = dock.open; }, [dock.open]);
  const showWorkspaceBrowser = useCallback(() => openDockTool.current("browser"), []);
  const workspacePane: MainPaneProps = {
    ...mainPane,
    teamChat: { ...mainPane.teamChat, onOpenProviderSettings: openProviders },
    onOpenProviderSettings: openProviders,
    onShowFilesPanel: () => { mainPane.onShowFilesPanel(); dock.showFiles(); },
    onShowBrowserPanel: showWorkspaceBrowser,
    onShowAgentsPanel: openRunningAgents,
    onShowDiffPanel: openReview,
    onAddRightChat: () => void commands.open({ kind: "beside" }),
    onOpenRightChatForSession: (sessionId, session) => void commands.open({ kind: "beside", sessionId, session }),
    onCloseTerminal: () => dock.close("terminal"),
    onToggleTerminal: () => dock.toggle("terminal"),
  };
  const modelRoute = route?.kind === "models" ? route.route : null;
  const chatTabs = useChatTabs({
    scope: layoutScope,
    sessions: mainPane.trainingSessions,
    selectedSessionId: mainPane.selectedSessionId,
    runningChats: mainPane.runningChats,
    ponderMode: mainPane.ponderMode,
    onOpenSession: mainPane.onOpenSession,
    onNewChat: startChat,
    onError: mainPane.onError,
  });
  const activeSplit = mainPane.rightChatPanels.reduce<(typeof mainPane.rightChatPanels)[number] | undefined>(
    (active, panel) => !active || panel.activationVersion > active.activationVersion ? panel : active, undefined);
  const openChats = [
    ...(dock.isOpen("chat") ? chatTabs.tabs.map(tab => ({
      id: `main:${tab.value}`, title: tab.label,
      active: dock.isActive("chat") && tab.value === chatTabs.selected,
      select: () => { dock.reveal("chat"); void chatTabs.select(tab.value); },
    })) : []),
    ...mainPane.rightChatPanels.map(panel => ({ id: panel.id, title: panel.title || "New split chat",
      active: panel.id === activeSplit?.id && dock.isActive("beside"), select: () => {
        mainPane.onActivateRightChatPanel(panel.id);
        mainPane.onShowRightChatPanel();
        dock.reveal("beside");
      } })),
  ];
  const evaluationId = modelRoute?.page === "experiments" && modelRoute.collection !== "drafts"
    ? modelRoute.resourceId ?? (modelRoute.collection === "results" ? modelRoute.benchmarkId : null) : null;
  const exactLogRoute = modelRoute && evaluationId
    ? { id: evaluationId, location: modelRoute.executionLocation, passId: modelRoute.passId ?? undefined }
    : modelRoute?.page === "runs" && modelRoute.resourceId?.startsWith("hosted-run:")
      ? { id: modelRoute.resourceId.slice("hosted-run:".length), location: "hosted" as const }
      : modelRoute?.page === "runs" && modelRoute.resourceId && isNativeTrainingResource(modelRoute.resourceId)
        ? { id: modelRoute.resourceId } : null;
  const chatSidebar = dock.arrangement() === "Chat" && dock.isVisible("conversations") && sidebar.productArea === "chat";
  const hasRunningWork = sidebar.runningSessionIds.size > 0 || Object.values(sidebar.terminalSummaries).some(summary => summary.tabCount > 0);
  return (
    <WorkspaceCommandsContext.Provider value={commands}>
      <WorkspaceDockProvider value={dock}>
        <TrainingCardWorkspace.Provider value={{ scope: topBar.creditsScope ?? null, visible: !workspaceHidden }}>
        <PythonWorkspace connection={mainPane.connection} owner={JSON.stringify([topBar.accountScope,mainPane.terminalScope,mainPane.activeWorkspaceAppId,mainPane.terminalCwd])}
          root={mainPane.terminalCwd} appId={mainPane.activeWorkspaceAppId}>
        <LogSources key={topBar.accountScope} scope={logScope && { ...logScope, agentSessions: mainPane.bootstrap?.sessions }} session={logSession}
          deviceConnection={deviceLogConnection} projectAgentConnection={mainPane.connection} active={!workspaceHidden} exactRoute={exactLogRoute} resultsActive={selected === "results"}
          diagnostics={<AppSettingsRoute {...settings} embedded initialSection="diagnostics" onBack={() => dock.close("logs")} />}>
        <div className={`${className} desktop-panel-shell docked-workspace-shell`} style={style} hidden={workspaceHidden} inert={workspaceHidden}>
          <WorkspaceCreditsProvider connection={topBar.connection} scope={topBar.creditsScope}>
          <AppTopBar {...topBar} showTaskMenu={!chatSidebar}
            hasRunningWork={hasRunningWork}
            leading={<DesktopWorkspaceMenus sidebar={sidebar} topBar={topBar} hasRunningWork={hasRunningWork} />}
            people={<DesktopWorkspacePeople key={`team-people:${topBar.accountScope}`} sidebar={sidebar} />}
            trainingActivity={topBar.connection && <WorkspaceTrainingControl connection={topBar.connection} onOpen={card => {
              void Promise.resolve(mainPane.onOpenSession(card.sessionId)).then(opened => {
                if (opened === false) return;
                if (isCurrentOwner()) dock.reveal("chat");
                requestThreadNotificationReveal({ sessionId: card.sessionId, runId: trainingCardAnchor(card.id) });
              }).catch(error => mainPane.onError(error instanceof Error ? error.message : "Could not open the training chat."));
            }} />} />
          <DesktopNavigationRail sidebar={sidebar} side="left" connectionsOpen={connectionsOpen}
            onOpenConnections={canOpenConnections ? openConnections : undefined} />
          </WorkspaceCreditsProvider>
          <div className="content-shell">
            <WorkspaceDockGrid scopeLabels={{
              agents: "Workspace and device",
              harness: settings.payload?.profile.activeProfile ? `Profile: ${settings.payload.profile.activeProfile}` : "Profile",
              team: dock.resume["team.section"] === "community" ? "All communities" : mainPane.teamChat.teamName ?? "Workspace",
            }} />
            <WorkspaceDockBody tool="conversations"><RenderCommitBoundary id="sidebar"><Sidebar {...sidebar} openChats={openChats}
              startChat={startChat} search={topBar.onOpenSearch}
              inbox={() => {
                const url = tasks?.board?.home && chatSetupUrl(sidebar.account?.baseUrl, tasks.board.teamId, "inbox");
                if (url) window.open(url, "_blank", "noopener,noreferrer");
                else void commands.open({kind:"route",route:workspaceTools.inbox.route});
              }}
              showAgents={async () => {
                if (await commands.open({kind:"route",route:{kind:"view",view:"scheduled"}}) && isCurrentOwner()) {
                  dock.setResume("agents", { section: "agents", filter: "catalog" });
                }
              }}
              showConsole={() => void commands.open({kind:"route",route:workspaceTools.models.route})}
              accountSettings={() => void commands.open({kind:"route",route:{kind:"settings",section:"account"}})} /></RenderCommitBoundary></WorkspaceDockBody>
            <ActivityStatusSlot.Provider value={activityStatus}><EditorStatusSlot.Provider value={editorStatus}><Suspense fallback={null}>
              <ResultsEvidenceFollow.Provider value={followEvidence}>
              <MainPane {...workspacePane} dockedModelRoutes={followingModelRoutes}
                chatTabs={chatTabs}
                chatHistorySessions={dock.isVisible("conversations") ? undefined : sidebar.allSessions ?? sidebar.activeSessions}
                forgetModelRoute={(tool, stale) => {
                if (modelRoutes[tool] !== stale) return;
                dock.setResume(tool, {});
                rememberRoutes(current => current[tool] === stale ? { ...current, [tool]: undefined } : current);
              }} activeDockRoute={route} workspaceHidden={workspaceHidden} onResearchSetup={openResearch} />
              </ResultsEvidenceFollow.Provider>
            </Suspense></EditorStatusSlot.Provider></ActivityStatusSlot.Provider>
            <WorkspaceDockBody tool="terminal" retain={dock.isOpen("variables") ||
              mainPane.terminalTabs.some(tab => tab.status === "running" || tab.status === "connecting")}>
              <Suspense fallback={null}>
                <AppTerminalPanel open={!workspaceHidden && dock.isVisible("terminal")} inspectorOpen={dock.isOpen("variables")} connection={mainPane.connection}
                  scope={mainPane.terminalScope} tabs={mainPane.terminalTabs} onTabsChange={mainPane.onTerminalTabsChange}
                  cwd={mainPane.terminalCwd} appId={mainPane.activeWorkspaceAppId} workspaceName={mainPane.workspaceName}
                  queuedCommand={mainPane.pendingTerminalCommand} onClose={workspacePane.onCloseTerminal} />
              </Suspense>
            </WorkspaceDockBody>
            <WorkspaceDockBody tool="harness">
              <AppSettingsRoute {...settings} embedded visible={!workspaceHidden && dock.isVisible("harness")} initialSection="harness" onBack={() => dock.close("harness")} />
            </WorkspaceDockBody>
            {dock.isOpen("logs") && <WorkspaceDockBody tool="logs"><WorkspaceLogs /></WorkspaceDockBody>}
            <AppToastHost><AppToastView {...toast} /></AppToastHost>
          </div>
          <DesktopNavigationRail sidebar={sidebar} side="right" />
          <WorkspaceStatusBar activitySlot={setActivityStatus} runningChats={mainPane.runningChats.length} editorSlot={setEditorStatus} trail={trail} sidebar={sidebar} repository={topBar.workspaceState} diff={topBar.workspaceDiff} />
          {cloudSetup.state && <Suspense fallback={null}><CloudSetupDialog {...cloudSetup} /></Suspense>}
          <ProjectConfirmDialog {...projectConfirm} />
          <AppLazyPanels {...lazyPanels} />
        </div>
        {workspaceHidden && <AppSettingsController settings={{ ...settings, onOpenApps: canOpenConnections ? () => openConnections("apps") : undefined }} toast={toast} />}
        {connectionsOpen && <Suspense fallback={null}><WorkspaceConnections settings={settings} section={connectionsSection}
          onSelect={selectConnectionsSection} onClose={closeConnections} /></Suspense>}
        </LogSources>
        </PythonWorkspace>
        </TrainingCardWorkspace.Provider>
      </WorkspaceDockProvider>
    </WorkspaceCommandsContext.Provider>
  );
}

export type AppSettingsControllerProps = {
  settings: ComponentProps<typeof AppSettingsRoute>;
  toast: ComponentProps<typeof AppToastView>;
};

export function AppSettingsController({ settings, toast }: AppSettingsControllerProps) {
  return (
    <div className="app-settings-shell">
      <AppSettingsRoute {...settings} />
      <AppToastHost><AppToastView {...toast} /></AppToastHost>
    </div>
  );
}
