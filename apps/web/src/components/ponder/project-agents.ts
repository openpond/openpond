import { useQuery } from "@tanstack/react-query";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";

const path = "/v1/ponder/project-agents";
export type ProjectAgentCatalog = {
  chats: { id: string; name: string }[];
  projectCreatedAt: string;
  projectName: string;
  scopeId: string;
  agents: { id: string; title: string; status: string; createdAt: string; needsApproval: boolean }[];
};

export function projectAgentPath(projectKey: string, id?: string, action?: "page" | "events" | "approval" | "conversation") {
  return `${path}${id && action ? `/${encodeURIComponent(id)}/${action}` : ""}?${new URLSearchParams({ projectKey })}`;
}

export function projectAgentLabel(id: string, createdAt: string) {
  return `Project agent (${new Date(createdAt).toLocaleString()}, ${id.slice(-6)})`;
}

export function useProjectAgents(connection: ClientConnection | null, owner: string, projectKey: string | null, visible: boolean) {
  return useQuery({
    queryKey: ["workspace-log", connectionQueryScope(connection), "project-agents", owner, projectKey],
    enabled: visible && Boolean(connection && projectKey?.startsWith("local:")),
    queryFn: ({ signal }) => apiFetch<ProjectAgentCatalog>(connection!, projectAgentPath(projectKey!), { signal }),
    staleTime: 8000,
    retry: false,
    refetchInterval: visible && connection && projectKey?.startsWith("local:") ? 15_000 : false,
  });
}

export function launchProjectAgent(connection: ClientConnection, input: {
  projectKey: string; projectCreatedAt: string; scopeId: string; requestId: string;
} & ({ assignment: string } | { name: string })) {
  return apiFetch<{ id: string }>(connection, path, { method: "POST", body: JSON.stringify(input) });
}
