import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import type { RuntimeEvent } from "@openpond/contracts";
import { buildChatMessages } from "../apps/web/src/lib/chat-messages";
import { IncrementalChatProjector } from "../apps/web/src/lib/incremental-chat-projector";
import {
  MAX_LIVE_RUNTIME_EVENTS,
  mergeLiveRuntimeEventLists,
} from "../apps/web/src/lib/runtime-event-lists";
import { buildRuntimeIndexes } from "../apps/web/src/lib/runtime-indexes";
import { RuntimeEventStore } from "../apps/web/src/lib/runtime-event-store";

const DEFAULT_SESSION_COUNT = 4;
const DEFAULT_EVENTS_PER_SESSION = 5_000;
const DEFAULT_BATCH_SIZE = 32;

export type ChatStreamBenchmarkReport = {
  generatedAt: string;
  fixture: {
    sessions: number;
    eventsPerSession: number;
    totalEvents: number;
    batchSize: number;
    liveEventLimit: number;
  };
  merge: BenchmarkMeasurement & {
    retainedEvents: number;
  };
  sessionStore: BenchmarkMeasurement & {
    retainedEvents: number;
    retainedSessions: number;
    unaffectedSnapshotStable: boolean;
  };
  capSlide: BenchmarkMeasurement;
  indexes: BenchmarkMeasurement & {
    indexedSessions: number;
  };
  projection: BenchmarkMeasurement & {
    messages: number;
  };
  incrementalProjection: BenchmarkMeasurement & {
    batchesPerIteration: number;
    p95BatchMs: number;
    messages: number;
  };
  transport: {
    serializedBytes: number;
    averageBytesPerEvent: number;
    averageBytesPerSession: number;
  };
  retainedHeap: {
    beforeBytes: number;
    afterBytes: number;
    deltaBytes: number;
    garbageCollectionAvailable: boolean;
  };
};

type BenchmarkMeasurement = {
  iterations: number;
  totalMs: number;
  averageMs: number;
};

export function runChatStreamBenchmark(input: {
  sessionCount?: number;
  eventsPerSession?: number;
  batchSize?: number;
} = {}): ChatStreamBenchmarkReport {
  const sessionCount = input.sessionCount ?? DEFAULT_SESSION_COUNT;
  const eventsPerSession = input.eventsPerSession ?? DEFAULT_EVENTS_PER_SESSION;
  const batchSize = input.batchSize ?? DEFAULT_BATCH_SIZE;
  const events = mixedRuntimeEvents(sessionCount, eventsPerSession);

  collectGarbage();
  const heapBefore = process.memoryUsage().heapUsed;

  let liveEvents: RuntimeEvent[] = [];
  const mergeStartedAt = performance.now();
  let mergeIterations = 0;
  for (let index = 0; index < events.length; index += batchSize) {
    liveEvents = mergeLiveRuntimeEventLists(
      liveEvents,
      events.slice(index, index + batchSize),
    );
    mergeIterations += 1;
  }
  const mergeTotalMs = performance.now() - mergeStartedAt;

  const sessionStore = new RuntimeEventStore({
    perSessionLimit: eventsPerSession,
    totalLimit: Math.max(eventsPerSession, events.length),
  });
  const sessionStoreStartedAt = performance.now();
  let sessionStoreIterations = 0;
  for (let index = 0; index < events.length; index += batchSize) {
    sessionStore.append(events.slice(index, index + batchSize));
    sessionStoreIterations += 1;
  }
  const sessionStoreTotalMs = performance.now() - sessionStoreStartedAt;
  const isolationProbe = new RuntimeEventStore({
    perSessionLimit: eventsPerSession + 1,
    totalLimit: Math.max(eventsPerSession + 1, events.length + 1),
  });
  isolationProbe.append(events);
  const unaffectedSnapshot = isolationProbe.getSessionSnapshot("benchmark-session-1");
  isolationProbe.append([
    benchmarkEvent({
      eventIndex: eventsPerSession,
      sequence: events.length + 1,
      sessionIndex: 0,
    }),
  ]);
  const unaffectedSnapshotStable =
    isolationProbe.getSessionSnapshot("benchmark-session-1") === unaffectedSnapshot;

  const capSlideBatch = mixedRuntimeEvents(1, batchSize, events.length);
  const capSlide = measure(200, () => {
    liveEvents = mergeLiveRuntimeEventLists(liveEvents, capSlideBatch);
  });

  let indexes = buildRuntimeIndexes(liveEvents, []);
  const indexMeasurement = measure(100, () => {
    indexes = buildRuntimeIndexes(liveEvents, []);
  });

  const projectionEvents = mixedRuntimeEvents(1, eventsPerSession);
  let messages = buildChatMessages(projectionEvents);
  const projectionMeasurement = measure(100, () => {
    messages = buildChatMessages(projectionEvents);
  });
  const incrementalIterations = 20;
  const batchesPerIteration = Math.ceil(projectionEvents.length / batchSize);
  let incrementalMessages = messages;
  const batchTimings: number[] = [];
  const incrementalStartedAt = performance.now();
  for (let iteration = 0; iteration < incrementalIterations; iteration += 1) {
    const projector = new IncrementalChatProjector();
    for (let batch = 1; batch <= batchesPerIteration; batch++) {
      const startedAt = performance.now();
      const end = batch * batchSize;
      incrementalMessages = projector.project(end < projectionEvents.length
        ? projectionEvents.slice(0, end) : projectionEvents);
      batchTimings.push(performance.now() - startedAt);
    }
  }
  const incrementalTotalMs = performance.now() - incrementalStartedAt;
  batchTimings.sort((a, b) => a - b);

  collectGarbage();
  const heapAfter = process.memoryUsage().heapUsed;
  const serializedBytes = Buffer.byteLength(JSON.stringify(events), "utf8");
  const sessionStoreStats = sessionStore.getStats();

  return {
    generatedAt: new Date().toISOString(),
    fixture: {
      sessions: sessionCount,
      eventsPerSession,
      totalEvents: events.length,
      batchSize,
      liveEventLimit: MAX_LIVE_RUNTIME_EVENTS,
    },
    merge: {
      iterations: mergeIterations,
      totalMs: round(mergeTotalMs),
      averageMs: round(mergeTotalMs / Math.max(1, mergeIterations)),
      retainedEvents: liveEvents.length,
    },
    sessionStore: {
      iterations: sessionStoreIterations,
      totalMs: round(sessionStoreTotalMs),
      averageMs: round(sessionStoreTotalMs / Math.max(1, sessionStoreIterations)),
      retainedEvents: sessionStoreStats.eventCount,
      retainedSessions: sessionStoreStats.sessionCount,
      unaffectedSnapshotStable,
    },
    capSlide,
    indexes: {
      ...indexMeasurement,
      indexedSessions: indexes.eventsBySessionId.size,
    },
    projection: {
      ...projectionMeasurement,
      messages: messages.length,
    },
    incrementalProjection: {
      iterations: incrementalIterations,
      batchesPerIteration,
      p95BatchMs: round(batchTimings[Math.ceil(batchTimings.length * 0.95) - 1] ?? 0),
      totalMs: round(incrementalTotalMs),
      averageMs: round(incrementalTotalMs / (incrementalIterations * batchesPerIteration)),
      messages: incrementalMessages.length,
    },
    transport: {
      serializedBytes,
      averageBytesPerEvent: round(serializedBytes / Math.max(1, events.length)),
      averageBytesPerSession: round(serializedBytes / Math.max(1, sessionCount)),
    },
    retainedHeap: {
      beforeBytes: heapBefore,
      afterBytes: heapAfter,
      deltaBytes: heapAfter - heapBefore,
      garbageCollectionAvailable: typeof global.gc === "function",
    },
  };
}

function measure(iterations: number, callback: () => void): BenchmarkMeasurement {
  const startedAt = performance.now();
  for (let index = 0; index < iterations; index += 1) callback();
  const totalMs = performance.now() - startedAt;
  return {
    iterations,
    totalMs: round(totalMs),
    averageMs: round(totalMs / iterations),
  };
}

function mixedRuntimeEvents(
  sessionCount: number,
  eventsPerSession: number,
  sequenceOffset = 0,
): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  for (let eventIndex = 0; eventIndex < eventsPerSession; eventIndex += 1) {
    for (let sessionIndex = 0; sessionIndex < sessionCount; sessionIndex += 1) {
      events.push(benchmarkEvent({
        eventIndex,
        sequence: sequenceOffset + eventIndex * sessionCount + sessionIndex + 1,
        sessionIndex,
      }));
    }
  }
  return events;
}

function benchmarkEvent(input: {
  eventIndex: number;
  sequence: number;
  sessionIndex: number;
}): RuntimeEvent {
  const { eventIndex, sequence, sessionIndex } = input;
  const sessionId = `benchmark-session-${sessionIndex}`;
  const turnId = `${sessionId}-turn-${Math.floor(eventIndex / 200)}`;
  const pattern = eventIndex % 10;
  return {
    id: `benchmark-event-${sequence}`,
    sequence,
    sessionId,
    turnId,
    timestamp: new Date(1_750_000_000_000 + sequence).toISOString(),
    source: "provider",
    name:
      pattern === 0
        ? "turn.started"
        : pattern === 1 || pattern === 2
          ? "assistant.reasoning.delta"
          : pattern === 3
            ? "command.started"
            : pattern === 4 || pattern === 5
              ? "command.output"
              : pattern === 9
                ? "turn.completed"
                : "assistant.delta",
    args: pattern === 0 ? { prompt: `Benchmark prompt ${eventIndex}` } : undefined,
    output:
      pattern === 1 || pattern === 2
        ? "reasoning chunk "
        : pattern === 4 || pattern === 5
          ? "command output line\n"
          : pattern >= 6 && pattern <= 8
            ? "assistant response chunk "
            : undefined,
    data:
      pattern === 3
        ? { command: "pnpm test", commandId: `command-${turnId}` }
        : undefined,
  } as RuntimeEvent;
}

function collectGarbage(): void {
  if (typeof global.gc === "function") global.gc();
}

function round(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

/** Replay a recorded tail in memory. Reports contain only aggregate numbers. */
async function replayRecordedChat(database: string, session: string) {
  const { DatabaseSync } = await import("node:sqlite");
  const { isDeepStrictEqual } = await import("node:util");
  const db = new DatabaseSync(database, { readOnly: true });
  let events: RuntimeEvent[];
  try {
    events = db.prepare("SELECT payload FROM events WHERE session_id = ? ORDER BY sequence")
      .all(session).map(row => JSON.parse(String(row.payload)) as RuntimeEvent);
  } finally {
    db.close();
  }
  if (!events.length) throw new Error("No events in the selected chat.");
  const projector = new IncrementalChatProjector();
  const batchSize = 4;
  const start = Math.max(0, events.length - 100 * batchSize);
  const initial = performance.now();
  let messages = projector.project(events.slice(0, start));
  const initialMs = round(performance.now() - initial);
  const times: number[] = [];
  for (let i = start; i < events.length; i += batchSize) {
    const snapshot = events.slice(0, i + batchSize);
    const t = performance.now();
    messages = projector.project(snapshot);
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const percentile = (p: number) => round(times[Math.ceil(p * times.length) - 1]!);
  const matchesFullProjection = isDeepStrictEqual(messages, buildChatMessages(events));
  if (!matchesFullProjection) process.exitCode = 1;
  return {
    events: events.length, messages: messages.length, batchSize, batches: times.length,
    initialMs, medianMs: percentile(.5), p95Ms: percentile(.95), maxMs: percentile(1),
    matchesFullProjection,
  };
}

// The standard 4 x 5,000 fixture and a recorded tail have different batch
// sizes and data distributions. Keep timing thresholds advisory unless the
// caller explicitly requests a failing exit status with --check.
function checkChatBudgets(report: ChatStreamBenchmarkReport | Awaited<ReturnType<typeof replayRecordedChat>>) {
  const violations: string[] = [];
  const check = (name: string, actual: number, maximum: number) => {
    if (actual > maximum) violations.push(`${name} measured ${actual}, above ${maximum}`);
  };
  if ("incrementalProjection" in report) {
    check("Mean batch time (ms)", report.incrementalProjection.averageMs, 3);
    check("P95 batch time (ms)", report.incrementalProjection.p95BatchMs, 8);
    if (report.retainedHeap.garbageCollectionAvailable) {
      check("Retained heap growth (MiB)", round(report.retainedHeap.deltaBytes / 1024 ** 2), 24);
    } else if (process.argv.includes("--check")) {
      violations.push("Heap check requires --expose-gc");
    }
    if (!report.sessionStore.unaffectedSnapshotStable) violations.push("Unchanged session snapshots were replaced");
    if (report.incrementalProjection.messages !== report.projection.messages) violations.push("Transcript sizes differ");
  } else {
    check("Recorded chat P95 batch time (ms)", report.p95Ms, 16);
    if (!report.matchesFullProjection) violations.push("Recorded chat differs from a full replay");
  }
  return violations;
}

async function main(): Promise<void> {
  const outputIndex = process.argv.findIndex((argument) => argument === "--json");
  const outputPath = outputIndex >= 0 ? process.argv[outputIndex + 1] : null;
  const recorded = process.argv.indexOf("--recorded");
  const database = process.argv[recorded + 1];
  const session = process.argv[recorded + 2];
  if (recorded >= 0 && (!database || !session || database.startsWith("--") || session.startsWith("--"))) {
    throw new Error("Usage: pnpm benchmark:chat-stream --recorded <database> <session-id>");
  }
  const report = recorded >= 0 ? await replayRecordedChat(database!, session!) : runChatStreamBenchmark();
  const violations = checkChatBudgets(report);
  for (const violation of violations) console.warn(`[performance-warning] ${violation}`);
  if (violations.length && process.argv.includes("--check")) process.exitCode = 1;
  const serialized = `${JSON.stringify({ ...report, violations }, null, 2)}\n`;
  if (outputPath) await writeFile(outputPath, serialized, "utf8");
  process.stdout.write(serialized);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error) => {
    console.error(process.argv.includes("--recorded") ? "Could not replay the selected local chat. Check the database and session."
      : error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  });
}
