import { buildConnectedAppStatusRows, type ConnectedAppStatusRow } from "@openpond/contracts";
import { skipToken, useQuery } from "@tanstack/react-query";
import { api, type ClientConnection } from "../api";
import { connectionQueryScope } from "../lib/query-scope";

const disconnectedRows = buildConnectedAppStatusRows();

export function useConnectedAppStatusRows(
  connection: ClientConnection | null,
  accountScopeKey: string | null,
): ConnectedAppStatusRow[] {
  const status = useQuery({
    queryKey: ["connected-app-status", connectionQueryScope(connection), accountScopeKey],
    queryFn: connection && accountScopeKey
      ? ({ signal }) => api.connectedAppStatus(connection, { status: "all" }, signal)
      : skipToken,
    retry: false,
  });
  return status.isError ? disconnectedRows : status.data?.apps ?? disconnectedRows;
}
