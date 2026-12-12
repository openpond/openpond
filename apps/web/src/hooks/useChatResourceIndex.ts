import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ClientConnection } from "../api/api-client";
import { chatResourceRequest } from "../api/chat-resource-api";
import { connectionQueryScope } from "../lib/query-scope";

export function useChatResourceIndex(connection: ClientConnection | null, owner: string, visible: boolean) {
  const query = useQuery({
    queryKey: ["sidebar-resource-sessions", connectionQueryScope(connection), owner],
    enabled: Boolean(connection && visible),
    queryFn: async ({ signal }) => {
      const { links } = await chatResourceRequest<{ links: { sessionId: string }[] }>(
        connection!, "dataset", { action: "resource_index", view: "sessions" }, signal,
      );
      return links.map(link => link.sessionId);
    },
    staleTime: 15_000,
    gcTime: 60_000,
    refetchInterval: visible ? 30_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const trainingSessionIds = useMemo(() => new Set(query.data), [query.data]);
  return { trainingSessionIds };
}
