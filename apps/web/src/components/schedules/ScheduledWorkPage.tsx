import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { DropdownSelect } from "../DropdownSelect";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHydratedClientChoice } from "../../lib/client-choice-storage";
import { connectionQueryScope } from "../../lib/query-scope";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  HostedSavedWorkRun,
  HostedSavedWorkSchedule,
  LocalAgentSchedule,
  SavedWorkRecurrence,
  SavedWorkWeekday,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { isApiAccessDenied } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { localScheduleRunsKey } from "../../hooks/useLocalAgentSchedules";
import { useActivity } from "./ActivityMonitor";
import { ActivityDetail } from "./ActivityDetail";
import { ActivityTable } from "./ActivityTable";
import { running } from "./activity-records";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { ProjectAgentActions } from "../ponder/ProjectAgentActions";
import { useConnectionStatus } from "../../hooks/useConnectionStatus";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { automationInWorkProject } from "../../lib/project-work-attribution";
import {
  readScheduledWorkViewMode,
  writeScheduledWorkViewMode,
  type ScheduledWorkViewMode,
} from "../../lib/scheduled-work-view-preference";
import {
  ChevronDown,
  ExternalLink,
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
import {
  ScheduledWorkCalendar,
  type ScheduledCalendarItem,
} from "./ScheduledWorkCalendar";
import { ChatWorkflowDetail } from "./ChatWorkflowDetail";
import { ProfileWorkflowDetail } from "./ProfileWorkflowDetail";
import { HostedPromptRevision } from "./HostedPromptRevision";
import { frequencyOptions } from "./automation-timing";
import { LocalAutomationEditor } from "./LocalAutomationEditor";
import { subscribeAutomationDraftIntent, type DraftIntent } from "../../lib/automation-draft-intent";
import { requestDesktopViewChange } from "../labs/lab-primary-tab-state";
import {
  calendarItemForRow,
  chatWorkflowKey,
  hostedScheduleKey,
  localScheduleCadence,
  localScheduleKey,
  profileWorkflowKey,
  scheduledRows,
  type ScheduledRow,
} from "./scheduleRowLogic";
import {
  capitalize,
  formatScheduledRunAt,
} from "./scheduledWorkFormatting";
export { formatScheduledRunAt } from "./scheduledWorkFormatting";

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
  const { recovery } = useConnectionStatus(connection);
  const priorRecovery = useRef(recovery);
  const inventory = useActivity();
  const { savedWork, chatWorkflows, localSchedules } = inventory;
  const localAvailable = !projectKey || projectKey.startsWith("local:");
  const dock = useWorkspaceDock();
  const scheduled = dock.resume["agents.section"] !== "running";
  const filter = dock.resume["agents.filter"] ?? "all";
  const records = scheduled ? inventory.scheduled : inventory.activity;
  const count = records.filter(running).length;
  const displayed = records.filter(row => {
    if (filter === "models") return row.source === "model";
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
    enabled: active && !projectKey,
    retry: false,
  });
  const profileCatalog = projectKey || isApiAccessDenied(profile.error) ? null : profile.data ?? null;
  const profileLoading = !projectKey && profile.isLoading;
  const loading = savedWork.loading || (localAvailable && localSchedules.loading) || chatWorkflows.loading || profileLoading;
  const unavailable = (!projectKey && (savedWork.unavailable || profile.isError)) ||
    (localAvailable && localSchedules.unavailable) || chatWorkflows.unavailable;
  const [viewMode, setViewMode] = useState<ScheduledWorkViewMode>(
    readScheduledWorkViewMode,
  );
  useHydratedClientChoice(() => setViewMode(readScheduledWorkViewMode()));
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [selectedScheduleKey, setSelectedScheduleKey] = useState<string | null>(null);
  const [authoring, setAuthoring] = useState<DraftIntent | null>(null);
  const discardGuard = useRef<(() => boolean) | null>(null);
  const previousProject = useRef(projectKey);
  const selectionInScope = previousProject.current === projectKey && inventory.enabled ? selectedScheduleKey : null;
  const rows = useMemo(
    () => projectKey ? [] : scheduledRows(savedWork.definitions),
    [projectKey, savedWork.definitions]
  );
  const scopedChatWorkflows = useMemo(() => chatWorkflows.workflows.filter(workflow =>
    !projectKey || automationInWorkProject(workflow, projectKey, scope)), [chatWorkflows.workflows, projectKey, scope]);
  const scopedLocalSchedules = useMemo(() => localSchedules.schedules.filter(schedule =>
    !projectKey || projectKey === `local:${schedule.localProjectId}`), [localSchedules.schedules, projectKey]);
  const selectedActivity = selectionInScope?.startsWith("apps:")
    ? inventory.scheduled.find(row => row.key === selectionInScope.slice(5))
    : inventory.activity.find(row => row.source !== "timer" && row.key === selectionInScope);
  const handledRequest = useRef<typeof selectionRequest>(undefined);
  useEffect(() => {
    if (!active || !selectionRequest || handledRequest.current === selectionRequest) return;
    handledRequest.current = selectionRequest;
    selectSchedule("worker:" + selectionRequest.sessionId);
  }, [active, selectionRequest]);
  const selectedHosted =
    rows.find((row) => hostedScheduleKey(row) === selectionInScope) ?? null;
  const creatingDraft = selectionInScope === "new-draft";
  const editingLocal = scopedChatWorkflows.find((workflow) => selectionInScope === `edit-local:${workflow.id}`);
  const selectedLocal =
    scopedLocalSchedules.find(
      (schedule) => localScheduleKey(schedule.id) === selectionInScope
    ) ?? null;
  const selectedChat =
    scopedChatWorkflows.find(
      (workflow) => chatWorkflowKey(workflow.id) === selectionInScope,
    ) ?? null;
  const selectedProfile = profileCatalog?.workflows.find(
    (entry) => profileWorkflowKey(entry.workflow.id) === selectionInScope,
  ) ?? null;
  const selectedRuns = selectedHosted
    ? savedWork.runs.filter((run) => run.scheduleId === selectedHosted.schedule.id && run.teamId === selectedHosted.definition.teamId)
    : [];
  const calendarItems: ScheduledCalendarItem[] = displayed.flatMap(row =>
    row.source === "timer" ? [calendarItemForRow(row.item)] : []);

  useErrorToast(active ? savedWork.error : null, { prefix: "Workflows" });
  useErrorToast(active && localAvailable ? localSchedules.error : null, { prefix: "Local schedules" });
  useErrorToast(active ? chatWorkflows.error : null, { prefix: "Chat workflows" });
  useErrorToast(active && !projectKey ? profile.error : null, { prefix: "Profile workflows" });

  useEffect(() => {
    if (previousProject.current === projectKey) return;
    previousProject.current = projectKey;
    setSelectedScheduleKey(null);
    setAuthoring(null);
    onDetailOpenChange(false);
  }, [onDetailOpenChange, projectKey]);

  useEffect(() => {
    if (!creatingDraft && !detailOpen && selectedScheduleKey) setSelectedScheduleKey(null);
  }, [creatingDraft, detailOpen, selectedScheduleKey]);

  useEffect(() => {
    if (priorRecovery.current === recovery) return;
    priorRecovery.current = recovery;
    if (!connection) return;
    void chatWorkflows.invalidate();
    if (localAvailable) void localSchedules.invalidate();
    if (!projectKey && hostedAvailable) void savedWork.invalidate();
    if (!projectKey && selectedProfileKey) void queryClient.invalidateQueries({ queryKey: profileKey, exact: true });
  }, [chatWorkflows, connection, hostedAvailable, localAvailable, localSchedules, profileKey, projectKey,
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
      setSelectedScheduleKey(key);
      onDetailOpenChange(key !== "new-draft");
    });
  }

  function closeDetail() {
    void requestDesktopViewChange(() => {
      if (discardGuard.current?.() === false) return;
      setSelectedScheduleKey(null);
      onDetailOpenChange(false);
    });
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
        localAvailable ? localSchedules.refresh() : Promise.resolve(),
        chatWorkflows.refresh(),
        connection && selectedProfileKey && !projectKey ? profile.refetch({ cancelRefetch: false }) : Promise.resolve(),
      ]);
    } finally {
      setManualRefreshing(false);
    }
  }

  const showScheduleRetry = unavailable || inventory.unavailable.length > 0;
  const section = scheduled ? "scheduled" : "running";
  const heading = scheduled ? "Scheduled" : "All activity";

  return (
    <section
      aria-label={heading}
      className={`scheduled-work-view${selectedActivity || selectedHosted || selectedLocal || selectedChat || selectedProfile || editingLocal ? " detail-open" : ""}${detailExpanded ? " detail-expanded" : ""}`}
    >
      <div className="scheduled-work-scroll">
        <div className="scheduled-work-content">
          <header className="scheduled-work-header" aria-label="Automation controls">
            <div className="activity-heading">
              <DropdownSelect label="Activity view" compact floating topLayer value={section}
                triggerContent={<><strong>{heading}</strong><ChevronDown size={14} /></>}
                options={[{ value: "scheduled", label: "Scheduled" }, { value: "running", label: "All activity" }]}
                onChange={value => dock.setResume("agents", { section: value })} />
              <small>{count} running</small>
            </div>
            {scheduled && <DropdownSelect label="View" compact floating topLayer value={viewMode}
              options={[{ value: "list", label: "List" }, { value: "calendar", label: "Calendar" }]}
              onChange={value => selectViewMode(value as ScheduledWorkViewMode)} />}
            <DropdownSelect label="Filter" value={filter} compact floating topLayer
              options={[{ value: "all", label: "All states" }, { value: "running", label: "Running" },
                { value: "failed", label: "Failed" }, { value: "upcoming", label: "Upcoming" },
                ...(scheduled ? [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }] : [{ value: "models", label: "Models" }])]}
              onChange={value => dock.setResume("agents", { section, filter: value })} />
            {profileCatalog?.workflows.length ? <DropdownSelect label="Profile workflows" compact floating topLayer
              value={selectedProfile ? profileWorkflowKey(selectedProfile.workflow.id) : ""}
              options={[{ value: "", label: "Profile workflows" }, ...profileCatalog.workflows.map(entry => ({
                value: profileWorkflowKey(entry.workflow.id), label: entry.workflow.label,
              }))]} onChange={key => { if (key) selectSchedule(key); }} /> : null}
            {inventory.projectAccess && connection && projectKey && <ProjectAgentActions launchOnly
              connection={connection} owner={owner} projectKey={projectKey} key={JSON.stringify([owner, projectKey])} />}
            <button type="button" className="training-button" disabled={!connection}
              onClick={() => selectSchedule("new-draft")}>+ New automation</button>
            <WorkspaceActionButton label={showScheduleRetry ? "Retry schedules" : "Refresh schedules"}
              disabled={manualRefreshing || !connection || loading}
              icon={<RefreshCw className={manualRefreshing ? "scheduled-spin" : undefined} />}
              action={() => void refreshSchedules()} />
          </header>

          {inventory.unavailable.length > 0 && <p className="activity-note">Unavailable sources — {inventory.unavailable.join(", ")}</p>}
          {projectKey && <p className="activity-note">Showing this project. Clear the project to see unassigned cloud work.</p>}
          <section aria-busy={loading || inventory.loading} className="scheduled-list">
            {!connection ? <EmptyMessage>Connect to OpenPond to view activity.</EmptyMessage>
              : !inventory.enabled ? <EmptyMessage>Waiting for workspace access.</EmptyMessage>
              : (loading || (!scheduled && inventory.loading)) && !displayed.length ? <LoadingMessage label="Loading schedules" />
              : scheduled && viewMode === "calendar" ? <ScheduledWorkCalendar items={calendarItems}
                  onSelect={selectSchedule} selectedKey={selectedScheduleKey} />
              : !displayed.length ? <EmptyMessage>{filter !== "all" ? "No matches for this filter."
                : scheduled ? "Create an automation here or ask for one in Work." : "No activity in this view."}</EmptyMessage>
              : <ActivityTable rows={displayed} scheduled={scheduled} selected={selectionInScope} select={selectSchedule} />}
            {!scheduled && inventory.children.hasNextPage && <button type="button" className="training-button secondary"
              disabled={inventory.children.isFetchingNextPage} onClick={() => void inventory.children.fetchNextPage()}>Load earlier agents</button>}
          </section>
        </div>
      </div>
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
          reuse={creatingDraft && authoring?.reuse}
          hostedAvailable={hostedAvailable}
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
          key={`${hostedScheduleKey(selectedHosted)}:${selectedHosted.definition.version}:${selectedHosted.schedule.configurationVersion}`}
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
  const recurrence = recurrenceForEditor(row.schedule);
  const [name, setName] = useState(row.definition.name);
  const [prompt, setPrompt] = useState(row.definition.prompt);
  const [frequency, setFrequency] = useState<Frequency>(recurrence.kind);
  const [timeZone, setTimeZone] = useState(recurrence.timeZone);
  const [startDate, setStartDate] = useState(recurrence.startDate);
  const [localTime, setLocalTime] = useState(recurrence.localTime);
  const [weekday, setWeekday] = useState<SavedWorkWeekday>(
    recurrence.weekdays?.[0] ?? "monday"
  );
  const [dayOfMonth, setDayOfMonth] = useState(recurrence.dayOfMonth ?? 1);
  const canEditSettings = !row.definition.requiresDraftForSettings;
  const canEditSchedule = canEditSettings || (row.definition.runTarget !== "device" && Boolean(row.schedule.expression));
  const latestConversationId = runs[0]?.conversationId ?? null;
  const chatUrl = webBaseUrl
    ? hostedConversationUrl(webBaseUrl, latestConversationId)
    : null;
  const dirty =
    name !== row.definition.name ||
    prompt !== row.definition.prompt ||
    frequency !== recurrence.kind ||
    timeZone !== recurrence.timeZone ||
    startDate !== recurrence.startDate ||
    localTime !== recurrence.localTime ||
    weekday !== (recurrence.weekdays?.[0] ?? "monday") ||
    dayOfMonth !== (recurrence.dayOfMonth ?? 1);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEditSchedule) return;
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
              <span>{row.schedule.enabled ? "Active" : "Paused"}</span>
            </div>
          </div>
          <div className="scheduled-detail-header-controls">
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

        <DetailSection title="Task">
          <dl className="scheduled-detail-fields">
            <DetailField label="Workspace" value={row.definition.workspaceName} />
            <DetailField label="Target" value={row.definition.runTarget ? capitalize(row.definition.runTarget) : "Unknown"} />
            <DetailField label="Model" value={row.definition.modelId} />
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
        <DetailSection title="Schedule">
          <fieldset className="scheduled-field-grid" disabled={!canEditSchedule}>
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
            <label className="scheduled-field scheduled-field-wide">
              <span>Timezone</span>
              <input
                onChange={(event) => setTimeZone(event.target.value)}
                required
                value={timeZone}
              />
            </label>
          </fieldset>
          <p className="scheduled-next-run">
            Next run: {formatScheduledRunAt(row.schedule.nextRunAt, recurrence.timeZone)}
          </p>
        </DetailSection>

        <div className="scheduled-detail-actions">
          {canEditSchedule && dirty ? (
            <button disabled={pending} type="submit">
              <Save size={15} />
              <span>Save</span>
            </button>
          ) : null}
          <button disabled={pending || row.definition.canRunNow === false} onClick={() => void onRun()} type="button">
            <RotateCcw size={15} />
            <span>Run now</span>
          </button>
          <button disabled={pending} onClick={() => void onToggle()} type="button">
            {row.schedule.enabled ? <Pause size={15} /> : <Play size={15} />}
            <span>{row.schedule.enabled ? "Pause" : "Resume"}</span>
          </button>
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

function recurrenceForEditor(
  schedule: HostedSavedWorkSchedule
): SavedWorkRecurrence {
  return (
    schedule.recurrence ?? {
      version: 1,
      kind: "daily",
      timeZone: schedule.timeZone || localTimeZone(),
      startDate: todayDate(),
      localTime: "08:00",
      end: { kind: "never" },
    }
  );
}

function localScheduleInput(schedule: LocalAgentSchedule): string {
  const prompt = schedule.input.prompt;
  if (typeof prompt === "string" && prompt.trim()) return prompt.trim();
  return Object.keys(schedule.input).length > 0
    ? JSON.stringify(schedule.input, null, 2)
    : "No task input configured.";
}

export function hostedConversationUrl(
  webBaseUrl: string,
  conversationId: string | null
): string {
  const baseUrl = new URL(webBaseUrl);
  baseUrl.pathname = conversationId
    ? `/sandboxes/work/${encodeURIComponent(conversationId)}`
    : "/sandboxes/work";
  baseUrl.search = "";
  baseUrl.hash = "";
  return baseUrl.toString();
}

async function openExternalUrl(
  url: string,
  conversationId: string | null
): Promise<void> {
  const browser = window.openpond?.browser;
  if (browser?.openExternal) {
    const result = await browser.openExternal({
      conversationId: conversationId ?? "hosted-scheduled-work",
      url,
    });
    if (result.ok) return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
