import type { SerializedDockview } from "dockview-react";
import type { WorkspaceLayout } from "./workspace-layouts";

export function mergeTool(
  layout: WorkspaceLayout,
  old: string,
  owner: string,
  route: Record<string, string>,
): WorkspaceLayout {
  const original = layout.geometry;
  type Node = SerializedDockview["grid"]["root"];
  const active = (node: Node): boolean =>
    Array.isArray(node.data)
      ? node.data.some(active)
      : node.data.id === original.activeGroup && node.data.activeView === old;
  const useOld = Boolean(original.panels[old]) && (!original.panels[owner] || active(original.grid.root));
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
  const panels = { ...base.panels };
  if (useOld) panels[owner] = { ...base.panels[old], id: owner };
  delete panels[old];
  const placements = { ...layout.placements };
  if (useOld && placements[old]) placements[owner] = placements[old];
  delete placements[old];
  for (const [id, placement] of Object.entries(placements)) {
    const neighbor = placement.reopen?.neighbor;
    if (neighbor === old && placement.reopen) {
      placements[id] = { ...placement, reopen: { ...placement.reopen, neighbor: id === owner ? undefined : owner } };
    }
  }
  const resume = Object.fromEntries(Object.entries(layout.resume).filter(([key]) =>
    !key.startsWith(old + ".") && (!useOld || !key.startsWith(owner + "."))));
  if (useOld) Object.assign(resume, route);
  const railSides = { ...layout.railSides };
  if (useOld && railSides[old]) railSides[owner] = railSides[old];
  delete railSides[old];
  return {
    ...layout,
    placements,
    railSides,
    order: [...new Set(layout.order.map(rename))],
    hidden: [...new Set(layout.hidden.map(rename))],
    pins: [...new Set(layout.pins.map(rename))],
    resume,
    geometry: { ...base, panels, grid: { ...base.grid, root: visit(base.grid.root) } },
  };
}

export function removeFromGeometry(geometry: SerializedDockview, id: string): SerializedDockview {
  if (!geometry.panels[id]) return geometry;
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
