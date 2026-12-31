import { queryOptions } from "@tanstack/react-query";
import type { TeamChatMember } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { connectionQueryScope } from "./query-scope";

export function teamMemberSessionKey(session: string, accountScopeKey: string | null, currentUserId: string | null) {
  return ["team-members", session, accountScopeKey, currentUserId] as const;
}

export function teamMemberQueryOptions(input: {
  connection: ClientConnection | null;
  accountScopeKey: string | null;
  currentUserId: string | null;
  teamId: string | null;
  role?: TeamChatMember["role"];
}) {
  const { connection, accountScopeKey, currentUserId, teamId } = input;
  return queryOptions({
    queryKey: [...teamMemberSessionKey(connectionQueryScope(connection), accountScopeKey, currentUserId), teamId, input.role],
    enabled: Boolean(connection && accountScopeKey && currentUserId && teamId),
    queryFn: async ({ signal }) => {
      if (!connection || !accountScopeKey || !currentUserId || !teamId) return [];
      return (await api.teamChatMembers(connection, teamId, signal)).members;
    },
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}
