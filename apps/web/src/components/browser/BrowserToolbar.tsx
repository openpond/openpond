import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import { BrowserExtensions, StoreListingAction, useBrowserExtensions, WEB_STORE_URL } from "./BrowserExtensions";
import { ArrowLeft, ArrowRight, ExternalLink, MoreHorizontal, RefreshCw, Square, Trash2 } from "../icons";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

export function BrowserToolbar({
  activeTab,
  documentName,
  snapshotActions,
  available,
  onBack,
  onClearData,
  onForward,
  onNavigate,
  onNewTab,
  onOpenExternal,
  onReload,
  onStop,
}: {
  activeTab: BrowserTabState | null;
  documentName?: string;
  snapshotActions?: ReactNode;
  available: boolean;
  onBack: () => void;
  onClearData: () => void;
  onForward: () => void;
  onNavigate: (url: string) => void;
  onNewTab?: (url: string) => void;
  onOpenExternal: () => void;
  onReload: () => void;
  onStop: () => void;
}) {
  const extensions = useBrowserExtensions();
  const [draftUrl, setDraftUrl] = useState("");

  useEffect(() => {
    setDraftUrl(documentName ?? activeTab?.url ?? "");
  }, [activeTab?.id, activeTab?.url, documentName]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (documentName) return;
    onNavigate(draftUrl);
  }

  return (<>
    <div className="browser-toolbar">
      <div className="browser-nav-actions">
        <button type="button" title="Back" aria-label="Back" disabled={!activeTab?.canGoBack} onClick={onBack}>
          <ArrowLeft size={15} />
        </button>
        <button type="button" title="Forward" aria-label="Forward" disabled={!activeTab?.canGoForward} onClick={onForward}>
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          title={activeTab?.loading ? "Stop" : "Reload"}
          aria-label={activeTab?.loading ? "Stop" : "Reload"}
          disabled={!activeTab}
          onClick={activeTab?.loading ? onStop : onReload}
        >
          {activeTab?.loading ? <Square size={13} /> : <RefreshCw size={14} />}
        </button>
      </div>
      <form className="browser-address-form" onSubmit={submit}>
        <input
          aria-label="Browser address"
          disabled={!available && !documentName}
          readOnly={Boolean(documentName)}
          placeholder="Search or enter address"
          spellCheck={false}
          value={draftUrl}
          onChange={(event) => setDraftUrl(event.target.value)}
        />
      </form>
      <div className="browser-panel-actions">
        {snapshotActions}
        <BrowserExtensions controls={extensions} onOpenStore={() => (onNewTab ?? onNavigate)(WEB_STORE_URL)} />
        <button type="button" title="Open external" aria-label="Open external" disabled={!activeTab || Boolean(documentName)} onClick={onOpenExternal}>
          <ExternalLink size={14} />
        </button>
        <WorkspaceCommandMenu label="Browser actions" icon={<MoreHorizontal size={15} />} actions={[
          { id: "clear", label: "Clear browser data…", icon: <Trash2 size={15} />, action: onClearData },
        ]} />
      </div>
    </div>
    <StoreListingAction controls={extensions} url={activeTab?.url} />
  </>);
}
