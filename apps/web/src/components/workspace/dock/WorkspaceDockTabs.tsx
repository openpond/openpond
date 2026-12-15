import { createContext, useContext, useLayoutEffect, useRef } from "react";
import type { IDockviewHeaderActionsProps, IDockviewPanelHeaderProps } from "dockview-react";
import { Minimize2, MoreHorizontal, Plus, X } from "../../icons";
import { WorkspaceCommandMenu } from "../ui/WorkspaceFrame";
import { useWorkspaceDock } from "./workspace-dock-context";
import { isConsoleTool, isWorkspaceTool, workspaceTool, type WorkspaceToolId } from "./workspace-tools";

export function ToolTab({ api }: IDockviewPanelHeaderProps) {
  const dock = useWorkspaceDock();
  const id = api.id;
  const tool = isWorkspaceTool(id) ? workspaceTool(id) : undefined;
  if (!tool || !isWorkspaceTool(id)) return null;
  return <div className="workspace-dock-tab" data-dock-tab={id} tabIndex={0}
    onPointerDown={event => { if (!(event.target as HTMLElement).closest("button")) dock.startDrag(event, id, "tab"); }}
    onContextMenu={event => dock.openToolMenu(event, id, api.group.id)}
    onKeyDown={event => {
      dock.openToolMenu(event, id, api.group.id);
      if (event.target !== event.currentTarget || ![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      api.setActive();
    }}>
    <tool.Icon size={14} aria-hidden />
    <span className="catalog-text catalog-text-compact">{tool.label}</span>
    <button type="button" className="workspace-tab-close" aria-label={`Close ${tool.label} tab`}
      title={`Close ${tool.label}`}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); dock.close(id); }}>
      <X size={14} aria-hidden />
    </button>
  </div>;
}

export const ToolScopeLabels = createContext<Partial<Record<WorkspaceToolId, string>>>({});

export function ToolHeaderActions({ activePanel, group }: IDockviewHeaderActionsProps) {
  const dock = useWorkspaceDock();
  const scopeLabels = useContext(ToolScopeLabels);
  const id = activePanel?.id;
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = slot.current;
    if (!target || !id || !isWorkspaceTool(id)) return;
    const actions = dock.headerHost(id);
    target.append(actions);
    return () => { if (actions.parentElement === target) actions.remove(); };
  }, [id]);
  if (!id || !isWorkspaceTool(id)) return null;
  const name = workspaceTool(id).label;
  const scopeLabel = scopeLabels[id];
  const maximized = activePanel.api.isMaximized();
  return <div className="workspace-dock-header-actions">
    <div ref={slot} className="workspace-dock-header-slot" />
    <button type="button" className="app-tooltip" data-tooltip-placement="bottom" aria-label={`${name} placement`} data-tooltip={scopeLabel ? `${name} placement (${scopeLabel})` : `${name} placement`}
      onClick={event => dock.openToolMenu(event, id, group.id)}><MoreHorizontal size={16} /></button>
    {maximized && <button type="button" aria-label={`Restore ${name} layout`} className="app-tooltip" data-tooltip-placement="bottom"
      data-tooltip={`Restore ${name} layout`} onClick={() => dock.toggleFocus(id)}><Minimize2 size={14} /></button>}
    <button type="button" className="workspace-dock-close app-tooltip" data-tooltip-placement="bottom" aria-label={`Close ${name} panel`} data-tooltip={`Close ${name}`}
      onClick={() => dock.close(id)}><X size={16} aria-hidden /></button>
  </div>;
}

export function ToolAddTab({ group, panels }: IDockviewHeaderActionsProps) {
  const dock = useWorkspaceDock();
  const existing = new Set(panels.map(panel => panel.id));
  const actions = dock.tools.flatMap(id => {
    const { Icon, label, launcher } = workspaceTool(id);
    if (existing.has(id) || launcher || isConsoleTool(id)) return [];
    return [{ id, label, icon: <Icon size={14} aria-hidden />, description: dock.isOpen(id) ? "Move here" : undefined,
      action: () => dock.applyPlacement(id, { position: "center", group: group.id }) }];
  });
  if (!actions.length) return null;
  return <div className="workspace-dock-add-tab">
    <WorkspaceCommandMenu label="Add tab to this group" icon={<Plus size={15} />} actions={actions} searchable />
  </div>;
}
