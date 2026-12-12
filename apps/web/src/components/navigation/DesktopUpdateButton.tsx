import { ErrorToast } from "../common/ErrorToast";
import { Download, Loader2, RefreshCw } from "../icons";
import { useDesktopUpdateAction } from "../../hooks/useDesktopUpdateAction";

export function DesktopUpdateButton({ hasRunningWork }: { hasRunningWork: boolean }) {
  const { state, busy, pendingAction, error, run } = useDesktopUpdateAction(hasRunningWork);
  if (!window.openpond?.updates) return null;
  if (!state || state.status === "unsupported") {
    const label = state ? "Updates are unavailable for this installation" : "Loading update status";
    return <button type="button" className="titlebar-icon desktop-update-button" aria-label="Check for updates"
      aria-description={label} title={label} aria-disabled="true"><RefreshCw size={16} aria-hidden /></button>;
  }
  const ready = state.status === "ready" || state.status === "restarting" || state.retry === "restart";
  const downloading = state.status === "downloading" || pendingAction === "download";
  const available = state.status === "available" || downloading || state.retry === "download";
  const action = ready ? "restart" : available ? "download" : "check";
  const label = busy ? ready ? "Restarting OpenPond…" : downloading
    ? `Downloading update${state.progress === null ? "…" : ` (${state.progress}%)`}` : "Checking for updates…"
    : ready ? `Restart to update to ${state.version}`
      : available ? `Download OpenPond ${state.version}` : "Check for updates";
  const upToDate = !busy && state.status === "current";

  return <>
    <button type="button" className="titlebar-icon desktop-update-button" title={error ?? (upToDate ? "OpenPond is up to date." : label)}
      aria-label={label} data-update-available={available || ready || undefined}
      aria-busy={busy} disabled={busy} onClick={() => void run(action)}>
      <span className={`sidebar-update-icon${busy ? " sidebar-update-spinner" : ""}`} aria-hidden="true">
        {busy ? <Loader2 size={14} /> : available ? <Download size={14} /> : <RefreshCw size={14} />}
      </span>
    </button>
    <span className="sr-only" role="status" aria-live="polite">
      {state.status === "ready" ? `OpenPond ${state.version} is ready to install. Restart to update.` : upToDate ? "OpenPond is up to date." : ""}
    </span>
    {error ? <ErrorToast error={error} /> : null}
  </>;
}
