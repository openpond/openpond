import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { sampleProcessTree } from "../apps/desktop/src/desktop-process-sampler";
import { CdpClient, delay, evaluateValue, waitForDevtoolsTarget } from "./desktop-harness/cdp";
import { freePort, resolvePackagedLaunchTarget, stopDesktopHarnessProcess } from "./desktop-harness/launch";
import { startupMemory } from "./desktop-harness/startup-memory";

const root = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: {
  "fresh-home": { type: "boolean" },
  fresh: { type: "boolean" }, app: { type: "string" }, runs: { type: "string", default: "4" }, json: { type: "string" },
} });
const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 30) throw new Error("--runs must be from 1 to 30.");
const packaged = values.app ? resolvePackagedLaunchTarget(root, values.app) : null;
const freshHome = Boolean(values["fresh-home"]);
if (freshHome && (!packaged || process.platform !== "linux")) {
  throw new Error("--fresh-home requires a packaged --app on Linux.");
}
const freshProfiles = freshHome || Boolean(values.fresh);
const timeout = 90_000;
// Chromium and provider helpers may finish closing files just after Electron exits.
const cleanupOptions = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

// Measure the supervisor and its descendants, including Vite and the server.
// Sample asynchronously so a slow OS query can't delay renderer milestones.
function sample(pid: number) {
  let peakRssMiB = 0, peakCpuPercent = 0, samples = 0, done = false;
  let memoryAtPeakRss: Awaited<ReturnType<typeof startupMemory>> = null;
  const task = (async () => {
    do {
      const row = await sampleProcessTree(pid).catch(() => null);
      if (row) {
        const rss = Math.round(row.rssBytes / 1048576);
        if (rss > peakRssMiB) {
          peakRssMiB = rss;
          memoryAtPeakRss = await startupMemory(pid, Boolean(packaged), row);
        }
        peakCpuPercent = Math.max(peakCpuPercent, row.cpuPercent);
        samples++;
      }
      if (!done) await delay(180);
    } while (!done);
  })();
  return async () => {
    done = true;
    await task;
    if (!samples) throw new Error("No process samples available.");
    return { peakRssMiB, peakCpuPercent, samples, memoryAtPeakRss };
  };
}

const probe = `(() => {
  const start = document.querySelector('.getting-started-dialog [aria-label="Close get started"]');
  if (start) start.click();
  const composer = document.querySelector('.composer-inline-input[contenteditable="true"]');
  const mark = name => performance.getEntriesByName("openpond.startup." + name).at(-1)?.startTime;
  const workspace = mark("workspace");
  const visible = document.visibilityState === "visible" && workspace != null;
  const editable = !start && visible && composer?.getClientRects().length > 0 && !composer.closest('[inert]');
  if (editable) composer.focus();
  return { visible, editable: !!editable && document.activeElement === composer,
    workspace, start: mark("bootstrap.start"), end: mark("bootstrap.end"), now: performance.now(),
    requests: performance.getEntriesByType("resource").length };
})()`;

// Inspect completed requests only after measuring input and memory. Keep
// URLs and all response data inside the renderer.
const bootstrapRequests = `(() => {
  const mark = name => performance.getEntriesByName("openpond.startup.bootstrap." + name).at(-1)?.startTime;
  const start = mark("start"), end = mark("end");
  if (start == null || end == null) return null;
  const reads = performance.getEntriesByType("resource").filter(entry =>
    entry.initiatorType === "fetch" && entry.startTime >= start && entry.responseEnd <= end);
  const find = (path, key, value) => reads.find(entry => {
    const url = new URL(entry.name);
    return url.pathname === path && url.searchParams.get(key) === value;
  });
  const workspace = find("/v1/bootstrap", "projection", "workspace");
  const choices = find("/v1/configuration", "view", "client-state");
  if (!workspace) return null;
  return {
    workspaceStartMs: Math.round(workspace.startTime - start),
    workspaceMs: Math.round(workspace.duration),
    ...(choices && {
      choicesStartMs: Math.round(choices.startTime - start),
      choicesMs: Math.round(choices.duration),
    }),
    afterResponsesMs: Math.round(end - Math.max(workspace.responseEnd, choices?.responseEnd ?? 0)),
  };
})()`;

async function launch(dir: string, ports: { debug: number; server: number; web: number }) {
  const { debug, server, web } = ports;
  const args = packaged
    ? [...packaged.args, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + debug, "--user-data-dir=" + path.join(dir,"data")]
    : ["scripts/dev-runner.ts", "desktop", "--devtools-port=" + debug, "--server-port=" + server, "--web-port=" + web];
  const home = path.join(dir, "user");
  const isolatedHome = freshHome ? {
    HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    XDG_CONFIG_HOME: path.join(home, "config"), XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_DATA_HOME: path.join(home, "data"), XDG_STATE_HOME: path.join(home, "state"),
  } : {};
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const child = spawn(packaged?.command ?? process.execPath, args, {
    cwd: root, detached: process.platform !== "win32",
    // pnpm's shim can otherwise supply dependencies missing from an installed app.
    env: { ...process.env, ...isolatedHome, ...(packaged ? { NODE_PATH: undefined } : {}),
      OPENPOND_HOME: path.join(dir, "home"), CODEX_HOME: path.join(dir, "codex"),
      OPENPOND_DESKTOP_USER_DATA_DIR: path.join(dir, "data"), OPENPOND_SERVER_PORT: String(server),
      OPENPOND_BENCHMARK_CACHE_DIR: path.join(dir, "vite"),
      OPENPOND_DEV_HOST: "127.0.0.1", OPENPOND_SERVER_URL: "", OPENPOND_ANALYTICS_ENABLED: "0" },
  });
  const phases: Record<string, number> = {};
  child.stdout.on("data", chunk => {
    const lines = String(chunk);
    if (lines.includes("Starting server:")) phases.serverSpawnMs ??= elapsed();
    if (lines.includes("Starting renderer:")) phases.viteSpawnMs ??= elapsed();
    if (lines.includes("OPENPOND_BENCHMARK_VITE_LISTENING")) phases.viteListeningMs ??= elapsed();
    if (lines.includes("OPENPOND_BENCHMARK_ENTRY_SERVED")) phases.entryServedMs ??= elapsed();
    if (lines.includes("Starting desktop:")) phases.desktopSpawnMs ??= elapsed();
    if (lines.includes("OpenPond server ready at")) phases.serverReadyMs ??= elapsed();
  });
  const failures: string[] = [];
  child.stderr.on("data", chunk => {
    for (const line of String(chunk).split("\n")) {
      if (/token|secret|password|authorization|vaapi/i.test(line)) continue;
      if (/error|failed|timed out|already|occupied|exited|in use|requires/i.test(line)) {
        failures.push(line.slice(0, 200));
        if (failures.length > 5) failures.shift();
      }
    }
  });
  let cdp: CdpClient | undefined;
  const stopSampling = child.pid ? sample(child.pid) : async () => { throw new Error("Could not launch desktop."); };
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const stop = () => controller.abort(new Error("Startup benchmark interrupted."));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  async function measure() {
    const target = await waitForDevtoolsTarget(debug, timeout, t => t.url.startsWith("http://127.0.0.1:") || t.url.startsWith("http://localhost:"), controller.signal);
    cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const prior = await evaluateValue<number>(cdp,
      "performance.setResourceTimingBufferSize(10000); performance.getEntriesByType('resource').length");
    if (packaged && prior >= 250) throw new Error("Attached too late to count all renderer requests.");
    let visibleMs = 0;
    for (;;) {
      controller.signal.throwIfAborted();
      const state = await evaluateValue<{ visible: boolean; editable: boolean; requests: number; now: number; workspace: number; start?: number; end?: number }>(cdp, probe);
      const navigationMs = Math.round(elapsed() - state.now);
      // Electron may paint a hidden window as visible before its first show.
      if (state.visible && !visibleMs) {
        const targets: Array<{ type: string; url: string }> = await fetch("http://127.0.0.1:" + debug + "/json/list").then(r => r.json());
        if (!targets.some(t => t.type === "page" && t.url.startsWith("data:"))) {
          visibleMs = elapsed();
          await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
          continue;
        }
      }
      if (state.editable && visibleMs) {
        // A just-mounted dialog or draft restoration can briefly take focus.
        // Only count a character observed in the actual composer.
        await cdp.send("Input.insertText", { text: "x" });
        const typed = await evaluateValue<boolean>(cdp,
          "document.activeElement.matches('.composer-inline-input') && document.activeElement.textContent.includes('x')");
        if (!typed) { await delay(40); continue; }
        const typingMs = elapsed();
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", windowsVirtualKeyCode: 8 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", windowsVirtualKeyCode: 8 });
        return { navigationMs, workspaceMs: Math.round(navigationMs + state.workspace), visibleMs, typingMs,
          requests: state.requests,
          bootstrapMs: state.end != null && state.start != null ? Math.round(state.end - state.start) : null,
          ...phases, ...await stopSampling(),
          memoryAtInput: await startupMemory(child.pid!, Boolean(packaged)),
          bootstrapRequests: await evaluateValue<Record<string, number> | null>(cdp, bootstrapRequests) };
      }
      await delay(40);
    }
  }
  try {
    return await Promise.race([measure(), new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      timer = setTimeout(() => reject(new Error("Timed out waiting for the desktop composer.")), timeout);
      child.once("error", reject);
      child.once("exit", code => reject(new Error(["Desktop exited before the composer was ready (" + code + ").", ...failures].join("\n"))));
    })]);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    controller.abort();
    clearTimeout(timer);
    await stopSampling().catch(() => {});
    if (cdp) {
      await Promise.race([cdp.send("Runtime.evaluate", { expression: "window.close()" }).catch(() => {}), delay(1000)]);
      cdp.close();
      for (let i = 0; i < 160 && child.exitCode === null && child.signalCode === null; i++) await delay(50);
    }
    if (child.pid && child.exitCode === null && child.signalCode === null)
      await stopDesktopHarnessProcess({ child, processGroup: process.platform !== "win32", stderr: [] });
  }
}

// Read only the benchmark's isolated profile after shutdown. Some builds
// predate these markers. Never carry log contents or prior runs into a row.
async function startupPhases(profile: string, since: number) {
  async function timings(channel: string, keys: string[]) {
    const file = path.join(profile, "home", "logs", channel + ".log");
    const log = await readFile(file, "utf8").catch(() => "");
    for (const line of log.trimEnd().split("\n").reverse()) {
      if (!line.includes(channel + " startup timings")) continue;
      try {
        const row = JSON.parse(line);
        if (row.message !== channel + " startup timings" || !(Date.parse(row.ts) >= since)) continue;
        const times = Object.fromEntries(keys.filter(key => Number.isFinite(row[key])).map(key => [key, row[key]]));
        // Electron's uptime omits early native initialization on Linux. The log
        // timestamp is captured synchronously at show, before the file write.
        if (packaged && channel === "desktop" && Number.isFinite(times.visibleMs)) {
          times.runtimeStartMs = Date.parse(row.ts) - since - times.visibleMs;
        }
        return times;
      } catch {
        // An interrupted write can leave an incomplete last record.
      }
    }
    return null;
  }
  const [desktop, server] = await Promise.all([
    timings("desktop", ["windowMs", "serverSpawnMs", "serverMs", "dataMs", "commitMs", "visibleMs"]),
    timings("server", ["initializationMs", "processMs"]),
  ]);
  return { desktop, server };
}

function median(values: number[]) {
  const ordered = values.sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1]! + ordered[mid]!) / 2;
}

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "openpond-startup-"));
  try {
    // Keep the dev origin stable across restarts, like consecutive pnpm dev
    // launches. A new port gives Chromium a different browser storage scope.
    const [debug, server, web] = await Promise.all([freePort(), freePort(), freePort()]);
    const results = [];
    for (let i = 0; i < runs; i++) {
      const fresh = i === 0 || freshProfiles;
      const profile = path.join(dir, freshProfiles ? String(i) : "shared");
      if (fresh) await mkdir(path.join(profile, "codex"), { recursive: true });
      if (freshHome) await mkdir(path.join(profile, "user", "claude"), { recursive: true });
      const since = Date.now();
      const measurements = await launch(profile, { debug, server, web });
      const logTimes = await startupPhases(profile, since);
      const cache = path.join(profile, "home", "cache", "server-v8");
      const files = packaged ? await readdir(cache, { recursive: true, withFileTypes: true }).catch(() => []) : [];
      const row = { run: i + 1, profile: freshHome ? "fresh-home" : fresh ? "fresh" : "restart", ...measurements, logTimes,
        ...(packaged && { serverCacheFiles: files.filter(file => file.isFile()).length }) };
      if (freshProfiles) await rm(profile, cleanupOptions);
      results.push(row);
      console.log(row);
    }
    const samples = freshProfiles ? results : results.slice(1);
    const complete = samples.flatMap(row => row.memoryAtInput?.missing === 0 ? [row.memoryAtInput.total] : []);
    const summary = samples.length ? {
      navigationMs: median(samples.map(row => row.navigationMs)),
      workspaceMs: median(samples.map(row => row.workspaceMs)),
      visibleMs: median(samples.map(row => row.visibleMs)),
      typingMs: median(samples.map(row => row.typingMs)),
      requests: median(samples.map(row => row.requests)),
      peakRssMiB: median(samples.map(row => row.peakRssMiB)),
      peakCpuPercent: median(samples.map(row => row.peakCpuPercent)),
      ...(complete.length > 0 && {
        completeInputSamples: complete.length,
        inputPssMiB: median(complete.map(row => row.pssMiB)),
        inputPrivateMiB: median(complete.map(row => row.privateMiB)),
      }),
    } : null;
    const restartMedian = freshProfiles ? null : summary;
    const freshMedian = freshProfiles ? summary : undefined;
    const typing = samples.map(row => row.typingMs).sort((a, b) => a - b);
    const typingSpreadMs = typing.length ? {
      min: typing[0], p90: typing[Math.ceil(typing.length * 0.9) - 1], max: typing.at(-1),
    } : undefined;
    if (summary) console.log(freshProfiles ? { freshMedian, typingSpreadMs } : { restartMedian, typingSpreadMs });
    if (values.json) await writeFile(values.json, JSON.stringify({ mode: packaged ? "packaged" : "dev", results, restartMedian, freshMedian, typingSpreadMs }, null, 2) + "\n");
  } finally {
    await rm(dir, cleanupOptions);
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
