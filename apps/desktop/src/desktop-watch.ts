import { Menu, Tray, app, dialog, nativeImage } from "electron";
import { manageWatchService } from "@openpond/runtime";
import { resolveOpenPondHome } from "@openpond/persistence";
import { appIconPath, appHomePath, releaseChannel } from "./desktop-environment.js";
import path from "node:path";

type Connection = { serverUrl: string; token: string };
export function desktopWatch(deps: { open(): void; connection(): Connection | null; ownsRuntime(): boolean }) {
  let tray: Tray | undefined;
  let changing = false;
  const available =
    app.isPackaged &&
    (process.platform === "linux" || process.platform === "darwin") &&
    appHomePath() === resolveOpenPondHome({ channel: releaseChannel(), env: {} });
  async function setPaused(pause: boolean) {
    const local = deps.connection();
    if (!local || !deps.ownsRuntime()) throw new Error("Open the local workspace first.");
    const endpoint = new URL("/v1/watch", local.serverUrl);
    if (endpoint.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))
      throw Error();
    const send = async (body: object) => {
      const r = await fetch(endpoint, {
        redirect: "error",
        method: "POST",
        signal: AbortSignal.timeout(30000),
        headers: { Authorization: "Bearer " + local.token, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw Error();
      return (await r.json()) as { account: string };
    };
    const { account } = await send({ action: "list" });
    await send({ account, action: pause ? "pause-all" : "resume-all" });
  }
  function pauseMenu(pause: boolean) {
    return () => void setPaused(pause).catch(() => deps.open());
  }
  function destroy() {
    tray?.destroy();
    tray = undefined;
  }
  function enableTray() {
    if (tray) return;
    const icon = nativeImage
      .createFromPath(appIconPath())
      .resize({ width: process.platform === "darwin" ? 18 : 24 });
    tray = new Tray(icon);
    tray.setToolTip("OpenPond");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open OpenPond", click: deps.open },
        { type: "separator" },
        { label: "Pause watches in current workspace", click: pauseMenu(true) },
        { label: "Resume paused group", click: pauseMenu(false) },
        { type: "separator" },
        { label: "Stop service and quit", click: () => app.quit() },
      ]),
    );
    if (process.platform === "linux") tray.on("click", deps.open);
  }
  async function status() {
    if (!available) return { available: false, installed: false };
    const info = await manageWatchService(appHomePath(), "status");
    if (info.desktop && deps.ownsRuntime()) enableTray();
    else destroy();
    return { available: deps.ownsRuntime() && (!info.installed || info.desktop), installed: info.installed };
  }
  async function request(action: unknown) {
    if (action === "status") return status();
    if (changing || (action !== "install" && action !== "remove")) throw Error("Invalid service change.");
    changing = true;
    try {
      const current = await status();
      const install = action === "install";
      if (!current.available || current.installed === install) throw Error("Check the current service.");
      const choice = await dialog.showMessageBox({
        type: "question",
        defaultId: 0,
        cancelId: 0,
        buttons: ["Cancel", install ? "Install" : "Remove"],
        message: install
          ? "Run OpenPond when you sign in to this computer?"
          : "Remove the OpenPond login service?",
        detail: install
          ? "OpenPond will stay available in the background when you close the window. Enabled schedules and watches can continue. Quit from the menu bar or tray to stop."
          : "The app will stay open. Quit OpenPond to end local work. Saved Watch permissions stay in effect until stopped or expired.",
      });
      if (choice.response !== 1) return current;
      if (!deps.ownsRuntime()) throw Error();
      const binary =
        process.platform === "linux" && process.env.APPIMAGE ? process.env.APPIMAGE : process.execPath;
      if (!path.isAbsolute(binary)) throw Error();
      if (install)
        await manageWatchService(appHomePath(), "install", {
          desktop: true,
          program: [binary, "--watch-at-login"],
        });
      else await manageWatchService(appHomePath(), "disable-login");
      return await status();
    } finally {
      changing = false;
    }
  }
  return { request, destroy, enabled: () => !!tray };
}
