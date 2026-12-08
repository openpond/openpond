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
    queryFn: connection ? ({ signal }) => api.hostedSavedWork(connection, signal) : skipToken,
    enabled: active,
    staleTime: REFRESH_INTERVAL_MS,
    refetchInterval: active ? ({ state }) => isApiAccessDenied(state.error) ? false : REFRESH_INTERVAL_MS : false,
    retry: false,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingScheduleIds, setPendingScheduleIds] = useState<Set<string>>(() => new Set());
  const data = isApiAccessDenied(query.error) ? undefined : query.data;

  async function refresh() {
    setActionError(null);
    if (connection) await query.refetch({ cancelRefetch: false });
  }

  async function create(input: CreateHostedSavedWorkRequest) {
    if (!connection) return;
    await api.createHostedSavedWork(connection, input);
    await refreshAfterMutation();
  }

  async function update(teamId: string, scheduleId: string, input: UpdateHostedSavedWorkRequest) {
    await mutate(teamId, scheduleId, async (activeConnection) => {
      await api.updateHostedSavedWork(activeConnection, teamId, scheduleId, input);
    });
  }

  async function remove(teamId: string, scheduleId: string) {
    await mutate(teamId, scheduleId, async (activeConnection) => {
      await api.deleteHostedSavedWork(activeConnection, teamId, scheduleId);
    });
  }

  async function run(teamId: string, scheduleId: string) {
    await mutate(teamId, scheduleId, async (activeConnection) => {
      await api.runHostedSavedWork(activeConnection, teamId, scheduleId, crypto.randomUUID());
    });
  }

  async function mutate(
    teamId: string,
    scheduleId: string,
    operation: (activeConnection: ClientConnection) => Promise<void>
  ) {
    if (!connection || isPending(teamId, scheduleId)) return;
    const key = JSON.stringify([teamId, scheduleId]);
    markPending(key, true);
    setActionError(null);
    try {
      await operation(connection);
      await refreshAfterMutation();
    } catch (caught) {
      setActionError(errorMessage(caught));
      throw caught;
    } finally {
      markPending(key, false);
    }
  }

  async function refreshAfterMutation() {
    await queryClient.cancelQueries({ queryKey, exact: true });
    await invalidate();
  }

  const invalidate = () => queryClient.invalidateQueries({ queryKey, exact: true });

  function isPending(teamId: string, scheduleId: string) {
    return pendingScheduleIds.has(JSON.stringify([teamId, scheduleId]));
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
    unavailable: query.isError,
    invalidate,
    loading: query.isLoading,
    isPending,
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
