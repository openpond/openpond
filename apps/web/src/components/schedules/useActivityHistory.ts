import { skipToken, useQuery } from "@tanstack/react-query";
import type { ProjectMembershipScope, Session } from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { apiFetch } from "../../api/api-client";
import { sessionInWorkProject } from "../../lib/project-work-attribution";
import { connectionQueryScope } from "../../lib/query-scope";
import type { ActivityRow } from "./activity-records";

export type ProfileRun = {
  id: string; teamId: string; agentId: string; projectId: string; triggerType: string;
  status: string; createdAt: string; completedAt: string | null; runtimeId: string | null;
  conversationId: string | null;
};

async function profileHistory(connection: ClientConnection, teamId: string, projectKey: string | null, signal: AbortSignal) {
  const response = await apiFetch<{ agents: { id: string; name: string; teamId: string; projectId: string }[] }>(
    connection, "/v1/sandbox-agents?" + new URLSearchParams({ teamId }), { signal });
  const agents = response.agents.filter(agent => agent.teamId === teamId && (!projectKey || "cloud:" + agent.projectId === projectKey));
  const rows: ActivityRow[] = [];
  // Fetch small batches to bound concurrent reads in workspaces with many releases.
  for (let start = 0; start < agents.length; start += 3) {
    await Promise.all(agents.slice(start, start + 3).map(async agent => {
      const path = "/v1/sandbox-agents/" + encodeURIComponent(agent.id) + "/runs?" + new URLSearchParams({ teamId });
      const history = await apiFetch<{ runs: ProfileRun[] }>(connection, path, { signal });
      for (const run of history.runs) {
        if (run.teamId !== teamId || run.agentId !== agent.id || (projectKey && projectKey !== "cloud:" + run.projectId)) continue;
        rows.push({ source: "profile", key: "profile-run:" + JSON.stringify([teamId, run.id]), name: agent.name,
          target: "Cloud", status: run.status, when: run.createdAt, run });
      }
    }));
  }
  return rows;
}

export function useActivityHistory({ connection, scopeKey, enabled, visible, projectKey, scope, teamId, sessions, attempts }: {
  connection: ClientConnection | null; scopeKey: string; enabled: boolean; visible: boolean;
  projectKey: string | null; scope: ProjectMembershipScope | null; teamId: string | null;
  sessions: readonly Session[]; attempts: ActivityRow[];
}) {
  const profileEnabled = enabled && Boolean(teamId && (!projectKey || projectKey.startsWith("cloud:")));
  const queryScope = [connectionQueryScope(connection), scopeKey, projectKey];
  const profile = useQuery({
    queryKey: ["activity-profile-history", ...queryScope, teamId],
    enabled: profileEnabled && visible, staleTime: 30000, gcTime: 0, retry: false,
    refetchInterval: profileEnabled && visible ? 60000 : false,
    queryFn: connection && teamId ? ({ signal }) => profileHistory(connection, teamId, projectKey, signal) : skipToken,
  });
  const usage = useQuery({
    queryKey: ["activity-model-usage", ...queryScope, visible],
    enabled, staleTime: 10000, gcTime: 0, retry: false,
    refetchInterval: enabled ? visible ? 15000 : 60000 : false,
    queryFn: connection ? ({ signal }) => api.usageRecords(connection, { range: "all", status: visible ? "all" : "started",
      visibility: "all", limit: visible ? 500 : 100 }, signal) : skipToken,
  });
  const rows: ActivityRow[] = profileEnabled && !profile.error ? [...profile.data ?? []] : [];
  const allowed = new Map(sessions.filter(session => !session.hiddenFromDefaultSidebar &&
    (!projectKey || sessionInWorkProject(session, projectKey, scope))).map(session => [session.id, session]));
  const parents = new Map<string, string>();
  for (const row of attempts) {
    if (row.source !== "chat" || !row.run.turnId) continue;
    parents.set(JSON.stringify([row.run.sessionId, row.run.turnId]), row.key);
  }
  // This is the device usage ledger. It has no account column, so only project
  // records that resolve to a currently visible session or an authorized run.
  for (const run of usage.error ? [] : usage.data?.records ?? []) {
    if (!run.sessionId || run.requestKind === "codex_context" || run.visibility === "system") continue;
    const session = allowed.get(run.sessionId);
    const parentKey = parents.get(JSON.stringify([run.sessionId, run.turnId]));
    if (!session && !parentKey) continue;
    const status = run.status !== "started" ? run.status : session?.status === "active" ? "running" : "unknown";
    rows.push({ source: "model", key: "request:" + run.id, name: run.model, run, status, parentKey,
      target: run.route === "openpond_hosted" ? "Cloud" : run.route === "unknown" ? "Unknown" : "Desktop",
      when: run.startedAt });
  }
  return { rows, profile, usage, profileEnabled };
}
