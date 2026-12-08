import { useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LocalAgentSchedule } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { isApiAccessDenied } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

const LOCAL_SCHEDULE_REFRESH_INTERVAL_MS = 5_000;

export function localScheduleRunsKey(connection: ClientConnection | null, scope?: string) {
  return ["local-agent-schedule-runs", connectionQueryScope(connection), scope];
}

export function useLocalAgentSchedules(connection: ClientConnection | null, active = true, scope?: string) {
  const queryClient = useQueryClient();
  const queryKey = ["local-agent-schedules", connectionQueryScope(connection), scope];
  const query = useQuery({
    queryKey,
    queryFn: connection ? ({ signal }) => api.localAgentSchedules(connection, {}, signal) : skipToken,
    enabled: active,
    staleTime: LOCAL_SCHEDULE_REFRESH_INTERVAL_MS,
    refetchInterval: active ? ({ state }) => isApiAccessDenied(state.error) ? false : LOCAL_SCHEDULE_REFRESH_INTERVAL_MS : false,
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
      await queryClient.invalidateQueries({ queryKey: localScheduleRunsKey(connection, scope) });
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
      await invalidate(schedule.id);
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
      await invalidate(schedule.id);
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      markPending(schedule.id, false);
    }
  }

  async function invalidate(scheduleId?: string) {
    const runsKey = localScheduleRunsKey(connection, scope);
    const runs = { queryKey: scheduleId ? [...runsKey, scheduleId] : runsKey };
    await queryClient.cancelQueries({ queryKey, exact: true });
    await queryClient.cancelQueries(runs);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey, exact: true }),
      queryClient.invalidateQueries(runs),
    ]);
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
    unavailable: query.isError,
    invalidate,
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
