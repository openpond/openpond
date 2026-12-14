import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle } from "../icons";
import { skipToken, useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import type { Session, PonderHostedAssignment } from "@openpond/contracts";
import { api } from "../../api";
import { apiFetch } from "../../api/api-client";
import { useChatWorkflows } from "../../hooks/useChatWorkflows";
import { useHostedSavedWork } from "../../hooks/useHostedSavedWork";
import { localScheduleRunsKey, useLocalAgentSchedules } from "../../hooks/useLocalAgentSchedules";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { clientChoiceStorage, useHydratedClientChoice } from "../../lib/client-choice-storage";
import { connectionQueryScope } from "../../lib/query-scope";
import { profileStateForRef } from "../../lib/profile-selection";
import { actionDefinitions, activitySelection, readActionProjects } from "./activity-views";
import type { MainPaneProps } from "../app-shell/main-pane-types";
import type { LocalPonderAgent } from "../ponder/ponder-local-types";
import { useProjectAgents } from "../ponder/project-agents";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useActivityHistory } from "./useActivityHistory";
import { compareActivity, running, scheduleActivity, type ActivityRow } from "./activity-records";
import { combineScheduleRows, scheduledRows } from "./scheduleRowLogic";

export const ActivityStatusSlot = createContext<HTMLSpanElement | null>(null);
type MonitorProps = { pane: MainPaneProps; scopeKey: string; active: boolean; visible: boolean };
const Inventory = createContext<ReturnType<typeof useInventory> | null>(null);

export function useActivity() {
  const inventory = useContext(Inventory);
  if (!inventory) throw new Error("Activity monitor missing");
  return inventory;
}

export function ActivityMonitor({ children, ...props }: MonitorProps & { children: ReactNode }) {
  const slot = useContext(ActivityStatusSlot);
  const dock = useWorkspaceDock();
  const inventory = useInventory(props);
  const count = inventory.activity.filter(running).length;
  return <Inventory.Provider value={inventory}>
    {slot && count > 0 && createPortal(<button type="button" title="Open running activity" onClick={() => {
      dock.setResume("agents", { section: "all", filter: "running" });
      dock.reveal("agents");
    }}><LoaderCircle size={13} aria-hidden />{count} running</button>, slot)}
    {children}
  </Inventory.Provider>;
}

const removedKey = "openpond.activity.removed.v1";
function removedRows(): string[] {
  return JSON.parse(clientChoiceStorage.getItem(removedKey) ?? "[]");
}

function useInventory({ pane, scopeKey, active, visible }: MonitorProps) {
  const [removed, setRemoved] = useState(removedRows);
  useHydratedClientChoice(() => setRemoved(removedRows()));
  const { view } = activitySelection(useWorkspaceDock().resume);
  const { projectKey, scope, owner, available, inventoryBlock, authorityLost } = useProjectMemberships();
  const { connection, bootstrap, selectedSessionId: parent, trainingSessions } = pane;
  const enabled = Boolean(active && connection && bootstrap && !authorityLost && !inventoryBlock);
  // Activity shares the Home inventory. The selected project still owns project-specific controls.
  const hostedAvailable = bootstrap?.account.state === "signed_in";
  const projectAccess = Boolean(enabled && available && scope?.actorId && projectKey?.startsWith("local:"));
  const savedWork = useHostedSavedWork(hostedAvailable ? connection : null, enabled && hostedAvailable, scopeKey);
  const chatWorkflows = useChatWorkflows(connection, enabled, scopeKey);
  const localSchedules = useLocalAgentSchedules(connection, enabled, scopeKey);
  const local = localSchedules.schedules;
  const chat = chatWorkflows.workflows;
  const hosted = hostedAvailable ? scheduledRows(savedWork.definitions) : [];
  const project = useProjectAgents(connection, owner, projectKey, projectAccess);
  const scopeId = [connectionQueryScope(connection), scopeKey];
  const teamId = bootstrap?.account.state === "signed_in" ? pane.resourceWorkspaceId : null;
  const showActions = visible && enabled && !!teamId && (view === "all" || view === "actions");
  const cloudCatalog = useQuery({
    queryKey: ["activity-actions", ...scopeId, teamId],
    enabled: showActions,
    queryFn: connection && teamId ? ({ signal }) => readActionProjects(connection, teamId, signal) : skipToken,
    retry: false, staleTime: 30000, gcTime: 0,
  });
  const showProfile = enabled && visible && (view === "all" || view === "agents" || view === "actions");
  const profileCatalog = useQuery({
    queryKey: ["activity-profile-catalog", ...scopeId, bootstrap?.profileLibrary?.lastUsed],
    enabled: showProfile, retry: false, gcTime: 0,
    queryFn: connection ? () => api.profileCatalog(connection) : skipToken,
  });
  const library = profileCatalog.data ?? bootstrap?.profileLibrary;
  const profile = library?.lastUsed ? profileStateForRef(library, library.lastUsed) : null;
  // Loading a local project catalog can build and import code. Only reuse the already loaded chat catalog.
  const localActions = pane.actionCatalog.filter(item => item.implementation?.type === "openpond-project-action" &&
    typeof item.implementation.projectId === "string");
  const definitions = actionDefinitions({
    profile: showProfile && !profileCatalog.error ? profile : null,
    projects: showActions && !cloudCatalog.error ? cloudCatalog.data?.items ?? [] : [],
    local: enabled ? localActions : [],
  });
  const interval = visible ? 5000 : 30000;
  const workers = useQuery<{ items: LocalPonderAgent[] }>({
    queryKey: ["activity-workers", ...scopeId], enabled, retry: false, gcTime: 0,
    refetchInterval: query => enabled ? (query.state.data?.items.length ? interval : 30_000) : false,
    queryFn: connection ? ({ signal }) => apiFetch<{ items: LocalPonderAgent[] }>(connection, "/v1/ponder/local/agents", { signal }) : skipToken,
  });
  const jobs = useQuery<{ items: PonderHostedAssignment[] }>({
    queryKey: ["ponder-hosted-agents", ...scopeId], enabled: enabled && hostedAvailable, retry: false, gcTime: 0,
    refetchInterval: query => enabled && hostedAvailable ? (query.state.data?.items.length ? interval : 30_000) : false,
    queryFn: connection ? ({ signal }) => apiFetch<{ items: PonderHostedAssignment[] }>(connection, "/v1/ponder/local/hosted-agents", { signal }) : skipToken,
  });
  const children = useInfiniteQuery({
    queryKey: ["native-agent-children", ...scopeId, parent],
    enabled: enabled && Boolean(parent), staleTime: 5000, retry: false, gcTime: 0,
    refetchInterval: enabled && parent ? interval : false,
    initialPageParam: {} as { beforeOffset?: number; cursors?: Record<string, string> },
    queryFn: ({ pageParam, signal }) => apiFetch<{ items: Session[]; beforeOffset: number | null; cursors?: Record<string, string> }>(
      connection!, "/v1/native-history/children", { method: "POST", body: JSON.stringify({ parentSessionId: parent, ...pageParam }), signal }),
    getNextPageParam: page => page.beforeOffset !== null ? { beforeOffset: page.beforeOffset } :
      page.cursors && Object.keys(page.cursors).length ? { cursors: page.cursors } : undefined,
  });
  const histories = useQueries({ queries: local.filter(item => item.lastRunId).map(item => ({
    queryKey: [...localScheduleRunsKey(connection, scopeKey), item.id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.localAgentScheduleRuns(connection!, item.id, { limit: 20 }, signal),
    enabled: enabled && (visible || item.lastRunStatus === "running" || item.lastRunStatus === "queued"), staleTime: 5000, retry: false, gcTime: 0,
    refetchInterval: enabled && ["running", "queued"].includes(item.lastRunStatus ?? "") ? interval : false as const,
  })) });
  const schedule = scheduleActivity(combineScheduleRows(chat, local, hosted), hostedAvailable ? savedWork.runs : [],
    chatWorkflows.runs, histories.flatMap(q => q.isError ? [] : q.data?.runs ?? []), hostedAvailable);
  const agents = new Map<string, ActivityRow>();
  if (parent && !children.error) {
    const known = trainingSessions.filter(item => item.parentSessionId === parent);
    for (const session of [...known, ...(children.data?.pages.flatMap(page => page.items) ?? [])]) {
      if (session.archived) continue;
      const status = session.status === "active" ? "running" : session.status;
      agents.set(session.id, { source: "worker", key: "worker:" + session.id, name: session.title,
        target: session.workspaceKind === "sandbox" ? "Cloud" : "This computer", status, when: session.createdAt,
        agent: { session, status, assignment: session.title, latestActivity: null } });
    }
  }
  for (const agent of workers.error ? [] : workers.data?.items ?? []) {
    if (agent.session.archived) { agents.delete(agent.session.id); continue; }
    agents.set(agent.session.id, { source: "worker", key: "worker:" + agent.session.id, name: agent.session.title || agent.assignment,
      target: "This computer", status: agent.status, when: agent.session.createdAt, agent });
  }
  for (const agent of projectAccess && !project.error ? project.data?.agents ?? [] : []) {
    agents.set(agent.id, { source: "project", key: "project:" + agent.id, name: agent.title,
      target: "This computer", status: agent.needsApproval ? "waiting_approval" : agent.status === "active" ? "running" : agent.status,
      when: agent.createdAt, agent });
  }
  const history = useActivityHistory({
    connection, scopeKey, enabled, visible,
    teamId, teamChat: pane.teamChat,
  });
  const records = new Map<string, ActivityRow>();
  for (const row of [...agents.values(), ...schedule.attempts, ...schedule.timers, ...history.rows]) records.set(row.key, row);
  for (const agent of hostedAvailable && !jobs.error ? jobs.data?.items ?? [] : []) {
    const key = "coordinator:" + agent.id;
    records.set(key, { source: "coordinator", key, name: agent.title, target: "Cloud", status: agent.state, when: agent.createdAt, agent });
  }
  const historyError = histories.find(q => q.error)?.error;
  const agentsVisible = view === "all" || view === "agents";
  const schedulesVisible = view === "all" || view === "scheduled";
  const issues: [string, unknown][] = [
    ["Profile catalog", showProfile && profileCatalog.error],
    ["Cloud actions", showActions && (cloudCatalog.error ?? cloudCatalog.data?.error)],
    ["Hosted model runs", (view === "all" || view === "models") && history.inference.error],
    ["Profile runs", (agentsVisible || view === "actions") && history.profile.error],
    ["Local agents", agentsVisible && workers.error], ["Cloud agents", agentsVisible && hostedAvailable && jobs.error],
    ["Chat agents", agentsVisible && children.error], ["Project agents", agentsVisible && projectAccess && project.error],
    ["Device history", view !== "models" && historyError],
  ];
  const error = issues.find(([, cause]) => cause)?.[1];
  const unavailable = issues.filter(([, cause]) => cause).map(([name]) => name);
  if (view !== "models" && localSchedules.unavailable) unavailable.push("Device schedules");
  if (schedulesVisible && chatWorkflows.unavailable) unavailable.push("Chat workflows");
  if (schedulesVisible && hostedAvailable && savedWork.unavailable) unavailable.push("Saved Work");
  async function refresh() {
    await Promise.all([showActions && cloudCatalog.refetch(), showProfile && profileCatalog.refetch(),
      history.inference.refresh(), history.profileEnabled && history.profile.refetch(), workers.refetch(), hostedAvailable && jobs.refetch(), parent && children.refetch(),
      projectAccess && project.refetch(), ...histories.map(query => query.refetch())]);
  }
  const rowId = (key: string) => JSON.stringify([teamId, library?.lastUsed, key]);
  const hidden = new Set(removed);
  const shown = (row: ActivityRow) => running(row) || !hidden.has(rowId(row.key));
  function updateRemoved(keys: string[]) {
    clientChoiceStorage.setItem(removedKey, JSON.stringify(keys));
    setRemoved(keys);
  }
  const allDefinitions = [...definitions, ...history.agents];
  const deleted = enabled ? [...records.values(), ...allDefinitions].filter(row => !shown(row)) : [];
  const restoreDeleted = () => {
    const ids = new Set(deleted.map(row => rowId(row.key)));
    updateRemoved(removedRows().filter(id => !ids.has(id)));
  };
  return { deleted, restoreDeleted, deleteFromActivity: (key: string) => updateRemoved([...new Set([...removedRows(), rowId(key)])]),
    restoreActivity: (key: string) => updateRemoved(removedRows().filter(id => id !== rowId(key))),
    teamId, profileRef: library?.lastUsed, showToast: pane.showToast,
    activity: enabled ? [...records.values()].filter(shown).sort(compareActivity) : [], scheduled: enabled ? schedule.scheduled : [],
    definitions: enabled ? allDefinitions.filter(shown) : [],
    catalogLoading: (showActions && cloudCatalog.isLoading) || (showProfile && profileCatalog.isLoading),
    projectAccess, project, children, workers, savedWork, localSchedules, chatWorkflows, enabled,
    inference: history.inference, error, unavailable, refresh, loading: history.inference.loading || history.profile.isLoading || workers.isLoading || jobs.isLoading || children.isLoading || project.isLoading };
}
