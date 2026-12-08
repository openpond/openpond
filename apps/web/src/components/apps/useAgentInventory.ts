import { useCallback, useMemo } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, isApiAccessDenied, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import type { AgentInventory } from "./agent-connections";

const POLL_MS = 10_000;

export function useAgentInventory(connection: ClientConnection | null, scope: string, enabled = true) {
  const client = useQueryClient();
  const connectionKey = connectionQueryScope(connection);
  const key = useMemo(() => ["desktop-conversation-imports", connectionKey, scope], [connectionKey, scope]);
  const query = useQuery({
    queryKey: key,
    enabled,
    queryFn: connection ? ({ signal }) => apiFetch<AgentInventory>(connection, "/v1/native-history/collector", {
      method: "POST", body: JSON.stringify({ command: "inventory" }), signal,
    }) : skipToken,
    staleTime: POLL_MS,
    refetchInterval: enabled && connection ? POLL_MS : false,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const refresh = useCallback(async () => {
    if (!connection) return;
    await client.cancelQueries({ queryKey: key, exact: true });
    await client.invalidateQueries({ queryKey: key, exact: true });
  }, [client, connection, key]);
  return {
    inventory: isApiAccessDenied(query.error) ? null : query.data ?? null,
    loading: query.isFetching,
    error: query.error?.message ?? null,
    refresh,
  };
}
