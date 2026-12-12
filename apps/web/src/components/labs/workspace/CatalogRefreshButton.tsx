import { RefreshCw } from "../../icons";
import { useErrorToast } from "../../../app/AppToastContext";
import { WorkspaceActionButton, type ToolbarAction } from "../../workspace/ui/WorkspaceFrame";
import type { CatalogStatus } from "./workspace-transport";

export type CatalogRefreshInput = {
  label: string;
  snapshots: Array<CatalogStatus | undefined>;
  error?: boolean;
  fetching?: boolean;
  onRefresh: () => void;
};

/** Refresh as a menu action, with the same failure toast and status description as the toolbar button. */
export function useCatalogRefreshAction({ label, snapshots, error = false, fetching = false, onRefresh }: CatalogRefreshInput): ToolbarAction {
  const refreshFailed = snapshots.some(snapshot => snapshot?.refreshFailed);
  useErrorToast(refreshFailed ? `Could not refresh ${label}. Showing previously loaded rows.` : null);
  const refreshing = snapshots.some(snapshot => snapshot?.refreshing);
  const timestamps = snapshots.flatMap(snapshot => snapshot ? [Date.parse(snapshot.updatedAt)] : []);
  const updatedAt = timestamps.length ? Math.min(...timestamps) : null;
  const detail = updatedAt !== null && Number.isFinite(updatedAt) ? `Last updated ${new Date(updatedAt).toLocaleString()}` : undefined;
  const state = refreshing ? `Refreshing ${label}` : error || refreshFailed ? `The last refresh of ${label} failed` : detail;
  return { id: "refresh", label: `Refresh ${label}`, description: state, icon: <RefreshCw />, disabled: fetching || refreshing, action: onRefresh };
}

export function CatalogRefreshButton(props: CatalogRefreshInput) {
  const { label, snapshots, error = false, fetching = false, onRefresh } = props;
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
