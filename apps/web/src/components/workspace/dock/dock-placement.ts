import { createDockview, Orientation, type DockviewApi, type AddPanelOptions, type SerializedDockview } from "dockview-react";
import { isWorkspaceTool, workspaceTool, type DockPosition, type WorkspaceToolId } from "./workspace-tools";

export const dockOptions = {
  defaultRenderer: "onlyWhenVisible",
  disableFloatingGroups: true,
  disableDnd: true,
  disableAutoResizing: true,
  theme: { name: "openpond", className: "workspace-dock-theme", gap: 6 },
} as const;

export type DockTarget = { position: DockPosition; group?: string; index?: number; intent?: "default" };
type Edge = "left" | "right" | "top" | "bottom";
const directions = { left: "left", right: "right", top: "above", bottom: "below" } as const;
const edgeDirection = (direction: Edge) => directions[direction];
export type DockSize = { width: number; height: number };

export function revealWorkspaceToolsTogether(
  ids: readonly WorkspaceToolId[],
  reveal: (id: WorkspaceToolId) => void,
  getGroup: (id: WorkspaceToolId) => ReturnType<DockviewApi["getGroup"]>,
  place: (id: WorkspaceToolId, target: DockTarget) => boolean,
) {
  const visible = new Set<WorkspaceToolId>(["chat"]);
  for (const id of ids) {
    reveal(id);
    const group = getGroup(id);
    if (group && group.panels.some(panel => panel.id !== id && isWorkspaceTool(panel.id) && visible.has(panel.id))) {
      // Split requested tools only when they fit. Leave unrelated tabs in place.
      if (!place(id, { group: group.id, position: "right" }) && !group.panels.some(panel => panel.id === "chat")) {
        place(id, { group: group.id, position: "bottom" });
      }
    }
    visible.add(id);
  }
}

export function addDefaultAutomations(view: DockviewApi) {
  const conversations = view.getPanel("conversations");
  if (conversations) addWorkspacePanel(view, "agents", { referenceGroup: conversations.group.id, direction: "below" });
  else placeWorkspacePanel(view, "agents", { position: "left" });
}

export function addDefaultChatLayout(view: DockviewApi, conversations: boolean) {
  const chat = addWorkspacePanel(view, "chat");
  if (conversations) placeWorkspacePanel(view, "conversations", { position: "left" });
  addDefaultAutomations(view);
  chat.api.setActive();
}

export function addWorkspacePanel(
  api: DockviewApi, id: WorkspaceToolId, position?: AddPanelOptions["position"], size?: DockSize,
) {
  const tool = workspaceTool(id);
  const direction = position?.direction;
  const horizontal = direction === "left" || direction === "right";
  const vertical = direction === "above" || direction === "below";
  return api.addPanel({
    id, title: tool.label, component: "tool", tabComponent: "tool",
    minimumWidth: tool.width, minimumHeight: 160,
    // A tab insertion applies Dockview's size hints to the existing group.
    // Seed only the axis that gains a split; the orthogonal size stays shared.
    initialWidth: horizontal ? size?.width || (tool.initialWidth ?? Math.max(tool.width, 360)) : undefined,
    initialHeight: vertical ? size?.height || Math.round(Math.max(180, Math.min(
      id === "results" ? 420 : 360, api.height * (id === "results" || tool.position.includes("-") ? 0.42 : 0.32),
    ))) : undefined,
    position,
  });
}

type Side = "left" | "right";
type End = "top" | "bottom";
type Group = DockviewApi["groups"][number];
const bottomTools = new Set<WorkspaceToolId>(["results", "terminal", "logs"]);

function measuredGroups(api: DockviewApi) {
  return api.groups.map(group => ({ group, rect: group.element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0);
}

function primaryGroup(api: DockviewApi) {
  const groups = measuredGroups(api);
  if (!groups.length) return api.groups[0];
  const left = Math.min(...groups.map(({ rect }) => rect.left));
  const right = Math.max(...groups.map(({ rect }) => rect.right));
  const top = Math.min(...groups.map(({ rect }) => rect.top));
  const bottom = Math.max(...groups.map(({ rect }) => rect.bottom));
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  return groups.find(({ rect }) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)?.group ??
    groups.reduce((largest, item) => item.rect.width * item.rect.height > largest.rect.width * largest.rect.height ? item : largest).group;
}

function sideAnchor(api: DockviewApi) {
  const chat = api.getPanel("chat")?.group;
  if (chat) {
    const groups = measuredGroups(api);
    const center = (Math.min(...groups.map(({ rect }) => rect.left)) + Math.max(...groups.map(({ rect }) => rect.right))) / 2;
    const bounds = chat.element.getBoundingClientRect();
    if (bounds.left <= center && bounds.right >= center) return chat;
  }
  return primaryGroup(api);
}

function sideGroups(api: DockviewApi, anchor: Group, side: Side, end: End) {
  const middle = anchor.element.getBoundingClientRect();
  return measuredGroups(api)
    .filter(({ rect }) => side === "left" ? rect.right <= middle.left + 1 : rect.left >= middle.right - 1)
    .sort((a, b) => {
      const outside = side === "left" ? a.rect.left - b.rect.left : b.rect.right - a.rect.right;
      if (Math.abs(outside) > 1) return outside;
      return end === "top" ? a.rect.top - b.rect.top : b.rect.bottom - a.rect.bottom;
    });
}

function defaultSide(position: DockPosition, id: WorkspaceToolId): { side: Side; end: End } | undefined {
  if (position === "left" || position === "right") return { side: position, end: id === "conversations" ? "top" : "bottom" };
  if (!position.includes("-")) return undefined;
  const [end, side] = position.split("-") as [End, Side];
  return { side, end };
}

function bottomGroup(api: DockviewApi, anchor: Group) {
  const middle = anchor.element.getBoundingClientRect();
  return measuredGroups(api).find(({ group, rect }) => rect.top >= middle.bottom - 1 &&
    group.panels.some(panel => isWorkspaceTool(panel.id) && bottomTools.has(panel.id)))?.group;
}

export function oppositeDefaultTarget(api: DockviewApi, target: DockTarget): DockTarget | undefined {
  if (target.intent !== "default" || target.group || !api.groups.length) return undefined;
  const left = target.position.endsWith("left");
  if (!left && !target.position.endsWith("right")) return undefined;
  const other = left ? "right" : "left";
  const position: DockPosition = target.position.startsWith("top-") ? `top-${other}`
    : target.position.startsWith("bottom-") ? `bottom-${other}` : other;
  return { position, intent: "default" };
}

export function defaultTabGroup(api: DockviewApi, id: WorkspaceToolId) {
  const anchor = sideAnchor(api);
  if (!anchor) return undefined;
  const position = workspaceTool(id).position;
  const side = defaultSide(position, id);
  if (side) {
    const closest = sideGroups(api, anchor, side.side, side.end)[0]?.group;
    if (closest) return closest.id;
  }
  if (position === "bottom" && bottomTools.has(id)) {
    const closest = bottomGroup(api, anchor);
    if (closest) return closest.id;
  }
  if (position === "center") return primaryGroup(api)?.id;
  const others = measuredGroups(api).filter(({ group }) => group !== anchor);
  if (side) others.sort((a, b) => side.side === "left" ? a.rect.left - b.rect.left : b.rect.right - a.rect.right);
  else others.sort((a, b) => position === "top" ? a.rect.top - b.rect.top : b.rect.bottom - a.rect.bottom);
  return (others[0]?.group ?? anchor).id;
}

export function placeWorkspacePanel(api: DockviewApi, id: WorkspaceToolId, target: DockTarget, size?: DockSize) {
  const source = api.getPanel(id);
  const primary = primaryGroup(api);
  const relative = target.group ? api.getGroup(target.group) : undefined;
  // A sole panel cannot form a split relative to the group it is about to remove.
  // A tab reorder keeps the group in place, regardless of its size.
  if (source && ((target.position === "center" && source.group === (relative ?? primary)) ||
    (source.group === relative && source.group.panels.length === 1))) {
    if (target.position === "center") source.api.moveTo({ group: source.group, position: "center", index: target.index });
    source.api.setActive();
    return source;
  }
  source?.api.close();
  if (!api.groups.length) return addWorkspacePanel(api, id, undefined, size);

  const group = target.group ? api.getGroup(target.group) : undefined;
  if (group && !target.position.includes("-")) return addWorkspacePanel(api, id, {
    referenceGroup: group.id,
    direction: target.position === "center" ? "within" : edgeDirection(target.position as Edge),
    index: target.index,
  }, size);
  const center = primary ? api.getGroup(primary.id) ?? primaryGroup(api) : primaryGroup(api);
  if (target.position === "center" && center) return addWorkspacePanel(api, id, {
    referenceGroup: center.id, direction: target.intent === "default" ? "right" : "within",
  }, size);

  const anchor = sideAnchor(api);
  const defaultPlacement = target.intent === "default";
  if (anchor && defaultPlacement && target.position === "bottom" && bottomTools.has(id)) {
    const neighbor = bottomGroup(api, anchor);
    if (neighbor) return addWorkspacePanel(api, id, { referenceGroup: neighbor.id, direction: "right" }, size);
  }
  const side = defaultPlacement || target.position.includes("-") ? defaultSide(target.position, id) : undefined;
  if (!side || !anchor) return addWorkspacePanel(api, id, { direction: edgeDirection(target.position as Edge) }, size);

  const outer = sideGroups(api, anchor, side.side, side.end)[0];
  if (!outer) return addWorkspacePanel(api, id, { direction: side.side }, size);
  return addWorkspacePanel(api, id, { referenceGroup: outer.group.id, direction: edgeDirection(side.end) }, size);
}

type GridNode = SerializedDockview["grid"]["root"];
const gap = dockOptions.theme.gap;
const orthogonal = (orientation: Orientation) => orientation === Orientation.HORIZONTAL ? Orientation.VERTICAL : Orientation.HORIZONTAL;

export function minDockSize(node: GridNode, orientation: Orientation): DockSize {
  if (!Array.isArray(node.data)) {
    return { width: Math.max(0, ...node.data.views.map(id => isWorkspaceTool(id) ? workspaceTool(id).width : 0)), height: 160 };
  }
  const sizes = node.data.map(child => minDockSize(child, orthogonal(orientation)));
  const gutters = Math.max(0, sizes.length - 1) * gap;
  return orientation === Orientation.HORIZONTAL
    ? { width: sizes.reduce((total, item) => total + item.width, gutters), height: Math.max(0, ...sizes.map(item => item.height)) }
    : { width: Math.max(0, ...sizes.map(item => item.width)), height: sizes.reduce((total, item) => total + item.height, gutters) };
}

// Dockview's nested minimums exclude its themed gaps. Fit the measured split
// to the same viewport using the visible group's minimum plus each divider.
function fitSplitSizes(node: GridNode, orientation: Orientation, bounds: DockSize): GridNode {
  if (!Array.isArray(node.data) || !node.data.length) return node;
  const axis = orientation === Orientation.HORIZONTAL ? "width" : "height";
  const next = orthogonal(orientation);
  const available = Math.floor(bounds[axis]) - (node.data.length - 1) * gap;
  const minimums = node.data.map(child => minDockSize(child, next)[axis]);
  const sizes = node.data.map((child, index) => Math.max(minimums[index]!, Math.round(child.size ?? minimums[index]!)));
  let excess = sizes.reduce((total, size) => total + size, -available);
  const flexible = sizes.map((size, index) => ({ index, available: size - minimums[index]! }))
    .sort((a, b) => b.available - a.available);
  for (const item of flexible) {
    if (excess <= 0) break;
    const shrink = Math.min(excess, item.available);
    sizes[item.index]! -= shrink;
    excess -= shrink;
  }
  if (excess < 0) sizes[flexible[0]!.index]! -= excess;
  return { ...node, data: node.data.map((child, index) => {
    const size = sizes[index]!;
    return { ...fitSplitSizes(child, next, { ...bounds, [axis]: size }), size };
  }) } as GridNode;
}

// Let the same Dockview allocator resolve source removal, empty groups, and
// constraints before applying the resulting layout to the visible workspace.
export function proposeDockPlacement(
  root: HTMLElement, geometry: SerializedDockview, id: WorkspaceToolId, target: DockTarget, size?: DockSize, viewport?: DockSize,
) {
  const { width, height } = viewport ?? root.getBoundingClientRect();
  if (!width || !height) return null;
  const simulation = document.createElement("div");
  simulation.className = "workspace-dock-simulation";
  simulation.style.width = width + "px";
  simulation.style.height = height + "px";
  simulation.setAttribute("aria-hidden", "true");
  root.append(simulation);
  const api = createDockview(simulation, {
    ...dockOptions,
    createComponent: () => ({ element: document.createElement("div"), init() {} }),
  });
  try {
    api.layout(width, height, true);
    loadDockGeometry(api, geometry);
    const existing = api.getPanel(id);
    if (target.group && target.position !== "center" &&
      existing?.group.id === target.group && existing.group.panels.length === 1) return null;
    const panel = placeWorkspacePanel(api, id, target, size);
    api.layout(width, height, true);
    const bounds = simulation.getBoundingClientRect();
    const minimumsFit = () => api.groups.every(group => {
      const box = group.element.getBoundingClientRect();
      const minWidth = Math.max(0, ...group.panels.map(item => isWorkspaceTool(item.id) ? workspaceTool(item.id).width : 0));
      return box.width >= Math.min(width, minWidth) - 1 && box.height >= Math.min(height, 160) - 1 &&
        box.left >= bounds.left - 1 && box.top >= bounds.top - 1 && box.right <= bounds.right + 1 && box.bottom <= bounds.bottom + 1;
    });
    let result = api.toJSON();
    if (!minimumsFit()) {
      const { root: split, orientation } = result.grid;
      const minimum = minDockSize(split, orientation);
      if (api.groups.length > 1 && (minimum.width > width || minimum.height > height)) return null;
      result = { ...result, grid: { ...result.grid, root: fitSplitSizes(split, orientation, { width, height }) } };
    }
    // Check the deserialized result because Dockview can round split sizes
    // again when applying the proposal at the same viewport dimensions.
    loadDockGeometry(api, result);
    const applied = api.getPanel(panel.id)?.group.element.getBoundingClientRect();
    if (!applied || !minimumsFit()) return null;
    return {
      geometry: result,
      rect: { x: applied.x - bounds.x, y: applied.y - bounds.y, width: applied.width, height: applied.height },
    };
  } finally {
    api.dispose();
    simulation.remove();
  }
}

export function loadDockGeometry(api: DockviewApi, geometry: SerializedDockview, include: (id: WorkspaceToolId) => boolean = () => true) {
  const panels = Object.fromEntries(Object.entries(geometry.panels).flatMap(([id, panel]) =>
    isWorkspaceTool(id) && include(id) && !workspaceTool(id).launcher
      ? [[id, { ...panel, minimumWidth: workspaceTool(id).width, contentComponent: "tool", tabComponent: "tool", title: workspaceTool(id).label }]] : [],
  ));
  const groups = new Set<string>();
  function clean(node: GridNode): GridNode | null {
    if (Array.isArray(node.data)) {
      const data = node.data.flatMap(child => {
        const result = clean(child);
        return result ? [result] : [];
      });
      return data.length ? { ...node, data } : null;
    }
    const views = node.data.views.filter(id => Object.hasOwn(panels, id));
    if (!views.length) return null;
    groups.add(node.data.id);
    const activeView = node.data.activeView && views.includes(node.data.activeView) ? node.data.activeView : views[0];
    return { ...node, data: { ...node.data, views, activeView } };
  }
  const root = clean(geometry.grid.root) ?? { type: "branch", data: [] };
  const activeGroup = geometry.activeGroup && groups.has(geometry.activeGroup) ? geometry.activeGroup : undefined;
  const { width, height, orientation } = geometry.grid;
  api.fromJSON({ grid: { width, height, orientation, root }, panels, activeGroup }, { reuseExistingPanels: true });
  if (api.width === geometry.grid.width && api.height === geometry.grid.height) {
    restoreSplitSizes(api, root, geometry.grid.orientation);
  }
}

// Dockview equalizes siblings when a group disappears. Give the freed space
// to its larger neighbor and preserve the other dividers without remounting tools.
export function closeDockPanel(view: DockviewApi, id: WorkspaceToolId) {
  const panel = view.getPanel(id);
  if (!panel) return;
  const groupId = panel.group.id;
  const grid = panel.group.panels.length === 1 && !view.hasMaximizedGroup() ? view.toJSON().grid : null;
  panel.api.close();
  if (!grid || view.getGroup(groupId)) return;

  function resizeParent(node: GridNode, orientation: Orientation): void {
    if (!Array.isArray(node.data)) return;
    const index = node.data.findIndex(child => !Array.isArray(child.data) && child.data.id === groupId);
    if (index < 0) {
      for (const child of node.data) resizeParent(child, orthogonal(orientation));
      return;
    }
    if (node.data.length < 3) return;
    const children = [...node.data];
    const [removed] = children.splice(index, 1);
    const left = children[index - 1];
    const right = children[index];
    const neighbor = !right || (left && (left.size ?? 0) >= (right.size ?? 0)) ? index - 1 : index;
    const recipient = children[neighbor];
    if (!recipient?.size || !removed?.size) return;
    children[neighbor] = { ...recipient, size: recipient.size + removed.size + gap };
    restoreSplitSizes(view, { ...node, data: children }, orientation);
  }
  resizeParent(grid.root, grid.orientation);
}

// The grid JSON uses the measured child size. Dockview's proportional
// deserialization can round it again when gaps are present. Correct each
// adjacent split at its recorded viewport before restoring the inner splits.
function restoreSplitSizes(api: DockviewApi, node: GridNode, orientation: Orientation) {
  if (!Array.isArray(node.data)) return;
  const axis = orientation === Orientation.HORIZONTAL ? "width" : "height";
  const next = orthogonal(orientation);
  // A group resize addresses its nearest split on this axis. A descendant
  // inside another split on the same axis would resize the wrong divider.
  function spanningGroup(child: GridNode, direction: Orientation): string | undefined {
    if (!Array.isArray(child.data)) return child.data.id;
    if (direction === orientation && child.data.length > 1) return undefined;
    for (const nextChild of child.data) {
      const id = spanningGroup(nextChild, orthogonal(direction));
      if (id) return id;
    }
    return undefined;
  }
  for (const child of node.data.slice(0, -1)) {
    const id = spanningGroup(child, next);
    const group = id ? api.getGroup(id) : undefined;
    if (group && child.size !== undefined && group.api[axis] !== child.size) {
      group.api.setSize({ [axis]: child.size });
    }
  }
  for (const child of node.data) restoreSplitSizes(api, child, next);
}
