import { createContext, useContext, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ChatTrainingCardSchema, type ChatTrainingCard } from "@openpond/contracts";
import type { ClientConnection } from "../api/api-client";
import { chatResourceRequest } from "../api/chat-resource-api";
import { connectionQueryScope } from "../lib/query-scope";
import { isTemporaryProjectReadError, projectReadRetry } from "./useProjectMemberships";

type TrainingCardScope = { teamId: string; actorId: string; apiOrigin: string };
export const TrainingCardWorkspace = createContext<{ scope: TrainingCardScope | null; visible: boolean }>({ scope: null, visible: false });
const response = z.object({ cards: z.array(ChatTrainingCardSchema) }).strict();

export function useChatTrainingCards(connection: ClientConnection | null, sessionId?: string | null) {
  const { scope, visible } = useContext(TrainingCardWorkspace);
  const queries = useQueryClient();
  const connectionKey = connectionQueryScope(connection);
  const { teamId, actorId, apiOrigin } = scope ?? {};
  const enabled = Boolean(visible && connection && actorId && teamId && apiOrigin && sessionId !== null);
  useEffect(() => {
    if (!enabled) return;
    function attachment(event: Event) {
      if (sessionId && (event as CustomEvent<{ sessionId: string }>).detail?.sessionId !== sessionId) return;
      void queries.invalidateQueries({ queryKey: ["chat-training-cards", connectionKey, teamId, actorId, apiOrigin, sessionId] }, { cancelRefetch: false });
    }
    window.addEventListener("openpond-training-card-attached", attachment);
    return () => window.removeEventListener("openpond-training-card-attached", attachment);
  }, [enabled, connectionKey, teamId, actorId, apiOrigin, queries, sessionId]);
  return useQuery<ChatTrainingCard[]>({
    queryKey: ["chat-training-cards", connectionKey, teamId, actorId, apiOrigin, sessionId],
    enabled,
    staleTime: 3_000,
    ...projectReadRetry,
    refetchInterval: enabled ? query => isTemporaryProjectReadError(query.state.error) ? 15_000
      : query.state.data?.some(card => card.active) ? 5_000 : sessionId ? false : 15_000 : false,
    queryFn: async ({ signal }) => {
      if (!connection || !teamId || !actorId || !apiOrigin) return [];
      const { cards } = response.parse(await chatResourceRequest(connection, "experiment", {
        action: "training_cards", payload: { teamId, actorId, apiOrigin, ...(sessionId ? { sessionId } : {}) },
      }, signal));
      if (cards.some(card => card.owner.teamId !== teamId || card.owner.actorId !== actorId || card.apiOrigin !== apiOrigin ||
        (sessionId ? card.sessionId !== sessionId : !card.active))) throw new Error("Training cards came from a different workspace or chat.");
      return cards.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    },
  });
}
