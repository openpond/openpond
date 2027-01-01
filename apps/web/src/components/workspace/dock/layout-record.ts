import { Orientation, type SerializedDockview } from "dockview-react";
import { z } from "zod";
import { mergeTool, removeFromGeometry } from "./dock-geometry-migration";

// Only the grid and registry identifiers cross the storage boundary. Dockview
// params, titles, document contents and native handles belong to live owners.
const id = z.string().regex(/^[a-zA-Z0-9_.:@-]{1,160}$/).refine(value => !(value in Object.prototype));
export const savedCaseReference = z.string().max(8_000).refine(value => {
  if (id.safeParse(value).success) return true;
  try {
    const parts: unknown = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 3 &&
      [parts[0], parts[1], ...(parts[2] === null ? [] : [parts[2]])]
        .every(part => typeof part === "string" && Boolean(part.trim()) && !part.includes("\u0000")) && JSON.stringify(parts) === value;
  } catch { return false; }
});
const resumeReferences = z.record(id, z.string()).superRefine((values, ctx) => {
  for (const [key, value] of Object.entries(values)) {
    const schema = key.endsWith(".caseKey") ? savedCaseReference : id;
    if (!schema.safeParse(value).success) ctx.addIssue({ code: "custom", path: [key], message: "Invalid saved tool reference" });
  }
});
const ids = z.array(id).max(256).refine(values => new Set(values).size === values.length);
const rail = z.enum(["left", "right"]);
const retiredTools = new Set(["help", "overview", "activity", "apps", "providers", "connections", "projects"]);
const consolidatedTools: Record<string, string> = {
  files: "editor", community: "team", automations: "agents", changes: "editor",
  serving: "models",
};
const currentTools = (items: string[]) =>
  [...new Set(items.filter(item => !retiredTools.has(item)).map(item => consolidatedTools[item] ?? item))];
const currentRailSides = (sides: Record<string, DockRailSide>) =>
  Object.fromEntries(Object.entries(sides).filter(([tool]) => !retiredTools.has(tool))
    .map(([tool, side]) => [consolidatedTools[tool] ?? tool, side]));
const railSides = z.record(id, rail);
export type DockRailSide = z.output<typeof rail>;
const size = z.number().min(0).max(100000);
const panel = z.object({
  id, contentComponent: id.optional(), tabComponent: id.optional(),
  renderer: z.enum(["always", "onlyWhenVisible"]).optional(),
  minimumWidth: size.optional(), minimumHeight: size.optional(), pinned: z.boolean().optional(),
});
const group = z.object({
  id, views: ids, activeView: id.optional(), hideHeader: z.boolean().optional(),
});
type Node = SerializedDockview["grid"]["root"];

const gridRecord = z.object({
  grid: z.object({ width: size, height: size, orientation: z.enum(Orientation), root: z.unknown() }),
  panels: z.record(id, panel), activeGroup: id.optional(),
});
const nodeRecord = z.object({
  type: z.enum(["branch", "leaf"]), size: size.optional(), data: z.unknown(),
});
const childrenRecord = z.array(z.unknown()).max(256);

function geometry(value: unknown): SerializedDockview {
  const layout = gridRecord.parse(value);
  const groups = new Set<string>();
  const views = new Set<string>();
  function visit(input: unknown, depth: number): Node {
    if (depth > 32) throw Error("Layout is too deeply nested");
    const node = nodeRecord.parse(input);
    if (node.type === "branch") {
      const children = childrenRecord.parse(node.data);
      if (depth && !children.length) throw Error("Empty split");
      return { ...node, data: children.map(child => visit(child, depth + 1)) };
    }
    const data = group.parse(node.data);
    if (!depth || groups.has(data.id) || !data.views.length ||
        (data.activeView && !data.views.includes(data.activeView))) throw Error("Invalid group");
    groups.add(data.id);
    for (const key of data.views) {
      if (views.has(key) || layout.panels[key]?.id !== key) throw Error("Invalid panel reference");
      views.add(key);
    }
    return { ...node, data };
  }
  const root = visit(layout.grid.root, 0);
  if (views.size !== Object.keys(layout.panels).length || (layout.activeGroup && !groups.has(layout.activeGroup))) {
    throw Error("Inconsistent workspace layout");
  }
  return { ...layout, grid: { ...layout.grid, root } };
}

const layoutSnapshot = z.object({
  arrangement: z.enum(["Chat", "Research", "Develop"]).optional(),
  geometry: z.unknown().transform(geometry),
  order: ids, hidden: ids, pins: ids, railSides: railSides.optional(), customized: z.boolean(),
  placements: z.record(id, z.object({ group: id, position: z.enum(["center", "top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"]), width: size, height: size,
    reopen: z.object({
      neighbor: id.optional(), position: z.enum(["left", "right", "top", "bottom", "center"]),
      index: z.number().int().nonnegative().optional(),
    }).optional(),
  })),
  resume: resumeReferences,
});
export type WorkspaceLayout = z.output<typeof layoutSnapshot>;
export const snapshot = layoutSnapshot.transform(layout => {
  // Keep the last Connections tab, even though these cards no longer belong to the dock.
  const connections = ["apps", "providers"].reduce((current, tool) => current.geometry.panels[tool]
    ? mergeTool(current, tool, "connections", { "connections.section": tool }) : current, layout);
  const { resume } = connections;
  return {
    ...layout,
    geometry: [...retiredTools].reduce(removeFromGeometry, layout.geometry),
    order: layout.order.filter(tool => !retiredTools.has(tool)),
    hidden: layout.hidden.filter(tool => !retiredTools.has(tool)), pins: layout.pins.filter(tool => !retiredTools.has(tool)),
    ...(layout.railSides ? { railSides: Object.fromEntries(Object.entries(layout.railSides).filter(([tool]) => !retiredTools.has(tool))) } : {}),
    placements: Object.fromEntries(Object.entries(layout.placements)
      .filter(([tool]) => !retiredTools.has(tool))
      .map(([tool, placement]) => [tool, placement.reopen?.neighbor && retiredTools.has(placement.reopen.neighbor)
        ? { ...placement, reopen: { ...placement.reopen, neighbor: undefined } } : placement])),
    resume: Object.fromEntries(Object.entries(resume).filter(([key]) => {
      if (key === "connections.section") return resume[key] === "apps" || resume[key] === "providers";
      return !retiredTools.has(key.split(".")[0]!);
    })),
  };
}).transform(layout => {
  // The explorer now belongs to Editor. Keep its existing position and open
  // documents when a saved layout contained both cards.
  if (layout.resume["files.section"] === "outputs") {
    layout = mergeTool(layout, "files", "outputs", {});
  } else if (layout.geometry.panels.editor && layout.geometry.panels.files) {
    layout = { ...layout, geometry: removeFromGeometry(layout.geometry, "files") };
  }
  const route = (old: string, owner: string): Record<string, string> => {
    if (old === "serving") {
      const id = layout.resume["serving.modelId"];
      return { "models.page": "serving", "models.collection": "default", "models.area": "console", ...(id ? { "models.modelId": id } : {}) };
    }
    return { [owner + ".section"]: old === "automations" ? "scheduled" : old };
  };
  return Object.entries(consolidatedTools).reduce((current, [old, owner]) =>
    mergeTool(current, old, owner, route(old, owner)), layout);
});
// Saved names must stay on one line and exclude ASCII controls, including DEL.
// oxlint-disable-next-line no-control-regex
export const layoutName = z.string().trim().min(1).max(64).regex(/^[^\u0000-\u001f\u007f]+$/);
const saved = z.object({ id, name: layoutName, layout: snapshot });
// The list may contain sessions which are not in the current history page.
// Only references belong here. Message content and drafts have separate owners.
const tabIds = z.array(z.string().min(1).max(1024)).max(2048);
export const chatTabRecord = z.object({
  open: tabIds, pinned: tabIds, showDraft: z.boolean(),
});
export type ChatTabRecord = z.output<typeof chatTabRecord>;

export const layoutRecord = z.object({
  chatTabs: chatTabRecord.optional(),
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  shortcuts: z.object({ order: ids, hidden: ids, pins: ids.optional(), railSides: railSides.optional() }).transform(shortcuts => ({
    order: currentTools(shortcuts.order), hidden: currentTools(shortcuts.hidden),
    ...(shortcuts.pins ? { pins: currentTools(shortcuts.pins) } : {}),
    ...(shortcuts.railSides ? { railSides: currentRailSides(shortcuts.railSides) } : {}),
  })),
  current: snapshot.nullable(),
  arrangements: z.object({ Chat: snapshot.optional(), Research: snapshot.optional(), Develop: snapshot.optional() }).optional(),
  named: z.array(saved).max(100),
  undo: snapshot.nullable(),
});
export type LayoutRecord = z.output<typeof layoutRecord>;
export function initialRecord(): LayoutRecord {
  return { version: 1, revision: 0, shortcuts: { order: [], hidden: [] }, current: null, named: [], undo: null };
}
