import { waitForDevRenderer } from "../apps/desktop/src/dev-renderer.ts";
import { createServerStartupDeadline, isStorageStartupProgress, STORAGE_STARTUP_PROGRESS_PREFIX } from "../packages/runtime/src/ready-line-parser.ts";
import { devConfigPath } from "./build/dev-runtime.ts";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type DevRunnerMode =
  | "desktop"
  | "web"
  | "server"
  | "renderer"
  | "stable-desktop";

export type DevRunnerOptions = {
  mode: DevRunnerMode;
  printPlan: boolean;
  host: string;
  serverPort?: number;
  webPort?: number;
  devtoolsPort?: number;
  skipBuild?: boolean;
  watch?: boolean;
};

export type DevRunnerCommand = {
  id: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
};

export type DevRunnerPlan = {
  mode: DevRunnerMode;
  root: string;
  host: string;
  appHome: string;
  ports: {
    server: number;
    web: number;
  };
  urls: {
    server: string;
    web: string;
  };
  setupCommands: DevRunnerCommand[];
  processes: DevRunnerCommand[];
};

type ReadyPayload = {
  url?: string;
  tokenFile?: string;
};

type RunningProcess = {
  id: string;
  child: ChildProcessWithoutNullStreams;
};

type ProcessExit = {
  id: string;
  code: number | null;
  signal: NodeJS.Signals | null;
};

type DevServerLock = {
  release(): Promise<void>;
};

const READY_PREFIX = "OPENPOND_APP_SERVER_READY ";
const DEFAULT_SERVER_READY_TIMEOUT_MS = 60_000;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseDevRunnerArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): DevRunnerOptions {
  let mode: DevRunnerMode | null = null;
  let printPlan = false;
  let host = env.OPENPOND_DEV_HOST || "127.0.0.1";
  let serverPort = numberFromEnv(env.OPENPOND_SERVER_PORT);
  let webPort = numberFromEnv(env.OPENPOND_WEB_PORT);
  // Server reloads terminate active agent turns; opt in explicitly while editing backend code.
  let watch = false;
  let devtoolsPort: number | undefined;
  let skipBuild = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--skip-build") {
      skipBuild = true;
      continue;
    }
    if (arg === "--devtools-port") {
      devtoolsPort = parsePort(valueAfterFlag(argv, (index += 1), arg), arg);
      continue;
    }
    if (arg.startsWith("--devtools-port=")) {
      devtoolsPort = parsePort(arg.slice("--devtools-port=".length), "--devtools-port");
      continue;
    }
    if (arg === "--print-plan" || arg === "--dry-run") {
      printPlan = true;
      continue;
    }
    if (arg === "--watch") {
      watch = true;
      continue;
    }
    if (arg === "--no-watch") {
      watch = false;
      continue;
    }
    if (arg === "--host") {
      host = valueAfterFlag(argv, (index += 1), arg);
      continue;
    }
    if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length);
      continue;
    }
    if (arg === "--server-port") {
      serverPort = parsePort(valueAfterFlag(argv, (index += 1), arg), arg);
      continue;
    }
    if (arg.startsWith("--server-port=")) {
      serverPort = parsePort(arg.slice("--server-port=".length), "--server-port");
      continue;
    }
    if (arg === "--web-port") {
      webPort = parsePort(valueAfterFlag(argv, (index += 1), arg), arg);
      continue;
    }
    if (arg.startsWith("--web-port=")) {
      webPort = parsePort(arg.slice("--web-port=".length), "--web-port");
      continue;
    }
    if (arg === "--mode") {
      mode = parseMode(valueAfterFlag(argv, (index += 1), arg));
      continue;
    }
    if (arg.startsWith("--mode=")) {
      mode = parseMode(arg.slice("--mode=".length));
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`Unknown dev runner option: ${arg}`);
    if (mode) throw new Error(`Unexpected extra dev runner argument: ${arg}`);
    mode = parseMode(arg);
  }

  if (devtoolsPort !== undefined && mode !== null && mode !== "desktop" && mode !== "stable-desktop") {
    throw new Error("--devtools-port requires desktop mode.");
  }
  return {
    mode: mode ?? "desktop",
    printPlan,
    host,
    serverPort,
    webPort,
    watch,
    devtoolsPort,
    skipBuild,
  };
}

export function buildDevRunnerPlan(
  options: DevRunnerOptions,
  env: NodeJS.ProcessEnv = process.env,
  root = ROOT,
): DevRunnerPlan {
  const host = options.host;
  const stableDesktop = options.mode === "stable-desktop";
  const serverPort =
    options.serverPort ??
    numberFromEnv(env.OPENPOND_SERVER_PORT) ??
    (stableDesktop ? 17878 : defaultServerPort(env));
  const configuredWebPort =
    options.webPort ?? numberFromEnv(env.OPENPOND_WEB_PORT);
  if (
    stableDesktop &&
    configuredWebPort !== undefined &&
    configuredWebPort !== serverPort
  ) {
    throw new Error(
      "Stable Desktop serves its built UI and API from one port; --web-port must match --server-port.",
    );
  }
  const webPort = stableDesktop ? serverPort : configuredWebPort ?? 17876;
  const serverUrl = `http://${host}:${serverPort}`;
  const webUrl = `http://${host}:${webPort}`;
  const appHome = stableDesktop
    ? path.join(root, ".openpond", "stable-web", "data")
    : devAppHomePath(env);
  const baseEnv = {
    OPENPOND_HOME: appHome,
    OPENPOND_SERVER_PORT: String(serverPort),
    OPENPOND_WEB_PORT: String(webPort),
    OPENPOND_WEB_URL: webUrl,
    OPENPOND_REMOTE_ACCESS_TARGET: webUrl,
  };
  const serverEnv = {
    ...baseEnv,
    ...(!stableDesktop && {
      TSX_TSCONFIG_PATH: devConfigPath(root),
      NODE_COMPILE_CACHE: path.join(root, "node_modules/.cache/openpond-server-v8"),
    }),
    OPENPOND_COLLECTOR_CLI: path.join(root, "apps", "cli", "dist", "cli.js"),
    OPENPOND_COLLECTOR_EXECUTABLE: process.execPath,
  };
  const rendererEnv = {
    ...baseEnv,
    NODE_COMPILE_CACHE: path.join(root, "node_modules/.cache/openpond-vite-v8"),
    // Limit concurrent Rolldown transforms while the desktop and API start up.
    RAYON_NUM_THREADS: env.RAYON_NUM_THREADS ?? "2",
    VITE_OPENPOND_SERVER_URL: serverUrl,
  };
  const renderer = command(
    "renderer",
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--config", "vite.workspace.config.ts"],
    path.join(root, "apps/web"),
    rendererEnv,
  );
  const desktopEnv = {
    ...baseEnv,
    OPENPOND_WEB_URL: webUrl,
  };
  const setupCommands: DevRunnerCommand[] = [];
  const processes: DevRunnerCommand[] = [];
  const desktopArgs = options.devtoolsPort === undefined
    ? ["."]
    : [".", `--remote-debugging-port=${options.devtoolsPort}`, "--remote-debugging-address=127.0.0.1"];

  if (
    options.mode === "desktop" ||
    options.mode === "web" ||
    options.mode === "server" ||
    options.mode === "renderer"
  ) {
    setupCommands.push(
      command(
        "build-dev-server",
        process.execPath,
        ["scripts/build/dev-sdk.ts", ...(options.watch || options.mode === "renderer" ? ["--packages-only"] : [])],
        root,
      ),
    );
  }

  if (options.mode === "desktop") {
    setupCommands.push(command("build-desktop", process.execPath, ["scripts/build/bundle-desktop.ts", "--dev-runtime"], root));
    processes.push(devServerCommand(root, serverPort, serverEnv, options.watch, true));
    processes.push(renderer);
    processes.push(command(
      "desktop",
      electronBinary(root),
      desktopArgs,
      path.join(root, "apps", "desktop"),
      { ...desktopEnv, OPENPOND_DESKTOP_DEV_MODE: "1", OPENPOND_DESKTOP_DEV_SUPERVISED: "1" },
    ));
  }

  if (stableDesktop) {
    const stableWebRoot = path.join(root, ".openpond", "stable-web", "build");
    setupCommands.push(
      command(
        "build-stable-web",
        pnpmBinary(env),
        ["run", "stable:web:build"],
        root,
      ),
    );
    setupCommands.push(
      command("build-desktop", pnpmBinary(env), ["run", "build:desktop"], root),
    );
    processes.push(
      command(
        "server",
        process.execPath,
        [
          path.join(root, "apps", "server", "dist", "stable.js"),
          "web",
          "--hostname",
          host,
          "--port",
          String(serverPort),
          "--web-root",
          stableWebRoot,
          "--home",
          appHome,
        ],
        root,
        { ...serverEnv, OPENPOND_REMOTE_ACCESS_TARGET: serverUrl },
      ),
    );
    processes.push(
      command(
        "desktop",
        electronBinary(root),
        desktopArgs,
        path.join(root, "apps", "desktop"),
        {
          ...desktopEnv,
          OPENPOND_DESKTOP_DEV_SUPERVISED: "1",
          OPENPOND_DESKTOP_USER_DATA_DIR: path.join(
            root,
            ".openpond",
            "stable-desktop",
            "user-data",
          ),
          OPENPOND_WEB_URL: serverUrl,
        },
      ),
    );
  }

  if (options.mode === "web") {
    processes.push(devServerCommand(root, serverPort, serverEnv, options.watch));
    processes.push(renderer);
  }

  if (options.mode === "server") {
    processes.push(devServerCommand(root, serverPort, serverEnv, options.watch));
  }

  if (options.mode === "renderer") {
    processes.push(renderer);
  }

  return {
    mode: options.mode,
    root,
    host,
    appHome,
    ports: {
      server: serverPort,
      web: webPort,
    },
    urls: {
      server: serverUrl,
      web: webUrl,
    },
    setupCommands: options.skipBuild ? [] : setupCommands,
    processes,
  };
}

export async function runDevPlan(plan: DevRunnerPlan): Promise<void> {
  const running: RunningProcess[] = [];
  const serverProcess = plan.processes.find((processPlan) => processPlan.id === "server");
  const rendererProcess = plan.processes.find((processPlan) => processPlan.id === "renderer");
  const desktopProcess = plan.processes.find((processPlan) => processPlan.id === "desktop");
  let serverLock: DevServerLock | null = null;
  let reusedServer = false;
  let renderer: ReturnType<typeof startProcess> | undefined;
  let earlyDesktop: ChildProcessWithoutNullStreams | undefined;
  let firstExit: Promise<ProcessExit> | undefined;
  function startUI() {
    if (rendererProcess) {
      // A standalone renderer or a server started outside this checkout may
      // have no local runtime yet. Never rebuild an active server's packages.
      if ((!serverProcess || reusedServer) && !existsSync(devConfigPath(plan.root))) {
        const setup = plan.setupCommands.find(command => command.id === "build-dev-server");
        if (setup) runSetupCommand(setup);
      }
      renderer = startProcess(rendererProcess);
      running.push({ id: rendererProcess.id, child: renderer.child });
    }
    if (desktopProcess) {
      for (const setup of plan.setupCommands.filter(command => command.id === "build-desktop"))
        runSetupCommand(setup);
    }
  }

  try {
    if (serverProcess) {
      const plannedTokenFile = tokenFilePath(plan.appHome);
      serverLock = await acquireDevServerLock(plan);
      let serverReady: ReadyPayload;
      if (!serverLock) {
        serverReady = await waitForReusableServer(plan.urls.server, plannedTokenFile);
        reusedServer = true;
      } else {
        const reusable = await probeReusableServer(plan.urls.server);
        if (reusable === "compatible") {
          serverReady = { url: plan.urls.server, tokenFile: plannedTokenFile };
          reusedServer = true;
          await serverLock.release();
          serverLock = null;
        } else {
          if (reusable === "incompatible") {
            throw new Error(`${plan.urls.server} is already occupied by a different service.`);
          }
          for (const setup of plan.setupCommands.filter((command) => command.id !== "build-desktop")) runSetupCommand(setup);
          const server = startProcess(serverProcess, { captureReady: true });
          running.push({ id: serverProcess.id, child: server.child });
          // Only a freshly built desktop understands the private startup pipe.
          if (desktopProcess && rendererProcess && plan.setupCommands.some(setup => setup.id === "build-desktop")) {
            // Electron can open the splash while Vite optimizes dependencies.
            // It waits for a transformed module before navigating.
            try {
              startUI();
              earlyDesktop = startProcess({
                ...desktopProcess,
                env: { ...desktopProcess.env, OPENPOND_DEV_WAIT_FOR_SERVER: "1" },
              }).child;
            } catch (error) {
              // Cleanup will also stop the pending server readiness probe.
              void server.ready.catch(() => {});
              throw error;
            }
            running.push({ id: desktopProcess.id, child: earlyDesktop });
            firstExit = waitForExitOrSignal(running);
            const result = await Promise.race([server.ready, firstExit]);
            if ("id" in result) return finishDevRun(result);
            serverReady = result;
          } else {
            serverReady = await server.ready;
          }
        }
      }
      const tokenFile = serverReady.tokenFile ?? plannedTokenFile;
      const token = await readToken(tokenFile);
      if (!token) throw new Error(`OpenPond App server did not write a capability token at ${tokenFile}`);
      const serverUrl = serverReady.url ?? plan.urls.server;
      if (rendererProcess && !desktopProcess) {
        rendererProcess.env.VITE_OPENPOND_SERVER_URL = serverUrl;
        rendererProcess.env.VITE_OPENPOND_TOKEN = token;
      }
      if (desktopProcess) {
        desktopProcess.env.OPENPOND_SERVER_URL = serverUrl;
        desktopProcess.env.OPENPOND_APP_TOKEN = token;
        desktopProcess.env.OPENPOND_REUSE_SERVER = "1";
        if (earlyDesktop) {
          // The capability stays on the private child pipe, never in Vite or argv.
          const pipe = earlyDesktop.stdin;
          await new Promise<void>((resolve, reject) => {
            pipe.once("error", reject);
            pipe.end(JSON.stringify({ serverUrl, token }), resolve);
          });
        }
      }
      console.log(`${reusedServer ? "Reusing" : "OpenPond"} server ready at ${serverUrl}`);
    }

    if (!earlyDesktop) {
      startUI();
      if (renderer) {
        await waitForDevRenderer(plan.urls.web, renderer.child);
        console.log("OpenPond renderer ready at " + plan.urls.web);
      }
    }

    if (desktopProcess && !earlyDesktop) {
      const desktop = startProcess(desktopProcess);
      running.push({ id: desktopProcess.id, child: desktop.child });
    }

    if (running.length === 0 && !reusedServer) throw new Error(`No dev processes were configured for mode ${plan.mode}`);
    let exit: ProcessExit;
    while (true) {
      exit = await (firstExit ?? waitForExitOrSignal(running));
      firstExit = undefined;
      if (exit.id !== "desktop" || exit.code !== 75 || !desktopProcess) break;
      const index = running.findIndex((item) => item.id === "desktop");
      console.log("Restarting Electron; keeping server and renderer running.");
      running[index] = { id: "desktop", child: startProcess(desktopProcess).child };
    }
    finishDevRun(exit);
  } finally {
    await stopRunningProcesses(running);
    await serverLock?.release();
  }
}

function finishDevRun(exit: ProcessExit) {
  if (exit.id === "supervisor") {
    process.exitCode = exit.code ?? 0;
    return;
  }
  if (exit.code && exit.code !== 0) throw new Error(`${exit.id} exited with code ${exit.code}`);
  if (exit.signal) throw new Error(`${exit.id} exited with signal ${exit.signal}`);
}

async function acquireDevServerLock(plan: DevRunnerPlan): Promise<DevServerLock | null> {
  const lockPath = devServerLockPath(plan);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await fs.open(lockPath, "wx", 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, root: plan.root, port: plan.ports.server }));
      await handle.close();
      let released = false;
      return {
        release: async () => {
          if (released) return;
          released = true;
          await fs.unlink(lockPath).catch(() => undefined);
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner = await readDevServerLock(lockPath);
      if (owner && processIsAlive(owner.pid)) return null;
      await fs.unlink(lockPath).catch(() => undefined);
    }
  }
  return null;
}

async function readDevServerLock(lockPath: string): Promise<{ pid: number } | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(lockPath, "utf8")) as { pid?: unknown };
    return typeof parsed.pid === "number" && Number.isInteger(parsed.pid) ? { pid: parsed.pid } : null;
  } catch {
    return null;
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function devServerLockPath(plan: DevRunnerPlan): string {
  const scope = createHash("sha256")
    .update(`${plan.root}\0${plan.host}\0${plan.ports.server}`)
    .digest("hex")
    .slice(0, 16);
  return path.join(os.tmpdir(), `openpond-dev-server-${scope}.lock`);
}

async function waitForReusableServer(
  url: string,
  tokenFile: string,
  timeoutMs = devServerReadyTimeoutMs(),
): Promise<ReadyPayload> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = await probeReusableServer(url);
    if (result === "compatible") return { url, tokenFile };
    if (result === "incompatible") throw new Error(`${url} is already occupied by a different service.`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Another OpenPond dev runner owns ${url}, but its server did not become healthy in time.`);
}

async function probeReusableServer(url: string): Promise<"compatible" | "incompatible" | "unavailable"> {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1_000) });
    if (!response.ok) return "incompatible";
    const payload = await response.json();
    return isReusableOpenPondHealth(payload) ? "compatible" : "incompatible";
  } catch {
    return "unavailable";
  }
}

export function isReusableOpenPondHealth(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return record.ok === true && record.server === "openpond-app-server";
}

export function devServerReadyTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const configured = numberFromEnv(env.OPENPOND_DEV_SERVER_READY_TIMEOUT_MS);
  return configured && configured > 0
    ? configured
    : DEFAULT_SERVER_READY_TIMEOUT_MS;
}

function runSetupCommand(setup: DevRunnerCommand): void {
  console.log(`Running ${setup.id}: ${formatCommand(setup)}`);
  const result = spawnSync(setup.command, setup.args, {
    cwd: setup.cwd,
    env: childEnv(setup.env),
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`${setup.id} failed with code ${result.status ?? "unknown"}`);
  }
}

function startProcess(
  processPlan: DevRunnerCommand,
  options: { captureReady?: boolean } = {},
): { child: ChildProcessWithoutNullStreams; ready: Promise<ReadyPayload> } {
  console.log(`Starting ${processPlan.id}: ${formatCommand(processPlan)}`);
  const child = spawn(processPlan.command, processPlan.args, {
    cwd: processPlan.cwd,
    env: childEnv(processPlan.env),
    detached: process.platform !== "win32",
  });
  const ready = options.captureReady ? waitForReady(child, processPlan.id) : Promise.resolve({});

  child.stdout.on("data", (chunk: Buffer) => {
    process.stdout.write(prefixLines(processPlan.id, chunk.toString("utf8")));
  });
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(prefixLines(processPlan.id, chunk.toString("utf8")));
  });
  child.on("error", (error) => {
    console.error(`${processPlan.id} failed to start: ${error.message}`);
  });

  return { child, ready };
}

function waitForReady(
  child: ChildProcessWithoutNullStreams,
  processId: string,
  timeoutMs = devServerReadyTimeoutMs(),
): Promise<ReadyPayload> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    let settled = false;
    const finish = (payload: ReadyPayload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      deadline.stop();
      child.stdout.off("data", onStdout);
      child.off("exit", onExit);
    };
    const deadline = createServerStartupDeadline(timeoutMs,
      () => fail(new Error(`${processId} did not print ${READY_PREFIX.trim()} in time`)),
    );
    const onStdout = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.startsWith(STORAGE_STARTUP_PROGRESS_PREFIX)) {
          try {
            const progress: unknown = JSON.parse(line.slice(STORAGE_STARTUP_PROGRESS_PREFIX.length));
            if (isStorageStartupProgress(progress)) deadline.progress(progress);
          } catch { /* Unrecognized output cannot extend startup. */ }
        }
        if (line.startsWith(READY_PREFIX)) {
          finish(JSON.parse(line.slice(READY_PREFIX.length)) as ReadyPayload);
          return;
        }
        newline = buffer.indexOf("\n");
      }
    };
    const onExit = (code: number | null) => {
      fail(new Error(`${processId} exited before ready with code ${code ?? "unknown"}`));
    };
    child.stdout.on("data", onStdout);
    child.once("exit", onExit);
  });
}

export function waitForExitOrSignal(processes: RunningProcess[]): Promise<ProcessExit> {
  return new Promise((resolve) => {
    let settled = false;
    const listeners = new Map<ChildProcessWithoutNullStreams, (code: number | null, signal: NodeJS.Signals | null) => void>();
    const finish = (exit: ProcessExit) => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", onInterrupt);
      process.off("SIGTERM", onTerminate);
      for (const item of processes) item.child.off("exit", listeners.get(item.child)!);
      resolve(exit);
    };
    const onInterrupt = () => finish({ id: "supervisor", code: 130, signal: "SIGINT" });
    const onTerminate = () => finish({ id: "supervisor", code: 143, signal: "SIGTERM" });
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
    for (const item of processes) {
      const listener = (code: number | null, signal: NodeJS.Signals | null) => finish({ id: item.id, code, signal });
      listeners.set(item.child, listener);
      item.child.once("exit", listener);
    }
    for (const item of processes) {
      if (item.child.exitCode !== null || item.child.signalCode !== null) {
        finish({ id: item.id, code: item.child.exitCode, signal: item.child.signalCode });
        break;
      }
    }
  });
}

async function stopRunningProcesses(processes: RunningProcess[]): Promise<void> {
  await Promise.all([...processes].reverse().map(({ child }) => stopProcessTree(child)));
}

async function stopProcessTree(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  signalProcessTree(child, "SIGTERM");
  if (await waitForChildExit(child, 5_000)) return;
  signalProcessTree(child, "SIGKILL");
  if (!(await waitForChildExit(child, 2_000))) {
    throw new Error(`Dev child process tree ${child.pid ?? "unknown"} did not exit`);
  }
}

function signalProcessTree(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", ...(signal === "SIGKILL" ? ["/f"] : [])], {
      stdio: "ignore",
      windowsHide: true,
    }).unref();
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

function waitForChildExit(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once("exit", onExit);
  });
}

async function readToken(file: string): Promise<string | null> {
  if (process.env.OPENPOND_APP_TOKEN?.trim()) return process.env.OPENPOND_APP_TOKEN.trim();
  try {
    const token = (await fs.readFile(file, "utf8")).trim();
    return token || null;
  } catch {
    return null;
  }
}

function tokenFilePath(appHome: string): string {
  return path.join(appHome, "secrets", "server-token");
}

function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...extra,
  };
}

function command(
  id: string,
  commandValue: string,
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
): DevRunnerCommand {
  return {
    id,
    command: commandValue,
    args,
    cwd,
    env,
  };
}

function formatCommand(commandValue: DevRunnerCommand): string {
  return [commandValue.command, ...commandValue.args].join(" ");
}

function prefixLines(prefix: string, value: string): string {
  return value
    .split(/(?<=\n)/)
    .map((line) => (line ? `[${prefix}] ${line}` : line))
    .join("");
}

function defaultServerPort(env: NodeJS.ProcessEnv): number {
  return env.OPENPOND_APP_CHANNEL === "nightly" ? 17875 : 17874;
}

export function devAppHomePath(
  env: NodeJS.ProcessEnv = process.env,
  homeDir = os.homedir(),
): string {
  const explicit = env.OPENPOND_HOME?.trim();
  if (explicit) return explicit;
  const dirname = env.OPENPOND_APP_CHANNEL === "nightly"
    ? "openpond-app-nightly-dev"
    : "openpond-app-dev";
  return path.join(homeDir, ".openpond", dirname);
}

function pnpmBinary(env: NodeJS.ProcessEnv): string {
  return env.PNPM_BINARY || (process.platform === "win32" ? "pnpm.cmd" : "pnpm");
}

function devServerCommand(
  root: string,
  serverPort: number,
  serverEnv: Record<string, string>,
  watch?: boolean,
  desktop = false,
): DevRunnerCommand {
  const args = ["--port", String(serverPort)];
  // Watch needs the individual source modules for file change detection.
  if (watch) return command("server", tsxBinary(root), ["watch", "apps/server/src/index.ts", ...args], root, serverEnv);
  // Match the packaged server's pointer-compressed V8 heap in desktop dev.
  // Resolve the executable directly so the supervisor owns the server PID.
  const runtime = desktop ? createRequire(import.meta.url)("electron") as string : process.execPath;
  return command("server", runtime, ["--enable-source-maps", "apps/server/dist-dev/index.js", ...args], root,
    desktop ? { ...serverEnv, ELECTRON_RUN_AS_NODE: "1" } : serverEnv);
}

function tsxBinary(root: string): string {
  return path.join(root, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
}

function electronBinary(root: string): string {
  return path.join(root, "node_modules", ".bin", process.platform === "win32" ? "electron.cmd" : "electron");
}

function numberFromEnv(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePort(value: string, flag: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`${flag} must be a TCP port between 0 and 65535`);
  }
  return parsed;
}

function parseMode(value: string): DevRunnerMode {
  if (
    value === "desktop" ||
    value === "web" ||
    value === "server" ||
    value === "renderer" ||
    value === "stable-desktop"
  ) {
    return value;
  }
  throw new Error(`Unknown dev mode: ${value}`);
}

function valueAfterFlag(argv: string[], index: number, flag: string): string {
  const value = argv[index];
  if (!value) throw new Error(`${flag} requires a value`);
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = parseDevRunnerArgs(process.argv.slice(2));
  const plan = buildDevRunnerPlan(options, process.env);
  if (options.printPlan) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    void runDevPlan(plan).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
  }
}
