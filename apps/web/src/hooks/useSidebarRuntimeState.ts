import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { RuntimeEvent, Session } from "@openpond/contracts";
import type { ClientConnection } from "../api";
import {
  activeGoalRuntimeFromSessionMetadata,
  latestGoalRuntimeFromEvents,
  latestKnownActiveGoalRuntimeFromEvents,
} from "../lib/goal-runtime";
import { latestCreateImproveRuntimeFromEvents } from "../lib/create-pipeline-runtime";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import { upsertSessionPreservingLocalSidebarStateAndRecency } from "../lib/session-state";
import { SIDEBAR_SECTION_LIMIT } from "../lib/app-models";
import { latestSubagentRuntimeFromEvents } from "../lib/subagent-runtime";
import { buildRuntimeIndexes } from "../lib/runtime-indexes";
import { useRunningSessionState } from "./useRunningSessionState";
import type { useSidebarData } from "./useSidebarData";
import {
  codexHistoryPayloadWithLiveStatus,
  subscribeCodexHistoryLiveRefresh,
} from "../lib/codex-history-live-refresh";

type HistoryGoals = {
  current: ReturnType<typeof latestGoalRuntimeFromEvents>;
  active: ReturnType<typeof latestKnownActiveGoalRuntimeFromEvents>;
};

// Sidebar rows outlive the thread cache. Keep only their status and let
// evicted transcripts be collected, even after visiting many sessions.
const goalsByHistory = new WeakMap<RuntimeEvent[], HistoryGoals>();

function historyGoals(events: RuntimeEvent[]): HistoryGoals {
  const cached = goalsByHistory.get(events);
  if (cached) return cached;
  const current = latestCreateImproveRuntimeFromEvents(events) ?? latestGoalRuntimeFromEvents(events);
  const goals = { current, active: current ?? latestKnownActiveGoalRuntimeFromEvents(events) };
  goalsByHistory.set(events, goals);
  return goals;
}

export function useSidebarRuntimeState(input: {
  codexHistoryEvents: RuntimeEvent[];
  codexHistorySessions: Session[];
  connection: ClientConnection | null;
  expandedProjectIds: ReadonlySet<string>;
  goalRuntime: ReturnType<typeof latestGoalRuntimeFromEvents>;
  locallyActiveCodexHistorySessionIds: ReadonlySet<string>;
  pinnedSessions: ReturnType<typeof useSidebarData>["pinnedSessions"];
  savedForLaterSessions: ReturnType<
    typeof useSidebarData
  >["savedForLaterSessions"];
  projectSessionRowsByProjectId: ReturnType<
    typeof useSidebarData
  >["projectSessionRowsByProjectId"];
  rightChatHistoryEvents: Record<string, RuntimeEvent[]>;
  runtimeIndexes: ReturnType<typeof buildRuntimeIndexes>;
  selectedSession: Session | null;
  selectedSessionId: string | null;
  serverId: string | null | undefined;
  setCodexHistorySessions: Dispatch<SetStateAction<Session[]>>;
  setError: Dispatch<SetStateAction<string | null>>;
  sidebarSessions: Session[];
  subagentRuntime: ReturnType<typeof latestSubagentRuntimeFromEvents>;
  visibleChatRows: ReturnType<typeof useSidebarData>["visibleChatRows"];
  visibleProjectRows: ReturnType<typeof useSidebarData>["visibleProjectRows"];
}) {
  const {
    codexHistoryEvents,
    codexHistorySessions,
    connection,
    expandedProjectIds,
    goalRuntime,
    locallyActiveCodexHistorySessionIds,
    pinnedSessions,
    savedForLaterSessions,
    projectSessionRowsByProjectId,
    rightChatHistoryEvents,
    runtimeIndexes,
    selectedSession,
    selectedSessionId,
    serverId,
    setCodexHistorySessions,
    sidebarSessions,
    subagentRuntime,
    visibleChatRows,
    visibleProjectRows,
  } = input;
  const [sidebarGoals, setSidebarGoals] = useState<
    Record<string, HistoryGoals>
  >({});

  useEffect(() => {
    setSidebarGoals({});
  }, [serverId]);

  const codexHistoryPrefetchSessionKey = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const addSession = (session: { id: string } | null | undefined) => {
      if (
        !session ||
        session.id === selectedSessionId ||
        !isCodexHistorySessionId(session.id) ||
        seen.has(session.id)
      ) {
        return;
      }
      seen.add(session.id);
      ids.push(session.id);
    };

    for (const session of codexHistorySessions) {
      if (
        session.status === "active" ||
        locallyActiveCodexHistorySessionIds.has(session.id)
      ) {
        addSession(session);
      }
    }
    const activeCount = ids.length;

    for (const item of visibleProjectRows) {
      for (const session of (
        projectSessionRowsByProjectId[item.id] ?? []
      ).slice(0, 2)) {
        addSession(session);
      }
    }

    for (const projectId of expandedProjectIds) {
      for (const session of (
        projectSessionRowsByProjectId[projectId] ?? []
      ).slice(0, SIDEBAR_SECTION_LIMIT)) {
        addSession(session);
      }
    }

    for (const session of pinnedSessions) addSession(session);
    for (const session of savedForLaterSessions) addSession(session);
    for (const session of visibleChatRows) addSession(session);

    // Recency changes reorder rows during a turn. Preserve the poll timers
    // and their backoff when the set of subscribed sessions is unchanged.
    return ids.slice(0, activeCount + 8).sort().join("\n");
  }, [
    codexHistorySessions,
    expandedProjectIds,
    locallyActiveCodexHistorySessionIds,
    pinnedSessions,
    savedForLaterSessions,
    projectSessionRowsByProjectId,
    selectedSessionId,
    visibleChatRows,
    visibleProjectRows,
  ]);
  const applySidebarCodexHistoryPayload = useCallback(
    (payload: { session: Session; events: RuntimeEvent[] }) => {
      const goals = historyGoals(payload.events);
      setSidebarGoals((current) =>
        current[payload.session.id] === goals
          ? current
          : { ...current, [payload.session.id]: goals }
      );
      setCodexHistorySessions((current) =>
        upsertSessionPreservingLocalSidebarStateAndRecency(
          current,
          payload.session
        )
      );
    },
    [setCodexHistorySessions]
  );
  const codexHistoryPrefetchActiveSessionKey = useMemo(() => {
    if (!codexHistoryPrefetchSessionKey) return "";
    const prefetchedIds = new Set(
      codexHistoryPrefetchSessionKey.split("\n").filter(Boolean)
    );
    return sidebarSessions
      .filter(
        (session) =>
          prefetchedIds.has(session.id) && session.status === "active"
      )
      .map((session) => session.id)
      .sort()
      .join("\n");
  }, [codexHistoryPrefetchSessionKey, sidebarSessions]);
  const codexHistoryPrefetchLocallyActiveSessionKey = useMemo(() => {
    if (!codexHistoryPrefetchSessionKey) return "";
    return codexHistoryPrefetchSessionKey
      .split("\n")
      .filter((sessionId) => locallyActiveCodexHistorySessionIds.has(sessionId))
      .join("\n");
  }, [codexHistoryPrefetchSessionKey, locallyActiveCodexHistorySessionIds]);
  useEffect(() => {
    if (
      !selectedSession ||
      !selectedSessionId ||
      !isCodexHistorySessionId(selectedSessionId) ||
      codexHistoryEvents.length === 0
    ) {
      return;
    }
    applySidebarCodexHistoryPayload({
      session: selectedSession,
      events: codexHistoryEvents,
    });
  }, [
    applySidebarCodexHistoryPayload,
    codexHistoryEvents,
    selectedSession,
    selectedSessionId,
  ]);
  // Reconcile individual subscriptions. A single status change or sidebar
  // reorder must not restart every other thread's polling and revision backoff.
  const historySubscriptions = useRef(new Map<string, {
    locallyActive: boolean;
    reportedActive: boolean;
    unsubscribe: () => void;
  }>());
  useEffect(() => {
    const subscriptions = historySubscriptions.current;
    return () => {
      for (const item of subscriptions.values()) item.unsubscribe();
      subscriptions.clear();
    };
  }, [connection, applySidebarCodexHistoryPayload]);
  useEffect(() => {
    if (!connection) return;
    const subscriptions = historySubscriptions.current;
    const wanted = new Set(codexHistoryPrefetchSessionKey.split("\n").filter(Boolean));
    const reported = new Set(codexHistoryPrefetchActiveSessionKey.split("\n"));
    const local = new Set(codexHistoryPrefetchLocallyActiveSessionKey.split("\n"));
    for (const [id, item] of subscriptions) {
      if (wanted.has(id) && item.locallyActive === local.has(id) && item.reportedActive === reported.has(id)) continue;
      item.unsubscribe();
      subscriptions.delete(id);
    }
    for (const sessionId of wanted) {
      if (subscriptions.has(sessionId)) continue;
      const locallyActive = local.has(sessionId);
      const reportedActive = reported.has(sessionId);
      const unsubscribe = subscribeCodexHistoryLiveRefresh({
        connection, sessionId, locallyActive, reportedActive, surface: "sidebar",
        onPayload: payload => applySidebarCodexHistoryPayload(codexHistoryPayloadWithLiveStatus(payload, locallyActive)),
      });
      subscriptions.set(sessionId, { locallyActive, reportedActive, unsubscribe });
    }
  }, [
    applySidebarCodexHistoryPayload,
    codexHistoryPrefetchActiveSessionKey,
    codexHistoryPrefetchLocallyActiveSessionKey,
    codexHistoryPrefetchSessionKey,
    connection,
  ]);
  const sidebarSessionById = useMemo(
    () => new Map(sidebarSessions.map((session) => [session.id, session])),
    [sidebarSessions]
  );
  const sidebarGoalRuntimeBySessionId = useMemo(() => {
    const next = new Map(runtimeIndexes.latestGoalRuntimeBySessionId);
    for (const session of sidebarSessions) {
      const metadataGoalRuntime =
        session.status === "active"
          ? activeGoalRuntimeFromSessionMetadata(session.metadata)
          : null;
      if (metadataGoalRuntime) next.set(session.id, metadataGoalRuntime);
    }
    const applyGoals = (sessionId: string, goals: HistoryGoals) => {
      const session = sidebarSessionById.get(sessionId);
      const runtime = goals.current ?? (session?.status === "active"
        ? goals.active ?? activeGoalRuntimeFromSessionMetadata(session.metadata)
        : null);
      if (runtime) next.set(sessionId, runtime);
      else next.delete(sessionId);
    };
    for (const [id, goals] of Object.entries(sidebarGoals)) applyGoals(id, goals);
    for (const [id, events] of Object.entries(rightChatHistoryEvents)) applyGoals(id, historyGoals(events));
    if (selectedSessionId) {
      if (goalRuntime) {
        next.set(selectedSessionId, goalRuntime);
      } else if (
        selectedSession?.status === "active" &&
        codexHistoryEvents.length > 0
      ) {
        const knownActiveGoalRuntime =
          latestCreateImproveRuntimeFromEvents(codexHistoryEvents) ??
          latestKnownActiveGoalRuntimeFromEvents(codexHistoryEvents) ??
          activeGoalRuntimeFromSessionMetadata(selectedSession.metadata);
        if (knownActiveGoalRuntime) {
          next.set(selectedSessionId, knownActiveGoalRuntime);
        } else {
          next.delete(selectedSessionId);
        }
      } else if (
        !isCodexHistorySessionId(selectedSessionId) ||
        codexHistoryEvents.length > 0
      ) {
        next.delete(selectedSessionId);
      }
    }
    return next;
  }, [
    codexHistoryEvents,
    sidebarGoals,
    goalRuntime,
    rightChatHistoryEvents,
    runtimeIndexes.latestGoalRuntimeBySessionId,
    selectedSession?.status,
    selectedSession?.metadata,
    selectedSessionId,
    sidebarSessionById,
    sidebarSessions,
  ]);
  const liveGoalRuntime = selectedSessionId
    ? sidebarGoalRuntimeBySessionId.get(selectedSessionId) ?? goalRuntime
    : goalRuntime;
  const sidebarSubagentRuntimeBySessionId = useMemo(() => {
    const next = new Map(runtimeIndexes.latestSubagentRuntimeBySessionId);
    if (selectedSessionId) {
      if (subagentRuntime) {
        next.set(selectedSessionId, subagentRuntime);
      } else {
        next.delete(selectedSessionId);
      }
    }
    return next;
  }, [
    runtimeIndexes.latestSubagentRuntimeBySessionId,
    selectedSessionId,
    subagentRuntime,
  ]);
  const { runningSessionIds, selectedSessionRunning } = useRunningSessionState({
    goalRuntime: liveGoalRuntime,
    goalRuntimeBySessionId: sidebarGoalRuntimeBySessionId,
    runtimeIndexes,
    selectedSession,
    selectedSessionId,
    sidebarSessions,
    subagentRuntimeBySessionId: sidebarSubagentRuntimeBySessionId,
  });
  return {
    goalRuntime: liveGoalRuntime,
    runningSessionIds,
    selectedSessionRunning,
    sidebarGoalRuntimeBySessionId,
    sidebarSubagentRuntimeBySessionId,
  };
}
