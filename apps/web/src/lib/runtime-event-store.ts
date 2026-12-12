import type { RuntimeEvent } from "@openpond/contracts";
import {
  MAX_LIVE_RUNTIME_EVENTS,
  latestRuntimeEventSequence,
  mergeBootstrapRuntimeEvents,
} from "./runtime-event-lists";

export const DEFAULT_RUNTIME_EVENT_TOTAL_LIMIT = 50_000;
const UNSCOPED_RUNTIME_EVENT_KEY = "\u0000openpond-unscoped-runtime-events";
const EMPTY_RUNTIME_EVENTS: RuntimeEvent[] = [];

export type SessionRuntimeEventSnapshot = {
  // Stable through output-only batches for panels that display usage and goals.
  metadataEvents: RuntimeEvent[];
  events: RuntimeEvent[];
  latestSequence: number | null;
  revision: number;
};

export type RuntimeEventStoreAppendResult = {
  acceptedEventCount: number;
  duplicateEventCount: number;
  evictedEventCount: number;
  changedSessionIds: ReadonlySet<string>;
  unscopedEventsChanged: boolean;
};

export type RuntimeEventStoreStats = {
  eventCount: number;
  retainedSessionCount: number;
  sessionCount: number;
  perSessionLimit: number;
  totalLimit: number;
};

type SessionEntry = {
  lastTouched: number;
  snapshot: SessionRuntimeEventSnapshot;
};

type Listener = () => void;

export class RuntimeEventStore {
  readonly perSessionLimit: number;
  readonly totalLimit: number;

  private readonly entries = new Map<string, SessionEntry>();
  private readonly eventKeyById = new Map<string, string>();
  private readonly listenersByKey = new Map<string, Set<Listener>>();
  private readonly liveListeners = new Set<(events: readonly RuntimeEvent[]) => void>();
  private readonly allListeners = new Set<Listener>();
  private readonly summaryListeners = new Set<Listener>();
  private readonly retentionCounts = new Map<string, number>();
  private allEventsSnapshot: RuntimeEvent[] | null = EMPTY_RUNTIME_EVENTS;
  private summaryEventsSnapshot: RuntimeEvent[] | null = EMPTY_RUNTIME_EVENTS;
  private summaryTimer: ReturnType<typeof setTimeout> | null = null;
  private clock = 0;
  private eventCount = 0;

  constructor(options: {
    perSessionLimit?: number;
    totalLimit?: number;
  } = {}) {
    this.perSessionLimit = positiveInteger(
      options.perSessionLimit ?? MAX_LIVE_RUNTIME_EVENTS,
      "perSessionLimit",
    );
    this.totalLimit = positiveInteger(
      options.totalLimit ?? DEFAULT_RUNTIME_EVENT_TOTAL_LIMIT,
      "totalLimit",
    );
    if (this.totalLimit < this.perSessionLimit) {
      throw new Error("totalLimit must be greater than or equal to perSessionLimit");
    }
  }

  /** Only the stream path publishes live batches; history/bootstrap never does. */
  appendLive(events: readonly RuntimeEvent[]): RuntimeEventStoreAppendResult {
    return this.appendBatch(events, true);
  }

  subscribeLive = (listener: (events: readonly RuntimeEvent[]) => void): (() => void) => {
    this.liveListeners.add(listener);
    return () => this.liveListeners.delete(listener);
  };

  append(events: readonly RuntimeEvent[]): RuntimeEventStoreAppendResult {
    return this.appendBatch(events, false);
  }

  private appendBatch(events: readonly RuntimeEvent[], live: boolean): RuntimeEventStoreAppendResult {
    if (events.length === 0) return emptyAppendResult();

    const pendingByKey = new Map<string, RuntimeEvent[]>();
    const fresh = live && this.liveListeners.size ? [] as RuntimeEvent[] : null;
    let duplicateEventCount = 0;
    for (const event of events) {
      if (this.eventKeyById.has(event.id)) {
        duplicateEventCount += 1;
        continue;
      }
      const key = event.sessionId || UNSCOPED_RUNTIME_EVENT_KEY;
      const pending = pendingByKey.get(key);
      if (pending) pending.push(event);
      else pendingByKey.set(key, [event]);
      this.eventKeyById.set(event.id, key);
      fresh?.push(event);
    }
    if (pendingByKey.size === 0) {
      return {
        ...emptyAppendResult(),
        duplicateEventCount,
      };
    }

    const changedKeys = new Set<string>();
    let acceptedEventCount = 0;
    let evictedEventCount = 0;
    let summaryChanged = false;
    for (const [key, pending] of pendingByKey) {
      const metadataChanged = pending.some(isRuntimeSummaryEvent);
      if (metadataChanged) summaryChanged = true;
      const current = this.entries.get(key);
      const currentEvents = current?.snapshot.events ?? EMPTY_RUNTIME_EVENTS;
      const keepCurrentCount = Math.max(
        0,
        Math.min(currentEvents.length, this.perSessionLimit - pending.length),
      );
      const acceptedPending =
        pending.length > this.perSessionLimit
          ? pending.slice(pending.length - this.perSessionLimit)
          : pending;
      const removed = currentEvents.length - keepCurrentCount;
      const nextEvents = keepCurrentCount === 0 ? acceptedPending : currentEvents.slice(removed);
      if (keepCurrentCount) for (const event of acceptedPending) nextEvents.push(event);
      const previousMax = current?.snapshot.latestSequence ?? null;
      let droppedMax = false;
      for (let index = 0; index < removed; index++) {
        const event = currentEvents[index]!;
        this.eventKeyById.delete(event.id);
        if (isRuntimeSummaryEvent(event)) summaryChanged = true;
        if (event.sequence === previousMax) droppedMax = true;
      }
      for (let index = 0; index < pending.length - acceptedPending.length; index++) {
        this.eventKeyById.delete(pending[index]!.id);
      }
      // A full window drops a prefix on every append, usually far behind the maximum.
      const appendedMax = latestRuntimeEventSequence(acceptedPending);
      const latestSequence = previousMax === null || (appendedMax !== null && appendedMax >= previousMax)
        ? appendedMax : droppedMax ? latestRuntimeEventSequence(nextEvents) : previousMax;
      const nextEntry: SessionEntry = {
        lastTouched: ++this.clock,
        snapshot: {
          metadataEvents: !metadataChanged && !removed && current ? current.snapshot.metadataEvents : nextEvents,
          events: nextEvents,
          latestSequence,
          revision: (current?.snapshot.revision ?? 0) + 1,
        },
      };
      this.entries.set(key, nextEntry);
      this.eventCount += nextEvents.length - currentEvents.length;
      acceptedEventCount += acceptedPending.length;
      evictedEventCount += removed + pending.length - acceptedPending.length;
      changedKeys.add(key);
    }

    const totalLimitEvictions = this.enforceTotalLimit(changedKeys);
    evictedEventCount += totalLimitEvictions;
    // Session subscribers receive every batch. Coalesce shell-only work for
    // command bursts and usage meters until the next state change or deadline.
    // Rolling a full session window should not defeat coalescing. Cross-session
    // evictions and incoming decisions or lifecycle changes still publish now.
    const batchSummary = live && summaryChanged && !totalLimitEvictions &&
      events.every(event => !isRuntimeSummaryEvent(event) || event.name === "session.context.updated" ||
        (event.action === "commandExecution" && (event.name === "tool.started" || event.name === "tool.completed")));
    this.publish(changedKeys, summaryChanged || totalLimitEvictions > 0, batchSummary);
    if (fresh?.length) for (const listener of this.liveListeners) listener(fresh);
    return appendResult({
      acceptedEventCount,
      duplicateEventCount,
      evictedEventCount,
      changedKeys,
    });
  }

  mergeBootstrap(events: readonly RuntimeEvent[]): RuntimeEventStoreAppendResult {
    // Recovery pages are scoped. Replacing the entire store would invalidate
    // unrelated transcripts and reset their eviction order on every page.
    const changedKeys = new Set<string>();
    const incomingIds = new Set<string>();
    let duplicateEventCount = 0;
    let acceptedEventCount = 0;
    let evictedEventCount = 0;
    for (const [key, page] of partitionEvents(events)) {
      const current = this.entries.get(key);
      const existing = current?.snapshot.events ?? EMPTY_RUNTIME_EVENTS;
      const incoming = page.filter(event => {
        const owner = this.eventKeyById.get(event.id);
        if (incomingIds.has(event.id) || (owner !== undefined && owner !== key)) {
          duplicateEventCount++;
          return false;
        }
        incomingIds.add(event.id);
        return true;
      });
      if (!incoming.length) continue;
      const merged = mergeBootstrapRuntimeEvents(incoming, existing, this.perSessionLimit);
      if (merged.length === existing.length && merged.every((event, index) => existing[index] === event)) continue;
      const kept = new Set(merged.map(event => event.id));
      for (const event of existing) {
        if (kept.has(event.id)) continue;
        this.eventKeyById.delete(event.id);
        evictedEventCount++;
      }
      for (const event of incoming) {
        if (!kept.has(event.id)) continue;
        if (this.eventKeyById.has(event.id)) duplicateEventCount++;
        else acceptedEventCount++;
        this.eventKeyById.set(event.id, key);
      }
      this.eventCount += merged.length - existing.length;
      this.entries.set(key, {
        lastTouched: ++this.clock,
        snapshot: {
          metadataEvents: merged, events: merged, latestSequence: latestRuntimeEventSequence(merged),
          revision: (current?.snapshot.revision ?? 0) + 1,
        },
      });
      changedKeys.add(key);
    }
    evictedEventCount += this.enforceTotalLimit(changedKeys);
    this.publish(changedKeys, true);
    return appendResult({ acceptedEventCount, duplicateEventCount, evictedEventCount, changedKeys });
  }

  replace(events: readonly RuntimeEvent[]): RuntimeEventStoreAppendResult {
    const previousIds = new Set(this.eventKeyById.keys());
    const previousKeys = new Set(this.entries.keys());
    this.entries.clear();
    this.eventKeyById.clear();
    this.eventCount = 0;
    this.allEventsSnapshot = EMPTY_RUNTIME_EVENTS;
    this.summaryEventsSnapshot = EMPTY_RUNTIME_EVENTS;

    const result = this.append(events);
    const nextIds = this.eventKeyById;
    let removedCount = 0;
    for (const id of previousIds) {
      if (!nextIds.has(id)) removedCount += 1;
    }
    const removedKeys = new Set(
      [...previousKeys].filter((key) => !this.entries.has(key)),
    );
    if (removedKeys.size > 0) this.publish(removedKeys, true);
    return {
      ...result,
      evictedEventCount: result.evictedEventCount + removedCount,
      changedSessionIds: new Set([
        ...result.changedSessionIds,
        ...[...removedKeys].filter((key) => key !== UNSCOPED_RUNTIME_EVENT_KEY),
      ]),
      unscopedEventsChanged:
        result.unscopedEventsChanged || removedKeys.has(UNSCOPED_RUNTIME_EVENT_KEY),
    };
  }

  clear(): void {
    if (this.entries.size === 0) return;
    const changedKeys = new Set(this.entries.keys());
    this.entries.clear();
    this.eventKeyById.clear();
    this.eventCount = 0;
    this.allEventsSnapshot = EMPTY_RUNTIME_EVENTS;
    this.summaryEventsSnapshot = EMPTY_RUNTIME_EVENTS;
    this.publish(changedKeys, true);
  }

  retainSession(sessionId: string, retained = true): void {
    // A chat can be visible in both the main view and a side pane.
    const count = (this.retentionCounts.get(sessionId) ?? 0) + (retained ? 1 : -1);
    if (count > 0) this.retentionCounts.set(sessionId, count);
    else this.retentionCounts.delete(sessionId);
  }

  getSessionSnapshot = (sessionId: string | null): SessionRuntimeEventSnapshot => {
    if (!sessionId) return emptySessionSnapshot;
    return this.entries.get(sessionId)?.snapshot ?? emptySessionSnapshot;
  };

  hasSessionEvent(sessionId: string, eventId: string): boolean {
    return this.eventKeyById.get(eventId) === sessionId;
  }

  getSessionEvents(sessionId: string | null): RuntimeEvent[] {
    return this.getSessionSnapshot(sessionId).events;
  }

  getAllEvents = (): RuntimeEvent[] => {
    if (this.allEventsSnapshot) return this.allEventsSnapshot;
    const events: RuntimeEvent[] = [];
    for (const entry of this.entries.values()) {
      for (const event of entry.snapshot.events) events.push(event);
    }
    events.sort(compareRuntimeEvents);
    this.allEventsSnapshot = events;
    return events;
  };

  getSummaryEvents = (): RuntimeEvent[] => {
    if (this.summaryEventsSnapshot) return this.summaryEventsSnapshot;
    this.summaryEventsSnapshot = this.getAllEvents();
    return this.summaryEventsSnapshot;
  };

  getStats(): RuntimeEventStoreStats {
    let retainedSessionCount = 0;
    for (const key of this.retentionCounts.keys()) {
      if (key !== UNSCOPED_RUNTIME_EVENT_KEY && this.entries.has(key)) retainedSessionCount += 1;
    }
    return {
      eventCount: this.eventCount,
      retainedSessionCount,
      sessionCount:
        this.entries.size - (this.entries.has(UNSCOPED_RUNTIME_EVENT_KEY) ? 1 : 0),
      perSessionLimit: this.perSessionLimit,
      totalLimit: this.totalLimit,
    };
  }

  subscribeAll = (listener: Listener): (() => void) => {
    this.allListeners.add(listener);
    return () => this.allListeners.delete(listener);
  };

  subscribeSummary = (listener: Listener): (() => void) => {
    this.summaryListeners.add(listener);
    return () => {
      this.summaryListeners.delete(listener);
      if (!this.summaryListeners.size && this.summaryTimer !== null) this.publishSummary();
    };
  };

  subscribeSession(sessionId: string, listener: Listener): () => void {
    let listeners = this.listenersByKey.get(sessionId);
    if (!listeners) {
      listeners = new Set();
      this.listenersByKey.set(sessionId, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners?.delete(listener);
      if (listeners?.size === 0) this.listenersByKey.delete(sessionId);
    };
  }

  private enforceTotalLimit(changedKeys: Set<string>): number {
    let evictedCount = 0;
    while (this.eventCount > this.totalLimit && this.entries.size > 0) {
      const candidate = this.oldestEvictionCandidate(false) ?? this.oldestEvictionCandidate(true);
      if (!candidate) break;
      const [key, entry] = candidate;
      const overflow = this.eventCount - this.totalLimit;
      if (!this.retentionCounts.has(key) || entry.snapshot.events.length <= overflow) {
        evictedCount += entry.snapshot.events.length;
        this.removeEntry(key);
        changedKeys.add(key);
        continue;
      }
      const removed = entry.snapshot.events.slice(0, overflow);
      const events = entry.snapshot.events.slice(overflow);
      for (const event of removed) this.eventKeyById.delete(event.id);
      entry.snapshot = {
        metadataEvents: events, events,
        latestSequence: latestRuntimeEventSequence(events),
        revision: entry.snapshot.revision + 1,
      };
      this.eventCount -= removed.length;
      evictedCount += removed.length;
      changedKeys.add(key);
    }
    return evictedCount;
  }

  private oldestEvictionCandidate(includeRetained: boolean): [string, SessionEntry] | null {
    let candidate: [string, SessionEntry] | null = null;
    for (const entry of this.entries) {
      if (!includeRetained && this.retentionCounts.has(entry[0])) continue;
      if (!candidate || entry[1].lastTouched < candidate[1].lastTouched) candidate = entry;
    }
    return candidate;
  }

  private removeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    for (const event of entry.snapshot.events) this.eventKeyById.delete(event.id);
    this.eventCount -= entry.snapshot.events.length;
    this.entries.delete(key);
  }

  private publishSummary(): void {
    if (this.summaryTimer !== null) clearTimeout(this.summaryTimer);
    this.summaryTimer = null;
    this.summaryEventsSnapshot = null;
    for (const listener of this.summaryListeners) listener();
  }

  private publish(changedKeys: ReadonlySet<string>, summaryChanged = false, batchSummary = false): void {
    if (changedKeys.size === 0) return;
    this.allEventsSnapshot = null;
    const defer = batchSummary && this.summaryListeners.size > 0;
    if (summaryChanged && !defer) this.summaryEventsSnapshot = null;
    for (const key of changedKeys) {
      for (const listener of this.listenersByKey.get(key) ?? []) listener();
    }
    for (const listener of this.allListeners) listener();
    if (!summaryChanged) return;
    if (defer) this.summaryTimer ??= setTimeout(() => this.publishSummary(), 2_000);
    else this.publishSummary();
  }
}

const emptySessionSnapshot: SessionRuntimeEventSnapshot = Object.freeze({
  metadataEvents: EMPTY_RUNTIME_EVENTS,
  events: EMPTY_RUNTIME_EVENTS,
  latestSequence: null,
  revision: 0,
});

function partitionEvents(events: readonly RuntimeEvent[]): Map<string, RuntimeEvent[]> {
  const eventsByKey = new Map<string, RuntimeEvent[]>();
  for (const event of events) {
    const key = event.sessionId || UNSCOPED_RUNTIME_EVENT_KEY;
    const current = eventsByKey.get(key);
    if (current) current.push(event);
    else eventsByKey.set(key, [event]);
  }
  return eventsByKey;
}

function appendResult(input: {
  acceptedEventCount: number;
  duplicateEventCount: number;
  evictedEventCount: number;
  changedKeys: ReadonlySet<string>;
}): RuntimeEventStoreAppendResult {
  return {
    acceptedEventCount: input.acceptedEventCount,
    duplicateEventCount: input.duplicateEventCount,
    evictedEventCount: input.evictedEventCount,
    changedSessionIds: new Set(
      [...input.changedKeys].filter((key) => key !== UNSCOPED_RUNTIME_EVENT_KEY),
    ),
    unscopedEventsChanged: input.changedKeys.has(UNSCOPED_RUNTIME_EVENT_KEY),
  };
}

function emptyAppendResult(): RuntimeEventStoreAppendResult {
  return {
    acceptedEventCount: 0,
    duplicateEventCount: 0,
    evictedEventCount: 0,
    changedSessionIds: new Set(),
    unscopedEventsChanged: false,
  };
}

function compareRuntimeEvents(left: RuntimeEvent, right: RuntimeEvent): number {
  if (left.sequence !== undefined && right.sequence !== undefined) {
    return left.sequence - right.sequence;
  }
  const timestampDifference = Date.parse(left.timestamp) - Date.parse(right.timestamp);
  if (Number.isFinite(timestampDifference) && timestampDifference !== 0) return timestampDifference;
  return left.id.localeCompare(right.id);
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

export function isRuntimeSummaryEvent(event: RuntimeEvent): boolean {
  // Catalog notifications already invalidate their specific queries in the
  // stream handler. They have no transcript or sidebar state to rebuild.
  if (!event.sessionId && event.name === "diagnostic" && event.source === "server" &&
      event.action?.startsWith("desktop.catalog.")) return false;
  return event.name !== "assistant.delta" &&
    event.name !== "assistant.reasoning.delta" &&
    event.name !== "command.output";
}
