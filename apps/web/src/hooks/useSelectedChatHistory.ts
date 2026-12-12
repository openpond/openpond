import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Approval, RuntimeEvent, Session } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import {
  CODEX_HISTORY_THREAD_FULL_PAGE_LIMIT,
  CODEX_HISTORY_THREAD_MAX_EVENT_LIMIT,
  CODEX_HISTORY_THREAD_TAIL_LIMIT,
  loadCodexHistoryThreadPayload,
} from "../lib/codex-history-thread-cache";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import {
  buildRuntimeIndexes,
} from "../lib/runtime-indexes";
import type { RuntimeEventStore } from "../lib/runtime-event-store";
import {
  mergeRuntimeEventLists, oldestRuntimeEventSequence,
} from "../lib/runtime-event-lists";
import { upsertSessionPreservingLocalSidebarStateAndRecency } from "../lib/session-state";
import { createSessionEventSync } from "../lib/session-event-sync";

type ChatHistoryLoadState = {
  cursorSequence: number | null;
  hasMore: boolean;
  loading: boolean;
  totalMatchingEvents: number | null;
};

const EMPTY_RUNTIME_EVENTS: RuntimeEvent[] = [];
const CHAT_HISTORY_PAGE_LIMIT = 500;

export function useSelectedChatHistory(input: {
  approvals: Approval[];
  codexHistoryEvents: RuntimeEvent[];
  connection: ClientConnection | null;
  runtimeIndexes: ReturnType<typeof buildRuntimeIndexes>;
  runtimeEventStore: RuntimeEventStore;
  selectedSessionId: string | null;
  serverId: string | null | undefined;
  setCodexHistoryEvents: Dispatch<SetStateAction<RuntimeEvent[]>>;
  setCodexHistorySessions: Dispatch<SetStateAction<Session[]>>;
  setError: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    approvals,
    codexHistoryEvents,
    connection,
    runtimeIndexes,
    runtimeEventStore,
    selectedSessionId,
    serverId,
    setCodexHistoryEvents,
    setCodexHistorySessions,
    setError,
  } = input;
  // Only the selected conversation owns explicitly expanded history. On a
  // switch release those pages and their cursor together. The event store
  // and Codex cache keep the bounded tail for a return visit.
  const view = useMemo(() => ({ connection, serverId, selectedSessionId }), [connection, serverId, selectedSessionId]);
  const [history, setHistory] = useState<{
    view: typeof view;
    pages: RuntimeEvent[];
    state: ChatHistoryLoadState;
  } | null>(null);
  const current = history?.view === view ? history : null;
  const pages = current?.pages ?? EMPTY_RUNTIME_EVENTS;
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setHistory(null);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [view]);

  const loadMoreSelectedChatHistory = useCallback(async () => {
    if (!connection || !selectedSessionId || request.current || current?.state.hasMore === false) return false;
    const codex = isCodexHistorySessionId(selectedSessionId);
    const beforeSequence = codex ? null : current?.state.cursorSequence ??
      oldestRuntimeEventSequence(runtimeEventStore.getSessionEvents(selectedSessionId));
    if (!codex && beforeSequence == null) return false;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const total = current?.state.totalMatchingEvents ?? (codex ? codexHistoryEvents.length : null);
    setHistory({ view, pages, state: {
      cursorSequence: beforeSequence, hasMore: true, loading: true, totalMatchingEvents: total,
    } });
    try {
      if (codex) {
        const currentLimit = Math.max(total ?? 0, codexHistoryEvents.length, CODEX_HISTORY_THREAD_TAIL_LIMIT);
        const nextLimit = Math.min(CODEX_HISTORY_THREAD_MAX_EVENT_LIMIT,
          Math.max(CODEX_HISTORY_THREAD_FULL_PAGE_LIMIT, currentLimit * 2));
        const payload = await loadCodexHistoryThreadPayload(connection, selectedSessionId, {
          force: true, limit: nextLimit, tail: false,
        });
        if (signal.aborted) return false;
        setCodexHistoryEvents(payload.events);
        setCodexHistorySessions(sessions =>
          upsertSessionPreservingLocalSidebarStateAndRecency(sessions, payload.session));
        setHistory({ view, pages, state: {
          cursorSequence: null, loading: false, totalMatchingEvents: nextLimit,
          hasMore: payload.events.length >= nextLimit && nextLimit < CODEX_HISTORY_THREAD_MAX_EVENT_LIMIT,
        } });
        return payload.events.length > codexHistoryEvents.length;
      }
      const page = await api.runtimeEventsPage(connection, {
        sessionId: selectedSessionId, beforeSequence, limit: CHAT_HISTORY_PAGE_LIMIT,
      }, signal);
      if (signal.aborted) return false;
      const older = page.events.map(entry => entry.event);
      setHistory({ view, pages: mergeRuntimeEventLists(older, pages), state: {
        cursorSequence: page.previousSequence, hasMore: page.hasMore,
        loading: false, totalMatchingEvents: page.totalMatchingEvents,
      } });
      return older.length > 0;
    } catch (error) {
      if (signal.aborted) return false;
      setError(error instanceof Error ? error.message : String(error));
      setHistory(previous => previous?.view === view
        ? { ...previous, state: { ...previous.state, loading: false } } : previous);
      return false;
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [connection, selectedSessionId, current, view, pages, runtimeEventStore, codexHistoryEvents.length,
    setCodexHistoryEvents, setCodexHistorySessions, setError]);

  useEffect(() => {
    if (!connection || !selectedSessionId || isCodexHistorySessionId(selectedSessionId)) return;
    const controller = new AbortController();
    const sync = createSessionEventSync({
      sessionId: selectedSessionId,
      store: runtimeEventStore,
      fetchPage: input => api.runtimeEventsPage(connection, input, controller.signal),
      onPage: (page, initial) => {
        if (!initial) return;
        setHistory(previous => {
          const prior = previous?.view === view ? previous : null;
          if (prior?.state.cursorSequence != null && prior.state.cursorSequence < page.previousSequence) return prior;
          return { view, pages: prior?.pages ?? EMPTY_RUNTIME_EVENTS, state: {
            cursorSequence: page.previousSequence, hasMore: page.hasMore,
            loading: prior?.state.loading ?? false, totalMatchingEvents: page.totalMatchingEvents,
          } };
        });
      },
      onError: (error) => setError(error instanceof Error ? error.message : String(error)),
    });
    const refresh = () => { if (document.visibilityState === "visible") void sync.refresh(); };
    void sync.refresh();
    // A task can outlive a disconnected or suspended renderer. Reconcile its
    // persisted events even when the global stream still appears connected.
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("openpond-runtime-connected", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      sync.close();
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("openpond-runtime-connected", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [connection, runtimeEventStore, selectedSessionId, view, setError]);

  const codex = isCodexHistorySessionId(selectedSessionId);
  const windowEvents = selectedSessionId ? runtimeIndexes.eventsBySessionId.get(selectedSessionId) : undefined;
  const expanded = useMemo(() => {
    if (codex) return buildRuntimeIndexes(codexHistoryEvents, []);
    if (!pages.length) return null;
    return buildRuntimeIndexes(mergeRuntimeEventLists(pages, windowEvents ?? EMPTY_RUNTIME_EVENTS), approvals);
  }, [approvals, codex, codexHistoryEvents, pages, windowEvents]);
  const initialCursor = useMemo(() => windowEvents ? oldestRuntimeEventSequence(windowEvents) : null, [windowEvents]);

  return {
    selectedChatHistoryLoadState: current?.state,
    selectedChatHistoryCursor: current?.state.cursorSequence ?? initialCursor,
    loadMoreSelectedChatHistory,
    selectedRuntimeIndexes: expanded ?? runtimeIndexes,
  };
}
