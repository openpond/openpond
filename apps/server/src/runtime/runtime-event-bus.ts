import type { ServerResponse } from "node:http";
import type { RuntimeEvent } from "@openpond/contracts";
import type { SqliteStore } from "../store/store.js";
import { sanitizeRuntimeEvent } from "./runtime-event-sanitizer.js";
import { createRuntimeEventWriteQueue } from "./runtime-event-write-queue.js";
import { isProjectAgentSessionId } from "../openpond/project-agent-origin.js";

type RuntimeEventLogger = {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
};

type PendingAssistantDelta = {
  event: RuntimeEvent;
  timer: ReturnType<typeof setTimeout> | null;
};

type RuntimeEventSubscriber = {
  backpressured: boolean;
  drainListener: (() => void) | null;
  response: ServerResponse;
  sessionId: string | null;
  ready: boolean;
  pending: RuntimeEvent[];
};

const DEFAULT_ASSISTANT_DELTA_FLUSH_MS = 40;
const MAX_ASSISTANT_DELTA_BUFFER_CHARS = 4096;
const MAX_PENDING_ASSISTANT_STREAMS = 128;
const MAX_PENDING_SUBSCRIBER_EVENTS = 1_000;
const EVENT_CATCHUP_PAGE_SIZE = 500;

export function truncateLogValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length > 20000 ? `${value.slice(0, 20000)}\n[log value truncated]` : value;
  }
  if (Array.isArray(value)) {
    if (depth > 4) return `[array:${value.length}]`;
    return value.slice(0, 50).map((item) => truncateLogValue(item, depth + 1));
  }
  if (!value || typeof value !== "object") return value;
  if (depth > 4) return "[object]";
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 80)
      .map(([key, child]) => [key, truncateLogValue(child, depth + 1)])
  );
}

export function createRuntimeEventBus({
  logger,
  store,
  assistantDeltaFlushMs = DEFAULT_ASSISTANT_DELTA_FLUSH_MS,
}: {
  logger: RuntimeEventLogger;
  store: Pick<SqliteStore, "appendRuntimeEvent" | "runtimeEventPageRows">;
  assistantDeltaFlushMs?: number;
}) {
  const subscribers = new Set<RuntimeEventSubscriber>();
  const runtimeListeners = new Set<(event: RuntimeEvent) => void>();
  const pendingAssistantDeltas = new Map<string, PendingAssistantDelta>();
  const writes = createRuntimeEventWriteQueue(persistAndBroadcastRuntimeEvent);

  function logRuntimeEvent(runtimeEvent: RuntimeEvent): void {
    const turnLifecycle = ["turn.started", "turn.completed", "turn.failed", "turn.interrupted"].includes(runtimeEvent.name);
    const failedDiagnostic = runtimeEvent.name === "diagnostic" && runtimeEvent.status === "failed";
    if (
      !turnLifecycle &&
      !failedDiagnostic &&
      runtimeEvent.name !== "workspace_action" &&
      runtimeEvent.name !== "workspace_action_result" &&
      runtimeEvent.name !== "tool.started" &&
      runtimeEvent.name !== "tool.completed" &&
      runtimeEvent.name !== "command.output"
    ) {
      return;
    }
    const level = runtimeEvent.status === "failed" || runtimeEvent.name === "turn.failed" || runtimeEvent.name === "turn.interrupted" ? "warn" : "info";
    logger[level](
      turnLifecycle ? "turn lifecycle" : failedDiagnostic ? "runtime diagnostic" : runtimeEvent.name === "workspace_action"
        ? "workspace action started"
        : runtimeEvent.name === "workspace_action_result"
          ? "workspace action completed"
          : "provider tool event",
      {
        eventId: runtimeEvent.id,
        sessionId: runtimeEvent.sessionId,
        turnId: runtimeEvent.turnId,
        source: runtimeEvent.source,
        eventName: runtimeEvent.name,
        action: runtimeEvent.action,
        appId: runtimeEvent.appId,
        status: runtimeEvent.status,
        output: runtimeEvent.output,
        error: runtimeEvent.error,
        // Starting a turn includes the full user prompt and attachments. Log
        // lifecycle identity/outcome without duplicating that private content.
        args: turnLifecycle ? undefined : truncateLogValue(runtimeEvent.args),
        data: truncateLogValue(runtimeEvent.data),
      }
    );
  }

  async function persistAndBroadcastRuntimeEvent(runtimeEvent: RuntimeEvent): Promise<void> {
    const persistedRuntimeEvent = (await store.appendRuntimeEvent(runtimeEvent)) ?? runtimeEvent;
    if (isProjectAgentSessionId(persistedRuntimeEvent.sessionId)) return;
    logRuntimeEvent(persistedRuntimeEvent);
    for (const listener of runtimeListeners) listener(persistedRuntimeEvent);
    for (const subscriber of Array.from(subscribers)) {
      if (subscriber.response.destroyed) {
        subscribers.delete(subscriber);
        continue;
      }
      if (subscriber.sessionId && persistedRuntimeEvent.sessionId !== subscriber.sessionId) continue;
      if (!subscriber.ready) {
        subscriber.pending.push(persistedRuntimeEvent);
        if (subscriber.pending.length > MAX_PENDING_SUBSCRIBER_EVENTS) {
          disconnectSubscriber(subscriber);
        }
        continue;
      }
      writeSubscriberEvent(subscriber, persistedRuntimeEvent);
    }
  }

  async function openEventSubscriber(input: {
    response: ServerResponse;
    afterSequence: number;
    sessionId: string | null;
  }): Promise<() => void> {
    const subscriber: RuntimeEventSubscriber = {
      backpressured: false,
      drainListener: null,
      response: input.response,
      sessionId: input.sessionId,
      ready: false,
      pending: [],
    };
    subscribers.add(subscriber);
    let cursor = Math.max(0, Math.trunc(input.afterSequence));
    try {
      while (!input.response.destroyed) {
        const page = await store.runtimeEventPageRows({
          sessionId: input.sessionId,
          afterSequence: cursor,
          beforeSequence: null,
          limit: EVENT_CATCHUP_PAGE_SIZE,
          entriesOnly: true,
          publicOnly: true,
        });
        for (const entry of page.entries) {
          if (!writeSubscriberEvent(subscriber, entry.event)) break;
          cursor = Math.max(cursor, entry.sequence);
          await waitForSubscriberDrain(subscriber);
        }
        if (page.entries.length < EVENT_CATCHUP_PAGE_SIZE) break;
      }
      while (!input.response.destroyed && subscriber.pending.length) {
        const pending = subscriber.pending
          .filter((event) => (event.sequence ?? 0) > cursor)
          .sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
        subscriber.pending = [];
        for (const event of pending) {
          if (!writeSubscriberEvent(subscriber, event)) break;
          cursor = Math.max(cursor, event.sequence ?? 0);
          await waitForSubscriberDrain(subscriber);
        }
      }
      subscriber.ready = true;
      return () => disconnectSubscriber(subscriber, false);
    } catch (error) {
      disconnectSubscriber(subscriber);
      throw error;
    }
  }

  function addLiveSubscriber(response: ServerResponse, sessionId: string | null = null): () => void {
    const subscriber: RuntimeEventSubscriber = {
      backpressured: false,
      drainListener: null,
      response,
      sessionId,
      ready: true,
      pending: [],
    };
    subscribers.add(subscriber);
    return () => disconnectSubscriber(subscriber, false);
  }

  function subscribeRuntimeEvents(listener: (event: RuntimeEvent) => void): () => void {
    runtimeListeners.add(listener);
    return () => runtimeListeners.delete(listener);
  }

  async function appendRuntimeEvent(runtimeEvent: RuntimeEvent): Promise<void> {
    await writes.waitForCapacity();
    const safeRuntimeEvent = sanitizeRuntimeEvent(runtimeEvent);
    if (isCoalescibleAssistantDelta(safeRuntimeEvent)) {
      await queueAssistantDelta(safeRuntimeEvent);
      return;
    }
    await flushAssistantDeltas();
    await writes.append(safeRuntimeEvent);
  }

  async function closeEventSubscribers(): Promise<void> {
    try {
      await flushAssistantDeltas();
    } finally {
      for (const subscriber of Array.from(subscribers)) {
        subscribers.delete(subscriber);
        try {
          subscriber.response.end();
        } catch {
          subscriber.response.destroy();
        }
      }
    }
  }

  async function queueAssistantDelta(runtimeEvent: RuntimeEvent): Promise<void> {
    const key = assistantDeltaKey(runtimeEvent);
    const output = runtimeEvent.output ?? "";
    let offset = 0;
    while (offset < output.length) {
      while (!pendingAssistantDeltas.has(key) && pendingAssistantDeltas.size >= MAX_PENDING_ASSISTANT_STREAMS) {
        await flushAssistantDeltas();
      }
      const existing = pendingAssistantDeltas.get(key);
      const used = existing?.event.output?.length ?? 0;
      let end = Math.min(output.length, offset + MAX_ASSISTANT_DELTA_BUFFER_CHARS - used);
      // Don't turn a split surrogate pair into invalid UTF-8 in remote storage.
      if (end < output.length && /[\uD800-\uDBFF]/.test(output[end - 1] ?? "")
        && /[\uDC00-\uDFFF]/.test(output[end] ?? "")) end -= 1;
      if (end === offset) {
        await flushAssistantDelta(key);
        continue;
      }
      const fragment = output.slice(offset, end);
      if (existing) {
        existing.event = { ...existing.event, output: `${existing.event.output ?? ""}${fragment}`, timestamp: runtimeEvent.timestamp };
      } else {
        const pending: PendingAssistantDelta = { event: { ...runtimeEvent,
          id: offset === 0 ? runtimeEvent.id : `${runtimeEvent.id}:part:${offset}`, output: fragment }, timer: null };
        pendingAssistantDeltas.set(key, pending);
        startAssistantDeltaTimer(key, pending);
      }
      offset = end;
      if (offset < output.length || (pendingAssistantDeltas.get(key)?.event.output?.length ?? 0) >= MAX_ASSISTANT_DELTA_BUFFER_CHARS) {
        await flushAssistantDelta(key);
      }
    }
  }

  function startAssistantDeltaTimer(key: string, pending: PendingAssistantDelta): void {
    pending.timer = setTimeout(() => {
      void flushAssistantDelta(key).catch((error) => {
        logger.warn("assistant delta flush failed", { error });
      });
    }, Math.max(0, assistantDeltaFlushMs));
  }

  async function flushAssistantDeltas(): Promise<void> {
    const keys = Array.from(pendingAssistantDeltas.keys());
    for (const key of keys) await flushAssistantDelta(key);
    await writes.drain();
  }

  async function flushAssistantDelta(key: string): Promise<void> {
    const pending = pendingAssistantDeltas.get(key);
    if (!pending) return;
    pendingAssistantDeltas.delete(key);
    if (pending.timer) clearTimeout(pending.timer);
    await writes.append(pending.event);
  }

  return {
    appendRuntimeEvent,
    addLiveSubscriber,
    closeEventSubscribers,
    openEventSubscriber,
    subscribeRuntimeEvents,
    subscribers,
    truncateLogValue,
  };

  function writeSubscriberEvent(subscriber: RuntimeEventSubscriber, event: RuntimeEvent): boolean {
    if (subscriber.response.destroyed) {
      subscribers.delete(subscriber);
      return false;
    }
    if (subscriber.backpressured) {
      return queueSubscriberEvent(subscriber, event);
    }
    const encoded = `id: ${event.sequence ?? ""}\nevent: runtime\ndata: ${JSON.stringify(event)}\n\n`;
    try {
      if (!subscriber.response.write(encoded)) {
        subscriber.backpressured = true;
        const onDrain = () => {
          subscriber.drainListener = null;
          subscriber.backpressured = false;
          if (subscriber.ready) flushSubscriberQueue(subscriber);
        };
        subscriber.drainListener = onDrain;
        subscriber.response.once("drain", onDrain);
      }
      return true;
    } catch {
      disconnectSubscriber(subscriber);
      return false;
    }
  }

  async function waitForSubscriberDrain(subscriber: RuntimeEventSubscriber): Promise<void> {
    if (!subscriber.backpressured || subscriber.response.destroyed) return;
    await new Promise<void>((resolve) => {
      const settled = () => {
        subscriber.response.off("drain", settled);
        subscriber.response.off("close", settled);
        resolve();
      };
      subscriber.response.once("drain", settled);
      subscriber.response.once("close", settled);
    });
  }

  function disconnectSubscriber(subscriber: RuntimeEventSubscriber, destroy = true): void {
    subscribers.delete(subscriber);
    if (subscriber.drainListener) {
      subscriber.response.off("drain", subscriber.drainListener);
      subscriber.drainListener = null;
    }
    subscriber.backpressured = false;
    subscriber.pending = [];
    if (destroy && !subscriber.response.destroyed) subscriber.response.destroy();
  }

  function queueSubscriberEvent(
    subscriber: RuntimeEventSubscriber,
    runtimeEvent: RuntimeEvent,
  ): boolean {
    subscriber.pending.push(runtimeEvent);
    if (subscriber.pending.length <= MAX_PENDING_SUBSCRIBER_EVENTS) return true;
    disconnectSubscriber(subscriber);
    return false;
  }

  function flushSubscriberQueue(subscriber: RuntimeEventSubscriber): void {
    while (
      subscribers.has(subscriber) &&
      !subscriber.backpressured &&
      subscriber.pending.length > 0
    ) {
      const runtimeEvent = subscriber.pending.shift();
      if (!runtimeEvent || !writeSubscriberEvent(subscriber, runtimeEvent)) return;
    }
  }
}

function isCoalescibleAssistantDelta(runtimeEvent: RuntimeEvent): boolean {
  return (
    (runtimeEvent.name === "assistant.delta" || runtimeEvent.name === "assistant.reasoning.delta") &&
    Boolean(runtimeEvent.output) &&
    !runtimeEvent.action &&
    !runtimeEvent.args &&
    !runtimeEvent.status &&
    !runtimeEvent.error &&
    !runtimeEvent.relatedDeploymentId &&
    (runtimeEvent.data === undefined || assistantProviderRequestId(runtimeEvent) !== undefined)
  );
}

function assistantDeltaKey(runtimeEvent: RuntimeEvent): string {
  return [
    runtimeEvent.name,
    runtimeEvent.sessionId ?? "",
    runtimeEvent.turnId ?? "",
    runtimeEvent.source ?? "",
    runtimeEvent.appId ?? "",
    assistantProviderRequestId(runtimeEvent) ?? "",
  ].join("\u0000");
}

function assistantProviderRequestId(runtimeEvent: RuntimeEvent): string | undefined {
  const data = runtimeEvent.data;
  if (!data || typeof data !== "object" || Array.isArray(data)
    || Object.keys(data).length !== 1) return undefined;
  const requestId = (data as Record<string, unknown>).providerRequestId;
  return typeof requestId === "string" && requestId ? requestId : undefined;
}
