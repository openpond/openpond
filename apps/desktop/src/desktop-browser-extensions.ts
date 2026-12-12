import { readExtensionReview, showExtensionReview, type ExtensionReview } from "./desktop-browser-extension-review.js";
import { app, BrowserWindow, dialog, nativeImage, screen, session, type Extension } from "electron";
import { mkdtemp, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { BROWSER_PARTITION } from "./desktop-browser-url.js";

const loaded = new Map<string, {
  review: ExtensionReview;
  origin: string;
  storeDirectory?: string;
}>();
// A developer opt-in lasts only for this desktop process. Changing it while a
// picker or review is open could let an unpacked load finish after opt-out.
let developerMode = false;
let installing = false;
const extensions = () => session.fromPartition(BROWSER_PARTITION).extensions;

function installedExtension(id: unknown) {
  const extension = typeof id === "string" && extensions().getExtension(id);
  if (!extension) throw new Error("This extension is no longer loaded.");
  return extension;
}

function actionManifest(extension: Extension) {
  return extension.manifest.action ?? extension.manifest.browser_action;
}

// The desktop renderer only receives small, decoded icons. Keep manifest paths
// and extension pages in the browser session, outside the app renderer.
async function toolbarIcon(extension: Extension) {
  const icons = actionManifest(extension)?.default_icon ?? extension.manifest.icons;
  if (!icons) return;
  const size = Object.keys(icons).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const icon = typeof icons === "string" ? icons : icons[size.find(n => n >= 32) ?? size.at(-1)!];
  if (typeof icon !== "string" || !/\.png$/i.test(icon)) return;
  const root = await realpath(extension.path);
  const file = await realpath(path.join(root, icon));
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative) || !/\.png$/i.test(file)) return;
  const info = await stat(file);
  if (!info.isFile() || info.size > 512 * 1024) return;
  const image = nativeImage.createFromPath(file);
  if (!image.isEmpty()) return image.resize({ width: 32, height: 32 }).toDataURL();
}

export async function browserExtensionState() {
  const items = await Promise.all(extensions().getAllExtensions().map(async extension => ({
    id: extension.id, name: extension.name, version: extension.version,
    fromStore: Boolean(loaded.get(extension.id)?.storeDirectory),
    hasOptions: Boolean(extension.manifest.options_ui?.page ?? extension.manifest.options_page),
    icon: await toolbarIcon(extension).catch(() => undefined),
  })));
  return { developerMode, items };
}

export async function setExtensionDeveloperMode(enabled: unknown) {
  if (typeof enabled !== "boolean") throw new Error("Invalid developer mode setting.");
  if (enabled === developerMode) return;
  if (installing) throw new Error("Finish the current extension review first.");
  if (!enabled) {
    for (const [id, info] of loaded) {
      if (!info.storeDirectory) await unloadExtension(id);
    }
  }
  developerMode = enabled;
  notifyChange();
}

let notifyChange = () => {};
export function observeBrowserExtensions(getWindow: () => BrowserWindow | null) {
  notifyChange = () => {
    const window = getWindow();
    if (window && !window.isDestroyed()) window.webContents.send("openpond:browser:extensionsChanged");
  };
  extensions().on("extension-unloaded", notifyChange);
}

// Only the trusted desktop renderer can request an install. A listing supplies
// an ID, never an archive URL or local path. Local folders use the OS picker.
export async function loadBrowserExtension(window: BrowserWindow, listing?: string, sites?: string[]) {
  if (listing === undefined && !developerMode) {
    throw new Error("Turn on Developer mode in Browser extensions to load an unpacked folder.");
  }
  if (installing) throw new Error("Finish the current extension review first.");
  installing = true;
  let temporary: string | undefined;
  try {
    let folder: string;
    let storeId: string | undefined;
    if (listing !== undefined) {
      const store = await import("./desktop-browser-web-store.js");
      storeId = store.storeExtensionId(listing);
      if (!storeId) throw new Error("Open a Chrome Web Store extension listing first.");
      if (extensions().getExtension(storeId)) throw new Error("This extension is already loaded.");
      temporary = await mkdtemp(path.join(app.getPath("temp"), "openpond-extension-"));
      folder = temporary;
      await store.unpackStoreExtension(storeId, folder, sites);
    } else {
      const { canceled, filePaths } = await dialog.showOpenDialog(window, {
        title: "Choose the folder containing manifest.json", properties: ["openDirectory"],
      });
      if (canceled || !filePaths[0]) return;
      folder = await realpath(filePaths[0]);
      if (extensions().getAllExtensions().some(item => item.path === folder)) throw new Error("This extension is already loaded.");
    }
    const { source, ...review } = await readExtensionReview(folder);
    const origin = storeId
      ? "Chrome Web Store (verified)\n" + storeId + (sites ? "\n\nSite limits applied. Some features and permissions have been disabled." : "")
      : "Only load unpacked extensions you trust.\n" + folder;
    if (!await showExtensionReview(window, review, origin, true)) return;
    if ((await readExtensionReview(folder)).source !== source) throw new Error("The manifest changed. Review the extension again.");
    if (window.isDestroyed()) return;
    const extension = await extensions().loadExtension(folder, { allowFileAccess: false });
    if (storeId && storeId !== extension.id) {
      extensions().removeExtension(extension.id);
      throw new Error("Electron could not preserve the verified extension identity.");
    }
    loaded.set(extension.id, { review, origin, storeDirectory: temporary });
    temporary = undefined;
    notifyChange();
    return extension.name;
  } finally {
    installing = false;
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}

export async function reviewBrowserExtension(window: BrowserWindow, id: unknown) {
  const info = loaded.get(installedExtension(id).id);
  if (!info) throw new Error("No permission review is available.");
  await showExtensionReview(window, info.review, info.origin, false);
}

export async function closeBrowserExtensions() {
  await Promise.all([...loaded.keys()].map(unloadExtension));
}

async function unloadExtension(id: string) {
  const directory = loaded.get(id)?.storeDirectory;
  if (extensions().getExtension(id)) extensions().removeExtension(id);
  loaded.delete(id);
  if (directory) await rm(directory, { recursive: true, force: true });
}

export async function removeBrowserExtension(window: BrowserWindow, id: unknown) {
  const extension = installedExtension(id);
  const { response } = await dialog.showMessageBox(window, {
    type: "question", message: "Remove " + extension.name + "?",
    detail: "This unloads the extension from all chats. Reload open tabs to discard page changes.",
    buttons: ["Cancel", "Remove"], cancelId: 0, defaultId: 0,
  });
  if (response === 1) await unloadExtension(extension.id);
}

export async function openBrowserExtension(window: BrowserWindow, id: unknown, options = false) {
  const extension = installedExtension(id);
  const page = (options ? undefined : actionManifest(extension)?.default_popup) ?? extension.manifest.options_ui?.page ?? extension.manifest.options_page;
  if (!page) {
    await dialog.showMessageBox(window, {
      message: extension.name, detail: "Version " + extension.version + "\nThis extension has no popup or settings page.",
    });
    return;
  }
  const allowed = (url: URL) => url.protocol === "chrome-extension:" && url.host === extension.id;
  const url = new URL(page, extension.url);
  if (!allowed(url)) throw new Error("The extension page must belong to this extension.");
  const cursor = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  const width = Math.min(options ? 800 : 380, area.width);
  const height = Math.min(options ? 650 : 480, area.height);
  const popup = new BrowserWindow({
    parent: window, title: extension.name, width, height, show: false,
    x: Math.max(area.x, Math.min(cursor.x - width, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(cursor.y + 12, area.y + area.height - height)),
    autoHideMenuBar: true, skipTaskbar: true,
    webPreferences: { partition: BROWSER_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const guard = (event: Electron.Event, target: string) => {
    if (!URL.canParse(target) || !allowed(new URL(target))) event.preventDefault();
  };
  popup.webContents.on("will-navigate", guard);
  popup.webContents.on("will-redirect", guard);
  const unload = (_event: Electron.Event, item: Extension) => {
    if (item.id === extension.id) popup.destroy();
  };
  extensions().on("extension-unloaded", unload);
  popup.once("closed", () => extensions().off("extension-unloaded", unload));
  try {
    await popup.loadURL(url.href);
    if (!popup.isDestroyed()) popup.show();
  } catch (error) {
    if (!popup.isDestroyed()) popup.destroy();
    throw error;
  }
}
