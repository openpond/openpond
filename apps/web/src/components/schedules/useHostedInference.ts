import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { HostedInferenceRun, ModelRunsPage } from "openpond-sdk";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import type { TeamChatMember } from "@openpond/contracts";
import type { ActivityRow } from "./activity-records";

export function useHostedInference(
  connection: ClientConnection | null, teamId: string | null | undefined, scopeKey: string,
  enabled: boolean, visible: boolean, roster: ReadonlyMap<string, { member: TeamChatMember; index: number }>,
) {
  const client = useQueryClient();
  const scope = [connectionQueryScope(connection), scopeKey, teamId];
  const historyKey = ["activity-inference-history", ...scope];
  const activeKey = ["activity-inference-active", ...scope];
  const read = connection && teamId ? async (params: Record<string, string>, signal: AbortSignal) => {
    const query = new URLSearchParams({ teamId, limit: "100", ...params });
    const page = await apiFetch<ModelRunsPage>(connection, "/v1/model-runs?" + query, { signal });
    if (page.teamId !== teamId || page.schemaVersion !== "openpond.modelRuns.v1") {
      throw new Error("Model history did not match the current workspace.");
    }
    return page;
  } : null;
  const available = enabled && Boolean(read);
  const history = useInfiniteQuery({
    queryKey: historyKey, enabled: available && visible, retry: false, gcTime: 0, staleTime: 10000,
    initialPageParam: null as string | null,
    queryFn: read ? ({ pageParam, signal }) => read(pageParam ? { cursor: pageParam } : {}, signal) : skipToken,
    getNextPageParam: page => page.nextCursor,
    refetchInterval: available && visible ? 30000 : false,
  });
  // Read active requests independently of history depth. When a request leaves
  // this list, resolve its exact ID once to distinguish completion from revocation.
  const active = useQuery({
    queryKey: activeKey, enabled: available, retry: false, gcTime: 0, staleTime: 5000,
    queryFn: read ? async ({ signal }) => {
      const prior = client.getQueryData<{ runs: HostedInferenceRun[] }>(activeKey);
      const runs: HostedInferenceRun[] = [];
      let cursor: string | null = null;
      do {
        const page: ModelRunsPage = await read({ status: "active", ...(cursor ? { cursor } : {}) }, signal);
        runs.push(...page.runs);
        cursor = page.nextCursor;
      } while (cursor);
      const ids = new Set(runs.map(run => run.requestId));
      const departed = prior?.runs.filter(run => !ids.has(run.requestId)) ?? [];
      const settled: HostedInferenceRun[] = [];
      for (const { requestId } of departed) {
        const page = await read({ requestId }, signal);
        settled.push(...page.runs);
      }
      if (departed.length) void client.invalidateQueries({ queryKey: historyKey, exact: true });
      return { runs, departed, settled };
    } : skipToken,
    refetchInterval: query => !available ? false : query.state.data?.runs.length ? 5000 : visible ? 15000 : 60000,
  });
  const rows = new Map<string, ActivityRow>();
  function add(run: HostedInferenceRun) {
    const person = roster.get(run.actorUserId);
    const name = person?.member.name.trim() || run.actorName || run.actorUserId;
    const label = run.viewerAccess === "creator" ? name + " (you)" : name;
    rows.set(run.requestId, {
      source: "inference", key: "inference:" + JSON.stringify([teamId, run.requestId]),
      actor: { name, image: person?.member.image, label, index: person?.index ?? 0 },
      target: "Cloud", status: run.status, when: run.createdAt, name: run.modelName || run.modelId, run,
    });
  }
  if (available && visible && !history.error) {
    for (const page of history.data?.pages ?? []) {
      for (const run of page.runs) {
        if (!["queued", "running", "cancelling"].includes(run.status)) add(run);
      }
    }
  }
  if (available && !active.error && active.data) {
    for (const run of active.data.departed) rows.delete(run.requestId);
    if (visible) active.data.settled.forEach(add);
    active.data.runs.forEach(add);
  }
  return {
    rows, history, available, error: available && (active.error ?? history.error),
    loading: available && (active.isLoading || history.isLoading),
    refresh: () => available && Promise.all([active.refetch(), visible && history.refetch()]),
  };
}
