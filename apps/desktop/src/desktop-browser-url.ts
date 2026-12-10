import { shell } from "electron";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isAllowedExternalDesktopUrl } from "./desktop-navigation-policy.js";

const linuxCannotElevate = process.platform === "linux" && readFile("/proc/self/status", "utf8")
  .then(status => /^NoNewPrivs:\s+1$/m.test(status), () => false);

export function normalizeBrowserUrl(value: string, explicitFile = false): string {
  const trimmed = value.trim().replace(/^['"`]+|['"`]+$/g, "");
  if (!trimmed || /\s/.test(trimmed) || /^(javascript|data):/i.test(trimmed)) {
    throw new Error("Unsupported browser URL.");
  }
  if (/^https?:\/\//i.test(trimmed)) return parseUrl(trimmed, ["http:", "https:"]);
  if (/^file:\/\//i.test(trimmed) && explicitFile) return parseUrl(trimmed, ["file:"]);
  if (/^(localhost|\[::1\]|127(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#].*)?$/i.test(trimmed)) {
    return parseUrl(`http://${trimmed}`, ["http:"]);
  }
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:[:/?#].*)?$/i.test(trimmed)) {
    return parseUrl(`https://${trimmed}`, ["https:"]);
  }
  throw new Error("Unsupported browser URL.");
}

export async function openUrlExternal(url: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol === "file:") {
    await shell.openPath(fileURLToPath(parsed));
    return;
  }
  if (!isAllowedExternalDesktopUrl(url)) {
    throw new Error("Unsupported external browser URL.");
  }
  if ((parsed.protocol === "http:" || parsed.protocol === "https:") && await linuxCannotElevate) {
    // A process with no_new_privs cannot use the setuid FUSE helper. Keep
    // XDG browser selection and let any AppImage browser run without a mount.
    await new Promise<void>((resolve, reject) => {
      const launcher = spawn("xdg-open", [url], {
        env: { ...process.env, APPIMAGE_EXTRACT_AND_RUN: "1" },
        stdio: "ignore",
        detached: true,
      });
      launcher.once("spawn", () => {
        launcher.unref();
        resolve();
      });
      launcher.once("error", () => reject(new Error("Could not start the system default browser launcher.")));
    });
    return;
  }
  await shell.openExternal(url);
}

// Tabs belong to chats, but website logins belong to the user's browser profile.
// Electron stores this partition under the current OpenPond home's Chromium data.
export const BROWSER_PARTITION = "persist:openpond-browser";

function parseUrl(value: string, protocols: string[]): string {
  const url = new URL(value);
  if (!protocols.includes(url.protocol)) throw new Error("Unsupported browser URL.");
  return url.toString();
}
