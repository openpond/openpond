import type { Session } from "@openpond/contracts";
import type { ClientConnection } from "../api";
import {
  cachedCodexHistoryThreadPayload,
  loadCodexHistoryThreadPayload,
  type CodexHistoryThreadPayload,
} from "./codex-history-thread-cache";
import { latestGoalRuntimeFromEvents } from "./goal-runtime";

export type CodexHistoryRefreshSurface = "sidebar" | "thread";

const ACTIVE_REFRESH_INTERVAL_MS = 500;
const IDLE_THREAD_REFRESH_INTERVAL_MS = 2_500;
const IDLE_SIDEBAR_REFRESH_INTERVAL_MS = 15_000;
const SIDEBAR_STARTUP_DELAY_MS = 1_500;
const SIDEBAR_RETRY_DELAY_MS = 250;

export function codexHistoryRefreshDelayMs(input: {
  active: boolean;
  surface: CodexHistoryRefreshSurface;
}): number {
  if (input.active) return input.surface === "thread" ? ACTIVE_REFRESH_INTERVAL_MS : 2_000;
  return input.surface === "thread"
    ? IDLE_THREAD_REFRESH_INTERVAL_MS
    : IDLE_SIDEBAR_REFRESH_INTERVAL_MS;
}

export function codexHistoryPayloadWithLiveStatus<Payload extends { session: Session }>(
  payload: Payload,
  live: boolean,
): Payload {
  if (!live || payload.session.status === "active") return payload;
  return {
    ...payload,
    session: { ...payload.session, status: "active" },
  };
}

type CodexHistoryLiveRefreshSubscription = {
  connection: ClientConnection;
  locallyActive: boolean;
  onError?: (error: unknown) => void;
  onPayload: (payload: CodexHistoryThreadPayload) => void;
  reportedActive: boolean;
  sessionId: string;
  surface: CodexHistoryRefreshSurface;
};

type RefreshTimer = ReturnType<typeof globalThis.setTimeout>;

type RefreshEntry = {
  connection: ClientConnection;
  disposed: boolean;
  inFlight: Promise<CodexHistoryThreadPayload> | null;
  latestPayload: CodexHistoryThreadPayload | null;
  nextRefreshAt: number | null;
  sessionId: string;
  subscribers: Map<number, CodexHistoryLiveRefreshSubscription>;
  timer: RefreshTimer | null;
};

type CodexHistoryLiveRefreshDependencies = {
  isVisible: () => boolean;
  onVisibilityChange: (callback: () => void) => () => void;
  cachedPayload: typeof cachedCodexHistoryThreadPayload;
  clearTimer: (timer: RefreshTimer) => void;
  loadPayload: typeof loadCodexHistoryThreadPayload;
  now: () => number;
  setTimer: (callback: () => void, delayMs: number) => RefreshTimer;
};

export function createCodexHistoryLiveRefreshCoordinator(
  dependencies: Partial<CodexHistoryLiveRefreshDependencies> = {},
) {
  const deps: CodexHistoryLiveRefreshDependencies = {
    isVisible:
      dependencies.isVisible ??
      (() => typeof document === "undefined" || document.visibilityState !== "hidden"),
    onVisibilityChange:
      dependencies.onVisibilityChange ??
      ((callback) => {
        if (typeof document === "undefined") return () => {};
        document.addEventListener("visibilitychange", callback);
        return () => document.removeEventListener("visibilitychange", callback);
      }),
    cachedPayload: dependencies.cachedPayload ?? cachedCodexHistoryThreadPayload,
    clearTimer: dependencies.clearTimer ?? ((timer) => globalThis.clearTimeout(timer)),
    loadPayload: dependencies.loadPayload ?? loadCodexHistoryThreadPayload,
    now: dependencies.now ?? Date.now,
    setTimer:
      dependencies.setTimer ?? ((callback, delayMs) => globalThis.setTimeout(callback, delayMs)),
  };
  const entries = new Map<string, RefreshEntry>();
  let nextSubscriberId = 1;
  let removeVisibilityListener: (() => void) | null = null;
  let sidebarReading = false;
  function visibilityChanged() {
    for (const entry of entries.values()) {
      clearScheduledRefresh(entry);
      if (deps.isVisible()) schedule(entry, isSpeculative(entry) ? SIDEBAR_STARTUP_DELAY_MS : 0);
    }
  }

  function subscribe(input: CodexHistoryLiveRefreshSubscription): () => void {
    removeVisibilityListener ??= deps.onVisibilityChange(visibilityChanged);
    const key = refreshKey(input.connection, input.sessionId);
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        connection: input.connection,
        disposed: false,
        inFlight: null,
        latestPayload: deps.cachedPayload(input.connection, input.sessionId),
        nextRefreshAt: null,
        sessionId: input.sessionId,
        subscribers: new Map(),
        timer: null,
      };
      entries.set(key, entry);
    }

    const subscriberId = nextSubscriberId++;
    entry.subscribers.set(subscriberId, input);
    if (entry.latestPayload) input.onPayload(entry.latestPayload);
    schedule(entry, isSpeculative(entry) ? SIDEBAR_STARTUP_DELAY_MS : 0);

    return () => {
      const current = entries.get(key);
      if (!current) return;
      current.subscribers.delete(subscriberId);
      if (current.subscribers.size > 0) {
        schedule(current, refreshDelayForEntry(current));
        return;
      }
      current.disposed = true;
      clearScheduledRefresh(current);
      entries.delete(key);
      if (entries.size === 0) {
        removeVisibilityListener?.();
        removeVisibilityListener = null;
      }
    };
  }

  function schedule(entry: RefreshEntry, delayMs: number): void {
    if (!deps.isVisible() || entry.disposed || entry.subscribers.size === 0 || entry.inFlight)
      return;
    const nextRefreshAt = deps.now() + Math.max(0, delayMs);
    if (entry.timer && entry.nextRefreshAt !== null && entry.nextRefreshAt <= nextRefreshAt) return;
    clearScheduledRefresh(entry);
    entry.nextRefreshAt = nextRefreshAt;
    entry.timer = deps.setTimer(
      () => {
        entry.timer = null;
        entry.nextRefreshAt = null;
        void refresh(entry);
      },
      Math.max(0, delayMs),
    );
  }

  async function refresh(entry: RefreshEntry): Promise<void> {
    if (!deps.isVisible() || entry.disposed || entry.subscribers.size === 0 || entry.inFlight)
      return;
    const speculative = isSpeculative(entry);
    if (speculative && sidebarReading) {
      schedule(entry, SIDEBAR_RETRY_DELAY_MS);
      return;
    }
    if (speculative) sidebarReading = true;
    const request = deps.loadPayload(entry.connection, entry.sessionId, {
      force: Boolean(entry.latestPayload),
      // Only speculative sidebar reads yield to the visible workspace.
      priority: speculative ? "low" : "auto",
    });
    entry.inFlight = request;
    try {
      const payload = await request;
      if (entry.disposed) return;
      if (payload === entry.latestPayload) return;
      entry.latestPayload = payload;
      for (const subscriber of entry.subscribers.values()) subscriber.onPayload(payload);
    } catch (error) {
      if (entry.disposed) return;
      for (const subscriber of entry.subscribers.values()) subscriber.onError?.(error);
    } finally {
      if (speculative) sidebarReading = false;
      if (entry.inFlight === request) entry.inFlight = null;
      if (!entry.disposed) schedule(entry, refreshDelayForEntry(entry));
    }
  }

  function isSpeculative(entry: RefreshEntry): boolean {
    return [...entry.subscribers.values()].every(sub =>
      sub.surface === "sidebar" && !sub.locallyActive && !sub.reportedActive);
  }

  function refreshDelayForEntry(entry: RefreshEntry): number {
    const subscribers = [...entry.subscribers.values()];
    const active =
      subscribers.some((subscriber) => subscriber.locallyActive || subscriber.reportedActive) ||
      entry.latestPayload?.session.status === "active" ||
      latestGoalRuntimeFromEvents(entry.latestPayload?.events ?? [])?.tone === "active";
    const surface = subscribers.some((subscriber) => subscriber.surface === "thread")
      ? "thread"
      : "sidebar";
    return codexHistoryRefreshDelayMs({ active, surface });
  }

  function clearScheduledRefresh(entry: RefreshEntry): void {
    if (entry.timer) deps.clearTimer(entry.timer);
    entry.timer = null;
    entry.nextRefreshAt = null;
  }

  return { subscribe };
}

const codexHistoryLiveRefreshCoordinator = createCodexHistoryLiveRefreshCoordinator();

export function subscribeCodexHistoryLiveRefresh(
  input: CodexHistoryLiveRefreshSubscription,
): () => void {
  return codexHistoryLiveRefreshCoordinator.subscribe(input);
}

function refreshKey(connection: ClientConnection, sessionId: string): string {
  return `${connection.serverUrl}\n${connection.token}\n${sessionId}`;
}
