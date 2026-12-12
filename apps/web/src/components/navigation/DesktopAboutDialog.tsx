import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";
import { ErrorToast } from "../common/ErrorToast";
import { AppDialog } from "../dialogs/AppDialog";

export function DesktopAboutDialog({ onClose }: { onClose: () => void }) {
  const runtime = useQuery({
    queryKey: ["desktop-about"],
    queryFn: async () => {
      if (!window.openpond?.getDesktopRuntimeInfo) throw new Error("Desktop version information is unavailable.");
      return window.openpond.getDesktopRuntimeInfo();
    },
    staleTime: Infinity,
    retry: false,
  });
  return createPortal(<AppDialog ariaLabel="About OpenPond" className="desktop-about-dialog"
    backdropClassName="desktop-about-backdrop" onClose={onClose}>
    <img src={OPENPOND_ICON_URL} alt="" width={56} height={56} />
    <h2>OpenPond</h2>
    {runtime.data ? <dl>
      <div><dt>Version</dt><dd>{runtime.data.version}</dd></div>
      <div><dt>Channel</dt><dd>{runtime.data.releaseChannel === "nightly" ? "Nightly" : "Stable"}</dd></div>
      {!runtime.data.packaged && <div><dt>Build</dt><dd>{runtime.data.devMode ? "Development" : "Unpackaged"}</dd></div>}
    </dl> : runtime.isPending ? <p role="status">Loading version…</p> : null}
    {runtime.error && <ErrorToast error={runtime.error}>
      <button type="button" className="training-text-button" onClick={() => void runtime.refetch()}>Retry</button>
    </ErrorToast>}
    <button type="button" className="training-button secondary" data-autofocus onClick={onClose}>Close</button>
  </AppDialog>, document.body);
}
