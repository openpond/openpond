import { WorkflowHistory } from "../team-chat/TaskWorkflow";
import { createPortal } from "react-dom";
import { AgentSetupDialogFrame } from "../chat/AgentSetupDialogs";
import { ProjectConversation, ProjectConversationDirectory } from "./ProjectConversation";
import { WorkAgentDirectory, WorkAgentDetail } from "./WorkAgentDirectory";
import { hostedConversationUrl, openExternalUrl } from "./hosted-conversation";
import { useAgentDirectory } from "./work-agent-directory";
import { ChiefScheduleShortcut } from "../team-chat/TeamTasks";
import { WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";
import { PanelHeaderMenu, PanelHeaderSlot } from "../workspace/dock/PanelHeaderMenu";
import { DropdownSelect } from "../DropdownSelect";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHydratedClientChoice } from "../../lib/client-choice-storage";
import { connectionQueryScope } from "../../lib/query-scope";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  HostedSavedWorkRun,
  LocalAgentSchedule,
  SavedWorkRecurrence,
  SavedWorkWeekday,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { isApiAccessDenied } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { localScheduleRunsKey } from "../../hooks/useLocalAgentSchedules";
import { useActivity } from "./ActivityMonitor";
import { ActivityTable } from "./ActivityTable";
import { running } from "./activity-records";
import { activityForView, activitySelection, activityViews } from "./activity-views";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useConnectionStatus } from "../../hooks/useConnectionStatus";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import {
  readScheduledWorkViewMode,
  writeScheduledWorkViewMode,
  type ScheduledWorkViewMode,
} from "../../lib/scheduled-work-view-preference";
import {
  CirclePlus,
  Settings,
  ExternalLink,
  ListFilter,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from "../icons";
import {
  DetailField,
  DetailSection,
  EmptyMessage,
  LoadingMessage,
  LocalScheduleRunRow,
  ScheduleDetailPanel,
  ScheduleRunRow,
} from "./ScheduledWorkDetailParts";
import { frequencyOptions } from "./automation-timing";
import { subscribeAutomationDraftIntent, type DraftIntent } from "../../lib/automation-draft-intent";
import { requestDesktopViewChange } from "../labs/lab-primary-tab-state";
import {
  calendarItemForRow,
  chatWorkflowKey,
  hostedScheduleKey,
  occurrenceLimit,
  reachedScheduleLimit,
  localScheduleCadence,
  localScheduleKey,
  profileWorkflowKey,
  scheduledRows,
  type ScheduledRow,
} from "./scheduleRowLogic";
import {
  capitalize,
  zoneLabel,
  formatScheduledRunAt,
  localTimeZone,
  recurrenceForEditor,
  localScheduleInput,
} from "./scheduledWorkFormatting";
export { hostedConversationUrl };
export { formatScheduledRunAt } from "./scheduledWorkFormatting";

const ScheduledWorkCalendar = lazy(() =>
  import("./ScheduledWorkCalendar").then(module => ({ default: module.ScheduledWorkCalendar })),
);
const ActivityDetail = lazy(() =>
  import("./ActivityDetail").then(module => ({ default: module.ActivityDetail })),
);
const LocalAutomationEditor = lazy(() =>
  import("./LocalAutomationEditor").then(module => ({ default: module.LocalAutomationEditor })),
);
const ChatWorkflowDetail = lazy(() =>
  import("./ChatWorkflowDetail").then(module => ({ default: module.ChatWorkflowDetail })),
);
const ProfileWorkflowDetail = lazy(() =>
  import("./ProfileWorkflowDetail").then(module => ({ default: module.ProfileWorkflowDetail })),
);
const HostedPromptRevision = lazy(() =>
  import("./HostedPromptRevision").then(module => ({ default: module.HostedPromptRevision })),
);
const ProjectAgentActions = lazy(() =>
  import("../ponder/ProjectAgentActions").then(module => ({ default: module.ProjectAgentActions })),
);

type Frequency = SavedWorkRecurrence["kind"];

const WEEKDAYS: SavedWorkWeekday[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

export function ScheduledWorkPage({
  active,
  onAuthor,
  selectionRequest,
  scopeKey,
  connection,
  hostedAvailable,
  selectedProfileKey,
  onOpenSession,
  detailOpen,
  detailExpanded,
  onDetailOpenChange,
  onDetailResizeStart,
  onToggleDetailExpanded,
}: {
  active: boolean;
  onAuthor(kind: "agent" | "action"): void;
  selectionRequest?: { sessionId: string; version: number };
  scopeKey: string;
  connection: ClientConnection | null;
  hostedAvailable: boolean;
  selectedProfileKey: string | null;
  onOpenSession: (sessionId: string) => void;
  detailOpen: boolean;
  detailExpanded: boolean;
  onDetailOpenChange: (open: boolean) => void;
  onDetailResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleDetailExpanded: () => void;
}) {
  const { projectKey, scope, owner } = useProjectMemberships();
  const queryClient = useQueryClient();
  const { recovery, error: disconnected } = useConnectionStatus(connection);
  const priorRecovery = useRef(recovery);
  const inventory = useActivity();
  const { savedWork, chatWorkflows, localSchedules } = inventory;
  const dock = useWorkspaceDock();
  const { view, filter, filters } = activitySelection(dock.resume);
  const scheduled = view === "scheduled";
  const records = scheduled ? inventory.scheduled : activityForView([
    ...inventory.activity.filter(running),
    ...inventory.definitions,
    ...inventory.activity.filter(row => !running(row)),
  ], view);
  const count = records.filter(running).length;
  const displayed = records.filter(row => {
    const definition = row.source === "action" || row.source === "agentDefinition";
    if (filter === "catalog") return definition;
    if (filter === "runs") return !definition && row.source !== "timer";
    if (filter === "mcp") return row.source === "action" && row.action.mcp?.enabled === true;
    if (filter === "running") return running(row);
    if (filter === "upcoming") return row.source === "timer" && row.enabled && row.when;
    if (filter === "active") return row.enabled;
    if (filter === "paused") return row.enabled === false;
    if (filter === "failed") return row.status === "failed";
    return true;
  });
  useErrorToast(active ? inventory.error : null, { prefix: "Activity" });
  const profileKey = ["automation-profile-workflows", connectionQueryScope(connection), scopeKey, selectedProfileKey];
  const profile = useQuery({
    queryKey: profileKey,
    queryFn: connection && selectedProfileKey ? ({ signal }) => api.availableProfileWorkflows(connection, signal) : skipToken,
    enabled: active && inventory.enabled && scheduled,
    retry: false,
  });
  const profileCatalog = !inventory.enabled || isApiAccessDenied(profile.error) ? null : profile.data ?? null;
  const loading = savedWork.loading || localSchedules.loading || chatWorkflows.loading || profile.isLoading;
  const unavailable = savedWork.unavailable || profile.isError || localSchedules.unavailable || chatWorkflows.unavailable;
  const [viewMode, setViewMode] = useState<ScheduledWorkViewMode>(
    readScheduledWorkViewMode,
  );
  useHydratedClientChoice(() => setViewMode(readScheduledWorkViewMode()));
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [selectedScheduleKey, setSelectedScheduleKey] = useState<string | null>(null);
  const [authoring, setAuthoring] = useState<DraftIntent | null>(null);
  const discardGuard = useRef<(() => boolean) | null>(null);
  const previousProject = useRef(projectKey);
  const pane = useRef<HTMLElement>(null);
  const [compactAgent, setCompactAgent] = useState(false);
  const selectionInScope = previousProject.current === projectKey && inventory.enabled ? selectedScheduleKey : null;
  const agentSelection = selectionInScope?.startsWith("work-agent:") ? selectionInScope.slice(11) : null;
  const agentContext = connection && !projectKey && hostedAvailable && scope?.actorId && scope.teamId
    ? { connection, owner: { actorId: scope.actorId, teamId: scope.teamId } } : null;
  const directoryVisible = view === "agents" && (filter === "all" || filter === "catalog");
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const agentDirectory = useAgentDirectory(agentContext, active && inventory.enabled && (directoryVisible || !!agentSelection || newMenuOpen));
  const localProject = projectKey?.startsWith("local:");
  const needsSignIn = localProject && scope && !scope.actorId;
  const localAgentKey = localProject && inventory.projectAccess ? projectKey : null;
  const localDirectory = inventory.project;
  const localPage = !localAgentKey || disconnected || localDirectory.isError ? undefined : localDirectory.data;
  const agentPage = agentDirectory.isError ? undefined : agentDirectory.data;
  // A published revision changes the definition ID but retains the same agent.
  const selectedAgent = agentPage?.tasks.find(agent => agent.definitionId === agentSelection);
  const stableSelection = selectedAgent ? "task:" + selectedAgent.id : agentSelection;
  useEffect(() => {
    if (stableSelection && stableSelection !== agentSelection)
      setSelectedScheduleKey(current => current === "work-agent:" + agentSelection ? "work-agent:" + stableSelection : current);
  }, [agentSelection, stableSelection]);
  async function refreshAgents() {
    await Promise.all([agentDirectory.refetch(), savedWork.invalidate()]);
  }
  const rows = useMemo(() => scheduledRows(savedWork.definitions), [savedWork.definitions]);
  const selectedActivity = selectionInScope?.startsWith("apps:")
    ? inventory.scheduled.find(row => row.key === selectionInScope.slice(5))
    : inventory.activity.find(row => row.source !== "timer" && row.key === selectionInScope) ??
      inventory.definitions.find(row => row.key === selectionInScope);
  const handledRequest = useRef<typeof selectionRequest>(undefined);
  useEffect(() => {
    if (!active || !selectionRequest || handledRequest.current === selectionRequest) return;
    handledRequest.current = selectionRequest;
    selectSchedule("worker:" + selectionRequest.sessionId);
  }, [active, selectionRequest]);
  const selectedHosted =
    rows.find((row) => hostedScheduleKey(row) === selectionInScope) ?? null;
  const creatingDraft = selectionInScope === "new-draft";
  const editingLocal = chatWorkflows.workflows.find((workflow) => selectionInScope === `edit-local:${workflow.id}`);
  const selectedLocal =
    localSchedules.schedules.find(
      (schedule) => localScheduleKey(schedule.id) === selectionInScope
    ) ?? null;
  const selectedChat =
    chatWorkflows.workflows.find(
      (workflow) => chatWorkflowKey(workflow.id) === selectionInScope,
    ) ?? null;
  const selectedProfile = profileCatalog?.workflows.find(
    (entry) => profileWorkflowKey(entry.workflow.id) === selectionInScope,
  ) ?? null;
  const selectedRuns = selectedHosted
    ? savedWork.runs.filter((run) => run.scheduleId === selectedHosted.schedule.id && run.teamId === selectedHosted.definition.teamId)
    : [];
  const calendarItems = scheduled && viewMode === "calendar"
    ? displayed.flatMap(row => row.source === "timer" ? [calendarItemForRow(row.item)] : [])
    : null;

  useErrorToast(active ? savedWork.error : null, { prefix: "Workflows" });
  useErrorToast(active ? localSchedules.error : null, { prefix: "Local schedules" });
  useErrorToast(active ? chatWorkflows.error : null, { prefix: "Chat workflows" });
  useErrorToast(active && scheduled ? profile.error : null, { prefix: "Profile workflows" });

  useEffect(() => {
    if (previousProject.current === projectKey) return;
    previousProject.current = projectKey;
    setSelectedScheduleKey(null);
    setAuthoring(null);
    onDetailOpenChange(false);
  }, [onDetailOpenChange, projectKey]);

  useEffect(() => {
    if (!creatingDraft && !detailOpen && selectedScheduleKey && !compactAgent) setSelectedScheduleKey(null);
  }, [creatingDraft, detailOpen, selectedScheduleKey, compactAgent]);

  useEffect(() => {
    if (priorRecovery.current === recovery) return;
    priorRecovery.current = recovery;
    if (!connection) return;
    void chatWorkflows.invalidate();
    void localSchedules.invalidate();
    if (hostedAvailable) void savedWork.invalidate();
    if (selectedProfileKey) void queryClient.invalidateQueries({ queryKey: profileKey, exact: true });
  }, [chatWorkflows, connection, hostedAvailable, localSchedules, profileKey,
    queryClient, recovery, savedWork, selectedProfileKey]);

  useEffect(() => subscribeAutomationDraftIntent((intent) => {
    void requestDesktopViewChange(() => {
      if (discardGuard.current?.() === false) return;
      setAuthoring(intent);
      setSelectedScheduleKey("new-draft");
      onDetailOpenChange(false);
    });
  }), [onDetailOpenChange]);

  useEffect(
    () => () => onDetailOpenChange(false),
    [onDetailOpenChange],
  );

  function selectSchedule(key: string) {
    if (key === selectedScheduleKey) return;
    void requestDesktopViewChange(() => {
      if (discardGuard.current?.() === false) return;
      if (key === "new-draft") setAuthoring(null);
      const compact = key.startsWith("work-agent:") && (pane.current?.clientHeight ?? 0) < 480;
      setCompactAgent(compact);
      setSelectedScheduleKey(key);
      onDetailOpenChange(key !== "new-draft" && !compact);
    });
  }

  function leaveDetail(next?: () => void) {
    void requestDesktopViewChange(() => {
      if (discardGuard.current?.() === false) return;
      setSelectedScheduleKey(null);
      onDetailOpenChange(false);
      next?.();
    });
  }

  function closeDetail() {
    leaveDetail();
  }

  function selectViewMode(mode: ScheduledWorkViewMode) {
    setViewMode(mode);
    writeScheduledWorkViewMode(mode);
  }

  async function refreshSchedules() {
    setManualRefreshing(true);
    try {
      await Promise.all([
        inventory.refresh(),
        savedWork.refresh(),
        localSchedules.refresh(),
        chatWorkflows.refresh(),
        connection && selectedProfileKey && scheduled && inventory.enabled ? profile.refetch({ cancelRefetch: false }) : Promise.resolve(),
      ]);
    } finally {
      setManualRefreshing(false);
    }
  }

  const showScheduleRetry = (scheduled && unavailable) || inventory.unavailable.length > 0;
  const heading = activityViews.find(item => item.value === view)!.label;
  const busy = scheduled ? loading : inventory.loading || inventory.catalogLoading || (view === "all" && loading);
  const empty = filter !== "all" ? "No matches for this filter." : {
    scheduled: "Create an automation here or ask for one in Chat.",
    all: "No activity yet. Use New to create an automation, action or agent.",
    agents: "No agents or agent runs in this view.",
    actions: "No actions yet. Use New to create one in Chat.",
    models: "No custom model requests in this workspace.",
  }[view];

  const cannotCreate = !connection || !inventory.enabled;
  const hostedCreationBlocked = !!agentContext && (!agentPage || agentPage.canCreateAgent === false);
  const newActions: ToolbarAction[] = [
    { id: "automation", label: "New automation", disabled: cannotCreate, action: () => selectSchedule("new-draft") },
    { id: "action", label: "New action", disabled: cannotCreate, action: () => onAuthor("action") },
    { id: "agent", label: "Create agent", disabled: cannotCreate || hostedCreationBlocked || !!(localProject && (!localAgentKey || disconnected)),
      description: needsSignIn ? "Sign in from Settings → Account"
        : agentContext && agentPage?.canCreateAgent === false ? "Unavailable in this workspace" : undefined,
      action: () => agentContext || localAgentKey ? selectSchedule("work-agent:new") : onAuthor("agent") },
    ...(agentContext || localAgentKey ? [{ id: "profile-agent", label: "Create Profile agent in Chat", disabled: cannotCreate, action: () => onAuthor("agent") }] : []),
  ];
  const viewActions: ToolbarAction[] = [
    ...activityViews.map(item => ({
      id: "view:" + item.value, label: item.label, section: "Activity", active: view === item.value,
      description: view === item.value && count > 0 ? `${count} running` : undefined,
      action: () => {
        if (item.value === view || discardGuard.current?.() === false) return;
        setSelectedScheduleKey(null);
        onDetailOpenChange(false);
        dock.setResume("agents", { section: item.value, filter: "all" });
      },
    })),
    ...(scheduled ? (["list", "calendar"] as const).map(mode => ({
      id: mode, label: capitalize(mode), section: "View", active: viewMode === mode, action: () => selectViewMode(mode),
    })) : []),
    ...filters.map(option => ({
      id: "filter:" + option.value, label: option.label, section: "Show", active: filter === option.value,
      action: () => dock.setResume("agents", { section: view, filter: option.value }),
    })),
    ...(scheduled && profileCatalog?.workflows.length ? profileCatalog.workflows.map(entry => ({
      id: "profile:" + entry.workflow.id, label: entry.workflow.label, section: "Profile workflows",
      active: selectedProfile?.workflow.id === entry.workflow.id,
      action: () => selectSchedule(profileWorkflowKey(entry.workflow.id)),
    })) : []),
    ...(view === "models" ? [{ id: "open-models", label: "Open Models", section: "More", action: () => dock.open("models") }] : []),
    ...(!scheduled && inventory.deleted.length ? [{
      id: "restore", label: "Restore deleted items (" + inventory.deleted.length + ")", section: "More",
      icon: <RotateCcw size={15} />, action: inventory.restoreDeleted,
    }] : []),
    { id: "refresh", label: showScheduleRetry ? "Retry activity" : "Refresh activity", section: "More",
      icon: <RefreshCw size={15} />, disabled: manualRefreshing || !connection || busy, action: () => void refreshSchedules() },
  ];

  const reconnectProject = <button type="button" className="training-button secondary"
    onClick={() => void localDirectory.refetch()}>Reconnect to this computer</button>;
  const agentBody = agentSelection && localAgentKey && connection ? (localPage ?
    <ProjectConversation key={JSON.stringify([owner, localAgentKey, localPage.scopeId, agentSelection])}
      connection={connection} projectKey={localAgentKey} catalog={localPage} selection={agentSelection}
      created={id => { selectSchedule("work-agent:" + id); void localDirectory.refetch(); }} />
      : disconnected || localDirectory.isError ? reconnectProject : <LoadingMessage label="Loading project" />)
    : agentSelection && agentContext && (agentPage ?
    <WorkAgentDetail key={JSON.stringify([agentContext.owner, stableSelection])} context={agentContext}
      select={selectSchedule} selection={agentSelection} directory={agentPage} runs={savedWork.runs}
      refresh={refreshAgents} discardGuard={discardGuard}
      leaveDetail={leaveDetail} createAction={() => leaveDetail(() => onAuthor("action"))}
      open={id => { if (savedWork.webBaseUrl) void openExternalUrl(hostedConversationUrl(savedWork.webBaseUrl, id), id); }} />
    : agentDirectory.isError ? <button type="button" className="training-button secondary" onClick={() => void refreshAgents()}>Retry agents</button>
    : <LoadingMessage label="Loading agents" />);
  return (
    <section ref={pane}
      aria-label={heading}
      className={`scheduled-work-view${(agentSelection && !compactAgent) || selectedActivity || selectedHosted || selectedLocal || selectedChat || selectedProfile || editingLocal ? " detail-open" : ""}${detailExpanded ? " detail-expanded" : ""}`}
    >
      <div className="scheduled-work-scroll">
        <PanelHeaderSlot>
          <WorkspaceCommandMenu label="New" onOpenChange={setNewMenuOpen} icon={<CirclePlus size={16} aria-hidden />} actions={newActions} />
        </PanelHeaderSlot>
        <PanelHeaderMenu label="Filter" icon={<ListFilter size={15} />} actions={viewActions} />
        {view === "agents" && inventory.projectAccess && connection && projectKey && <PanelHeaderSlot>
          <Suspense fallback={null}><ProjectAgentActions launchOnly connection={connection} owner={owner} projectKey={projectKey}
            key={JSON.stringify([owner, projectKey])} /></Suspense>
        </PanelHeaderSlot>}
        <div className="scheduled-work-content">
          {directoryVisible && agentContext && agentDirectory.isError && !agentSelection && <button type="button"
            className="training-button secondary" onClick={() => void refreshAgents()}>Retry agents</button>}
          {directoryVisible && needsSignIn && <p className="activity-note">
            Sign in from Settings → Account to create and reopen private project agents on this computer.
          </p>}
          {directoryVisible && localAgentKey && !agentSelection && (disconnected || localDirectory.isError) && reconnectProject}
          {directoryVisible && localAgentKey && localPage && <ProjectConversationDirectory catalog={localPage} select={selectSchedule} />}
          {directoryVisible && agentContext && agentPage && <WorkAgentDirectory context={agentContext}
            directory={agentPage} refresh={refreshAgents} select={selectSchedule} />}
          {scheduled && <ChiefScheduleShortcut />}
          {(scheduled || view === "all") && !projectKey && <WorkflowHistory />}
          {inventory.unavailable.length > 0 && <p className="activity-note">Unavailable sources — {inventory.unavailable.join(", ")}</p>}
          <section aria-busy={busy} className="scheduled-list">
            {!connection ? <EmptyMessage>Connect to OpenPond to view activity.</EmptyMessage>
              : !inventory.enabled ? <EmptyMessage>Waiting for workspace access.</EmptyMessage>
              : calendarItems ? <Suspense fallback={<LoadingMessage label="Loading calendar" />}>
                  <ScheduledWorkCalendar items={calendarItems} onSelect={selectSchedule} selectedKey={selectedScheduleKey} />
                </Suspense>
              : <ActivityTable rows={displayed} view={view} label={heading} selected={selectionInScope} select={selectSchedule}
                  empty={busy ? <LoadingMessage label="Loading activity" /> : <EmptyMessage>{empty}</EmptyMessage>} />}
            {(view === "models" || view === "all") && inventory.inference.available &&
              filter !== "catalog" && filter !== "upcoming" && filter !== "running" && inventory.inference.history.hasNextPage &&
              <button type="button" className="training-button secondary" disabled={inventory.inference.history.isFetching}
                onClick={() => void inventory.inference.history.fetchNextPage()}>Load earlier model requests</button>}
            {(view === "agents" || view === "all") && displayed.length > 0 && inventory.children.hasNextPage && <button type="button" className="training-button secondary"
              disabled={inventory.children.isFetchingNextPage} onClick={() => void inventory.children.fetchNextPage()}>Load earlier agents</button>}
          </section>
        </div>
      </div>
      <Suspense fallback={<LoadingMessage label="Loading details" />}>
      {agentBody && compactAgent && active && createPortal(
        <AgentSetupDialogFrame busy={false} error={null} title="Work agent" onClose={closeDetail}>
          {agentBody}
        </AgentSetupDialogFrame>, document.body)}
      {agentBody && !compactAgent && <ScheduleDetailPanel kind="activity" label="Work agent"
        detailExpanded={detailExpanded} onClose={closeDetail} onDetailResizeStart={onDetailResizeStart}
        onToggleDetailExpanded={onToggleDetailExpanded}>
        {agentBody}
      </ScheduleDetailPanel>}
      {selectedActivity && connection && <ActivityDetail key={selectedActivity.key} connection={connection}
        scopeKey={scopeKey} row={selectedActivity} select={selectSchedule} openChat={onOpenSession}
        openHosted={savedWork.webBaseUrl ? id => void openExternalUrl(hostedConversationUrl(savedWork.webBaseUrl!, id), id) : undefined}
        detailExpanded={detailExpanded} onClose={closeDetail} onDetailResizeStart={onDetailResizeStart}
        onToggleDetailExpanded={onToggleDetailExpanded} />}
      {connection && (creatingDraft || editingLocal) ? (
        <LocalAutomationEditor
          key={JSON.stringify([scopeKey, projectKey, editingLocal?.id ?? authoring?.id ?? "new"])}
          active={active}
          connection={connection}
          discardGuard={discardGuard}
          taskAutomation={creatingDraft && !projectKey && authoring?.taskAutomation}
          reuse={creatingDraft && authoring?.reuse}
          hostedAvailable={hostedAvailable}
          onTaskSaved={() => {
            setSelectedScheduleKey(null);
            onDetailOpenChange(false);
          }}
          onHostedCreated={async (teamId, id) => {
            await savedWork.invalidate();
            dock.setResume("agents", { section: "scheduled", filter: "all" });
            setSelectedScheduleKey(`hosted:${JSON.stringify([teamId, id])}`);
            onDetailOpenChange(true);
          }}
          detailExpanded={detailExpanded}
          initialPrompt={creatingDraft ? authoring?.markdown : undefined}
          sourceSessionId={creatingDraft ? authoring?.sourceSessionId : undefined}
          workflow={editingLocal}
          onCreated={async (id) => {
            await chatWorkflows.invalidate();
            dock.setResume("agents", { section: "scheduled", filter: "all" });
            setSelectedScheduleKey(chatWorkflowKey(id));
            onDetailOpenChange(true);
          }}
          onClose={closeDetail}
          onDetailResizeStart={onDetailResizeStart}
          onToggleDetailExpanded={onToggleDetailExpanded}
        />
      ) : selectedProfile && profileCatalog && connection ? (
        <ProfileWorkflowDetail
          catalog={profileCatalog}
          connection={connection}
          detailExpanded={detailExpanded}
          entry={selectedProfile}
          key={selectedProfile.workflow.id}
          onClose={closeDetail}
          onDetailResizeStart={onDetailResizeStart}
          onOpenSession={onOpenSession}
          onToggleDetailExpanded={onToggleDetailExpanded}
        />
      ) : selectedHosted ? (
        <ScheduleDetail
          promptEditor={connection && scope?.actorId && selectedHosted.definition.draftEditable &&
            selectedHosted.definition.requiresDraftForSettings && selectedHosted.definition.taskId &&
            selectedHosted.definition.runTarget === "cloud" ? (
            <HostedPromptRevision row={selectedHosted} connection={connection} discardGuard={discardGuard}
              owner={{ actorId: scope.actorId, teamId: selectedHosted.definition.teamId }}
              refresh={savedWork.invalidate} />
          ) : null}
          key={hostedScheduleKey(selectedHosted)}
          onClose={closeDetail}
          onDelete={async () => {
            await savedWork.remove(selectedHosted.definition.teamId, selectedHosted.schedule.id);
            closeDetail();
          }}
          onRun={() => savedWork.run(selectedHosted.definition.teamId, selectedHosted.schedule.id)}
          onSave={(input) => savedWork.update(selectedHosted.definition.teamId, selectedHosted.schedule.id, {
            ...input,
            configurationVersion: selectedHosted.schedule.configurationVersion,
          })}
          onToggle={() =>
            savedWork.update(selectedHosted.definition.teamId, selectedHosted.schedule.id, {
              enabled: !selectedHosted.schedule.enabled,
            })
          }
          pending={savedWork.isPending(selectedHosted.definition.teamId, selectedHosted.schedule.id)}
          row={selectedHosted}
          runs={selectedRuns}
          detailExpanded={detailExpanded}
          onDetailResizeStart={onDetailResizeStart}
          onToggleDetailExpanded={onToggleDetailExpanded}
          webBaseUrl={savedWork.webBaseUrl}
        />
      ) : selectedChat ? (
        <ChatWorkflowDetail
          detailExpanded={detailExpanded}
          key={selectedChat.id}
          onClose={closeDetail}
          onDelete={async () => {
            await chatWorkflows.remove(selectedChat.id);
            closeDetail();
          }}
          onDetailResizeStart={onDetailResizeStart}
          onEdit={selectedChat.executionConversation ? () => selectSchedule(`edit-local:${selectedChat.id}`) : undefined}
          onOpenSession={onOpenSession}
          onRetryDelivery={(runId) => chatWorkflows.retryDelivery(selectedChat.id, runId)}
          onRun={() => chatWorkflows.run(selectedChat.id)}
          onToggle={() =>
            chatWorkflows.update(selectedChat.id, {
              enabled: !selectedChat.enabled,
            })
          }
          onToggleDetailExpanded={onToggleDetailExpanded}
          pending={chatWorkflows.pendingIds.has(selectedChat.id)}
          runs={chatWorkflows.runs.filter((run) => run.workflowId === selectedChat.id)}
          workflow={selectedChat}
        />
      ) : selectedLocal ? (
        <LocalScheduleDetail
          active={active}
          connection={connection}
          key={selectedLocal.id}
          onClose={closeDetail}
          onRun={() => localSchedules.run(selectedLocal)}
          onToggle={() => localSchedules.toggle(selectedLocal)}
          pending={localSchedules.pendingScheduleIds.has(selectedLocal.id)}
          schedule={selectedLocal}
          scopeKey={scopeKey}
          detailExpanded={detailExpanded}
          onDetailResizeStart={onDetailResizeStart}
          onToggleDetailExpanded={onToggleDetailExpanded}
        />
      ) : null}
      </Suspense>
    </section>
  );
}

function LocalScheduleDetail({
  active,
  connection,
  detailExpanded,
  onClose,
  onDetailResizeStart,
  onRun,
  onToggleDetailExpanded,
  onToggle,
  pending,
  schedule,
  scopeKey,
}: {
  active: boolean;
  connection: ClientConnection | null;
  detailExpanded: boolean;
  onClose: () => void;
  onDetailResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onRun: () => Promise<void>;
  onToggleDetailExpanded: () => void;
  onToggle: () => Promise<void>;
  pending: boolean;
  schedule: LocalAgentSchedule;
  scopeKey: string;
}) {
  const runs = useQuery({
    queryKey: [...localScheduleRunsKey(connection, scopeKey), schedule.id],
    queryFn: connection ? ({ signal }) => api.localAgentScheduleRuns(connection, schedule.id, { limit: 20 }, signal) : skipToken,
    enabled: active,
    staleTime: 5_000,
    refetchInterval: active ? ({ state }) => isApiAccessDenied(state.error) ? false : 5_000 : false,
    retry: false,
  });
  const rows = isApiAccessDenied(runs.error) ? [] : runs.data?.runs ?? [];
  useErrorToast(runs.error, { enabled: active, prefix: "Local schedule runs" });
  return (
    <ScheduleDetailPanel
      detailExpanded={detailExpanded}
      label={`${schedule.scheduleName} details`}
      onClose={onClose}
      onDetailResizeStart={onDetailResizeStart}
      onToggleDetailExpanded={onToggleDetailExpanded}
    >
      <div className="scheduled-detail-header">
        <div>
          <div className="scheduled-detail-title-row">
            <h2>Schedule details</h2>
            <span>{schedule.enabled ? "Active" : "Paused"}</span>
          </div>
          <p>{schedule.scheduleName}</p>
        </div>
      </div>
      <DetailSection title="Task">
        <dl className="scheduled-detail-fields">
          <DetailField label="Environment" value="Local" />
          <DetailField label="Project" value={schedule.localProjectName} />
          <DetailField label="Agent" value={schedule.agentName} />
          <DetailField label="Action" value={schedule.targetAction} />
        </dl>
        <pre className="scheduled-prompt">{localScheduleInput(schedule)}</pre>
      </DetailSection>
      <DetailSection title="Schedule">
        <dl className="scheduled-detail-fields">
          <DetailField label="Cadence" value={localScheduleCadence(schedule)} />
          <DetailField label="Expression" value={schedule.scheduleExpression} />
          <DetailField label="Timezone" value={schedule.timezone ?? "Local time"} />
          <DetailField
            label="Next run"
            value={formatScheduledRunAt(schedule.nextRunAt, schedule.timezone)}
          />
          <DetailField
            label="Last run"
            value={formatScheduledRunAt(schedule.lastRunAt, schedule.timezone)}
          />
        </dl>
        {schedule.lastError ? (
          <p className="scheduled-detail-error">{schedule.lastError}</p>
        ) : null}
      </DetailSection>
      <div className="scheduled-detail-actions">
        <button disabled={pending} onClick={() => void onRun()} type="button">
          <RotateCcw size={15} />
          <span>Run now</span>
        </button>
        <button disabled={pending} onClick={() => void onToggle()} type="button">
          {schedule.enabled ? <Pause size={15} /> : <Play size={15} />}
          <span>{schedule.enabled ? "Pause" : "Resume"}</span>
        </button>
      </div>
      <DetailSection title="Runs">
        {runs.isLoading && rows.length === 0 ? (
          <LoadingMessage label="Loading runs" />
        ) : rows.length === 0 ? (
          runs.isError ? <button type="button" onClick={() => void runs.refetch()}>Retry runs</button>
            : <p className="scheduled-no-runs">No runs yet.</p>
        ) : (
          <div className="scheduled-run-list">
            {rows.map((run) => (
              <LocalScheduleRunRow key={run.id} run={run} />
            ))}
          </div>
        )}
      </DetailSection>
    </ScheduleDetailPanel>
  );
}

function ScheduleDetail({
  promptEditor,
  detailExpanded,
  onClose,
  onDelete,
  onDetailResizeStart,
  onRun,
  onSave,
  onToggleDetailExpanded,
  onToggle,
  pending,
  row,
  runs,
  webBaseUrl,
}: {
  detailExpanded: boolean;
  onClose: () => void;
  onDelete: () => Promise<void>;
  onDetailResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onRun: () => Promise<void>;
  onSave: (input: {
    name?: string;
    prompt?: string;
    recurrence: SavedWorkRecurrence;
  }) => Promise<void>;
  onToggleDetailExpanded: () => void;
  onToggle: () => Promise<void>;
  pending: boolean;
  row: ScheduledRow;
  promptEditor: React.ReactNode;
  runs: HostedSavedWorkRun[];
  webBaseUrl: string | null;
}) {
  const [base, setBase] = useState(row);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const recurrence = recurrenceForEditor(base.schedule);
  const limit = occurrenceLimit(row.schedule);
  const finished = reachedScheduleLimit(row.schedule);
  const end = row.schedule.recurrence?.end;
  const stale = row.schedule.configurationVersion !== base.schedule.configurationVersion ||
    row.definition.version !== base.definition.version;
  const zones = useMemo(() => Array.from(new Set([
    row.schedule.timeZone, localTimeZone(), "UTC", ...Intl.supportedValuesOf("timeZone"),
  ])).map((value) => ({ value, label: zoneLabel(value, row.schedule.nextRunAt) })), [row.schedule.timeZone, row.schedule.nextRunAt]);
  const [name, setName] = useState(row.definition.name);
  const [prompt, setPrompt] = useState(row.definition.prompt);
  const [frequency, setFrequency] = useState<Frequency | "custom">(recurrence.kind);
  const [timeZone, setTimeZone] = useState(recurrence.timeZone);
  const [startDate, setStartDate] = useState(recurrence.startDate);
  const [localTime, setLocalTime] = useState(recurrence.localTime);
  const [weekday, setWeekday] = useState<SavedWorkWeekday>(
    recurrence.weekdays?.[0] ?? "monday"
  );
  const [dayOfMonth, setDayOfMonth] = useState(recurrence.dayOfMonth ?? 1);
  const expression = recurrence.kind === "custom" ? recurrence.expression : !row.schedule.recurrence ? row.schedule.expression : null;
  const canEditSettings = !finished && !expression && !row.definition.requiresDraftForSettings;
  const canEditSchedule = !finished && !expression && (canEditSettings || (row.definition.runTarget !== "device" && Boolean(row.schedule.expression)));
  const latestConversationId = runs[0]?.conversationId ?? null;
  const chatUrl = webBaseUrl
    ? hostedConversationUrl(webBaseUrl, latestConversationId)
    : null;
  const dirty =
    name !== base.definition.name ||
    prompt !== base.definition.prompt ||
    frequency !== recurrence.kind ||
    timeZone !== recurrence.timeZone ||
    startDate !== recurrence.startDate ||
    localTime !== recurrence.localTime ||
    weekday !== (recurrence.weekdays?.[0] ?? "monday") ||
    dayOfMonth !== (recurrence.dayOfMonth ?? 1);

  function reloadTiming() {
    const next = recurrenceForEditor(row.schedule);
    setBase(row);
    setName(row.definition.name);
    setPrompt(row.definition.prompt);
    setFrequency(next.kind);
    setTimeZone(next.timeZone);
    setStartDate(next.startDate);
    setLocalTime(next.localTime);
    setWeekday(next.weekdays?.[0] ?? "monday");
    setDayOfMonth(next.dayOfMonth ?? 1);
  }
  useEffect(() => {
    if (!stale || pending) return;
    const next = recurrenceForEditor(row.schedule);
    if (!dirty || (name === row.definition.name && prompt === row.definition.prompt &&
        frequency === next.kind && timeZone === next.timeZone && startDate === next.startDate &&
        localTime === next.localTime && (frequency !== "weekly" || weekday === next.weekdays?.[0]) &&
        (frequency !== "monthly" || dayOfMonth === next.dayOfMonth))) reloadTiming();
  }, [row, stale, dirty, pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEditSchedule || stale || frequency === "custom") return;
    await onSave({
      ...(canEditSettings ? { name, prompt } : {}),
      recurrence: {
        version: 1,
        kind: frequency,
        timeZone,
        startDate,
        localTime,
        end: recurrence.end,
        ...(frequency === "weekly" ? {
          weekdays: recurrence.weekdays?.[0] === weekday ? recurrence.weekdays : [weekday],
        } : {}),
        ...(frequency === "monthly" ? { dayOfMonth } : {}),
      },
    });
  }

  return (
    <ScheduleDetailPanel
      detailExpanded={detailExpanded}
      label={`${row.definition.name} details`}
      onClose={onClose}
      onDetailResizeStart={onDetailResizeStart}
      onToggleDetailExpanded={onToggleDetailExpanded}
    >
      <form onSubmit={submit}>
        <div className="scheduled-detail-header">
          <div>
            <div className="scheduled-detail-title-row">
              <h2>Schedule details</h2>
              <span>{finished ? "Finished" : row.schedule.enabled ? "Active" : "Paused"}</span>
            </div>
          </div>
          <div className="scheduled-detail-header-controls">
            <button className="scheduled-icon-button" type="button" aria-label="Agent settings"
              aria-expanded={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}>
              <Settings size={16} />
            </button>
            <button
              aria-label="Delete schedule"
              className="scheduled-icon-button"
              disabled={pending}
              onClick={() => void onDelete()}
              title="Delete schedule"
              type="button"
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>

        <div hidden={!settingsOpen}>
        <DetailSection title="Agent settings">
          <dl className="scheduled-detail-fields">
            <DetailField label="Workspace" value={row.definition.workspaceName} />
            {row.schedule.pinnedDefinition && <DetailField label="Scheduled version" value={"v" + row.definition.version} />}
            <DetailField label="Target" value={row.definition.runTarget ? capitalize(row.definition.runTarget) : "Unknown"} />
            <DetailField label="Configured model" value={row.definition.modelId} />
          </dl>
          <label className="scheduled-field">
            <span>Name</span>
            <input
              maxLength={180}
              onChange={(event) => setName(event.target.value)}
              readOnly={!canEditSettings}
              required
              value={name}
            />
          </label>
          <label className="scheduled-field">
            <span>Prompt</span>
            <textarea
              onChange={(event) => setPrompt(event.target.value)}
              readOnly={!canEditSettings}
              required
              value={prompt}
            />
          </label>
        </DetailSection>

        {promptEditor}
        </div>
        <DetailSection title="Schedule">
          {stale && dirty && !pending && (
            <button type="button" onClick={reloadTiming}>Discard my edits and reload the changed schedule</button>
          )}
          {expression ? (
            <dl className="scheduled-detail-fields">
              <DetailField label="Custom schedule" value={expression} />
              <DetailField label="Time zone" value={zoneLabel(recurrence.timeZone, row.schedule.nextRunAt)} />
            </dl>
          ) : <fieldset className="scheduled-field-grid" disabled={!canEditSchedule}>
            <DropdownSelect label="Repeat" value={frequency} options={frequencyOptions}
              disabled={!canEditSchedule} onChange={value => setFrequency(value as Frequency)} floating topLayer />
            {frequency === "weekly" ? (
              <DropdownSelect label="Day" value={weekday} disabled={!canEditSchedule}
                options={WEEKDAYS.map(day => ({ value: day, label: capitalize(day) }))}
                onChange={value => setWeekday(value as SavedWorkWeekday)} floating topLayer />
            ) : frequency === "monthly" ? (
              <label className="scheduled-field">
                <span>Day of month</span>
                <input
                  max={31}
                  min={1}
                  onChange={(event) => setDayOfMonth(Number(event.target.value))}
                  type="number"
                  value={dayOfMonth}
                />
              </label>
            ) : null}
            <label className="scheduled-field">
              <span>Start date</span>
              <input
                onChange={(event) => setStartDate(event.target.value)}
                required
                type="date"
                value={startDate}
              />
            </label>
            <label className="scheduled-field">
              <span>Time</span>
              <input
                onChange={(event) => setLocalTime(event.target.value)}
                required
                type="time"
                value={localTime}
              />
            </label>
            <DropdownSelect label="Time zone" value={timeZone} options={zones}
              disabled={!canEditSchedule} onChange={setTimeZone} searchable floating topLayer />
          </fieldset>}
          <dl className="scheduled-detail-fields">
            {row.schedule.occurrenceCount !== undefined && (
              <DetailField label="Triggers" value={limit ? row.schedule.occurrenceCount + " of " + limit : String(row.schedule.occurrenceCount)} />
            )}
            {limit && row.schedule.occurrenceCount === undefined && <DetailField label="Trigger limit" value={String(limit)} />}
            {end?.kind === "on_date" && <DetailField label="Ends" value={end.date} />}
            {row.schedule.lastTriggeredAt && <DetailField label="Last trigger" value={formatScheduledRunAt(row.schedule.lastTriggeredAt, row.schedule.timeZone)} />}
          </dl>
          <p className="scheduled-next-run">
            {finished ? "Trigger limit reached. No further runs are scheduled." :
              "Next run: " + formatScheduledRunAt(row.schedule.nextRunAt, recurrence.timeZone)}
          </p>
        </DetailSection>

        <div className="scheduled-detail-actions">
          {canEditSchedule && dirty ? (
            <button disabled={pending || stale} type="submit">
              <Save size={15} />
              <span>Save</span>
            </button>
          ) : null}
          <button disabled={pending || row.definition.canRunNow === false} onClick={() => void onRun()} type="button">
            <RotateCcw size={15} />
            <span>Run now</span>
          </button>
          {!finished && <button disabled={pending} onClick={() => void onToggle()} type="button">
            {row.schedule.enabled ? <Pause size={15} /> : <Play size={15} />}
            <span>{row.schedule.enabled ? "Pause" : "Resume"}</span>
          </button>}
        </div>
        <button
          className="scheduled-open-chat"
          disabled={pending || !chatUrl}
          onClick={() => {
            if (chatUrl) void openExternalUrl(chatUrl, latestConversationId);
          }}
          type="button"
        >
          <span>Open hosted chat</span>
          <ExternalLink size={14} />
        </button>

        <DetailSection title="Runs">
          {runs.length === 0 ? (
            <p className="scheduled-no-runs">No runs yet.</p>
          ) : (
            <div className="scheduled-run-list">
              {runs.map((run) => (
                <ScheduleRunRow
                  key={run.id}
                  onOpen={() => {
                    if (webBaseUrl) {
                      void openExternalUrl(
                        hostedConversationUrl(webBaseUrl, run.conversationId),
                        run.conversationId
                      );
                    }
                  }}
                  run={run}
                />
              ))}
            </div>
          )}
        </DetailSection>
      </form>
    </ScheduleDetailPanel>
  );
}
