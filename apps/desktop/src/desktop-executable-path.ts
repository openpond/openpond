import { pipeline } from "node:stream/promises";
import type { Writable } from "node:stream";
import type { Logger } from "@openpond/logging";
import { resolveLocalExecutablePath } from "@openpond/runtime/executable-search-path";

export const resolveDesktopExecutablePath = resolveLocalExecutablePath;

let executablePathReady: Promise<string> | null = null;

export async function initializeDesktopExecutablePath(logger: Logger): Promise<string | undefined> {
  if (process.platform !== "darwin" && process.platform !== "linux") return;
  return (executablePathReady ??= resolveDesktopExecutablePath().then(searchPath => {
    process.env.PATH = searchPath;
    logger.info("desktop executable search path");
    return searchPath;
  }));
}

// Only the resolved search path crosses the private pipe, never shell output.
export function sendDesktopExecutablePath(stdin: Writable, logger: Logger): Promise<void> {
  return pipeline(async function* () {
    const searchPath = await initializeDesktopExecutablePath(logger);
    if (!searchPath) throw new Error("Desktop could not resolve the executable search path.");
    yield searchPath + "\0";
  }, stdin);
}
