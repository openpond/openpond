import { useEffect, useState } from "react";
import { useAppToast } from "../../app/AppToastContext";
import { desktopRouteFromLocation, navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { FolderPlus, Globe2, Puzzle, SlidersHorizontal, Trash2 } from "../icons";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";

export function ExtensionIcon({ extension }: { extension: BrowserExtension }) {
  return extension.icon
    ? <img src={extension.icon} alt="" width={16} height={16} />
    : <span className="browser-extension-letter" aria-hidden>{Array.from(extension.name)[0]?.toUpperCase()}</span>;
}

export const WEB_STORE_URL = "https://chromewebstore.google.com/category/extensions";

export function useBrowserExtensions() {
  const bridge = window.openpond?.browser?.extensions;
  const toast = useAppToast();
  const [{ items, developerMode }, setState] = useState({ items: [] as BrowserExtension[], developerMode: false });

  useEffect(() => {
    if (!bridge?.getState) return;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      void bridge.getState().then(state => {
        if (current === revision) setState(state);
      }).catch(() => {
        if (current === revision) toast?.("Could not list browser extensions.", "error");
      });
    };
    const unsubscribe = bridge.onChange(refresh);
    refresh();
    return () => { revision++; unsubscribe(); };
  }, [bridge, toast]);

  const [busy, setBusy] = useState(false);
  const reportError = (error: unknown) => toast?.(
    error instanceof Error ? error.message : "Could not manage browser extensions.", "error",
  );
  const open = (id: string) => { void bridge?.open(id).catch(reportError); };
  const remove = (id: string) => { void bridge?.remove(id).catch(reportError); };
  const load = (listing?: string, sites?: string) => {
    if (!bridge || busy) return;
    setBusy(true);
    void (listing ? bridge.loadStore(listing, sites) : bridge.load()).then(name => {
      if (name) toast?.(name + " loaded for this session. Reload open tabs to apply it.", "success");
    }).catch(reportError).finally(() => setBusy(false));
  };
  function setDeveloperMode(enabled: boolean) {
    if (!bridge || busy) return;
    setBusy(true);
    void bridge.setDeveloperMode(enabled).then(() => {
      if (!enabled && items.some(item => !item.fromStore)) {
        toast?.("Unpacked extensions unloaded. Reload open tabs to discard page changes.", "success");
      }
    }).catch(reportError).finally(() => setBusy(false));
  }
  return { bridge, items, developerMode, setDeveloperMode, open, remove, load, busy, reportError };
}

type ExtensionControls = ReturnType<typeof useBrowserExtensions>;

export function StoreListingAction({ controls, url }: { controls: ExtensionControls; url?: string }) {
  const { bridge, items } = controls;
  if (!bridge || !url || !URL.canParse(url)) return null;
  const listing = new URL(url);
  if (listing.origin !== "https://chromewebstore.google.com" || listing.username || listing.password) return null;
  const id = /^\/detail\/(?:[^/]+\/)?([a-p]{32})\/?$/.exec(listing.pathname)?.[1];
  if (!id) return null;
  return <ListingControls key={id} controls={controls} id={id} listing={listing.origin + listing.pathname}
    loaded={items.find(item => item.id === id)} />;
}

function ListingControls({ controls, id, listing, loaded }: {
  controls: ExtensionControls;
  id: string;
  listing: string;
  loaded?: BrowserExtension;
}) {
  const { busy, remove, load } = controls;
  const [limited, setLimited] = useState(false);
  const [sites, setSites] = useState("");
  return <div className="browser-store-action">
    <Puzzle size={15} />
    <span>{loaded ? loaded.name + " is loaded" : "Chrome Web Store"}</span>
    {!loaded && <label className="browser-limit-sites">
      <input type="checkbox" checked={limited} disabled={busy} onChange={event => setLimited(event.currentTarget.checked)} />
      Limit sites
    </label>}
    <button type="button" className={loaded ? undefined : "browser-store-load"}
      disabled={busy || (!loaded && limited && !sites.trim())}
      onClick={() => loaded ? remove(id) : load(listing, limited ? sites : undefined)}>
      {loaded ? "Remove" : busy ? "Reviewing…" : "Load in OpenPond"}
    </button>
    {!loaded && limited && <label className="browser-site-list">
      <span>Allow only these exact sites. Separate hostnames with commas. Some features may stop working.</span>
      <input type="text" spellCheck={false} value={sites} disabled={busy} maxLength={2048}
        placeholder="github.com, docs.github.com" onChange={event => setSites(event.currentTarget.value)} />
    </label>}
  </div>;
}

export function BrowserExtensions({ controls, onOpenStore }: { controls: ExtensionControls; onOpenStore: () => void }) {
  const { bridge, items, developerMode, open, load, remove, busy } = controls;
  if (!bridge) return null;
  const route = desktopRouteFromLocation(window.location);
  const managing = route?.kind === "settings" && route.section === "extensions";
  return <>
    {items.slice(0, 3).map(extension => (
      <button key={extension.id} type="button" className="browser-extension-shortcut"
        title={extension.name} aria-label={extension.name} onClick={() => open(extension.id)}>
        <ExtensionIcon extension={extension} />
      </button>
    ))}
    <WorkspaceCommandMenu label="Extensions"
      icon={<Puzzle size={16} />} actions={[
        ...items.map(extension => ({
          id: extension.id,
          section: "Loaded this session",
          label: extension.name,
          description: "Version " + extension.version,
          icon: <ExtensionIcon extension={extension} />,
          action: () => open(extension.id),
          trailingAction: {
            label: "Remove " + extension.name,
            icon: <Trash2 size={14} />,
            action: () => remove(extension.id),
          },
        })),
        { id: "store", label: "Chrome Web Store", icon: <Globe2 size={16} />, action: onOpenStore },
        ...managing ? [] : [{ id: "manage", label: "Manage extensions", icon: <SlidersHorizontal size={16} />,
          action: () => { void navigateDesktopRoute({ kind: "settings", section: "extensions" }); } }],
        ...(developerMode ? [{ id: "load", disabled: busy, label: "Load unpacked extension…",
          icon: <FolderPlus size={16} />, action: () => load() }] : []),
      ]} />
  </>;
}
