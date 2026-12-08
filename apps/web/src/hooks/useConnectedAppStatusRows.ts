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
  workspaceId: string | null,
  active: boolean,
) {
  const status = useQuery({
    queryKey: ["connected-app-status", connectionQueryScope(connection), accountScopeKey, workspaceId],
    queryFn: connection && accountScopeKey
      ? async ({ signal }) => {
        const result = await api.connectedAppStatus(connection, {
          status: "all", teamId: workspaceId ?? undefined,
        }, signal);
        if (workspaceId && result.teamId !== workspaceId) throw new Error("Connected apps returned a different workspace.");
        return result;
      }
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
  workspaceId: string | null,
): ConnectedAppStatusRow[] {
  const requested = useSyncExternalStore(subscribeToComposerRequest, () => composerRequested);
  return useConnectedAppStatus(connection, accountScopeKey, workspaceId, requested).rows;
}
