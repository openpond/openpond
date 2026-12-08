import { useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LocalAgentSchedule } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { isApiAccessDenied } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

const LOCAL_SCHEDULE_REFRESH_INTERVAL_MS = 5_000;

export function useLocalAgentSchedules(connection: ClientConnection | null, active = true, scope?: string) {
  const queryClient = useQueryClient();
  const queryKey = ["local-agent-schedules", connectionQueryScope(connection), scope];
  const query = useQuery({
    queryKey,
    queryFn: connection ? ({ signal }) => api.localAgentSchedules(connection, {}, signal) : skipToken,
    enabled: active,
    staleTime: LOCAL_SCHEDULE_REFRESH_INTERVAL_MS,
    refetchInterval: active ? LOCAL_SCHEDULE_REFRESH_INTERVAL_MS : false,
    retry: false,
  });
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingScheduleIds, setPendingScheduleIds] = useState<Set<string>>(() => new Set());

  async function refresh() {
    if (!connection) return;
    setActionError(null);
    setSaving(true);
    try {
      const payload = await api.syncLocalAgentSchedules(connection);
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, payload);
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  async function run(schedule: LocalAgentSchedule) {
    if (!connection || pendingScheduleIds.has(schedule.id)) return;
    markPending(schedule.id, true);
    setActionError(null);
    try {
      await api.runLocalAgentSchedule(connection, schedule.id);
      await refreshAfterMutation();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      markPending(schedule.id, false);
    }
  }

  async function toggle(schedule: LocalAgentSchedule) {
    if (!connection || pendingScheduleIds.has(schedule.id)) return;
    markPending(schedule.id, true);
    setActionError(null);
    try {
      await api.patchLocalAgentSchedule(connection, schedule.id, {
        enabled: !schedule.enabled,
      });
      await refreshAfterMutation();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      markPending(schedule.id, false);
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
    error: actionError ?? query.error?.message ?? null,
    loading: saving || query.isLoading,
    pendingScheduleIds,
    refresh,
    run,
    schedules: isApiAccessDenied(query.error) ? [] : query.data?.schedules ?? [],
    toggle,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
