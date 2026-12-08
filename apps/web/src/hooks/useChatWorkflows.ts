import { useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UpdateChatWorkflowRequest } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { isApiAccessDenied } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

const REFRESH_INTERVAL_MS = 30_000;

export function useChatWorkflows(connection: ClientConnection | null, active: boolean, scope: string) {
  const queryClient = useQueryClient();
  const queryKey = ["chat-workflows", connectionQueryScope(connection), scope];
  const query = useQuery({
    queryKey,
    queryFn: connection ? ({ signal }) => api.chatWorkflows(connection, null, signal) : skipToken,
    enabled: active,
    staleTime: REFRESH_INTERVAL_MS,
    refetchInterval: active ? ({ state }) => isApiAccessDenied(state.error) ? false : REFRESH_INTERVAL_MS : false,
    retry: false,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const data = isApiAccessDenied(query.error) ? undefined : query.data;

  async function invalidate() {
    await queryClient.cancelQueries({ queryKey, exact: true });
    await queryClient.invalidateQueries({ queryKey, exact: true });
  }

  async function mutate(id: string, operation: () => Promise<unknown>) {
    if (pendingIds.has(id)) return;
    setPendingIds((current) => new Set(current).add(id));
    setActionError(null);
    try {
      await operation();
      await invalidate();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : String(caught));
      throw caught;
    } finally {
      setPendingIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  return {
    workflows: data?.workflows ?? [],
    runs: data?.runs ?? [],
    loading: query.isLoading,
    error: actionError ?? query.error?.message ?? null,
    unavailable: query.isError,
    invalidate,
    pendingIds,
    refresh: () => { setActionError(null); return query.refetch({ cancelRefetch: false }); },
    update: (id: string, input: UpdateChatWorkflowRequest) =>
      mutate(id, () => api.updateChatWorkflow(connection!, id, input)),
    remove: (id: string) =>
      mutate(id, () => api.deleteChatWorkflow(connection!, id)),
    run: (id: string) =>
      mutate(id, () => api.runChatWorkflow(connection!, id)),
    retryDelivery: (id: string, runId: string) =>
      mutate(id, () => api.retryChatWorkflowDelivery(connection!, id, runId)),
  };
}
