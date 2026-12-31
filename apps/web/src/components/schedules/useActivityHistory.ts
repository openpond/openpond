import { skipToken, useQuery } from "@tanstack/react-query";
import type { ClientConnection } from "../../api";
import { apiFetch } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { useHostedInference } from "./useHostedInference";
import { orderTeamMembers } from "../navigation/MemberAvatar";
import type { MainPaneProps } from "../app-shell/main-pane-types";
import { running, type ActivityRow } from "./activity-records";

export type ProfileRun = {
  id: string; teamId: string; agentId: string; projectId: string; triggerType: string;
  status: string; createdAt: string; completedAt: string | null; runtimeId: string | null;
  conversationId: string | null; sandboxId?: string | null;
  requestedByUserId?: string | null;
  selectedEntrypoint?: { scope: string; name?: string | null };
  metadata?: { source?: string; mcpToolName?: string; savedWorkRunId?: string; hostedTurnId?: string; toolCallId?: string };
};

async function profileHistory(connection: ClientConnection, teamId: string, signal: AbortSignal) {
  const response = await apiFetch<{ agents: { id: string; name: string; teamId: string; projectId: string; status: string; runtimeSource?: { mode?: string; publishedSnapshotId?: string | null } }[] }>(
    connection, "/v1/sandbox-agents?" + new URLSearchParams({ teamId }), { signal });
  const agents = response.agents.filter(agent => agent.teamId === teamId && agent.status !== "archived");
  const rows: ActivityRow[] = [];
  // Fetch small batches to bound concurrent reads in workspaces with many releases.
  for (let start = 0; start < agents.length; start += 3) {
    await Promise.all(agents.slice(start, start + 3).map(async agent => {
      const path = "/v1/sandbox-agents/" + encodeURIComponent(agent.id) + "/runs?" + new URLSearchParams({ teamId });
      const history = await apiFetch<{ runs: ProfileRun[] }>(connection, path, { signal });
      for (const run of history.runs) {
        if (run.teamId !== teamId || run.agentId !== agent.id || run.projectId !== agent.projectId) continue;
        rows.push({ source: "profile", key: "profile-run:" + JSON.stringify([teamId, run.id]), name: agent.name,
          target: "Cloud", status: run.status, when: run.createdAt, run });
      }
    }));
  }
  const definitions: ActivityRow[] = agents.map(agent => ({
    source: "agentDefinition", key: "cloud-agent:" + JSON.stringify([teamId, agent.id]), agentId: agent.id,
    name: agent.name, target: "Cloud", when: null,
    status: agent.runtimeSource?.publishedSnapshotId ? "published"
      : agent.runtimeSource?.mode === "latest_source" ? "uploaded" : agent.status,
  }));
  return { rows, definitions };
}

export function useActivityHistory({ connection, scopeKey, enabled, visible, teamId, teamChat }: {
  connection: ClientConnection | null; scopeKey: string; enabled: boolean; visible: boolean;
  teamId: string | null; teamChat: MainPaneProps["teamChat"];
}) {
  const members = teamId && teamChat.teamId === teamId
    ? orderTeamMembers(teamChat.members, teamChat.currentUserId) : [];
  const roster = new Map(members.map((member, index) => [member.userId, { member, index }]));
  const inference = useHostedInference(connection, teamId, scopeKey, enabled, visible, roster);
  const profileEnabled = enabled && Boolean(teamId);
  const queryScope = [connectionQueryScope(connection), scopeKey];
  const profile = useQuery<Awaited<ReturnType<typeof profileHistory>>>({
    queryKey: ["activity-profile-history", ...queryScope, teamId],
    enabled: profileEnabled && visible, staleTime: 5000, gcTime: 0, retry: false,
    refetchInterval: query => !profileEnabled || !visible ? false
      : query.state.data?.rows.some(running) ? 3000 : 15000,
    queryFn: connection && teamId ? ({ signal }) => profileHistory(connection, teamId, signal) : skipToken,
  });
  const catalog = profileEnabled && !profile.error ? profile.data : null;
  // The device usage ledger tracks chat and tool calls. Only the model-run feed identifies served custom models.
  const rows: ActivityRow[] = [...inference.rows.values()];
  for (const row of catalog?.rows ?? []) {
    if (row.source !== "profile" || !row.run.requestedByUserId) {
      rows.push(row);
      continue;
    }
    const id = row.run.requestedByUserId;
    const person = roster.get(id);
    const self = teamChat.teamId === teamId && teamChat.currentUserId === id;
    const name = person?.member.name.trim() || (self ? "You" : id);
    rows.push({ ...row, actor: { name, image: person?.member.image, label: self && name !== "You" ? name + " (you)" : name, index: person?.index ?? 0 } });
  }
  return { rows, inference, agents: catalog?.definitions ?? [], profile, profileEnabled };
}
