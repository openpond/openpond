import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { inboxOrigins, InboxFailure } from "@openpond/cloud";

const title = "OpenPond";
const linuxHelp =
  "Use a Linux desktop with notification actions, notify-send with --action, --print-id and --transient, stdbuf, gdbus and xdg-open.";
const macHelp = "Install terminal-notifier and allow notifications in macOS Settings.";

// Opt-in foreground watches only. Check capabilities without posting a test
// notification, installing helpers or changing the user's desktop settings.
export function checkNotificationSupport() {
  const opts = { timeout: 3000, encoding: "utf8", shell: false } as const;
  if (process.platform !== "linux" && process.platform !== "darwin")
    throw new InboxFailure("Desktop notifications require macOS or Linux.", 4);
  try {
    if (process.platform === "darwin") {
      execFileSync("terminal-notifier", ["-help"], { ...opts, stdio: "ignore" });
    } else {
      const help = execFileSync("notify-send", ["--help"], { ...opts, stdio: "pipe" });
      if (!help.includes("--action") || !help.includes("--print-id") || !help.includes("--transient"))
        throw new Error();
      execFileSync("stdbuf", ["--version"], { ...opts, stdio: "ignore" });
      execFileSync("gdbus", ["help"], { ...opts, stdio: "ignore" });
      execFileSync("xdg-open", ["--version"], { ...opts, stdio: "ignore" });
    }
  } catch {
    throw new InboxFailure(process.platform === "darwin" ? macHelp : linuxHelp, 4);
  }
}

// Keep a bounded history for this watcher across SSE reconnects. Never mix
// desktop notices with provider bindings, leases or model wake permissions.
export function inboxNotifier(
  origins: { api: string; web: string },
  stop: AbortSignal,
  taskTeamId?: string,
) {
  const { web } = inboxOrigins(origins.api, origins.web);
  if (taskTeamId !== undefined && !/^[A-Za-z0-9_-]{1,191}$/.test(taskTeamId))
    throw new InboxFailure("invalid_workspace", 4);
  const base = taskTeamId ? web + "/chat/w/" + taskTeamId + "/tasks/" : web + "/review/";
  const body = taskTeamId
    ? "A task assignment is waiting. Open to review."
    : "A team request is waiting. Open to review.";
  let seen = new Set<string>();
  let current: { id: string; controller: AbortController } | undefined;
  return (pending: string[]) => {
    if (stop.aborted) return;
    // Never accept a destination or notification text from a message.
    const ids = pending.filter((id) => /^(?!impact-|correct-)[a-zA-Z0-9_-]{1,128}$/.test(id));
    const id = ids.findLast((key) => !seen.has(key));
    if (current && (id || !ids.includes(current.id))) {
      current.controller.abort();
      current = undefined;
    }
    if (!id) return;
    seen = new Set([...new Set([...ids, ...seen])].slice(0, 256));
    const url = base + id;
    const controller = new AbortController();
    current = { id, controller };
    const signal = AbortSignal.any([stop, controller.signal]);
    if (process.platform === "darwin") showMac(url, body, signal);
    else showLinux(url, body, signal);
  };
}

// An approval or disconnect can arrive while the desktop is still posting.
// Withdraw only this watcher's own notification, even in that race.
function onWithdrawal(signal: AbortSignal, close: () => void) {
  if (signal.aborted) close();
  else signal.addEventListener("abort", close, { once: true });
}

function withdraw(command: string, args: string[]) {
  execFile(command, args, { timeout: 3000, shell: false, maxBuffer: 4096 }, (err) => {
    if (err) console.error("Could not clear the desktop notification.");
  }).stdin?.end();
}

function showMac(url: string, body: string, signal: AbortSignal) {
  const group = "openpond-" + randomUUID();
  execFile(
    "terminal-notifier",
    ["-group", group, "-title", title, "-message", body, "-open", url],
    { shell: false, timeout: 10000, maxBuffer: 4096 },
    (err) => {
      if (err) {
        if (!signal.aborted) console.error("Could not show the notification.", macHelp);
        return;
      }
      onWithdrawal(signal, () => withdraw("terminal-notifier", ["-remove", group]));
    },
  ).stdin?.end();
}

function showLinux(url: string, body: string, signal: AbortSignal) {
  // notify-send waits for a click. Line buffering exposes the desktop's ID
  // immediately so we can close the banner while that wait is in progress.
  const child = execFile(
    "stdbuf",
    [
      "-oL",
      "notify-send",
      "--print-id",
      "--transient",
      "--app-name=OpenPond",
      "--action=default=Open",
      "--action=open=Open",
      "--expire-time=60000",
      "--wait",
      title,
      body,
    ],
    { shell: false, timeout: 65000, maxBuffer: 4096 },
    (err, stdout) => {
      if (signal.aborted) return;
      if (err) {
        console.error("Could not show the notification.", linuxHelp);
        return;
      }
      if (!/^[1-9]\d*\n(?:default|open)$/.test(stdout.trim())) return;
      const browser = spawn("xdg-open", [url], { stdio: "ignore", detached: true, shell: false });
      browser.on("error", () => console.error("Could not open the browser. Check your inbox."));
      browser.unref();
    },
  );
  child.stdin?.end();
  // A disconnected or stalled notification daemon must not hold the CLI
  // open until the full display timeout on Ctrl+C or revocation.
  onWithdrawal(signal, () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const timer = setTimeout(() => child.kill(), 3500);
    timer.unref();
    child.once("close", () => clearTimeout(timer));
  });
  let output = "";
  const captureId = (data: string) => {
    output += data;
    if (!output.includes("\n")) return;
    child.stdout?.off("data", captureId);
    const id = output.split("\n", 1)[0]!;
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 0xffffffff) return;
    onWithdrawal(signal, () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      withdraw("gdbus", [
        "call",
        "--session",
        "--dest",
        "org.freedesktop.Notifications",
        "--object-path",
        "/org/freedesktop/Notifications",
        "--method",
        "org.freedesktop.Notifications.CloseNotification",
        id,
      ]);
    });
  };
  child.stdout?.setEncoding("utf8").on("data", captureId);
}
