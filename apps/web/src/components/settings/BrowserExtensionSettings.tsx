import { useState } from "react";
import { BrowserSidebar } from "../browser/BrowserSidebar";
import { ExtensionIcon, useBrowserExtensions, WEB_STORE_URL } from "../browser/BrowserExtensions";
import { ArrowLeft, FolderPlus, Globe2, Trash2 } from "../icons";

const storeConversation = "settings:browser-extensions";

export default function BrowserExtensionSettings() {
  const [browsing, setBrowsing] = useState(false);
  const { items, bridge, busy, developerMode, setDeveloperMode, load, open, remove, reportError } = useBrowserExtensions();
  if (!bridge) return <section className="account-settings"><h2>Browser extensions</h2>
    <p>Open the desktop app to manage browser extensions.</p></section>;

  function browse() {
    const browser = window.openpond?.browser;
    if (!browser) return;
    setBrowsing(true);
    void browser.open({ conversationId: storeConversation, url: WEB_STORE_URL }).then(result => {
      if (!result.ok) throw new Error(result.error || "Could not open the Chrome Web Store.");
    }).catch(reportError);
  }

  if (browsing) return <section className="extension-store-browser">
    <button type="button" className="settings-secondary compact" onClick={() => setBrowsing(false)}>
      <ArrowLeft size={14} /> Back to extensions
    </button>
    <BrowserSidebar conversationId={storeConversation} expanded />
  </section>;

  return <section className="account-settings extension-settings">
    <div className="profile-control-panel">
      <h1>Browser extensions</h1>
      <p className="profile-footline">Open a listing and select <strong>Load in OpenPond</strong> above the page to review permissions. Some Chrome extensions may only work in part.</p>
      <div className="extension-settings-actions">
        <button type="button" className="settings-primary" onClick={browse}>
          <Globe2 size={15} /> Open Chrome Web Store
        </button>
        {developerMode && <button type="button" className="settings-secondary" disabled={busy} onClick={() => load()}>
          <FolderPlus size={15} /> Load unpacked…
        </button>}
      </div>
    </div>
    <label className="account-summary extension-developer-mode">
      <span className="account-details">
        <strong>Developer mode</strong>
        <span id="extension-mode-description">{developerMode
          ? "Unpacked folders are allowed for this session. Turning this off unloads them."
          : "Only verified Chrome Web Store packages can load. Turn on to allow unpacked folders for this session."}</span>
      </span>
      <input type="checkbox" role="switch" aria-label="Developer mode" aria-describedby="extension-mode-description"
        checked={developerMode} disabled={busy || !bridge.setDeveloperMode}
        onChange={event => setDeveloperMode(event.currentTarget.checked)} />
    </label>
    <div className="account-list">
      <div className="account-list-heading">Loaded this session <small>{items.length}</small></div>
      <p className="account-list-note">Extensions apply to browser tabs across all chats and unload when you quit OpenPond.</p>
      {items.map(item => <div key={item.id} className="account-row">
        <ExtensionIcon extension={item} />
        <div className="account-details">
          <strong>{item.name}</strong>
          <span>{item.fromStore ? "Chrome Web Store" : "Unpacked"} / {item.version}</span>
        </div>
        <div className="account-row-actions">
          <button type="button" className="inline-action" onClick={() => open(item.id)}>Open</button>
          <button type="button" className="inline-action" onClick={() => void bridge.review(item.id).catch(reportError)}>Permissions</button>
          {item.hasOptions && <button type="button" className="inline-action" onClick={() => void bridge.options(item.id).catch(reportError)}>Options</button>}
          <button type="button" className="inline-action" aria-label={"Remove " + item.name} title="Remove" onClick={() => remove(item.id)}><Trash2 size={15} /></button>
        </div>
      </div>)}
    </div>
  </section>;
}
