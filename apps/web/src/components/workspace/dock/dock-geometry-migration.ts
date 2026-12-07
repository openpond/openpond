import type { SerializedDockview } from "dockview-react";
import type { WorkspaceLayout } from "./workspace-layouts";
import type { WorkspaceToolId } from "./workspace-tools";

export function mergeTool(
  layout: WorkspaceLayout,
  old: "outputs" | "community",
  owner: "files" | "team",
): WorkspaceLayout {
  const original = layout.geometry;
  if (!original.panels[old]) return layout;
  type Node = SerializedDockview["grid"]["root"];
  const active = (node: Node): boolean =>
    Array.isArray(node.data)
      ? node.data.some(active)
      : node.data.id === original.activeGroup && node.data.activeView === old;
  const useOld = !original.panels[owner] || active(original.grid.root);
  const base = original.panels[owner] ? removeFromGeometry(original, useOld ? owner : old) : original;
  const rename = (id: string) => (id === old ? owner : id);
  function visit(node: Node): Node {
    if (Array.isArray(node.data)) return { ...node, data: node.data.map(visit) };
    return {
      ...node,
      data: {
        ...node.data,
        views: node.data.views.map(rename),
        activeView: node.data.activeView && rename(node.data.activeView),
      },
    };
  }
  const panels = { ...base.panels, [owner]: { ...base.panels[useOld ? old : owner], id: owner } };
  delete panels[old];
  const placements = { ...layout.placements };
  if (useOld && placements[old]) placements[owner] = placements[old];
  delete placements[old];
  return {
    ...layout,
    placements,
    pins: [...new Set(layout.pins.map(rename))],
    resume: useOld ? { ...layout.resume, [owner + ".section"]: old } : layout.resume,
    geometry: { ...base, panels, grid: { ...base.grid, root: visit(base.grid.root) } },
  };
}

export function removeFromGeometry(geometry: SerializedDockview, id: WorkspaceToolId): SerializedDockview {
  const panels = { ...geometry.panels };
  delete panels[id];
  type Node = SerializedDockview["grid"]["root"];
  const remove = (node: Node): Node => {
    if (Array.isArray(node.data)) {
      const data = node.data
        .map(remove)
        .filter((child) => (Array.isArray(child.data) ? child.data : child.data.views).length);
      return { ...node, data };
    }
    const views = node.data.views.filter((view) => view !== id);
    return {
      ...node,
      data: {
        ...node.data,
        views,
        activeView: node.data.activeView === id ? views[0] : node.data.activeView,
      },
    };
  };
  const root = remove(geometry.grid.root);
  const groups = (node: Node): string[] =>
    Array.isArray(node.data) ? node.data.flatMap(groups) : [node.data.id];
  const activeGroup =
    geometry.activeGroup && groups(root).includes(geometry.activeGroup) ? geometry.activeGroup : undefined;
  return { ...geometry, grid: { ...geometry.grid, root }, panels, activeGroup };
}
