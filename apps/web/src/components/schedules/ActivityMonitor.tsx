import { createContext, useContext, type ReactNode } from "react";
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
import { sessionInWorkProject, automationInWorkProject } from "../../lib/project-work-attribution";
import { connectionQueryScope } from "../../lib/query-scope";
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
      dock.setResume("agents", { section: "running", filter: "running" });
      dock.reveal("agents");
    }}><LoaderCircle size={13} aria-hidden />{count} running</button>, slot)}
    {children}
  </Inventory.Provider>;
}

function useInventory({ pane, scopeKey, active, visible }: MonitorProps) {
  const { projectKey, scope, owner, available, inventoryBlock, authorityLost } = useProjectMemberships();
  const { connection, bootstrap, selectedSessionId: parent, trainingSessions } = pane;
  const enabled = Boolean(active && connection && bootstrap && !authorityLost && !inventoryBlock);
  const localAvailable = !projectKey || projectKey.startsWith("local:");
  const hostedAvailable = !projectKey && bootstrap?.account.state === "signed_in";
  const projectAccess = Boolean(enabled && available && scope?.actorId && projectKey?.startsWith("local:"));
  const savedWork = useHostedSavedWork(hostedAvailable ? connection : null, enabled && hostedAvailable, scopeKey);
  const chatWorkflows = useChatWorkflows(connection, enabled, scopeKey);
  const localSchedules = useLocalAgentSchedules(connection, enabled && localAvailable, scopeKey);
  const local = localSchedules.schedules.filter(item => localAvailable && (!projectKey || projectKey === "local:" + item.localProjectId));
  const chat = chatWorkflows.workflows.filter(item => !projectKey || automationInWorkProject(item, projectKey, scope));
  const hosted = hostedAvailable ? scheduledRows(savedWork.definitions) : [];
  const project = useProjectAgents(connection, owner, projectKey, projectAccess);
  const scopeId = [connectionQueryScope(connection), scopeKey];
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
      if (projectKey && !sessionInWorkProject(session, projectKey, scope)) continue;
      const status = session.status === "active" ? "running" : session.status;
      agents.set(session.id, { source: "worker", key: "worker:" + session.id, name: session.title,
        target: session.workspaceKind === "sandbox" ? "Cloud" : "This computer", status, when: session.createdAt,
        agent: { session, status, assignment: session.title, latestActivity: null } });
    }
  }
  for (const agent of workers.error ? [] : workers.data?.items ?? []) {
    if (projectKey && !sessionInWorkProject(agent.session, projectKey, scope)) continue;
    agents.set(agent.session.id, { source: "worker", key: "worker:" + agent.session.id, name: agent.session.title || agent.assignment,
      target: "This computer", status: agent.status, when: agent.session.createdAt, agent });
  }
  for (const agent of projectAccess && !project.error ? project.data?.agents ?? [] : []) {
    agents.set(agent.id, { source: "project", key: "project:" + agent.id, name: agent.title,
      target: "This computer", status: agent.needsApproval ? "waiting_approval" : agent.status === "active" ? "running" : agent.status,
      when: agent.createdAt, agent });
  }
  const history = useActivityHistory({
    connection, scopeKey, enabled, visible, projectKey, scope, sessions: trainingSessions, attempts: schedule.attempts,
    teamId: bootstrap?.account.state === "signed_in" ? pane.resourceWorkspaceId : null,
  });
  const records = new Map<string, ActivityRow>();
  for (const row of [...agents.values(), ...schedule.attempts, ...schedule.timers, ...history.rows]) records.set(row.key, row);
  for (const agent of hostedAvailable && !jobs.error ? jobs.data?.items ?? [] : []) {
    const key = "coordinator:" + agent.id;
    records.set(key, { source: "coordinator", key, name: agent.title, target: "Cloud", status: agent.state, when: agent.createdAt, agent });
  }
  const historyError = histories.find(q => q.error)?.error;
  const error = history.usage.error ?? history.profile.error ?? workers.error ?? (hostedAvailable ? jobs.error : null) ?? children.error ?? project.error ?? historyError;
  const unavailable = [
    history.usage.error && "Model usage", history.profile.error && "Profile runs",
    workers.error && "Local agents", hostedAvailable && jobs.error && "Cloud agents", children.error && "Chat agents",
    projectAccess && project.error && "Project agents", historyError && "Device history",
    localAvailable && localSchedules.unavailable && "Device schedules", chatWorkflows.unavailable && "Chat workflows",
    hostedAvailable && savedWork.unavailable && "Saved Work",
  ].filter(Boolean);
  async function refresh() {
    await Promise.all([history.usage.refetch(), history.profileEnabled && history.profile.refetch(), workers.refetch(), hostedAvailable && jobs.refetch(), parent && children.refetch(),
      projectAccess && project.refetch(), ...histories.map(query => query.refetch())]);
  }
  return { activity: enabled ? [...records.values()].sort(compareActivity) : [], scheduled: enabled ? schedule.scheduled : [],
    projectAccess, project, children, workers, savedWork, localSchedules, chatWorkflows, enabled,
    error, unavailable, refresh, loading: history.usage.isLoading || history.profile.isLoading || workers.isLoading || jobs.isLoading || children.isLoading || project.isLoading };
}
