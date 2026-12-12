import { Menu, session, webContents, type BrowserWindow, type WebContentsView } from "electron";
import { BROWSER_PARTITION } from "./desktop-browser-url.js";

const passkeyViews = new WeakMap<Electron.WebContents, { view: WebContentsView; window: BrowserWindow }>();

// Keep credential IDs in the main process. Electron handles verification with the authenticator.
export function trackPasskeyView(window: BrowserWindow, view: WebContentsView) {
  passkeyViews.set(view.webContents, { window, view });
}

export function installBrowserPermissions() {
  const browserSession = session.fromPartition(BROWSER_PARTITION);
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.on("select-webauthn-account", (_event, details, callback) => {
    const frame = details.frame;
    if (!frame || frame.detached) return callback();
    const contents = webContents.fromFrame(frame);
    if (!contents) return callback();
    const owner = passkeyViews.get(contents);
    if (!owner) return callback();
    const { window, view } = owner;
    const visible = () => !window.isDestroyed() && window.isFocused() && !contents.isDestroyed() &&
      view.getVisible() && frame && !frame.detached;
    if (!visible() || !details.accounts.length) return callback();
    let picker: Menu;
    let settled = false;
    const finish = (id?: string) => {
      if (settled) return;
      settled = true;
      contents.off("destroyed", cancel);
      contents.off("did-start-navigation", cancel);
      callback(visible() ? id : undefined);
    };
    const cancel = () => { finish(); if (!window.isDestroyed()) picker.closePopup(window); };
    try {
      picker = Menu.buildFromTemplate([
        { label: "Choose a passkey for " + details.relyingPartyId, enabled: false },
        { type: "separator" },
        ...details.accounts.map((account, index) => ({
          label: (account.name || account.displayName || "Account " + (index + 1)).replace(/[\r\n]/g, " ").replaceAll("&", "&&"),
          click: () => finish(account.credentialId),
        })),
        { type: "separator" },
        { label: "Cancel", click: () => finish() },
      ]);
      contents.once("destroyed", cancel);
      contents.once("did-start-navigation", cancel);
      picker.popup({ window, callback: () => setImmediate(() => finish()) });
    } catch { finish(); }
  });
}
