import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Logger } from "@openpond/logging";
import {
  createReadyLineParser,
  createServerStartupDeadline,
  isStorageStartupProgress,
  STORAGE_STARTUP_PROGRESS_PREFIX,
  type StorageStartupProgress,
} from "@openpond/runtime/ready-line-parser";
import type { DesktopServerHealth } from "./desktop-server-compatibility.js";

export async function health(url: string): Promise<DesktopServerHealth | null> {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return null;
    return (await response.json()) as DesktopServerHealth;
  } catch {
    return null;
  }
}

export async function urlAvailable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

export async function waitForUrl(url: string, timeoutMs = 20000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await urlAvailable(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Renderer did not become available at ${url}`);
}

export async function waitForServerHealth(url: string, timeoutMs = 15_000): Promise<DesktopServerHealth | null> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const current = await health(url);
    if (current?.ok) return current;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return null;
}

/** Share one backend launch between initial load, connection requests and retries. */
export function singleFlightDesktopStartup<T>(start: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    if (!pending) {
      pending = Promise.resolve()
        .then(start)
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  };
}

export async function waitForDesktopServerReady(
  child: ChildProcessWithoutNullStreams,
  fallbackUrl: string,
  options: {
    timeoutMs: number;
    logger: Logger;
    onProgress: (progress: StorageStartupProgress) => void;
    onSettled: () => void;
  },
): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      deadline.stop();
      options.onSettled();
      child.stdout.off("data", onStdout);
      child.stderr.off("data", onStderr);
      child.off("exit", onExit);
      child.off("error", onError);
    };
    const finish = (url: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      options.logger.info("server ready", { url });
      resolve(url);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const parser = createReadyLineParser<{ url?: string }>(
      "OPENPOND_APP_SERVER_READY ",
      (payload) => {
        finish(payload.url || fallbackUrl);
      },
    );
    const deadline = createServerStartupDeadline(options.timeoutMs, () =>
      fail(new Error("OpenPond App server did not start in time")),
    );
    const progressParser = createReadyLineParser<unknown>(
      STORAGE_STARTUP_PROGRESS_PREFIX,
      (progress) => {
        if (!isStorageStartupProgress(progress)) return;
        deadline.progress(progress);
        options.onProgress(progress);
        options.logger.info("storage startup progress", progress);
      },
    );
    const onStdout = (chunk: Buffer) => {
      try {
        progressParser.push(chunk.toString("utf8"));
        parser.push(chunk.toString("utf8"));
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    };
    const onStderr = (chunk: Buffer) => {
      const output = chunk.toString("utf8");
      options.logger.warn("server stderr", { output });
      console.error(output);
    };
    const onExit = (code: number | null) => {
      parser.flush();
      fail(new Error(`OpenPond App server exited with code ${code ?? "unknown"}`));
    };
    const onError = (error: Error) => fail(error);
    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}
