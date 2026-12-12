import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Archive, EllipsisVertical, Pin } from "../icons";
import { useAppToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { WorkspaceActionButton, WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";

type RowState = "pinned" | "archived";
const changeEvent = "openpond:catalog-row-organization";
const empty = "{}";

function readStates(value: string): Record<string, RowState> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, RowState>;
  } catch { /* Treat unreadable device preferences as empty. */ }
  return {};
}

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useCatalogRowOrganization(kind: "dataset" | "model") {
  const { owner, projectKey } = useProjectMemberships();
  const toast = useAppToast();
  const key = `openpond:catalog-row-organization:${JSON.stringify([kind, owner, projectKey])}`;
  const [archiveScope, setArchiveScope] = useState<string | null>(null);
  const showArchived = archiveScope === key;
  const snapshot = useCallback(() => {
    try { return window.localStorage.getItem(key) ?? empty; }
    catch { return empty; }
  }, [key]);
  const rows = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => {
    const states = readStates(rows);
    function setState(id: string, state?: RowState) {
      const next = readStates(snapshot());
      if (state) next[id] = state;
      else delete next[id];
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
        window.dispatchEvent(new Event(changeEvent));
      } catch {
        toast?.("Could not save the list preference on this device.", "error");
      }
    }
    return {
      showArchived,
      toggleArchive: () => setArchiveScope(showArchived ? null : key),
      hasArchived: Object.values(states).includes("archived"),
      includes: (id: string) => (states[id] === "archived") === showArchived,
      pinOrder: (left: string, right: string) => Number(states[right] === "pinned") - Number(states[left] === "pinned"),
      state: (id: string) => states[id],
      setState,
    };
  }, [rows, showArchived, key, snapshot, toast]);
}

export type CatalogRowOrganization = ReturnType<typeof useCatalogRowOrganization>;

export function CatalogArchiveToggle({ organization }: { organization: CatalogRowOrganization }) {
  if (!organization.showArchived && !organization.hasArchived) return null;
  return <WorkspaceActionButton label={organization.showArchived ? "Show active items" : "Show archived items"}
    icon={<Archive size={15} />} active={organization.showArchived} action={organization.toggleArchive} />;
}

export function CatalogRowPin({ pinned }: { pinned: boolean }) {
  return pinned ? <span className="catalog-row-pin" role="img" aria-label="Pinned"><Pin size={12} aria-hidden /></span> : null;
}

export function CatalogRowMenu({ id, name, organization }: { id: string; name: string; organization: CatalogRowOrganization }) {
  const state = organization.state(id);
  const actions = state === "archived" ? [
    { id: "restore", label: "Restore to list", action: () => organization.setState(id) },
  ] : [
    { id: "pin", label: state === "pinned" ? "Unpin" : "Pin to top", action: () => organization.setState(id, state === "pinned" ? undefined : "pinned") },
    { id: "archive", label: "Archive from list", action: () => organization.setState(id, "archived") },
  ];
  return <div className="catalog-row-menu" onClick={event => event.stopPropagation()}>
    <WorkspaceCommandMenu label={`Actions for ${name}`} icon={<EllipsisVertical size={14} />} actions={actions} />
  </div>;
}
