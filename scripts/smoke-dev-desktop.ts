import {
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  stopDesktopHarnessProcess,
  trackDesktopHarnessProcess,
  type ProcessHandle,
} from "./desktop-harness/launch";
import { isolatedOpenPondEnvironment } from "./isolated-openpond-environment";

type DevtoolsTarget = {
  type?: string;
  url?: string;
  title?: string;
  webSocketDebuggerUrl?: string;
};

type CdpResponse = {
  method?: string;
  params?: Record<string, unknown>;
  id?: number;
  result?: unknown;
  error?: { message?: string; data?: string };
};

type CdpEvaluation = {
  result?: {
    type?: string;
    value?: unknown;
    description?: string;
  };
  exceptionDetails?: {
    text?: string;
    exception?: { description?: string };
  };
};

type SmokeOptions = {
  jsonPath?: string;
  skipChat: boolean;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 60_000;
const BACKGROUND_SIDEBAR_COMMIT_TOLERANCE = 2;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();
  const appHome = await mkdtemp(
    path.join(os.tmpdir(), "openpond-dev-smoke-home-")
  );
  const userData = await mkdtemp(
    path.join(os.tmpdir(), "openpond-dev-smoke-user-data-")
  );
  const webPort = await freePort();
  const devtoolsPort = await freePort();
  const webUrl = `http://127.0.0.1:${webPort}`;
  let renderer: ProcessHandle | null = null;
  let desktop: ProcessHandle | null = null;
  let cdp: CdpClient | null = null;
  const renderEvidence: Record<string, unknown> = { phase: "startup" };

  try {
    runSetup("bundle-server", [pnpmBinary(), "run", "bundle:server"]);
    runSetup("build-desktop", [pnpmBinary(), "run", "build:desktop"]);

    renderer = startRenderer(webPort);
    await waitForUrl(webUrl, timeoutMs);

    const launchedAt = Date.now();
    desktop = launchDevElectron({
      appHome,
      devtoolsPort,
      userData,
      webUrl,
      webPort,
    });

    const target = await waitForDevtoolsTarget(
      devtoolsPort,
      timeoutMs,
      (candidate) => isMainRendererTarget(candidate, webUrl)
    );
    const devtoolsTargetMs = Date.now() - launchedAt;
    cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    await cdp.send("Network.enable");
    // Headless X11 runners have no window manager to activate the test window.
    // Keep keyboard focus and animation-frame delivery deterministic there.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await waitForRendererBridge(cdp, timeoutMs);
    const rendererBridgeMs = Date.now() - launchedAt;
    const rendererState = await waitForRendererReady(cdp, timeoutMs);
    const connection = await evaluateValue<{
      serverUrl: string;
      token: string;
      platform: string;
      hasBrowserBridge: boolean;
    }>(
      cdp,
      `window.openpond.getConnection().then((connection) => ({
        serverUrl: connection.serverUrl,
        token: connection.token,
        platform: connection.platform,
        hasBrowserBridge: typeof window.openpond.browser?.open === "function"
      }))`
    );
    if (!connection.token)
      throw new Error(
        "Dev Electron renderer connection did not include a capability token."
      );

    const healthStartedAt = Date.now();
    const health = await fetchJson<{ ok?: boolean; server?: string }>(
      `${connection.serverUrl}/health`
    );
    const serverHealthMs = Date.now() - healthStartedAt;
    if (health.ok !== true || health.server !== "openpond-app-server") {
      throw new Error(
        `Dev Electron server health failed: ${JSON.stringify(health)}`
      );
    }

    const [profile, bootstrap, browserStatus] = await Promise.all([
      fetchJsonAuth<{
        mode?: string;
        repoPath?: string | null;
        activeProfile?: string | null;
        git?: { dirty?: boolean; head?: string | null } | null;
        actionCatalog?: Array<{ name?: string | null; id?: string | null }>;
        agents?: Array<{
          id?: string | null;
          enabled?: boolean;
          path?: string | null;
        }>;
      }>(`${connection.serverUrl}/v1/profile`, connection.token),
      fetchJsonAuth<{
        account?: {
          state?: string;
          profile?: { handle?: string | null } | null;
          activeProfile?: { handle?: string | null } | null;
          activeAccount?: { handle?: string | null } | null;
        };
      }>(
        `${connection.serverUrl}/v1/bootstrap?refreshCodex=1`,
        connection.token
      ),
      fetchJsonAuth<{
        connected?: boolean;
        pendingCount?: number;
        inFlightCount?: number;
        instanceId?: string | null;
      }>(
        `${connection.serverUrl}/v1/desktop/browser-control/status`,
        connection.token
      ),
    ]);
    if (browserStatus.connected !== true) {
      throw new Error(
        `Dev Electron browser-control worker was not connected: ${JSON.stringify(
          browserStatus
        )}`
      );
    }

    renderEvidence.phase = "navigation";
    const navigation = await verifyDesktopNavigation(cdp);
    const renderCommits = await runComposerCommitProof(cdp, renderEvidence);
    renderEvidence.phase = "resource drafts";
    const resourceDrafts = await verifyResourceDrafts(cdp, connection);

    const chat = options.skipChat
      ? null
      : bootstrap.account?.state === "signed_in"
      ? await runDesktopChatSmoke({
          serverUrl: connection.serverUrl,
          token: connection.token,
          timeoutMs,
        })
      : {
          skipped: true,
          reason: "OpenPond account is signed out.",
        };

    await triggerWindowClose(cdp);
    const exitedAfterClose = desktop
      ? await waitForExit(desktop.child, 10_000)
      : false;

    const report = {
      ok: true,
      mode: "dev",
      platform: process.platform,
      renderer: {
        href: rendererState.href,
        title: rendererState.title,
        readyState: rendererState.readyState,
        connectedScreenGone: !rendererState.connecting,
        hasSidebar: rendererState.hasSidebar,
        hasContentShell: rendererState.hasContentShell,
        hasComposer: rendererState.hasComposer,
      },
      bridge: {
        platform: connection.platform,
        hasBrowserBridge: connection.hasBrowserBridge,
        browserControlConnected: browserStatus.connected === true,
      },
      server: {
        url: redactLoopbackUrl(connection.serverUrl),
        health: health.server,
      },
      account: {
        handle:
          bootstrap.account?.profile?.handle ??
          bootstrap.account?.activeProfile?.handle ??
          bootstrap.account?.activeAccount?.handle ??
          null,
      },
      profile: {
        mode: profile.mode ?? null,
        repoPath: profile.repoPath ?? null,
        activeProfile: profile.activeProfile ?? null,
        gitDirty: profile.git?.dirty ?? null,
        gitHead: profile.git?.head?.slice(0, 12) ?? null,
        actions: Array.isArray(profile.actionCatalog)
          ? profile.actionCatalog
              .map((action) => action.name ?? action.id)
              .filter(Boolean)
              .slice(0, 10)
          : [],
        agents: Array.isArray(profile.agents)
          ? profile.agents
              .map((agent) => ({
                id: agent.id ?? null,
                enabled: agent.enabled ?? null,
                path: agent.path ?? null,
              }))
              .slice(0, 10)
          : [],
      },
      chat,
      navigation,
      renderCommits,
      resourceDrafts,
      renderEvidence,
      timings: {
        totalSmokeMs: Date.now() - startedAt,
        devtoolsTargetMs,
        rendererBridgeMs,
        serverHealthMs,
      },
      shutdown: {
        exitedAfterClose,
        exitCode: desktop?.child.exitCode ?? null,
        signalCode: desktop?.child.signalCode ?? null,
      },
    };
    await writeSmokeReport(report, options.jsonPath);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    // Preserve diagnostics before cleanup; never retain credentials or API payloads.
    if (cdp) {
      renderEvidence.atFailure = await readRenderEvidence(cdp).catch(() => null);
      renderEvidence.network = cdp.networkSnapshot();
    }
    await writeSmokeReport({
      ok: false, mode: "dev", platform: process.platform, renderEvidence,
    }, options.jsonPath).catch(() => console.error("Could not save failed renderer smoke report."));
    throw error;
  } finally {
    cdp?.close();
    await stopDesktopHarnessProcess(desktop);
    await stopDesktopHarnessProcess(renderer);
    await Promise.all([
      rm(appHome, { recursive: true, force: true }),
      rm(userData, { recursive: true, force: true }),
    ]);
  }
}

async function verifyDesktopNavigation(cdp: CdpClient): Promise<{
  gettingStartedDismissed: boolean;
  keyboardNavigationPassed: boolean;
  composerAvailable: boolean;
}> {
  // Finish first-run setup before measuring unrelated keyboard/render behavior.
  // The explicit entry point also works when an editable has deferred auto-open.
  await evaluateValue(cdp, `window.dispatchEvent(new Event("openpond:open-get-started"))`);
  await waitFor(
    () => evaluateValue<boolean>(cdp, `Boolean(document.querySelector('[aria-label="Close get started"]'))`),
    DEFAULT_TIMEOUT_MS,
    "First-run setup did not open."
  );
  await evaluateValue(cdp, `document.querySelector('[aria-label="Close get started"]').click()`);
  await waitFor(
    () => evaluateValue<boolean>(cdp, `!document.querySelector('[role="dialog"][aria-label="Get started with OpenPond"]')`),
    DEFAULT_TIMEOUT_MS,
    "First-run setup did not dismiss."
  );
  // Exercise destination changes with real keyboard input. The rail replaced
  // the old product menu; successful navigation must still reveal usable views.
  await selectDesktopDestination(cdp, "Apps", { inMore: true });
  await waitFor(
    () => evaluateValue<boolean>(cdp,
      `Boolean(document.querySelector("[role='tablist'][aria-label='Apps pages']"))`),
    DEFAULT_TIMEOUT_MS,
    "Apps did not render after keyboard navigation."
  );
  await selectDesktopDestination(cdp, "Models");
  await waitFor(
    () => evaluateValue<boolean>(cdp,
      `location.pathname === "/models" && [...document.querySelectorAll("h1, h2")].some(heading => heading.textContent?.trim() === "Models")`),
    DEFAULT_TIMEOUT_MS,
    "The Models collection did not render after keyboard navigation."
  );
  await selectDesktopDestination(cdp, "Chat", { inMore: true });
  await waitFor(
    () => evaluateValue<boolean>(cdp,
      `Boolean(document.querySelector(".composer-inline-input[role='textbox']"))`),
    DEFAULT_TIMEOUT_MS,
    "Chat did not render the thread composer after keyboard navigation."
  );
  return { gettingStartedDismissed: true, keyboardNavigationPassed: true, composerAvailable: true };
}

const desktopNav = 'nav[aria-label="Desktop destinations"]';
const desktopMore = `${desktopNav} [aria-label="More destinations"]`;

async function verifyResourceDrafts(cdp: CdpClient, connection: { serverUrl: string; token: string }) {
  const drafts: Array<{ kind: string; sessionId: string }> = [];
  for (const [kind, label] of [["model", "Model"], ["benchmark", "Benchmark"]]) {
    await pressDesktopDestination(cdp, ".sidebar-desktop-new .desktop-new-trigger");
    await waitFor(
      () => evaluateValue<boolean>(cdp, `(() => {
        const option = [...document.querySelectorAll('.desktop-new-popover:popover-open button')]
          .find(button => button.textContent?.trim() === ${JSON.stringify(label)});
        if (!option) return false;
        option.click();
        return true;
      })()`),
      5_000,
      `New did not expose ${label}.`
    );
    const previous = drafts.at(-1)?.sessionId ?? null;
    const sessionId = await waitFor(
      () => evaluateValue<string | null>(cdp, `(() => {
        const pane = document.querySelector('main[data-thread-session]');
        const id = pane?.getAttribute('data-thread-session');
        return id?.startsWith('resource-draft-') && id !== ${JSON.stringify(previous)} &&
          location.pathname === '/chat/' + id && pane.querySelector('[aria-label="Resource prompt"]')
          ? id : null;
      })()`),
      DEFAULT_TIMEOUT_MS,
      `New ${label} did not open an editable prompt in its own chat.`
    );
    drafts.push({ kind, sessionId });
  }

  const snapshot = await fetchJsonAuth<{ sessions: Array<{
    id: string; cwd: string | null; metadata?: { resourceDraft?: { kind?: string } };
  }> }>(`${connection.serverUrl}/v1/bootstrap?ensureProfile=0`, connection.token);
  const folders = new Set<string>();
  for (const { kind, sessionId } of drafts) {
    const session = snapshot.sessions.find(({ id }) => id === sessionId);
    if (session?.metadata?.resourceDraft?.kind !== kind || !session.cwd || folders.has(session.cwd))
      throw new Error(`New ${kind} did not persist its own typed draft and working folder.`);
    folders.add(session.cwd);
    const url = new URL("/v1/events/page", connection.serverUrl);
    url.searchParams.set("sessionId", sessionId);
    const history = await fetchJsonAuth<{ events: Array<{ event?: { name: string }; name?: string }> }>(url.href, connection.token);
    if (history.events.some((entry) => (entry.event ?? entry).name === "turn.started"))
      throw new Error(`New ${kind} started a turn before Send.`);
  }
  return { model: true, benchmark: true, separateFolders: true, turnsStarted: 0 };
}

async function selectDesktopDestination(cdp: CdpClient, label: string, { inMore = false } = {}): Promise<void> {
  if (inMore) {
    await pressDesktopDestination(cdp, `${desktopNav} button[aria-label="More"]`);
    await waitFor(
      () => evaluateValue<boolean>(cdp, `Boolean(document.querySelector(${JSON.stringify(`${desktopMore}:popover-open`)}))`),
      5_000,
      "The More destinations menu did not open."
    );
  }
  const selector = `${inMore ? desktopMore : desktopNav} button[aria-label="${label}"]`;
  await pressDesktopDestination(cdp, selector);
  await waitFor(
    () => evaluateValue<boolean>(cdp, `document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-current") === "page"`),
    5_000,
    `${label} did not become the active destination.`
  );
}

async function pressDesktopDestination(cdp: CdpClient, selector: string): Promise<void> {
  await waitFor(
    () => evaluateValue<boolean>(cdp, `(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!(button instanceof HTMLButtonElement)) return false;
      button.focus();
      return document.activeElement === button;
    })()`),
    5_000,
    `Could not focus the destination matching ${selector}.`
  );
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13,
    text: "\r", unmodifiedText: "\r",
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13,
  });
}

async function readRenderEvidence(cdp: CdpClient) {
  return evaluateValue<{
    now: number;
    metrics: Record<string, { commits?: number }>;
    trace: Array<{ id: string; phase: string; startTime: number; commitTime: number }>;
  }>(cdp, `(() => {
    const api = window.__OPENPOND_RENDER_COMMITS__;
    if (!api) throw new Error("Renderer commit instrumentation is missing.");
    return { now: performance.now(), metrics: api.get(), trace: api.getTrace() };
  })()`);
}

async function flushRendererFrames(cdp: CdpClient): Promise<void> {
  await evaluateValue(cdp, `new Promise(resolve => requestAnimationFrame(() =>
    requestAnimationFrame(() => resolve(true))))`);
}

async function settleRenderer(cdp: CdpClient): Promise<void> {
  // Observe actual loading/commits instead of assuming a fixed startup delay.
  // EventSource/WebSocket streams do not block this finite-request boundary.
  let stableSince = Date.now();
  let previous = "";
  await waitFor(async () => {
    const renderer = await readRenderEvidence(cdp);
    const network = cdp.networkSnapshot();
    const current = JSON.stringify([renderer.metrics.sidebar?.commits ?? 0, network.activity]);
    if (network.pendingFetchXhr > 0 || current !== previous) stableSince = Date.now();
    previous = current;
    return network.pendingFetchXhr === 0 && Date.now() - stableSince >= 500;
  }, 10_000, "Renderer navigation/loading did not settle before commit measurement.");
  await flushRendererFrames(cdp);
}

async function runComposerCommitProof(cdp: CdpClient, evidence: Record<string, unknown>): Promise<{
  composerCommits: number;
  sidebarBaselineCommits: number;
  sidebarCommitBudget: number;
  sidebarCommits: number;
  typedCharacters: number;
}> {
  const proofText = "renderer commit boundary proof";
  const composerFocused = await evaluateValue<boolean>(
    cdp,
    `(() => {
      const input = document.querySelector(".composer-inline-input[role='textbox'], [role='textbox'][contenteditable], textarea");
      if (!(input instanceof HTMLElement)) return false;
      input.focus();
      return true;
    })()`
  );
  if (!composerFocused)
    throw new Error(
      "Composer input could not be focused for the commit-budget proof."
    );
  evidence.phase = "settle";
  await settleRenderer(cdp);
  evidence.settled = await readRenderEvidence(cdp);
  evidence.phase = "baseline";
  await evaluateValue<boolean>(
    cdp,
    "(window.__OPENPOND_RENDER_COMMITS__?.reset(), true)"
  );
  const baselineStart = await readRenderEvidence(cdp);
  for (const _character of proofText) {
    await evaluateValue<number>(cdp, "performance.now()");
    await cdp.send("Runtime.evaluate", { expression: "true" });
    await flushRendererFrames(cdp);
    await evaluateValue<number>(cdp, "performance.now()");
  }
  await flushRendererFrames(cdp);
  const baselineEnd = await readRenderEvidence(cdp);
  evidence.baseline = { ...baselineEnd, elapsedMs: baselineEnd.now - baselineStart.now };
  const baselineMetrics = baselineEnd.metrics;
  const sidebarBaselineCommits = baselineMetrics.sidebar?.commits ?? 0;
  const sidebarCommitBudget = Math.max(
    BACKGROUND_SIDEBAR_COMMIT_TOLERANCE,
    sidebarBaselineCommits
  );
  await evaluateValue<boolean>(
    cdp,
    "(window.__OPENPOND_RENDER_COMMITS__?.reset(), true)"
  );
  evidence.phase = "typing";
  const typingStart = await readRenderEvidence(cdp);
  const inputs: Array<{ index: number; before: number; after: number }> = [];
  evidence.inputs = inputs;
  for (const character of proofText) {
    const before = await evaluateValue<number>(cdp, "performance.now()");
    await cdp.send("Input.insertText", { text: character });
    await flushRendererFrames(cdp);
    const after = await evaluateValue<number>(cdp, "performance.now()");
    inputs.push({ index: inputs.length, before, after });
  }
  await flushRendererFrames(cdp);
  await waitFor(
    async () =>
      evaluateValue<boolean>(
        cdp,
        `(() => {
      const input = document.querySelector(".composer-inline-input[role='textbox'], [role='textbox'][contenteditable], textarea");
      const value = input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement
        ? input.value
        : input?.textContent ?? "";
      return value.includes(${JSON.stringify(proofText)});
    })()`
      ),
    5_000,
    "Composer did not accept commit-budget proof input."
  );
  const typingEnd = await readRenderEvidence(cdp);
  evidence.typing = { ...typingEnd, elapsedMs: typingEnd.now - typingStart.now };
  const metrics = typingEnd.metrics;
  const composerCommits = metrics.composer?.commits ?? 0;
  const sidebarCommits = metrics.sidebar?.commits ?? 0;
  if (composerCommits < 1 || composerCommits > proofText.length + 2) {
    throw new Error(
      `Composer commit budget failed: ${composerCommits} commits for ${proofText.length} characters.`
    );
  }
  if (sidebarCommits > sidebarCommitBudget) {
    throw new Error(
      `Composer typing added sidebar commits: ${JSON.stringify({
        baseline: baselineMetrics.sidebar ?? null,
        typing: metrics.sidebar ?? null,
      })}.`
    );
  }
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "a",
    code: "KeyA",
    modifiers: 2,
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "a",
    code: "KeyA",
    modifiers: 2,
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Backspace",
    code: "Backspace",
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Backspace",
    code: "Backspace",
  });
  return {
    composerCommits,
    sidebarBaselineCommits,
    sidebarCommitBudget,
    sidebarCommits,
    typedCharacters: proofText.length,
  };
}

function parseArgs(args: string[]): SmokeOptions {
  const options: SmokeOptions = { skipChat: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--help" || arg === "-h") {
      console.log(
        "usage: pnpm run smoke:desktop:dev [--timeout-ms <ms>] [--json <path>] [--skip-chat]"
      );
      process.exit(0);
    }
    if (arg === "--json") {
      options.jsonPath = args[++index];
      continue;
    }
    if (arg.startsWith("--json=")) {
      options.jsonPath = arg.slice("--json=".length);
      continue;
    }
    if (arg === "--timeout-ms") {
      options.timeoutMs = Number(args[++index]);
      continue;
    }
    if (arg.startsWith("--timeout-ms=")) {
      options.timeoutMs = Number(arg.slice("--timeout-ms=".length));
      continue;
    }
    if (arg === "--skip-chat") {
      options.skipChat = true;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (
    options.timeoutMs !== undefined &&
    (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
  ) {
    throw new Error("--timeout-ms must be a positive number.");
  }
  return options;
}

function runSetup(label: string, command: [string, ...string[]]): void {
  console.log(`Running ${label}: ${command.join(" ")}`);
  const result = spawnSync(command[0], command.slice(1), {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit",
  });
  if (result.status !== 0)
    throw new Error(`${label} failed with code ${result.status ?? "unknown"}`);
}

function startRenderer(webPort: number): ProcessHandle {
  const child = spawn(pnpmBinary(), ["--dir", "apps/web", "run", "dev"], {
    cwd: ROOT,
    env: {
      ...process.env,
      OPENPOND_WEB_PORT: String(webPort),
    },
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return trackDesktopHarnessProcess("renderer", child);
}

function launchDevElectron(input: {
  appHome: string;
  devtoolsPort: number;
  userData: string;
  webUrl: string;
  webPort: number;
}): ProcessHandle {
  const appArgs = [
    ".",
    `--remote-debugging-port=${input.devtoolsPort}`,
    `--user-data-dir=${input.userData}`,
    "--disable-gpu",
    "--no-sandbox",
  ];
  const electron = path.join(
    ROOT,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "electron.cmd" : "electron"
  );
  const wrapped = wrapForDisplay(electron, appArgs);
  const child = spawn(wrapped.command, wrapped.args, {
    cwd: path.join(ROOT, "apps", "desktop"),
    env: {
      ...process.env,
      ELECTRON_ENABLE_LOGGING: "1",
      ...isolatedOpenPondEnvironment(input.appHome),
      OPENPOND_SERVER_PORT: "0",
      OPENPOND_WEB_PORT: String(input.webPort),
      OPENPOND_WEB_URL: input.webUrl,
    },
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return trackDesktopHarnessProcess("desktop", child);
}

function wrapForDisplay(
  command: string,
  args: string[]
): { command: string; args: string[] } {
  if (process.platform !== "linux" || process.env.DISPLAY)
    return { command, args };
  if (commandExists("xvfb-run"))
    return { command: "xvfb-run", args: ["-a", command, ...args] };
  throw new Error(
    "No DISPLAY is available. Install xvfb and rerun through xvfb-run for Linux dev desktop smoke."
  );
}

function commandExists(command: string): boolean {
  const pathValue = process.env.PATH ?? "";
  const extensions =
    process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  return pathValue
    .split(path.delimiter)
    .some((dir) =>
      extensions.some((extension) =>
        existsSync(path.join(dir, `${command}${extension}`))
      )
    );
}

async function waitForUrl(url: string, timeoutMs: number): Promise<void> {
  await waitFor(
    async () => {
      try {
        const response = await fetch(url);
        return response.ok;
      } catch {
        return false;
      }
    },
    timeoutMs,
    `Timed out waiting for ${url}`
  );
}

async function waitForDevtoolsTarget(
  port: number,
  timeoutMs: number,
  predicate: (candidate: Required<DevtoolsTarget>) => boolean
): Promise<Required<DevtoolsTarget>> {
  return waitFor(
    async () => {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`)
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null);
      if (!Array.isArray(targets)) return null;
      return (
        targets.find((target) => isUsableTarget(target) && predicate(target)) ??
        null
      );
    },
    timeoutMs,
    "Timed out waiting for dev Electron renderer DevTools target."
  );
}

function isUsableTarget(
  target: DevtoolsTarget
): target is Required<DevtoolsTarget> {
  return (
    target.type === "page" &&
    typeof target.webSocketDebuggerUrl === "string" &&
    typeof target.url === "string" &&
    target.url !== "about:blank" &&
    !target.url.startsWith("devtools://")
  );
}

function isMainRendererTarget(
  target: Required<DevtoolsTarget>,
  webUrl: string
): boolean {
  return (
    target.url === webUrl ||
    target.url.startsWith(`${webUrl}/`) ||
    target.url.startsWith(`${webUrl}?`)
  );
}

async function waitForRendererBridge(
  cdp: CdpClient,
  timeoutMs: number
): Promise<void> {
  await waitFor(
    async () =>
      evaluateValue<boolean>(
        cdp,
        `document.readyState !== "loading" &&
        typeof window.openpond === "object" &&
        typeof window.openpond.getConnection === "function" &&
        typeof window.openpond.browser?.open === "function"`
      ),
    timeoutMs,
    "Timed out waiting for dev Electron preload bridge."
  );
}

async function waitForRendererReady(
  cdp: CdpClient,
  timeoutMs: number
): Promise<{
  href: string;
  title: string;
  readyState: string;
  connecting: boolean;
  hasSidebar: boolean;
  hasContentShell: boolean;
  hasComposer: boolean;
}> {
  return waitFor(
    async () => {
      const state = await evaluateValue<{
        href: string;
        title: string;
        readyState: string;
        connecting: boolean;
        hasSidebar: boolean;
        hasContentShell: boolean;
        hasComposer: boolean;
        errorText: string | null;
      }>(
        cdp,
        `(() => {
        const text = document.body?.innerText || "";
        const errorText = document.querySelector(".error-boundary, [role='alert']")?.textContent || null;
        return {
          href: window.location.href,
          title: document.title,
          readyState: document.readyState,
          connecting: text.includes("Connecting to OpenPond"),
          hasSidebar: Boolean(document.querySelector(".sidebar")),
          hasContentShell: Boolean(document.querySelector(".content-shell")),
          hasComposer: Boolean(document.querySelector(".composer-inline-input[role='textbox'], [role='textbox'][contenteditable], textarea")),
          errorText
        };
      })()`
      );
      if (state.errorText)
        throw new Error(
          `Renderer error screen visible: ${state.errorText.slice(0, 500)}`
        );
      if (
        state.readyState === "complete" &&
        !state.connecting &&
        (state.hasSidebar || state.hasContentShell || state.hasComposer)
      ) {
        return state;
      }
      return null;
    },
    timeoutMs,
    "Timed out waiting for dev Electron app shell to render."
  );
}

async function runDesktopChatSmoke(input: {
  serverUrl: string;
  token: string;
  timeoutMs: number;
}): Promise<{
  sessionId: string;
  turnId: string;
  status: string;
  eventCount: number;
  assistantDeltaSeen: boolean;
}> {
  const session = await fetchJsonAuth<{ id: string }>(
    `${input.serverUrl}/v1/sessions`,
    input.token,
    {
      method: "POST",
      body: {
        provider: "openpond",
        modelRef: { providerId: "openpond", modelId: "openpond-chat" },
        title: `dev-desktop-opchat-smoke-${Date.now()}`,
        hiddenFromDefaultSidebar: true,
        cwd: ROOT,
        metadata: { smoke: "dev-desktop-opchat" },
      },
    }
  );
  const turn = await fetchJsonAuth<{ id: string }>(
    `${input.serverUrl}/v1/sessions/${encodeURIComponent(session.id)}/turns`,
    input.token,
    {
      method: "POST",
      body: {
        prompt: "Reply exactly: dev desktop smoke ok",
        model: "openpond-chat",
        modelRef: { providerId: "openpond", modelId: "openpond-chat" },
        approvalPolicy: "never",
        sandbox: "read-only",
        metadata: { smoke: "dev-desktop-opchat" },
      },
    }
  );

  return waitFor(
    async () => {
      const bootstrap = await fetchJsonAuth<{
        events?: Array<Record<string, unknown>>;
      }>(`${input.serverUrl}/v1/bootstrap`, input.token);
      const events = Array.isArray(bootstrap.events)
        ? bootstrap.events.filter((event) => event.sessionId === session.id)
        : [];
      const terminal = events.find(
        (event) =>
          event.turnId === turn.id &&
          (event.name === "turn.completed" ||
            event.name === "turn.failed" ||
            event.name === "turn.interrupted")
      );
      if (!terminal) return null;
      if (terminal.name !== "turn.completed") {
        throw new Error(
          `Dev desktop OpChat turn did not complete: ${JSON.stringify(
            terminal
          )}`
        );
      }
      return {
        sessionId: session.id,
        turnId: turn.id,
        status: String(terminal.name),
        eventCount: events.length,
        assistantDeltaSeen: events.some(
          (event) =>
            event.turnId === turn.id && event.name === "assistant.delta"
        ),
      };
    },
    input.timeoutMs,
    `Timed out waiting for dev desktop OpChat turn ${turn.id}.`
  );
}

async function triggerWindowClose(cdp: CdpClient): Promise<void> {
  try {
    await evaluateValue<boolean>(cdp, "window.openpond.closeWindow()");
  } catch (error) {
    if (error instanceof Error && /CDP socket closed/i.test(error.message))
      return;
    throw error;
  }
}

async function waitFor<T>(
  probe: () => Promise<T | null | false>,
  timeoutMs: number,
  message: string
): Promise<T> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(
    lastError ? `${message} Last error: ${String(lastError)}` : message
  );
}

async function evaluateValue<T>(
  cdp: CdpClient,
  expression: string
): Promise<T> {
  const result = await cdp.send<CdpEvaluation>("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        "Renderer evaluation failed."
    );
  }
  return result.result?.value as T;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`${redactUrl(url)} returned HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function fetchJsonAuth<T>(
  url: string,
  token: string,
  init: { method?: "GET" | "POST"; body?: Record<string, unknown> } = {}
): Promise<T> {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `${redactUrl(url)} returned HTTP ${response.status}${
        body ? `: ${body.slice(0, 500)}` : ""
      }`
    );
  }
  return (await response.json()) as T;
}

async function writeSmokeReport(
  report: Record<string, unknown>,
  jsonPath?: string
): Promise<void> {
  if (!jsonPath) return;
  const outputPath = path.resolve(jsonPath);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!address || typeof address === "string")
    throw new Error("Could not reserve a local port.");
  return address.port;
}

async function waitForExit(
  child: ChildProcessWithoutNullStreams,
  timeoutMs: number
): Promise<boolean> {
  if (child.exitCode !== null) return true;
  return await new Promise<boolean>((resolve) => {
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

function redactLoopbackUrl(value: string): string {
  const url = new URL(value);
  return `${url.protocol}//${url.hostname}:${url.port || "(default)"}`;
}

function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return value;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pnpmBinary(): string {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

class CdpClient {
  private readonly finiteRequests = new Set<string>();
  private networkActivity = 0;

  networkSnapshot() {
    return { pendingFetchXhr: this.finiteRequests.size, activity: this.networkActivity };
  }

  private observeNetwork(message: CdpResponse) {
    const params = message.params;
    if (!params || typeof params.requestId !== "string") return;
    const requestId = params.requestId;
    if (message.method === "Network.requestWillBeSent") {
      if (params.type === "Fetch" || params.type === "XHR") {
        this.finiteRequests.add(requestId);
        this.networkActivity++;
      }
    } else if (message.method === "Network.responseReceived") {
      const response = params.response as { mimeType?: string } | undefined;
      if (response?.mimeType?.split(";")[0]?.trim() === "text/event-stream") {
        if (this.finiteRequests.delete(requestId)) this.networkActivity++;
      }
    } else if (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed") {
      if (this.finiteRequests.delete(requestId)) this.networkActivity++;
    }
  }
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
    }
  >();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const data =
        typeof event.data === "string" ? event.data : event.data.toString();
      const message = JSON.parse(data) as CdpResponse;
      if (!message.id) { this.observeNetwork(message); return; }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error)
        pending.reject(
          new Error(message.error.message ?? "CDP command failed.")
        );
      else pending.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const pending of this.pending.values())
        pending.reject(new Error("CDP socket closed."));
      this.pending.clear();
    });
  }

  static async connect(url: string): Promise<CdpClient> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("CDP socket failed to open.")),
        { once: true }
      );
    });
    return new CdpClient(socket);
  }

  async send<T>(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    const id = this.nextId++;
    const result = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
    });
    this.socket.send(JSON.stringify({ id, method, params }));
    return result;
  }

  close(): void {
    this.socket.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
