import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RuntimeEvent, Session } from "@openpond/contracts";
import { api } from "../../api";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { IncrementalChatProjector } from "../../lib/incremental-chat-projector";
import { latestTurnRunning, usePonderSession } from "./usePonderSession";

const EMPTY_EVENTS: RuntimeEvent[] = [];
type TranscriptPage = { events: RuntimeEvent[]; hasMore: boolean; revision?: string };

/** Native transcripts use their provider acquisition path; inspection never launches a turn. */
export function useAgentTranscript(connection: ClientConnection, session?: Session) {
  const codexHistory = session?.id.startsWith("codex_history_") === true;
  const historyId = session?.metadata?.nativeHistoryId;
  const native = codexHistory || typeof historyId === "string";
  const managed = usePonderSession(connection, !native ? session?.id ?? null : null);
  const [window, setWindow] = useState({ sessionId: session?.id, limit: 500 });
  const limit = window.sessionId === session?.id ? window.limit : 500;
  const projector = useRef(new IncrementalChatProjector());
  const queries = useQueryClient();
  const history = useQuery<TranscriptPage>({
    queryKey: ["native-agent-transcript", connectionQueryScope(connection), session?.id, limit],
    enabled: Boolean(session && native), staleTime: 2000, gcTime: 60_000, refetchInterval: query => query.state.error ? 30_000 : 3000,
    queryFn: async ({ queryKey, signal }) => {
      if (codexHistory) {
        const cached = queries.getQueryData<TranscriptPage>(queryKey);
        const payload = await api.codexHistoryThreadIncremental(connection, session!.id, {
          limit, tail: true, revision: cached?.revision,
        });
        if (payload.unchanged) {
          if (!cached) throw new Error("The unchanged transcript has no cached history.");
          return cached;
        }
        return { events: payload.events, hasMore: payload.events.length >= limit, revision: payload.revision };
      }
      await apiFetch(connection, "/v1/native-history/open", { method: "POST", signal, body: JSON.stringify({ id: historyId }) });
      const events: RuntimeEvent[] = [];
      let beforeSequence: number | null = Number.MAX_SAFE_INTEGER;
      let hasMore = false;
      do {
        const page = await api.runtimeEventsPage(connection, { sessionId: session!.id, beforeSequence, limit: Math.min(200, limit - events.length) }, signal);
        events.unshift(...page.events.map(row => row.event));
        hasMore = page.hasMore;
        if (!hasMore || page.previousSequence === beforeSequence) break;
        beforeSequence = page.previousSequence;
      } while (events.length < limit);
      return { events, hasMore };
    },
  });
  const events = history.data?.events ?? EMPTY_EVENTS;
  const messages = useMemo(() => projector.current.project(events), [events]);
  const running = useMemo(() => latestTurnRunning(events), [events]);
  return native ? { events, messages, error: history.error?.message ?? null, loading: history.isPending,
    hasMore: history.data?.hasMore ?? false,
    loadOlder: async () => { setWindow({ sessionId: session?.id, limit: limit + 500 }); },
    running } : managed;
}
