import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { humanApi, inboxAccessDenied, inboxQueryScope, type HumanInboxContext } from "./api";

export const inboxRefreshInterval = 15_000;

export function useInboxActionCount(context: HumanInboxContext | null, active = true) {
  const queryClient = useQueryClient();
  const queryKey = [...(context ? inboxQueryScope(context) : ["human-inbox", "disconnected"]), "count"];
  const key = JSON.stringify(queryKey);
  const count = useQuery({
    queryKey,
    queryFn: context ? async ({ signal }) => (
      await humanApi.inbox(context, { view: "mine", status: "active", limit: 1 }, signal)
    ).actionCount : skipToken,
    enabled: active,
    staleTime: inboxRefreshInterval,
    retry: false,
    refetchInterval: active ? ({ state }) =>
      state.data === null || inboxAccessDenied(state.error) ? false : inboxRefreshInterval : false,
  });
  useEffect(() => {
    if (!active) return;
    const changed = () => { void queryClient.invalidateQueries({ queryKey: JSON.parse(key) as string[], exact: true }); };
    window.addEventListener("human-review-changed", changed);
    return () => window.removeEventListener("human-review-changed", changed);
  }, [active, key, queryClient]);
  return count.isError ? null : count.data ?? null;
}
