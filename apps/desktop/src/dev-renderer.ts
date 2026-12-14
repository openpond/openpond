import type { ChildProcess } from "node:child_process";

// Require a transformed module, since Vite may serve HTML before the
// dependency optimizer is ready. The supervisor owns child exit handling
// when Electron makes this probe behind its splash.
export async function waitForDevRenderer(origin: string, child?: ChildProcess): Promise<void> {
  const url = new URL("/src/main.tsx", origin).href;
  const timeoutMs = 60_000;
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1, timeoutMs - (Date.now() - startedAt))) });
      await response.text();
      if (response.ok && response.headers.get("content-type")?.includes("javascript")) return;
    } catch {
      // Keep polling until the renderer is ready or the timeout expires.
    }
    if (child && (child.exitCode !== null || child.signalCode !== null)) throw new Error("Vite exited before the renderer was ready.");
    await new Promise((resolve) => setTimeout(resolve, Date.now() - startedAt < 1000 ? 50 : 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}
