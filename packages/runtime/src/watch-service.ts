import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { storagePaths } from "@openpond/persistence";
const exec = promisify(execFile);
const xml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const quote = (s: string) => JSON.stringify(s.replaceAll("%", "%%").replaceAll("$", "$$$$"));

type Action = "status" | "install" | "start" | "stop" | "remove" | "disable-login";
export async function manageWatchService(
  home: string,
  action: Action,
  install?: { program: string[]; desktop: boolean },
) {
  const mac = process.platform === "darwin";
  if (!mac && process.platform !== "linux")
    throw new Error("Login services require macOS or Linux with user systemd.");

  const label = "ai.openpond.runtime." + createHash("sha256").update(home).digest("hex").slice(0, 20);
  const folder = path.join(os.homedir(), mac ? "Library/LaunchAgents" : ".config/systemd/user");
  const unit = label + ".service";
  const file = path.join(folder, mac ? label + ".plist" : unit);
  const domain = "gui/" + process.getuid!();
  const job = domain + "/" + label;
  const run = async (...args: string[]) => {
    try {
      return await exec(mac ? "/bin/launchctl" : "/usr/bin/systemctl", mac ? args : ["--user", ...args], {
        timeout: 15_000,
      });
    } catch {
      throw new Error(
        "Could not manage the login service. Check your user service manager and OpenPond installation.",
      );
    }
  };
  const loaded = () =>
    (mac ? run("print", job) : run("is-active", "--quiet", unit)).then(
      () => true,
      () => false,
    );
  const running = () =>
    mac
      ? run("print", job).then(
          (result) => /state = running/.test(result.stdout),
          () => false,
        )
      : loaded();
  if (action === "install") {
    if (
      !install ||
      !install.program.length ||
      !path.isAbsolute(install.program[0]!) ||
      install.program.some((arg) => /[\p{Cc}\p{Cf}]/u.test(arg))
    )
      throw new Error("Invalid OpenPond login program.");
    const args = install.program;
    const config = mac
      ? `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((arg) => "<string>" + xml(arg) + "</string>").join("")}</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>30</integer>
</dict></plist>
`
      : `[Unit]
Description=OpenPond local runtime
${install.desktop ? "After=graphical-session-pre.target" : ""}
[Service]
Type=simple
ExecStart=${args.map(quote).join(" ")}
Restart=on-failure
RestartSec=30s
KillMode=mixed
TimeoutStopSec=30s
UMask=0077
StandardOutput=null
StandardError=null
[Install]
WantedBy=${install.desktop ? "graphical-session.target" : "default.target"}
`;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    if (existsSync(file)) throw new Error("Remove this OpenPond service before reinstalling it.");
    await writeFile(file, config, { mode: 0o600, flag: "wx" });
    try {
      if (mac) await run("enable", job);
      else {
        await run("daemon-reload");
        await run("enable", unit);
      }
    } catch (error) {
      await rm(file, { force: true });
      throw error;
    }
  }
  if (action === "start") {
    if (!existsSync(file)) throw new Error("Install the OpenPond service first.");
    if (!(await running())) {
      if (existsSync(path.join(storagePaths(home).runtime, "server-owner.lock")))
        throw new Error("Quit the current OpenPond runtime before starting the service.");
      if (mac && (await loaded())) await run("kickstart", job);
      else if (mac) await run("bootstrap", domain, file);
      else await run("start", unit);
    }
  }
  // The active desktop may itself be this login job. Never ask the service
  // manager to kill the caller while saving its removal.
  if (action === "disable-login" && existsSync(file)) {
    if (mac) await run("disable", job);
    else await run("disable", unit);
    await rm(file, { force: true });
    if (!mac) await run("daemon-reload");
  }
  if (action === "stop" || action === "remove") {
    if (mac) {
      if (await loaded()) await run("bootout", job);
    } else if (existsSync(file)) {
      await run("stop", unit);
      if (action === "remove") await run("disable", unit);
    }
    if (action === "remove") {
      await rm(file, { force: true });
      if (!mac) await run("daemon-reload");
    }
  }
  const installed = existsSync(file);
  const desktop = installed && readFileSync(file, "utf8").includes("--watch-at-login");
  return {
    installed,
    desktop,
    loaded: installed && (await loaded()),
    running: installed && (await running()),
    ...(action === "install" && {
      next: "Enabled at login. Quit OpenPond and run openpond watch service start to start now.",
    }),
  };
}
