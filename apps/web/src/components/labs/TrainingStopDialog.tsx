import { Square } from "lucide-react";
import { createPortal } from "react-dom";
import { ErrorToast } from "../common/ErrorToast";
import { AppDialog } from "../dialogs/AppDialog";
import "../../styles/training/training-stop-dialog.css";

export function TrainingStopDialog({ name, busy, disabled = false, changed = false, error, onClose, onConfirm }: {
  name?: string;
  busy: boolean;
  disabled?: boolean;
  changed?: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return createPortal(<AppDialog ariaLabel="Stop training?" className="training-stop-dialog"
    backdropClassName="training-stop-backdrop" onClose={onClose} dismissDisabled={busy}>
    <header className="training-stop-heading">
      <span className="training-stop-icon"><Square size={12} fill="currentColor" aria-hidden /></span>
      <div>
        <h2>Stop training?</h2>
        {name && <p className="training-stop-name">{name}</p>}
      </div>
    </header>
    <p>{changed ? "The training job changed. Go back to check its current state."
      : "This will cancel the run. A worker that has already started can take time to shut down."}</p>
    <ErrorToast error={error} />
    <footer className="training-stop-actions">
      <button data-autofocus type="button" disabled={busy} onClick={onClose}>Back</button>
      <button type="button" className="training-stop-confirm" disabled={busy || disabled || changed}
        onClick={onConfirm}>{busy ? "Requesting…" : "Confirm stop"}</button>
    </footer>
  </AppDialog>, document.body);
}
