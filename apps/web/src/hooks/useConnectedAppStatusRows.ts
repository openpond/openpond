import { buildConnectedAppStatusRows, type ConnectedAppStatusRow } from "@openpond/contracts";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api, type ClientConnection } from "../api";
import { ApiRequestError, isApiAccessDenied } from "../api/api-client";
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

function deniedAppStatus(error: unknown) {
  return isApiAccessDenied(error) || error instanceof ApiRequestError && [404, 409].includes(error.status);
}

export function useConnectedAppStatus(
  connection: ClientConnection | null,
  accountScopeKey: string | null,
  workspaceId: string | null,
  active: boolean,
) {
  const queries = useQueryClient();
  const queryKey = ["connected-app-status", connectionQueryScope(connection), accountScopeKey, workspaceId];
  const status = useQuery({
    queryKey,
    queryFn: connection && accountScopeKey
      ? async ({ signal }) => {
        try {
          const result = await api.connectedAppStatus(connection, {
            status: "all", teamId: workspaceId ?? undefined,
          }, signal);
          if (workspaceId && result.teamId !== workspaceId) throw new ApiRequestError("Connected apps returned a different workspace.", 403);
          return result;
        } catch (error) {
          if (!signal.aborted && deniedAppStatus(error)) queries.setQueryData(queryKey, null);
          throw error;
        }
      }
      : skipToken,
    enabled: active,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  const current = deniedAppStatus(status.error) ? undefined : status.data;
  return {
    rows: current?.apps ?? disconnectedRows,
    remoteMcpTools: current?.remoteMcpTools ?? [],
    teamId: current?.teamId ?? null,
    hasStatus: Boolean(current),
    error: status.error,
    fetching: status.isFetching,
    refresh: status.refetch,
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
