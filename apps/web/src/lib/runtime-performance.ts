// Development-only aggregate diagnostics. Never retain paths, session IDs,
// event payloads, request bodies or the PerformanceEntry objects themselves.
type QueryKind = "history" | "memberships";
type Transition = { route: string; view: string; at: number };
const transitions: Transition[] = [];
const counters = () => ({ count: 0, unchanged: 0, totalMs: 0, maxMs: 0 });
let queries = { history: counters(), memberships: counters() };
let longTasks = { count: 0, maxMs: 0 };
let lastLoop = -Infinity;
let loops = 0;

export function recordQuery(kind: QueryKind, started: number, unchanged: boolean) {
  if (!import.meta.env.DEV) return;
  const duration = performance.now() - started;
  const counter = queries[kind];
  counter.count++;
  if (unchanged) counter.unchanged++;
  counter.totalMs += duration;
  counter.maxMs = Math.max(counter.maxMs, duration);
}

export function recordNavigation(route: string, view: string) {
  if (!import.meta.env.DEV) return;
  const previous = transitions.at(-1);
  if (previous?.route === route && previous.view === view) return;
  const at = performance.now();
  transitions.push({ route, view, at });
  if (transitions.length > 64) transitions.shift();
  const recent = transitions.slice(-6);
  if (recent.length === 6 && at - recent[0]!.at < 4000 && at - lastLoop > 4000 &&
      recent.every((entry, i) => entry.view === recent[i % 2]!.view && entry.route === recent[i % 2]!.route)) {
    lastLoop = at;
    loops++;
    console.warn("Repeated desktop navigation", recent);
  }
}

export function observeLongTasks() {
  if (!import.meta.env.DEV || typeof PerformanceObserver === "undefined" ||
      !PerformanceObserver.supportedEntryTypes?.includes("longtask")) return;
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      longTasks.count++;
      longTasks.maxMs = Math.max(longTasks.maxMs, entry.duration);
    }
  });
  observer.observe({ entryTypes: ["longtask"] });
  return () => observer.disconnect();
}

export function performanceSnapshot() {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return {
    ...structuredClone({ transitions, loops, queries, longTasks }),
    heapBytes: memory?.usedJSHeapSize ?? null,
    chatNodes: document.querySelectorAll(".chat-thread *").length,
    parkedRows: document.querySelectorAll(".chat-row-placeholder").length,
  };
}

export function resetPerformance() {
  transitions.length = 0;
  queries = { history: counters(), memberships: counters() };
  longTasks = { count: 0, maxMs: 0 };
  lastLoop = -Infinity;
  loops = 0;
}
