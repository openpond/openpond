import { Orientation, type SerializedDockview } from "dockview-react";
import { dockOptions } from "./dock-placement";
import { isWorkspaceTool, workspaceTool, workspaceToolIds, type WorkspaceToolId } from "./workspace-tools";

type Node = SerializedDockview["grid"]["root"];

// This arrangement operates only on open tools. It never launches a console,
// changes a resource selection or overwrites a named layout.
export function arrangeAroundChat(current: SerializedDockview, width: number, height: number): SerializedDockview | null {
  const gap = dockOptions.theme.gap;
  const capacity = Math.floor((height + gap) / (160 + gap));
  const open = workspaceToolIds.filter(id => current.panels[id] && id !== "chat");
  if (!current.panels.chat || !capacity || !open.length) return null;
  const left: WorkspaceToolId[] = [];
  const right: WorkspaceToolId[] = [];
  for (const id of open) {
    const position = workspaceTool(id).position;
    const preferred = position.endsWith("left") ? left : position.endsWith("right") ? right
      : left.length <= right.length ? left : right;
    const other = preferred === left ? right : left;
    (preferred.length >= capacity && other.length < capacity ? other : preferred).push(id);
  }
  if (open.length > 1 && !left.length) left.push(right.shift()!);
  if (open.length > 1 && !right.length) right.push(left.pop()!);

  const sides = [left, right].filter(side => side.length);
  const minimum = (ids: WorkspaceToolId[]) => Math.max(...ids.map(id => workspaceTool(id).width));
  const available = width - sides.length * gap;
  const extra = available - workspaceTool("chat").width - sides.reduce((sum, side) => sum + minimum(side), 0);
  if (extra < 0) return null;
  const sideWidth = (ids: WorkspaceToolId[]) => ids.length
    ? minimum(ids) + Math.min(360 - minimum(ids), Math.floor(extra / (sides.length + 1))) : 0;
  const active = current.activeGroup;
  function activeTool(node: Node): string | undefined {
    if (!Array.isArray(node.data)) return node.data.id === active ? node.data.activeView : undefined;
    for (const child of node.data) {
      const found = activeTool(child);
      if (found) return found;
    }
  }
  const selected = activeTool(current.grid.root);
  let activeGroup = "column-chat";
  function leaf(views: WorkspaceToolId[], size: number): Node {
    const id = "column-" + views[0];
    const activeView = selected && isWorkspaceTool(selected) && views.includes(selected) ? selected : views[0];
    if (activeView === selected) activeGroup = id;
    return { type: "leaf", size, data: { id, views, activeView } };
  }
  function column(ids: WorkspaceToolId[]): Node[] {
    if (!ids.length) return [];
    const size = sideWidth(ids);
    const count = Math.min(capacity, ids.length);
    if (count === 1) return [leaf(ids, size)];
    const usable = height - gap * (count - 1);
    const data = Array.from({ length: count }, (_, i) => leaf(
      ids.filter((_, index) => index % count === i),
      Math.round(usable * (i + 1) / count) - Math.round(usable * i / count),
    ));
    return [{ type: "branch", size, data }];
  }
  const data = [...column(left), leaf(["chat"], available - sideWidth(left) - sideWidth(right)), ...column(right)];
  return {
    panels: current.panels, activeGroup,
    grid: { width, height, orientation: Orientation.HORIZONTAL, root: { type: "branch", data } },
  };
}
