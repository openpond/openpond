import { codexHistoryChanged, codexHistoryConnected } from "../lib/codex-history-live-refresh";
import { useEffect } from "react";
import { projectMembershipQueryKey } from "./useProjectMemberships";
import { desktopTrainingProjectQueryKey } from "./useDesktopTrainingProjects";
import { useQueryClient } from "@tanstack/react-query";
import type { Dispatch, SetStateAction } from "react";
import { ChatResourceSummarySchema, SessionSchema, type Approval, type RuntimeEvent, type Session } from "@openpond/contracts";
import { api, openEventStream, type ClientConnection } from "../api";
import { connectionStatus, reportConnectionFailure } from "../api/connection-status";
import type { SidebarSectionMenuId } from "../app/app-state";
import { upsertSessionPreservingLocalSidebarState } from "../lib/session-state";
import { connectionQueryScope } from "../lib/query-scope";
import { catalogStatus, invalidatePendingCatalogReads, isHostedWorkspaceQueryKey, markCatalogSettled, matchesWorkspaceQueryKey } from "../components/labs/workspace/workspace-transport";
import { resultsHistoryKeyPart, resultsLiveHistoryFamily } from "../components/labs/workspace/results-history-refresh";

const workspaceAuthorityQueries = new Set([
  projectMembershipQueryKey(null)[0],
  desktopTrainingProjectQueryKey(null)[0],
  "desktop-project-route-evidence",
  "desktop-project-benchmark-inputs",
  "desktop-model-workspace-inputs",
  "desktop-project-dataset-release",
  "hosted-training-run",
]);

type ShortcutInput = {
  searchOpen: boolean;
  sectionMenuOpen: SidebarSectionMenuId | null;
  setSectionMenuOpen: Dispatch<SetStateAction<SidebarSectionMenuId | null>>;
  setSearchOpen: Dispatch<SetStateAction<boolean>>;
  setQuery: Dispatch<SetStateAction<string>>;
};

export function useCommandShortcuts({
  searchOpen,
  sectionMenuOpen,
  setSectionMenuOpen,
  setSearchOpen,
  setQuery,
}: ShortcutInput) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSectionMenuOpen(null);
        setSearchOpen((open) => !open);
        return;
      }
      if (event.key === "Escape" && searchOpen) {
        event.preventDefault();
        setSearchOpen(false);
        setQuery("");
        setSectionMenuOpen(null);
        return;
      }
      if (event.key === "Escape" && sectionMenuOpen) {
        event.preventDefault();
        setSectionMenuOpen(null);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [searchOpen, sectionMenuOpen, setQuery, setSearchOpen, setSectionMenuOpen]);
}

type RuntimeEventsInput = {
  afterSequence: number | null;
  appendEvents: (events: readonly RuntimeEvent[]) => void;
  connection: ClientConnection | null;
  setApprovals: Dispatch<SetStateAction<Approval[]>>;
  setSessions: Dispatch<SetStateAction<Session[]>>;
  setError: Dispatch<SetStateAction<string | null>>;
  onDisconnected?: () => void;
};

export function useRuntimeEvents({
  afterSequence,
  appendEvents,
  connection,
  setApprovals,
  setSessions,
  setError,
  onDisconnected,
}: RuntimeEventsInput) {
  const queries = useQueryClient();
  useEffect(() => {
    if (!connection?.token || afterSequence === null) return;
    const eventConnection = connection;
    let disposed = false;
    let disconnectTimer: number | null = null;
    let pendingRuntimeEvents: RuntimeEvent[] = [];
    let flushTimer: number | null = null;
    let scheduledFlushMs = 0;
    let refinerPollTimer: number | null = null;
    let refinerPollInFlight = false;
    const pendingRefinerSessions = new Map<string, number>();
    let lastFlushMs = 0;
    // Coalesce bursts of text/tool output without delaying approvals or status changes.
    const STREAM_FLUSH_INTERVAL_MS = 64;
    const BACKGROUND_FLUSH_INTERVAL_MS = 250;

    function clearDisconnectTimer() {
      if (disconnectTimer === null) return;
      window.clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }

    function clearEventStreamError() {
      setError((current) => (current === "Event stream disconnected" ? null : current));
    }

    function flushRuntimeEvents() {
      if (disposed) return;
      flushTimer = null;
      const nextEvents = pendingRuntimeEvents;
      pendingRuntimeEvents = [];
      if (nextEvents.length === 0) return;

      lastFlushMs = Date.now();
      appendEvents(nextEvents);
      if (nextEvents.some(event => event.name === "diagnostic" && event.source === "server" &&
        event.action === "desktop.project-memberships.changed")) {
        void queries.invalidateQueries({ queryKey: projectMembershipQueryKey(eventConnection) });
        void queries.invalidateQueries({ queryKey: desktopTrainingProjectQueryKey(eventConnection) });
      }
      const catalogUpdates = new Map<string, Set<string> | null>();
      for (const event of nextEvents) {
        if (event.name !== "diagnostic" || event.source !== "server" || !event.action?.startsWith("desktop.catalog.")) continue;
        const kind = event.action.slice("desktop.catalog.".length);
        const snapshotId = (event.data as { snapshotId?: unknown } | undefined)?.snapshotId;
        if (typeof snapshotId !== "string") { catalogUpdates.set(kind, null); continue; }
        markCatalogSettled(snapshotId);
        if (catalogUpdates.get(kind) === null) continue;
        const ids = catalogUpdates.get(kind) ?? new Set<string>();
        ids.add(snapshotId);
        catalogUpdates.set(kind, ids);
      }
      if (catalogUpdates.size) {
        invalidatePendingCatalogReads();
        const authorityChanged = catalogUpdates.has("authority");
        const connectionScope = connectionQueryScope(eventConnection);
        const matches = (kind: string, snapshotId?: string) => {
          const ids = catalogUpdates.get(kind);
          return authorityChanged || ids === null || Boolean(snapshotId && ids?.has(snapshotId));
        };
        const filters = { predicate: ({ queryKey, state }: { queryKey: readonly unknown[]; state: { data: unknown } }) => {
          const [family, owner, operation] = queryKey;
          if (authorityChanged && (
            owner === connectionScope && typeof family === "string" && workspaceAuthorityQueries.has(family) ||
            family === "evaluation-workspace" && isHostedWorkspaceQueryKey(owner, connectionScope) ||
            family === "learning" && owner === "hosted-evaluation-workspace" && operation === connectionScope ||
            family === "hosted-training-result" && operation === connectionScope
          )) return true;
          const data = state.data as { pages?: object[]; snapshotId?: string } | undefined;
          const firstPage = data?.pages?.[0] as { snapshotId?: string } | undefined;
          const id = data?.snapshotId ?? firstPage?.snapshotId ?? catalogStatus(firstPage)?.snapshotId;
          if (queryKey[0] === "workspace-log" && queryKey[1] === connectionScope) {
            if (authorityChanged) return true;
            return queryKey[2] === "catalog" &&
              (queryKey.at(-2) === "training" && matches("trainingExecutions", id) ||
                queryKey.at(-1) === "evaluation" && matches("experiments", id));
          }
          if (queryKey[0] === "project-resource-catalog" && queryKey[1] === connectionScope) {
            const kind = queryKey[2];
            return authorityChanged || typeof kind === "string" && matches(kind, id);
          }
          if (family === "unified-experiments" || family === resultsLiveHistoryFamily) {
            const kind = operation === "training" ? "trainingExecutions" : operation === "catalog" ? "experiments" : null;
            if (queryKey.at(-1) !== resultsHistoryKeyPart) return family === "unified-experiments" && kind !== null && matches(kind, id);
            if (!isHostedWorkspaceQueryKey(owner, connectionScope)) return false;
            if (authorityChanged) return true;
            if (!kind) return false;
            const snapshots = catalogUpdates.get(kind);
            if (family === "unified-experiments") return snapshots === null;
            if (!snapshots) return false;
            const history = queries.getQueryData<{ pages: object[] }>(["unified-experiments", ...queryKey.slice(1)]);
            const snapshotId = catalogStatus(history?.pages[0])?.snapshotId;
            return Boolean(snapshotId && snapshots.has(snapshotId));
          }
          if (queryKey[0] === "hosted-model-catalog" && queryKey[1] === connectionScope) return matches("models", id);
          if (queryKey[0] !== "evaluation-workspace" || !queryKey.includes("catalogSnapshot")) return false;
          return (queryKey[2] === "datasets" && matches("datasets", id)) ||
            (queryKey[2] === "catalogDatasets" && matches("releasedDatasets", id)) ||
            (queryKey[2] === "graderCatalog" && matches("graders", id));
        } };
        if (authorityChanged) void queries.resetQueries(filters);
        else void queries.invalidateQueries(filters, { cancelRefetch: false });
      }
      for (const sessionId of new Set(nextEvents.filter(event => event.name === "workspace_action_result" && event.action === "chat_resource").map(event => event.sessionId).filter(Boolean))) {
        window.dispatchEvent(new CustomEvent("openpond-resource-focus-changed", { detail: { sessionId } }));
      }
      const benchmarkLocations = new Set<"local" | "hosted">();
      for (const event of nextEvents) {
        if (event.source !== "server" || event.action !== "chat_resource" || !event.sessionId ||
          !event.data || typeof event.data !== "object") continue;
        if ("chatTrainingCardId" in event.data) {
          window.dispatchEvent(new CustomEvent("openpond-training-card-attached", { detail: { sessionId: event.sessionId } }));
        }
        if ("chatResource" in event.data) {
          const summary = ChatResourceSummarySchema.safeParse(event.data.chatResource);
          if (summary.success && summary.data.kind === "experiment")
            benchmarkLocations.add(summary.data.location === "cloud" ? "hosted" : "local");
        }
      }
      if (benchmarkLocations.size) {
        const connectionScope = connectionQueryScope(eventConnection);
        void queries.invalidateQueries({
          queryKey: ["unified-experiments"],
          predicate: ({ queryKey: [, owner] }) =>
            Array.from(benchmarkLocations).some(location => matchesWorkspaceQueryKey(owner, connectionScope, location)),
        }, { cancelRefetch: false });
      }
      const liveSessions = liveSessionsFromRuntimeEvents(nextEvents);
      if (liveSessions.length > 0) {
        setSessions((current) =>
          liveSessions.reduce(upsertSessionPreservingLocalSidebarState, current),
        );
      }
      for (const entry of nextEvents) {
        if (entry.name === "workspace_action_result" && entry.source === "server" &&
            entry.status === "completed" && entry.action === "manage_team_tasks") {
          const teamId = (entry.data as { teamId?: string } | undefined)?.teamId;
          if (teamId) window.dispatchEvent(new CustomEvent("openpond:tasks-updated", { detail: teamId }));
        }
        if (entry.name === "workspace_action_result" && entry.source === "server" &&
            entry.status === "completed" && entry.action === "send_team_message") {
          window.dispatchEvent(new CustomEvent("openpond:team-message-sent", { detail: entry.data }));
        }
      }
      if (!nextEvents.some(event => event.name === "approval.requested" || event.name === "approval.resolved")) return;
      setApprovals((current) => {
        let next = current;
        for (const runtimeEvent of nextEvents) {
          if (runtimeEvent.name === "approval.requested" && runtimeEvent.data) {
            next = [runtimeEvent.data as Approval, ...next];
          }
          if (runtimeEvent.name === "approval.resolved" && runtimeEvent.data && typeof runtimeEvent.data === "object") {
            const data = runtimeEvent.data as { approvalId?: string };
            if (data.approvalId) next = next.filter((approval) => approval.id !== data.approvalId);
          }
        }
        return next;
      });
    }

    function scheduleFlush(event: RuntimeEvent) {
      const streaming = event.name === "assistant.delta" || event.name === "assistant.reasoning.delta" ||
        event.name === "command.output";
      const urgent = event.name.startsWith("approval.") || event.name.startsWith("turn.") ||
        event.name.startsWith("user_question.");
      const interval = urgent || pendingRuntimeEvents.length >= 128 ? 0
        : !streaming ? 16
        : document.visibilityState === "hidden" ? BACKGROUND_FLUSH_INTERVAL_MS : STREAM_FLUSH_INTERVAL_MS;
      const elapsedMs = Date.now() - lastFlushMs;
      if (elapsedMs >= interval) {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        flushRuntimeEvents();
        return;
      }
      const deadline = lastFlushMs + interval;
      if (flushTimer !== null) {
        if (scheduledFlushMs <= deadline) return;
        window.clearTimeout(flushTimer);
      }
      scheduledFlushMs = deadline;
      flushTimer = window.setTimeout(
        flushRuntimeEvents,
        interval - elapsedMs
      );
    }

    function queueRuntimeEvent(runtimeEvent: RuntimeEvent) {
      if (disposed) return;
      trackRefinerEvent(runtimeEvent);
      pendingRuntimeEvents.push(runtimeEvent);
      scheduleFlush(runtimeEvent);
    }

    function trackRefinerEvent(runtimeEvent: RuntimeEvent) {
      if (!runtimeEvent.sessionId || !runtimeEvent.name.startsWith("harness.refiner.")) return;
      if (
        runtimeEvent.name === "harness.refiner.completed" ||
        runtimeEvent.name === "harness.refiner.failed"
      ) {
        pendingRefinerSessions.delete(runtimeEvent.sessionId);
        return;
      }
      if (
        runtimeEvent.name === "harness.refiner.queued" ||
        runtimeEvent.name === "harness.refiner.started"
      ) {
        pendingRefinerSessions.set(
          runtimeEvent.sessionId,
          typeof runtimeEvent.sequence === "number" ? runtimeEvent.sequence : 0,
        );
        scheduleRefinerCompletionPoll();
      }
    }

    function scheduleRefinerCompletionPoll() {
      if (disposed || refinerPollTimer !== null || pendingRefinerSessions.size === 0) return;
      refinerPollTimer = window.setTimeout(() => {
        refinerPollTimer = null;
        void pollRefinerCompletions();
      }, 1_000);
    }

    async function pollRefinerCompletions() {
      if (refinerPollInFlight || pendingRefinerSessions.size === 0) return;
      refinerPollInFlight = true;
      try {
        await Promise.allSettled(
          [...pendingRefinerSessions].map(async ([sessionId, afterSequence]) => {
            const page = await api.runtimeEventsPage(eventConnection, {
              sessionId,
              afterSequence,
              limit: 100,
            });
            // The stream may have completed or replaced this run while we read.
            if (disposed || pendingRefinerSessions.get(sessionId) !== afterSequence) return;
            for (const entry of page.events) {
              // Ordinary events after completion must not restart polling.
              if (pendingRefinerSessions.has(sessionId)) pendingRefinerSessions.set(sessionId, entry.sequence);
              queueRuntimeEvent(entry.event);
            }
          }),
        );
      } finally {
        refinerPollInFlight = false;
        scheduleRefinerCompletionPoll();
      }
    }

    function flushPendingOnVisibilityChange() {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      flushRuntimeEvents();
    }
    document.addEventListener("visibilitychange", flushPendingOnVisibilityChange);

    const source = openEventStream(
      connection,
      (runtimeEvent) => {
        if (disposed) return;
        clearDisconnectTimer();
        clearEventStreamError();
        queueRuntimeEvent(runtimeEvent);
      },
      () => {
        if (disposed) return;
        clearDisconnectTimer();
        disconnectTimer = window.setTimeout(() => {
          if (!source.isOpen()) {
            reportConnectionFailure(eventConnection);
            onDisconnected?.();
          }
        }, 2000);
      },
      () => {
        if (disposed) return;
        clearDisconnectTimer();
        clearEventStreamError();
        codexHistoryConnected(eventConnection);
        window.dispatchEvent(new Event("openpond-runtime-connected"));
        if (connectionStatus(eventConnection).error) onDisconnected?.();
      },
      { afterSequence, onHistoryChange: id => {
        if (!disposed) codexHistoryChanged(eventConnection, id);
      } },
    );
    return () => {
      disposed = true;
      clearDisconnectTimer();
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      if (refinerPollTimer !== null) window.clearTimeout(refinerPollTimer);
      flushTimer = null;
      refinerPollTimer = null;
      pendingRuntimeEvents = [];
      document.removeEventListener("visibilitychange", flushPendingOnVisibilityChange);
      source.close();
    };
  }, [afterSequence, appendEvents, connection, onDisconnected, queries, setApprovals, setError, setSessions]);
}

export function liveSessionsFromRuntimeEvents(events: RuntimeEvent[]): Session[] {
  const sessions = new Map<string, Session>();
  for (const runtimeEvent of events) {
    const data = runtimeEvent.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) continue;
    const sessionKey =
      runtimeEvent.name === "session.started" ||
      runtimeEvent.name === "session.updated" ||
      runtimeEvent.name === "session.title.updated"
        ? "session"
        : runtimeEvent.name === "subagent.started" ||
          runtimeEvent.name === "subagent.failed"
        ? "childSession"
        : null;
    if (!sessionKey) continue;
    const parsed = SessionSchema.safeParse(
      (data as Record<string, unknown>)[sessionKey]
    );
    if (parsed.success) sessions.set(parsed.data.id, parsed.data);
  }
  return [...sessions.values()];
}
