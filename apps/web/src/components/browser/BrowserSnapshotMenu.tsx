import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import { Camera, X } from "../icons";
import type { BrowserCaptureMode } from "@openpond/contracts/browser-snapshots";

export function BrowserSnapshotMenu({ available, busy, onCapture, onCancel }: {
  available: boolean; busy: boolean; onCapture(mode: BrowserCaptureMode): void; onCancel(): void;
}) {
  if (busy || !available) return (
    <button type="button" aria-label={busy ? "Cancel snapshot" : "Take snapshot"} disabled={!busy} onClick={onCancel}>
      {busy ? <X size={15} /> : <Camera size={15} />}
    </button>
  );
  return <WorkspaceCommandMenu label="Take snapshot" icon={<Camera size={15} />} actions={[
    { id: "page", label: "Full page snapshot", action: () => onCapture("page") },
    { id: "node", label: "Select an element…", action: () => onCapture("node") },
  ]} />;
}
