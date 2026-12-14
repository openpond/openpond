import "../../../../styles/labs/logs/logs.css";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWorkspaceDock } from "../../../workspace/dock/workspace-dock-context";
import { ErrorToast } from "../../../common/ErrorToast";
import { ApiRequestError, type ClientConnection } from "../../../../api/api-client";
import { connectionQueryScope } from "../../../../lib/query-scope";
import { useProjectLearningScope } from "../../../../hooks/useProjectLearningScope";
import { useProjectMemberships } from "../../../../hooks/useProjectMemberships";
import { isProjectEvaluation, isProjectExecution } from "../project-experiment-scope";
import { createWorkspaceApi } from "../workspace-api";
import { scopedAgentLogIdentities } from "./agent-log-sources";
import { projectAgentLabel, useProjectAgents } from "../../../ponder/project-agents";
import type { AgentLogTailStore } from "./WorkspaceAgentLogs";
import type { WorkspaceLogScope } from "./WorkspaceLogCatalog";
import { evaluationEntry, trainingEntry, WorkspaceLogEntries, type LogPreferencesStore } from "./WorkspaceLogEntries";
import { agentLogQueryKey, isDeviceLocalEvaluation, logViewKey, useEvaluationDiagnosticPages, useTrainingLogHistory, useTrainingLogSnapshot, type AgentLogSource, type EvaluationLogSource, type LogSource, type RunLogSource, type TrainingLogSource } from "./workspace-log-sources";

const WorkspaceLogCatalog = lazy(() =>
  import("./WorkspaceLogCatalog").then(module => ({ default: module.WorkspaceLogCatalog })),
);
const WorkspaceAgentLogs = lazy(() =>
  import("./WorkspaceAgentLogs").then(module => ({ default: module.WorkspaceAgentLogs })),
);

export type { LogSource } from "./workspace-log-sources";
type SourcePin = { source: LogSource; projectKey: string | null; projectLabel: string };
type SourceLink = { source: LogSource; projectKey: string | null; exactKey: string | null };
export type LogWorkspaceSession = { pin: SourcePin | null; link: SourceLink | null; preferences: LogPreferencesStore; agentTails: AgentLogTailStore };
type Registration = { source: RunLogSource; origin: "route" | "results" };
type Controls = {
  open: (source: LogSource) => void;
  agent: (id: string) => AgentLogSource | undefined;
  openProjectAgent: (id: string, createdAt: string) => void;
  follow: (registration: Registration, owner: string) => void;
  clear: (owner: string) => void;
};
const ControlsContext = createContext<Controls | null>(null);
export const useRunLogs = () => useContext(ControlsContext);
export const ResultsLogOwner = createContext(false);
const View = createContext<ReactNode>(null);
export function WorkspaceLogs() {
  return <Suspense fallback={<p role="status">Loading logs…</p>}>{useContext(View)}</Suspense>;
}

/** Connect verified detail routes without widening the selected run on unmount. */
export function useFollowRunLogs(source: RunLogSource | null, origin?: Registration["origin"]) {
  const controls = useRunLogs();
  const inResultsPane = useContext(ResultsLogOwner);
  const registrationOrigin = origin ?? (inResultsPane ? "results" : "route");
  const owner = useId();
  const key = source && logViewKey(source);
  const follow = controls?.follow;
  const clear = controls?.clear;
  useEffect(() => {
    if (source) follow?.({ source, origin: registrationOrigin }, owner);
    return () => clear?.(owner);
  }, [key, follow, clear, owner, registrationOrigin]);
}

const catalogTabs = [["all", "All"], ["evaluation", "Evaluations"], ["training", "Training"], ["agent", "Agents"]] as const;
type CatalogTab = typeof catalogTabs[number][0];
type LogTab = CatalogTab | "app" | "run" | "pinned";

export function LogSources({ children, diagnostics, scope, deviceConnection, projectAgentConnection, active, session, exactRoute, resultsActive }: {
  children: ReactNode;
  diagnostics: ReactNode;
  scope: WorkspaceLogScope | null;
  deviceConnection: ClientConnection | null;
  projectAgentConnection: ClientConnection | null;
  session: LogWorkspaceSession;
  active: boolean;
  exactRoute: { id: string; location?: "local" | "hosted"; passId?: string } | null;
  resultsActive: boolean;
}) {
  const dock = useWorkspaceDock();
  const queryClient = useQueryClient();
  const project = useProjectLearningScope();
  const { scope: membership, owner, available, inventoryBlock, authorityLost, error: membershipError } = useProjectMemberships();
  const visible = active && dock.isVisible("logs");
  const resultsVisible = active && dock.isVisible("results");
  const [following, setFollowing] = useState<Record<string, Registration>>({});
  const [linked, setLinked] = useState(session.link);
  const [savedPin, setPin] = useState(session.pin);
  const [selectedTab, setTab] = useState<LogTab>(session.link ? "run" : session.pin ? "pinned" : "all");
  const localKey = project.projectKey?.startsWith("local:") && membership?.actorId && available && !inventoryBlock && !authorityLost
    && !scope?.modelIds && !scope?.benchmark ? project.projectKey : null;
  const localCatalog = useProjectAgents(projectAgentConnection, owner, localKey, visible && selectedTab !== "app");
  const localApi = useMemo(() => projectAgentConnection && localKey && membership?.actorId
    ? createWorkspaceApi(projectAgentConnection, { accountKey: owner, actorId: membership.actorId,
      teamId: membership.teamId ?? "", projectId: localKey.slice("local:".length), executionLocation: "local" }) : null,
  [projectAgentConnection, localKey, membership?.actorId, membership?.teamId, owner]);
  const localAgent = useCallback((id: string, createdAt: string): AgentLogSource | undefined => localApi && localKey
    ? { kind: "agent", projectAgent: true, api: localApi, id, projectKey: localKey, label: projectAgentLabel(id, createdAt) } : undefined,
  [localApi, localKey]);
  const exactKey = exactRoute ? JSON.stringify([exactRoute.id, exactRoute.location, exactRoute.passId]) : null;
  const updateLink = useCallback((link: SourceLink | null) => {
    session.link = link;
    setLinked(link);
  }, [session]);
  const agentSources = useMemo((): AgentLogSource[] => {
    if (localKey) return localCatalog.error ? [] : (localCatalog.data?.agents ?? []).flatMap(({ id, createdAt }) => {
      const source = localAgent(id, createdAt);
      return source ? [source] : [];
    });
    if (!scope || authorityLost || scope.modelIds || scope.benchmark) return [];
    return scopedAgentLogIdentities(scope.agentSessions ?? [], membership)
      .filter(source => !project.projectKey || source.projectKey === project.projectKey)
      .map(source => ({ ...source, kind: "agent", api: createWorkspaceApi(scope.connection, {
        accountKey: scope.accountKey, actorId: scope.actorId, teamId: scope.teamId,
        projectId: source.projectKey.slice("training:".length), executionLocation: "local",
      }) }));
  }, [scope?.connection, scope?.agentSessions, scope?.accountKey, scope?.actorId, scope?.teamId,
    scope?.modelIds, scope?.benchmark, membership, project.projectKey, authorityLost, localAgent, localCatalog.data, localCatalog.error, localKey]);
  function sameOwner(source: LogSource) {
    return Boolean(scope && source.api.teamId === scope.teamId &&
      source.api.actorId === scope.actorId && connectionQueryScope(source.api.connection) === connectionQueryScope(scope.connection));
  }
  function canRead(source: LogSource) {
    if (authorityLost) return false;
    if (source.kind === "agent" && source.projectAgent) return agentSources.some(candidate =>
      candidate.projectAgent && candidate.id === source.id && candidate.api.key === source.api.key);
    // Device ownership is resolved by the exact Results read. Its connection is
    // valid only on Home and never admits a hosted catalog or Project source.
    if (isDeviceLocalEvaluation(source)) return Boolean(deviceConnection && !project.projectKey &&
      source.api.location === "local" && !source.api.projectId &&
      connectionQueryScope(source.api.connection) === connectionQueryScope(deviceConnection));
    if (!scope || !sameOwner(source)) return false;
    if (source.kind === "agent") return agentSources.some(candidate => candidate.id === source.id && candidate.projectKey === source.projectKey);
    if (source.kind === "training" && source.executionProjectId &&
      project.deviceTrainingRunProject(source.id, source.modelProjectId) === source.executionProjectId) return true;
    if (scope.projectId && source.executionProjectId !== scope.projectId) return false;
    return source.kind === "training" ? isProjectExecution(project, source.executionProjectId)
      : isProjectEvaluation(project, source.api.location, source);
  }
  const pinnedElsewhere = Boolean(savedPin && savedPin.projectKey !== project.projectKey);
  // Explicit hosted pins can retain their original project. Their exact endpoint
  // must authorize that project again before showing any cached evidence.
  const pin = savedPin && !authorityLost && (pinnedElsewhere
    ? savedPin.source.kind !== "agent" && savedPin.source.api.location === "hosted" && sameOwner(savedPin.source)
    : canRead(savedPin.source)) ? savedPin.source : null;
  const switchedRun = exactRoute && linked && linked.exactKey !== exactKey &&
    (linked.source.id !== exactRoute.id || exactRoute.location && linked.source.api.location !== exactRoute.location ||
      linked.source.kind !== "training" && linked.source.kind !== "agent" && linked.source.passId !== exactRoute.passId);
  const expiredLink = Boolean(linked && (switchedRun || linked.source.kind === "agent" && linked.source.projectAgent && linked.projectKey !== localKey ||
    (isDeviceLocalEvaluation(linked.source) || scope && linked.projectKey !== project.projectKey) && !canRead(linked.source)));
  const explicit = linked && !expiredLink && canRead(linked.source) ? linked.source : null;
  const trainingAvailable = !scope?.benchmark && (!scope?.modelIds || Boolean(scope.modelIds.hosted));
  const tab = selectedTab === "run" && expiredLink ? pin ? "pinned" : "all"
    : selectedTab === "pinned" && !pin || selectedTab === "agent" && !agentSources.length ||
      selectedTab === "training" && !trainingAvailable ? "all" : selectedTab;
  useEffect(() => {
    if (!expiredLink) return;
    updateLink(null);
    setTab(tab);
  }, [expiredLink, tab, updateLink]);
  const follow = useCallback((registration: Registration, owner: string) => {
    setFollowing(previous => ({ ...previous, [owner]: registration }));
  }, []);
  const clear = useCallback((owner: string) => {
    setFollowing(previous => {
      if (!previous[owner]) return previous;
      const next = { ...previous };
      delete next[owner];
      return next;
    });
  }, []);
  const reveal = dock.reveal;
  const open = useCallback((source: LogSource) => {
    updateLink({ source, projectKey: project.projectKey, exactKey });
    setTab("run");
    reveal("logs");
  }, [exactKey, project.projectKey, reveal, updateLink]);
  const scopedCurrent = scope || deviceConnection ? Object.values(following).reverse().find(({ origin, source }) => {
    if (!canRead(source)) return false;
    const modelId = scope?.modelIds?.[source.api.location];
    if (scope?.modelIds && (!modelId || source.modelProjectId !== modelId)) return false;
    if (scope?.benchmark && (source.kind === "training" || source.api.location !== scope.benchmark.location ||
        (source.id !== scope.benchmark.id && source.sourceBenchmarkId !== scope.benchmark.id))) return false;
    if (!exactRoute) return resultsVisible && origin === "results";
    const passId = source.kind === "training" ? undefined : source.passId;
    return (origin === "route" || resultsActive) && source.id === exactRoute.id && passId === exactRoute.passId &&
      (!exactRoute.location || source.api.location === exactRoute.location);
  })?.source ?? null : null;
  const run = explicit ?? scopedCurrent;
  const isCatalog = tab === "all" || tab === "evaluation" || tab === "training" || tab === "agent";
  const matchingKind = tab === "all" || (scopedCurrent?.kind ?? "evaluation") === tab;
  const source = tab === "pinned" ? pin : tab === "run" ? run : matchingKind ? scopedCurrent : null;
  const currentName = source ? logViewKey(source) : "";
  const mountedProjectAgentKey = visible && source?.kind === "agent" && source.projectAgent ? currentName : null;
  const controls = useMemo(() => ({
    open, follow, clear, agent: (id: string) => agentSources.find(source => source.id === id),
    openProjectAgent(id: string, createdAt: string) {
      const agent = localAgent(id, createdAt);
      if (!agent) return;
      if (mountedProjectAgentKey === logViewKey(agent)) {
        void queryClient.invalidateQueries({ queryKey: agentLogQueryKey(agent), exact: true, type: "active" }, { cancelRefetch: false });
      }
      open(agent);
    },
  }), [open, follow, clear, agentSources, localAgent, mountedProjectAgentKey, queryClient]);
  const missingExactRun = (exactRoute || scopedCurrent) && isCatalog && !source;
  const catalogName = scope ? JSON.stringify([scope.accountKey, scope.teamId, scope.projectId, project.projectKey,
    scope.modelIds, scope.benchmark, tab]) : "";
  function updatePin(source: LogSource | null) {
    const next = source ? { source, projectKey: project.projectKey, projectLabel: scope?.label ?? "Workspace logs" } : null;
    session.pin = next;
    setPin(next);
  }
  return (
    <ControlsContext.Provider value={controls}>
      <View.Provider value={
        <div className="workspace-log-view">
          <header className="workspace-log-header">
            <nav className="workspace-log-controls" aria-label="Log sources">
              {catalogTabs.filter(([id]) => (id !== "training" || trainingAvailable) &&
                (id !== "agent" || agentSources.length > 0)).map(([id, label]) => (
                <button type="button" key={id} aria-pressed={tab === id} onClick={() => { updateLink(null); setTab(id); }}>{label}</button>
              ))}
              {(run || tab === "run") && <button type="button" aria-pressed={tab === "run"} onClick={() => setTab("run")}>Run</button>}
              {pin && <button type="button" aria-pressed={tab === "pinned"} onClick={() => setTab("pinned")}>Pinned</button>}
              <button type="button" aria-pressed={tab === "app"} onClick={() => setTab("app")}>App</button>
            </nav>
            {source && <div className="workspace-log-controls">
              <span className="workspace-log-scope" title={source.id}>{source.label || source.id}
                {tab === "pinned" && pinnedElsewhere ? ` (${savedPin?.projectLabel})` : ""}</span>
              {tab === "pinned" ? <button type="button" onClick={() => { updatePin(null); updateLink(null); setTab("all"); }}>Resume following</button>
                : pin ? null : <button type="button" onClick={() => { updatePin(source); updateLink(null); setTab("pinned"); }}>Pin source</button>}
              {explicit && tab === "run" && <button type="button" onClick={() => { updateLink(null); setTab(pin ? "pinned" : "all"); }}>Close run</button>}
            </div>}
          </header>
          {visible && tab !== "app" && project.projectKey && membershipError ? (
            <ErrorToast error={membershipError} prefix="Project log scope" />
          ) : null}
          {visible && localKey && tab !== "app" && <ErrorToast error={localCatalog.error} prefix="Project agent logs" />}
          {!visible ? null : tab === "app" ? <>
            <p className="workspace-log-note">Installation diagnostics across workspaces</p>
            {visible ? diagnostics : null}
          </> : source ? source.kind === "agent"
            ? <WorkspaceAgentLogs key={currentName} source={source} name={currentName} memory={session.preferences} tails={session.agentTails} />
            : source.kind === "training"
            ? <ExactTrainingLogs key={JSON.stringify([currentName, tab === "all"])} source={source} visible={visible} name={currentName} memory={session.preferences} revalidate={tab === "pinned" && pinnedElsewhere} />
            : <ExactEvaluationLogs key={currentName} source={source} visible={visible} name={currentName} memory={session.preferences} open={open} revalidate={tab === "pinned" && pinnedElsewhere} />
          : authorityLost ? null
          : scope?.modelIds && !scope.modelIds.local && !scope.modelIds.hosted ? (
            <p className="workspace-log-note">Verified log sources are unavailable for this model.</p>
          )
          : missingExactRun ? <p className="workspace-log-note">{!scopedCurrent
            ? "Verified diagnostics are unavailable for this selection." : "This source does not have entries for the selected run."}</p>
          : !scope && localKey && isCatalog ? <>
            {agentSources.map(agent => <button key={agent.id} type="button" onClick={() => open(agent)}>{agent.label}</button>)}
            {!agentSources.length && !localCatalog.isFetching && <p className="workspace-log-note">No Project agents have logs yet.</p>}
          </>
          : scope && isCatalog ? <>
            <p className="workspace-log-note">{scope.label}</p>
            <WorkspaceLogCatalog key={catalogName} scope={scope} tab={tab} name={catalogName} memory={session.preferences} open={open} agentSources={agentSources} />
          </> : <p className="workspace-log-note">{tab === "run" ? "Select a verified run in Results." : "Scoped logs are unavailable for this selection."}</p>}
        </div>
      }>{children}</View.Provider>
    </ControlsContext.Provider>
  );
}

type ExactProps = { visible: boolean; name: string; memory: LogPreferencesStore; revalidate: boolean };
type ExactTrainingProps = ExactProps & { source: TrainingLogSource };
function ExactTrainingLogs(props: ExactTrainingProps) {
  const [history, setHistory] = useState(false);
  return <>
    {props.source.api.actorId && <nav className="workspace-log-controls" aria-label="Training log view">
      <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>Recent snapshot</button>
      <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>Retained history</button>
    </nav>}
    {history && props.source.api.actorId ? <RetainedTrainingLogs {...props} /> : <TrainingLogSnapshot {...props} />}
  </>;
}

function TrainingLogSnapshot({ source, visible, name, memory, revalidate }: ExactTrainingProps) {
  const [openedAt] = useState(Date.now);
  const [refreshing, setRefreshing] = useState(memory.get(name)?.refreshing ?? false);
  const query = useTrainingLogSnapshot(source, visible, refreshing, revalidate);
  const entries = query.error || revalidate && query.dataUpdatedAt < openedAt ? [] : (query.data ?? []).map(entry => trainingEntry(source, entry));
  return <WorkspaceLogEntries name={name} memory={memory} visible={visible} entries={entries}
    error={query.error} loading={query.isFetching} refresh={() => void query.refetch()}
    note="Run-level hosted training snapshot. Shows up to 200 recent entries."
    refreshing={refreshing} toggleRefresh={() => setRefreshing(value => !value)} />;
}

function RetainedTrainingLogs({ source, visible, name, memory }: ExactTrainingProps) {
  const view = useId();
  const queryClient = useQueryClient();
  const { query, queryKey } = useTrainingLogHistory(source, visible, view);
  const needsRestart = query.error instanceof ApiRequestError && [401, 403, 404, 409].includes(query.error.status);
  const retryPage = query.isFetchNextPageError && !needsRestart;
  const pages = !query.error || retryPage ? query.data?.pages ?? [] : [];
  const entries = pages.flatMap(page => page.items.map(entry => trainingEntry(source, {
    id: String(entry.sequence), at: entry.createdAt, level: entry.level, message: entry.message,
  })));
  return <>
    <div className="workspace-log-controls"><button type="button" disabled={query.isFetching}
      onClick={() => void queryClient.resetQueries({ queryKey, exact: true })}>Restart history</button></div>
    <WorkspaceLogEntries name={`${name}:history`} memory={memory} visible={visible} entries={entries} chronological
      error={query.error} loading={query.isFetching} refreshing={false}
      more={(!query.error || retryPage) && query.hasNextPage ? {
        label: "Load next page", action: () => void query.fetchNextPage(),
      } : undefined}
      note="Run-level retained training logs, oldest first. A running job can change this order." />
  </>;
}

function ExactEvaluationLogs({ source, visible, name, memory, open, revalidate }: ExactProps & { source: EvaluationLogSource; open: (source: EvaluationLogSource) => void }) {
  const [openedAt] = useState(Date.now);
  const [refreshing, setRefreshing] = useState(memory.get(name)?.refreshing ?? false);
  const query = useEvaluationDiagnosticPages(source, visible, refreshing, revalidate);
  const pages = query.error || revalidate && query.dataUpdatedAt < openedAt ? [] : query.data?.pages ?? [];
  const events = pages.flatMap(page => page.events);
  const scopedEvents = events.filter(event => {
    if (source.attempt !== undefined && event.attempt !== source.attempt) return false;
    if (source.taskId && event.taskId !== null && event.taskId !== source.taskId) return false;
    if (source.receiptId && event.receiptId !== undefined) return event.receiptId === source.receiptId;
    if (source.receiptId) return source.taskIdIsUnique === true && event.taskId === source.taskId;
    return !source.taskId || event.taskId === source.taskId;
  });
  const filtered = Boolean(source.taskId || source.receiptId || source.attempt !== undefined);
  const receiptScoped = source.api.location === "local" && Boolean(source.receiptId);
  const eventScope = receiptScoped ? "case" : "run";
  const more = query.hasNextPage && pages.at(-1)?.nextEventCursor != null;
  const attributedByTask = source.receiptId && scopedEvents.some(event => event.receiptId === undefined);
  const note = [source.api.location === "local" ? "Desktop evaluation." : "Hosted evaluation.",
    receiptScoped ? "Retained case events." : filtered ? "Filtering retained run-level events." : "Retained run-level events.",
    source.passId && `Selected scoring pass ${source.passId}. Events cover the original execution.`,
    source.taskId && `Selected task ${source.taskId}.`,
    source.receiptId && `Selected case receipt ${source.receiptId}.`,
    source.attempt !== undefined && `Selected attempt ${source.attempt}.`,
    source.receiptId && source.attempt === undefined && "Case view includes entries from any retained attempt.",
    attributedByTask && "Entries without a receipt match a task that appears once in this run.",
    filtered && pages.length > 0 && !scopedEvents.length && (more
      ? "No matching attribution on the loaded pages."
      : "The loaded events do not establish this selection. View the whole run for run-level events."),
    pages[0] && `${new Set(events.map(event => event.id)).size} of ${pages[0].eventCount} ${eventScope} events loaded.`,
  ].filter(Boolean).join(" ");
  return <>
    {filtered && <div className="workspace-log-controls"><button type="button"
      onClick={() => open({ ...source, taskId: undefined, receiptId: undefined, taskIdIsUnique: undefined, attempt: undefined })}>Show whole run</button></div>}
    <WorkspaceLogEntries name={name} memory={memory} visible={visible} entries={scopedEvents.map(event => evaluationEntry(source, event))}
      error={query.error} loading={query.isFetching} refresh={() => void query.refetch()}
      note={note}
      more={more ? { label: "Load more retained events", action: () => void query.fetchNextPage() } : undefined}
      refreshing={refreshing} toggleRefresh={() => setRefreshing(value => !value)} />
  </>;
}
