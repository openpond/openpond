import { buildConnectedAppStatusRows, type ConnectedAppStatusRow } from "@openpond/contracts";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api, type ClientConnection } from "../api";
import { connectionQueryScope } from "../lib/query-scope";

const disconnectedRows = buildConnectedAppStatusRows();
const composerListeners = new Set<() => void>();
let composerRequested = false;

export function requestComposerAppStatus() {
  if (composerRequested) return;
  composerRequested = true;
  for (const listener of composerListeners) listener();
}

function subscribeToComposerRequest(listener: () => void) {
  composerListeners.add(listener);
  return () => { composerListeners.delete(listener); };
}

export function useConnectedAppStatus(
  connection: ClientConnection | null,
  accountScopeKey: string | null,
  active: boolean,
) {
  const status = useQuery({
    queryKey: ["connected-app-status", connectionQueryScope(connection), accountScopeKey],
    queryFn: connection && accountScopeKey
      ? ({ signal }) => api.connectedAppStatus(connection, { status: "all" }, signal)
      : skipToken,
    enabled: active,
    retry: false,
    staleTime: 30_000,
  });
  return {
    rows: status.isError ? disconnectedRows : status.data?.apps ?? disconnectedRows,
    teamId: status.isError ? null : status.data?.teamId ?? null,
  };
}

export function useConnectedAppStatusRows(
  connection: ClientConnection | null,
  accountScopeKey: string | null,
): ConnectedAppStatusRow[] {
  const requested = useSyncExternalStore(subscribeToComposerRequest, () => composerRequested);
  return useConnectedAppStatus(connection, accountScopeKey, requested).rows;
}
