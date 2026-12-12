import { RefreshCw } from "lucide-react";
import { useErrorToast } from "../../../app/AppToastContext";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import type { CatalogStatus } from "./workspace-transport";

export function CatalogRefreshButton({ label, snapshots, error = false, fetching = false, onRefresh }: {
  label: string;
  snapshots: Array<CatalogStatus | undefined>;
  error?: boolean;
  fetching?: boolean;
  onRefresh: () => void;
}) {
  const refreshFailed = snapshots.some(snapshot => snapshot?.refreshFailed);
  useErrorToast(refreshFailed ? `Could not refresh ${label}. Showing previously loaded rows.` : null);
  const refreshing = snapshots.some(snapshot => snapshot?.refreshing);
  const action = `Refresh ${label}`;
  const timestamps = snapshots.flatMap(snapshot => snapshot ? [Date.parse(snapshot.updatedAt)] : []);
  const updatedAt = timestamps.length ? Math.min(...timestamps) : null;
  const detail = updatedAt !== null && Number.isFinite(updatedAt) ? ` Last updated ${new Date(updatedAt).toLocaleString()}.` : "";
  const state = refreshing ? `Refreshing ${label}.` : error || refreshFailed ? `The last refresh of ${label} failed.` : `${action}.`;
  return <WorkspaceActionButton label={action} description={`${state}${detail}`} icon={<RefreshCw />}
    busy={fetching || refreshing} disabled={fetching} action={onRefresh} />;
}
