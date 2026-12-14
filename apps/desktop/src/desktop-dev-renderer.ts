import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { DesktopBackendManager } from "./desktop-backend-manager.js";
import { desktopLogger, pnpmBinary, repoRoot } from "./desktop-environment.js";
import { waitForDevRenderer } from "./dev-renderer.js";
import { urlAvailable, waitForUrl } from "./desktop-server-startup.js";

let webProcess: ChildProcessWithoutNullStreams | null = null;

export function defaultRendererDevUrl(): string {
  return `http://127.0.0.1:${process.env.OPENPOND_WEB_PORT || "17876"}`;
}

function canStartLocalRenderer(url: string): boolean {
  try {
    const parsed = new URL(url);
    const defaultRendererUrl = new URL(defaultRendererDevUrl());
    return (
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.port === defaultRendererUrl.port
    );
  } catch {
    return false;
  }
}

export function rendererUrlForDesktop(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.toString();
}

export async function ensureRenderer(backendManager: DesktopBackendManager, supervisedLaunch: boolean): Promise<string> {
  const rendererUrl = process.env.OPENPOND_WEB_URL || defaultRendererDevUrl();
  // With a new server, the supervisor starts the splash in parallel with
  // Vite. For reused servers it already checked the renderer before launch.
  if (process.env.OPENPOND_DESKTOP_DEV_SUPERVISED === "1" && canStartLocalRenderer(rendererUrl)) {
    if (supervisedLaunch) await waitForDevRenderer(rendererUrl);
    return rendererUrlForDesktop(rendererUrl);
  }
  if (await urlAvailable(rendererUrl)) return rendererUrlForDesktop(rendererUrl);

  if (!canStartLocalRenderer(rendererUrl)) {
    throw new Error(`Renderer URL is not available: ${rendererUrl}`);
  }

  if (!webProcess) {
    desktopLogger().info("spawning renderer dev server", { rendererUrl });
    webProcess = spawn(pnpmBinary(), ["--dir", "apps/web", "run", "dev"], {
      cwd: repoRoot(),
      env: {
        ...process.env,
      },
      detached: process.platform !== "win32",
    });
    const ownedWebProcess = webProcess;
    backendManager.useOwnedRenderer(ownedWebProcess);
    ownedWebProcess.stdout.on("data", (chunk: Buffer) => {
      const output = chunk.toString("utf8");
      desktopLogger().debug("renderer stdout", { output });
      console.log(output);
    });
    ownedWebProcess.stderr.on("data", (chunk: Buffer) => {
      const output = chunk.toString("utf8");
      desktopLogger().warn("renderer stderr", { output });
      console.error(output);
    });
    ownedWebProcess.on("exit", (code, signal) => {
      desktopLogger().warn("renderer dev server exited", { code, signal });
      webProcess = null;
      backendManager.releaseRenderer(ownedWebProcess);
    });
  }

  await waitForUrl(rendererUrl);
  return rendererUrlForDesktop(rendererUrl);
}
