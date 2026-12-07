import { useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateHostedSavedWorkRequest,
  UpdateHostedSavedWorkRequest,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { isApiAccessDenied } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

const REFRESH_INTERVAL_MS = 30_000;

export function useHostedSavedWork(connection: ClientConnection | null, active: boolean, scope: string) {
  const queryClient = useQueryClient();
  const queryKey = ["hosted-saved-work", connectionQueryScope(connection), scope];
  const query = useQuery({
    queryKey,
    queryFn: connection ? () => api.hostedSavedWork(connection) : skipToken,
    enabled: active,
    staleTime: REFRESH_INTERVAL_MS,
    refetchInterval: active ? REFRESH_INTERVAL_MS : false,
    retry: false,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingScheduleIds, setPendingScheduleIds] = useState<Set<string>>(() => new Set());
  const data = isApiAccessDenied(query.error) ? undefined : query.data;

  async function refresh() {
    setActionError(null);
    if (connection) await query.refetch();
  }

  async function create(input: CreateHostedSavedWorkRequest) {
    if (!connection) return;
    await api.createHostedSavedWork(connection, input);
    await refreshAfterMutation();
  }

  async function update(scheduleId: string, input: UpdateHostedSavedWorkRequest) {
    await mutate(scheduleId, async (activeConnection) => {
      await api.updateHostedSavedWork(activeConnection, scheduleId, input);
    });
  }

  async function remove(scheduleId: string) {
    await mutate(scheduleId, async (activeConnection) => {
      await api.deleteHostedSavedWork(activeConnection, scheduleId);
    });
  }

  async function run(scheduleId: string) {
    await mutate(scheduleId, async (activeConnection) => {
      await api.runHostedSavedWork(activeConnection, scheduleId, crypto.randomUUID());
    });
  }

  async function mutate(
    scheduleId: string,
    operation: (activeConnection: ClientConnection) => Promise<void>
  ) {
    if (!connection || pendingScheduleIds.has(scheduleId)) return;
    markPending(scheduleId, true);
    setActionError(null);
    try {
      await operation(connection);
      await refreshAfterMutation();
    } catch (caught) {
      setActionError(errorMessage(caught));
      throw caught;
    } finally {
      markPending(scheduleId, false);
    }
  }

  async function refreshAfterMutation() {
    await queryClient.cancelQueries({ queryKey, exact: true });
    await query.refetch();
  }

  function markPending(scheduleId: string, pending: boolean) {
    setPendingScheduleIds((current) => {
      const next = new Set(current);
      if (pending) next.add(scheduleId);
      else next.delete(scheduleId);
      return next;
    });
  }

  return {
    create,
    definitions: data?.definitions ?? [],
    error: actionError ?? query.error?.message ?? null,
    loading: query.isLoading,
    pendingScheduleIds,
    refresh,
    remove,
    run,
    runs: data?.runs ?? [],
    update,
    webBaseUrl: data?.webBaseUrl ?? null,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
