import { contextBridge, ipcRenderer } from "electron";
import type { DesktopUpdateState, DesktopUpdatesBridge } from "@openpond/contracts";

const updates: DesktopUpdatesBridge = {
  getState: () => ipcRenderer.invoke("openpond:updates:state"),
  check: () => ipcRenderer.invoke("openpond:updates:check"),
  download: () => ipcRenderer.invoke("openpond:updates:download"),
  restartAndInstall: (request) => ipcRenderer.invoke("openpond:updates:restart", request),
  onState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: DesktopUpdateState) => callback(state);
    ipcRenderer.on("openpond:updates:state", listener);
    return () => ipcRenderer.removeListener("openpond:updates:state", listener);
  },
};

// The renderer must be able to finish a draft save before unload or an update restart.
function composerDraftRequest(request: unknown) {
  const result = ipcRenderer.sendSync("openpond:composer-drafts", request);
  if (!result?.ok) throw new Error("Could not access unsent drafts on this device.");
  return result.value;
}

contextBridge.exposeInMainWorld("openpond", {
  composerDrafts: {
    read: (scope: string) => composerDraftRequest({ action: "read", scope }),
    save: (scope: string, expected: number | null, value: string) => composerDraftRequest({ action: "save", scope, expected, value }),
  },
  watchService: (action:string) => ipcRenderer.invoke("openpond:watch:service",action),
  workspaceLayouts: {
    read: (scope: string) => ipcRenderer.invoke("openpond:layout:read", scope),
    save: (request: unknown) => ipcRenderer.invoke("openpond:layout:save", request),
  },
  analytics: {
    account: (value: unknown, loginSucceeded: boolean) => ipcRenderer.invoke("openpond:analytics:account", value, loginSucceeded),
  },
  updates,
  teamInbox: {
    sync: (ids: string[]) => ipcRenderer.invoke("openpond:team-inbox:sync", ids),
    onOpen: (callback: (id: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, id: string) => callback(id);
      ipcRenderer.on("openpond:team-inbox:open", listener);
      return () => ipcRenderer.removeListener("openpond:team-inbox:open", listener);
    },
  },
  notify: (payload: unknown) => ipcRenderer.invoke("openpond:notification", payload),
  onPonderNotification: (callback: (payload: { id: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { id: string }) => callback(payload);
    ipcRenderer.on("openpond:ponder-notification", listener);
    return () => ipcRenderer.removeListener("openpond:ponder-notification", listener);
  },
  getConnection: () => ipcRenderer.invoke("openpond:connection"),
  openCodexThread: (payload: unknown) => ipcRenderer.invoke("openpond:codex:openThread", payload),
  setAppearance: (preference: "light" | "dark" | "system") => ipcRenderer.invoke("openpond:appearance:set", preference),
  getDesktopRuntimeInfo: () => ipcRenderer.invoke("openpond:desktop:runtimeInfo"),
  restartDesktopApp: () => ipcRenderer.invoke("openpond:desktop:restart"),
  reloadDesktopApp: () => ipcRenderer.invoke("openpond:desktop:reload"),
  browser: {
    capturePage: (payload: unknown) => ipcRenderer.invoke("openpond:browser:capturePage", payload),
    cancelCapture: (payload: unknown) => ipcRenderer.invoke("openpond:browser:cancelCapture", payload),
    captureHtml: (payload: unknown) => ipcRenderer.invoke("openpond:browser:captureHtml", payload),
    open: (payload: unknown) => ipcRenderer.invoke("openpond:browser:open", payload),
    newTab: (payload: unknown) => ipcRenderer.invoke("openpond:browser:newTab", payload),
    selectTab: (payload: unknown) => ipcRenderer.invoke("openpond:browser:selectTab", payload),
    closeTab: (payload: unknown) => ipcRenderer.invoke("openpond:browser:closeTab", payload),
    navigate: (payload: unknown) => ipcRenderer.invoke("openpond:browser:navigate", payload),
    back: (payload: unknown) => ipcRenderer.invoke("openpond:browser:back", payload),
    forward: (payload: unknown) => ipcRenderer.invoke("openpond:browser:forward", payload),
    reload: (payload: unknown) => ipcRenderer.invoke("openpond:browser:reload", payload),
    stop: (payload: unknown) => ipcRenderer.invoke("openpond:browser:stop", payload),
    close: (payload: unknown) => ipcRenderer.invoke("openpond:browser:close", payload),
    clearData: (payload: unknown) => ipcRenderer.invoke("openpond:browser:clearData", payload),
    extensions: {
      getState: () => ipcRenderer.invoke("openpond:browser:extensionState"),
      setDeveloperMode: (enabled: boolean) => ipcRenderer.invoke("openpond:browser:setExtensionDeveloperMode", enabled),
      load: () => ipcRenderer.invoke("openpond:browser:loadExtension"),
      loadStore: (listing: string, sites?: string) => ipcRenderer.invoke("openpond:browser:loadStoreExtension", listing, sites),
      review: (id: string) => ipcRenderer.invoke("openpond:browser:reviewExtension", id),
      options: (id: string) => ipcRenderer.invoke("openpond:browser:extensionOptions", id),
      remove: (id: string) => ipcRenderer.invoke("openpond:browser:removeExtension", id),
      open: (id: string) => ipcRenderer.invoke("openpond:browser:openExtension", id),
      onChange: (callback: () => void) => {
        const listener = () => callback();
        ipcRenderer.on("openpond:browser:extensionsChanged", listener);
        return () => ipcRenderer.removeListener("openpond:browser:extensionsChanged", listener);
      },
    },
    openExternal: (payload: unknown) => ipcRenderer.invoke("openpond:browser:openExternal", payload),
    setBounds: (payload: unknown) => ipcRenderer.invoke("openpond:browser:setBounds", payload),
    getState: (payload: unknown) => ipcRenderer.invoke("openpond:browser:getState", payload),
    diagnostics: () => ipcRenderer.invoke("openpond:browser:diagnostics"),
    snapshot: (payload: unknown) => ipcRenderer.invoke("openpond:browser:snapshot", payload),
    moveCursor: (payload: unknown) => ipcRenderer.invoke("openpond:browser:moveCursor", payload),
    click: (payload: unknown) => ipcRenderer.invoke("openpond:browser:click", payload),
    typeText: (payload: unknown) => ipcRenderer.invoke("openpond:browser:typeText", payload),
    key: (payload: unknown) => ipcRenderer.invoke("openpond:browser:key", payload),
    scroll: (payload: unknown) => ipcRenderer.invoke("openpond:browser:scroll", payload),
    onState: (callback: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
      ipcRenderer.on("openpond:browser:state", listener);
      return () => ipcRenderer.removeListener("openpond:browser:state", listener);
    },
    onRevealRequest: (callback: (request: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, request: unknown) => callback(request);
      ipcRenderer.on("openpond:browser:reveal", listener);
      return () => ipcRenderer.removeListener("openpond:browser:reveal", listener);
    },
  },
  files: {
    reveal: (payload: unknown) => ipcRenderer.invoke("openpond:file:reveal", payload),
    saveAs: (payload: unknown) => ipcRenderer.invoke("openpond:file:saveAs", payload),
    saveImage: (payload: unknown) => ipcRenderer.invoke("openpond:file:saveImage", payload),
  },
  beginStartupExit: () => ipcRenderer.invoke("openpond:startup:begin-exit"),
  presentStartup: (ready: boolean) => ipcRenderer.invoke("openpond:startup:present", ready),
  retryStartup: () => ipcRenderer.invoke("openpond:startup:retry"),
  openLogsFolder: () => ipcRenderer.invoke("openpond:logs:open"),
  readRecentLogs: (lineLimit?: number) => ipcRenderer.invoke("openpond:logs:readRecent", { lineLimit }),
  copyRecentLogs: (lineLimit?: number) => ipcRenderer.invoke("openpond:logs:copyRecent", { lineLimit }),
  exportDiagnostics: () => ipcRenderer.invoke("openpond:diagnostics:export"),
  selectFolder: () => ipcRenderer.invoke("openpond:folder:select"),
  selectTasksetPackage: () => ipcRenderer.invoke("openpond:taskset-package:select"),
  selectRetainedEvaluationPages: (folderPath: string) => ipcRenderer.invoke("openpond:retained-evaluations:select", folderPath),
  requestMicrophoneAccess: () => ipcRenderer.invoke("openpond:microphone:request"),
  logRendererError: (payload: unknown) => ipcRenderer.invoke("openpond:renderer:error", payload),
  minimizeWindow: () => ipcRenderer.invoke("openpond:window:minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("openpond:window:toggleMaximize"),
  closeWindow: () => ipcRenderer.invoke("openpond:window:close"),
});
