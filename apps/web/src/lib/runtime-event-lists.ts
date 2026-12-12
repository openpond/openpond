import type { RuntimeEvent } from "@openpond/contracts";

export const MAX_LIVE_RUNTIME_EVENTS = 5_000;

export function mergeRuntimeEventLists(first: RuntimeEvent[], second: RuntimeEvent[]): RuntimeEvent[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  const seen = new Set<string>();
  const merged: RuntimeEvent[] = [];
  let ordered = true;
  for (const list of [first, second]) {
    for (const event of list) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      if (ordered && merged.length && compareRuntimeEventOrder(merged[merged.length - 1]!, event) > 0) ordered = false;
      merged.push(event);
    }
  }
  // A history page can begin after the live window. Keep persisted sequence
  // order instead of letting merge argument order reorder conversation turns.
  return ordered ? merged : merged.sort(compareRuntimeEventOrder);
}

export function mergeLiveRuntimeEventLists(
  first: RuntimeEvent[],
  second: RuntimeEvent[],
  limit = MAX_LIVE_RUNTIME_EVENTS,
): RuntimeEvent[] {
  return limitRuntimeEventList(mergeRuntimeEventLists(first, second), limit);
}

export function limitRuntimeEventList(
  events: RuntimeEvent[],
  limit = MAX_LIVE_RUNTIME_EVENTS,
): RuntimeEvent[] {
  if (events.length <= limit) return events;
  return events.slice(events.length - limit);
}

export function mergeRuntimeEventsIntoSessionPageCache(
  current: Record<string, RuntimeEvent[]>,
  sessionId: string,
  pageEvents: RuntimeEvent[],
): Record<string, RuntimeEvent[]> {
  if (pageEvents.length === 0) return current;
  return {
    ...current,
    [sessionId]: mergeRuntimeEventLists(current[sessionId] ?? [], pageEvents),
  };
}

export function mergeBootstrapRuntimeEvents(
  bootstrapEvents: RuntimeEvent[],
  currentEvents: RuntimeEvent[],
  limit = MAX_LIVE_RUNTIME_EVENTS,
): RuntimeEvent[] {
  if (currentEvents.length === 0) return limitRuntimeEventList(bootstrapEvents, limit);
  if (bootstrapEvents.length === 0) return limitRuntimeEventList(currentEvents, limit);

  // Bootstrap only provides a bounded event window. It must augment—not
  // replace—the live stream, otherwise an interrupt followed by bootstrap can
  // collapse a visible transcript to the tail event(s) in that response.
  return mergeLiveRuntimeEventLists(bootstrapEvents, currentEvents, limit);
}

export function latestRuntimeEventSequence(events: RuntimeEvent[]): number | null {
  let latest: number | null = null;
  for (const event of events) {
    if (typeof event.sequence !== "number") continue;
    latest = latest === null ? event.sequence : Math.max(latest, event.sequence);
  }
  return latest;
}

export function oldestRuntimeEventSequence(events: RuntimeEvent[]): number | null {
  let oldest: number | null = null;
  for (const event of events) {
    if (event.sequence === undefined) continue;
    if (oldest === null || event.sequence < oldest) oldest = event.sequence;
  }
  return oldest;
}

function compareRuntimeEventOrder(
  left: RuntimeEvent,
  right: RuntimeEvent,
): number {
  const leftSequence = left.sequence;
  const rightSequence = right.sequence;
  if (typeof leftSequence === "number" && typeof rightSequence === "number") {
    const difference = leftSequence - rightSequence;
    if (difference !== 0) return difference;
  }
  const leftTimestamp = Date.parse(left.timestamp);
  const rightTimestamp = Date.parse(right.timestamp);
  if (Number.isFinite(leftTimestamp) && Number.isFinite(rightTimestamp)) {
    const difference = leftTimestamp - rightTimestamp;
    if (difference !== 0) return difference;
  }
  return 0; // Stable sort preserves arrival order for ties.
}
