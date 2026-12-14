import { useContext } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal } from "../../icons";
import { WorkspaceCommandMenu, type ToolbarAction } from "../ui/WorkspaceFrame";
import { WorkspaceDockHeaderContext } from "./workspace-dock-context";

/**
 * A panel's view controls (filters, toggles, refresh) live in one menu in the panel header, beside search, so the
 * panel does not need a second toolbar row. Outside a dock panel it renders in place.
 */
export function PanelHeaderMenu({ label = "View options", icon, actions }: { label?: string; icon?: React.ReactNode; actions: ToolbarAction[] }) {
  const header = useContext(WorkspaceDockHeaderContext);
  if (!actions.length) return null;
  const menu = <WorkspaceCommandMenu label={label} icon={icon ?? <SlidersHorizontal size={15} />} actions={actions} />;
  return header ? createPortal(menu, header) : menu;
}

/** Places a control in the panel header, or renders it in place outside a dock panel. */
export function PanelHeaderSlot({ children }: { children: React.ReactNode }) {
  const header = useContext(WorkspaceDockHeaderContext);
  return header ? createPortal(children, header) : <>{children}</>;
}
