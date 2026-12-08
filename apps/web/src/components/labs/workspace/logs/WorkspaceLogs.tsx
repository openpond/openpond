import "../../../../styles/labs/logs/logs.css";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useWorkspaceDock } from "../../../workspace/dock/workspace-dock-context";
import { connectionQueryScope } from "../../../../lib/query-scope";
import { useProjectLearningScope } from "../../../../hooks/useProjectLearningScope";
import { isProjectEvaluation, isProjectExecution } from "../project-experiment-scope";
import { WorkspaceLogCatalog, type WorkspaceLogScope } from "./WorkspaceLogCatalog";
import { evaluationEntry, trainingEntry, WorkspaceLogEntries, type LogPreferencesStore } from "./WorkspaceLogEntries";
import { logViewKey, useEvaluationDiagnosticPages, useTrainingLogSnapshot, type EvaluationLogSource, type LogSource, type TrainingLogSource } from "./workspace-log-sources";

export type { LogSource } from "./workspace-log-sources";
export type LogWorkspaceSession = { pin: LogSource | null; preferences: LogPreferencesStore };
type Registration = { source: LogSource; origin: "route" | "results" };
type Controls = { open: (source: LogSource) => void; follow: (registration: Registration, owner: string) => void; clear: (owner: string) => void };
const ControlsContext = createContext<Controls | null>(null);
export const useRunLogs = () => useContext(ControlsContext);
const View = createContext<ReactNode>(null);
export function WorkspaceLogs() {
  return <>{useContext(View)}</>;
}

/** Connect verified detail routes without widening the selected run on unmount. */
export function useFollowRunLogs(source: LogSource | null, origin: Registration["origin"] = "route") {
  const controls = useRunLogs();
  const owner = useId();
  const key = source && logViewKey(source);
  const follow = controls?.follow;
  const clear = controls?.clear;
  useEffect(() => {
    if (source) follow?.({ source, origin }, owner);
    return () => clear?.(owner);
  }, [key, follow, clear, owner, origin]);
}

const catalogTabs = [["all", "All"], ["evaluation", "Evaluations"], ["training", "Training"]] as const;
type CatalogTab = typeof catalogTabs[number][0];
type LogTab = CatalogTab | "app" | "run" | "pinned";

export function LogSources({ children, diagnostics, scope, active, session, exactRoute, resultsActive, navigationKey }: {
  children: ReactNode;
  diagnostics: ReactNode;
  scope: WorkspaceLogScope | null;
  session: LogWorkspaceSession;
  active: boolean;
  exactRoute: { id: string; location?: "local" | "hosted"; passId?: string } | null;
  resultsActive: boolean;
  navigationKey: string;
}) {
  const dock = useWorkspaceDock();
  const project = useProjectLearningScope();
  const visible = active && dock.isVisible("logs");
  const [following, setFollowing] = useState<Record<string, Registration>>({});
  const [linked, setLinked] = useState<{ source: LogSource; navigationKey: string } | null>(null);
  const [savedPin, setPin] = useState(session.pin);
  const [selectedTab, setTab] = useState<LogTab>(session.pin ? "pinned" : "all");
  function canRead(source: LogSource) {
    if (!scope || source.api.teamId !== scope.teamId || source.api.actorId !== scope.actorId ||
      connectionQueryScope(source.api.connection) !== connectionQueryScope(scope.connection)) return false;
    if (source.kind === "training" && source.executionProjectId &&
      project.deviceTrainingRunProject(source.id, source.modelProjectId) === source.executionProjectId) return true;
    if (scope.projectId && source.executionProjectId !== scope.projectId) return false;
    return source.kind === "training" ? isProjectExecution(project, source.executionProjectId)
      : isProjectEvaluation(project, source.api.location, source);
  }
  const pin = savedPin && canRead(savedPin) ? savedPin : null;
  const explicit = linked?.navigationKey === navigationKey && canRead(linked.source) ? linked.source : null;
  const expiredLink = Boolean(linked && !explicit);
  const tab = selectedTab === "run" && expiredLink ? pin ? "pinned" : "all"
    : selectedTab === "pinned" && !pin ? "all" : selectedTab;
  useEffect(() => {
    if (!expiredLink) return;
    setLinked(null);
    setTab(tab);
  }, [expiredLink, tab]);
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
    setLinked({ source, navigationKey });
    setTab("run");
    reveal("logs");
  }, [navigationKey, reveal]);
  const controls = useMemo(() => ({ open, follow, clear }), [open, follow, clear]);
  const scopedCurrent = scope ? Object.values(following).reverse().find(({ origin, source }) => {
    if (!canRead(source)) return false;
    if (!exactRoute) return resultsActive && origin === "results";
    const passId = source.kind === "training" ? undefined : source.passId;
    return origin === "route" && source.id === exactRoute.id && passId === exactRoute.passId &&
      (!exactRoute.location || source.api.location === exactRoute.location);
  })?.source ?? null : null;
  const run = explicit ?? scopedCurrent;
  const isCatalog = tab === "all" || tab === "evaluation" || tab === "training";
  const matchingKind = tab === "all" || (scopedCurrent?.kind ?? "evaluation") === tab;
  const source = tab === "pinned" ? pin : tab === "run" ? run : matchingKind ? scopedCurrent : null;
  const currentName = source ? logViewKey(source) : "";
  const missingExactRun = exactRoute && isCatalog && !source;
  const catalogName = scope ? JSON.stringify([scope.accountKey, scope.teamId, scope.projectId, project.projectKey,
    scope.modelIds, scope.benchmark, tab]) : "";
  function updatePin(source: LogSource | null) {
    session.pin = source;
    setPin(source);
  }
  return (
    <ControlsContext.Provider value={controls}>
      <View.Provider value={
        <div className="workspace-log-view">
          <header className="workspace-log-header">
            <nav className="workspace-log-controls" aria-label="Log sources">
              {catalogTabs.filter(([id]) => id !== "training" || !scope?.benchmark && (!scope?.modelIds || scope.modelIds.hosted)).map(([id, label]) => (
                <button type="button" key={id} aria-pressed={tab === id} onClick={() => { setLinked(null); setTab(id); }}>{label}</button>
              ))}
              {(run || tab === "run") && <button type="button" aria-pressed={tab === "run"} onClick={() => setTab("run")}>Run</button>}
              {pin && <button type="button" aria-pressed={tab === "pinned"} onClick={() => setTab("pinned")}>Pinned</button>}
              <button type="button" aria-pressed={tab === "app"} onClick={() => setTab("app")}>App</button>
            </nav>
            {source && <div className="workspace-log-controls">
              <span className="workspace-log-scope" title={source.id}>{source.label || source.id}</span>
              {tab === "pinned" ? <button type="button" onClick={() => { updatePin(null); setLinked(null); setTab("all"); }}>Resume following</button>
                : pin ? null : <button type="button" onClick={() => { updatePin(source); setTab("pinned"); }}>Pin source</button>}
              {explicit && tab === "run" && <button type="button" onClick={() => { setLinked(null); setTab(pin ? "pinned" : "all"); }}>Close run</button>}
            </div>}
          </header>
          {!visible ? null : tab === "app" ? <>
            <p className="workspace-log-note">Installation diagnostics across workspaces</p>
            {visible ? diagnostics : null}
          </> : source ? source.kind === "training"
            ? <ExactTrainingLogs key={currentName} source={source} visible={visible} name={currentName} memory={session.preferences} />
            : <ExactEvaluationLogs key={currentName} source={source} visible={visible} name={currentName} memory={session.preferences} open={open} />
          : missingExactRun ? <p className="workspace-log-note">{!scopedCurrent
            ? "Verified diagnostics are unavailable for this selection." : "This source does not have entries for the selected run."}</p>
          : scope && isCatalog ? <>
            <p className="workspace-log-note">{scope.label}</p>
            <WorkspaceLogCatalog key={catalogName} scope={scope} tab={tab} name={catalogName} memory={session.preferences} open={open} />
          </> : <p className="workspace-log-note">{tab === "run" ? "Select a verified run in Results." : "Scoped logs are unavailable for this selection."}</p>}
        </div>
      }>{children}</View.Provider>
    </ControlsContext.Provider>
  );
}

type ExactProps = { visible: boolean; name: string; memory: LogPreferencesStore };
function ExactTrainingLogs({ source, visible, name, memory }: ExactProps & { source: TrainingLogSource }) {
  const [refreshing, setRefreshing] = useState(memory.get(name)?.refreshing ?? false);
  const query = useTrainingLogSnapshot(source, visible, refreshing);
  const entries = query.error ? [] : (query.data ?? []).map(entry => trainingEntry(source, entry));
  return <WorkspaceLogEntries name={name} memory={memory} visible={visible} entries={entries}
    error={query.error} loading={query.isFetching} refresh={() => void query.refetch()}
    note="Hosted training snapshot. Shows up to 200 recent entries."
    refreshing={refreshing} toggleRefresh={() => setRefreshing(value => !value)} />;
}

function ExactEvaluationLogs({ source, visible, name, memory, open }: ExactProps & { source: EvaluationLogSource; open: (source: EvaluationLogSource) => void }) {
  const [refreshing, setRefreshing] = useState(memory.get(name)?.refreshing ?? false);
  const query = useEvaluationDiagnosticPages(source, visible, refreshing);
  const pages = query.error ? [] : query.data?.pages ?? [];
  const events = pages.flatMap(page => page.events);
  const taskEvents = events.filter(event => (!source.taskId || event.taskId === source.taskId) &&
    (source.attempt === undefined || event.attempt === source.attempt));
  const filtered = source.taskId || source.attempt !== undefined;
  const attribution = [
    source.passId && `Pass ${source.passId}. This feed covers the original execution.`,
    source.taskId && `Task ${source.taskId}.`,
    source.attempt !== undefined && `Attempt ${source.attempt}.`,
    filtered && (taskEvents.length ? "Showing attributed entries." : "No matching attributed entries in the loaded evidence."),
  ].filter(Boolean).join(" ");
  const note = [source.api.location === "local" ? "Desktop evaluation." : "Hosted evaluation.",
    "Retained execution events.", attribution,
    pages[0] && `${new Set(events.map(event => event.id)).size} of ${pages[0].eventCount} execution events loaded.`,
  ].filter(Boolean).join(" ");
  return <>
    {(filtered || source.passId) && <div className="workspace-log-controls"><button type="button"
      onClick={() => open({ ...source, taskId: undefined, attempt: undefined, passId: undefined })}>Show whole run</button></div>}
    <WorkspaceLogEntries name={name} memory={memory} visible={visible} entries={taskEvents.map(event => evaluationEntry(source, event))}
      error={query.error} loading={query.isFetching} refresh={() => void query.refetch()}
      note={note}
      more={query.hasNextPage && pages.at(-1)?.nextEventCursor != null
        ? { label: "Load more retained events", action: () => void query.fetchNextPage() } : undefined}
      refreshing={refreshing} toggleRefresh={() => setRefreshing(value => !value)} />
  </>;
}
