import { Orientation, type SerializedDockview } from "dockview-react";
import { z } from "zod";

// Only the grid and registry identifiers cross the storage boundary. Dockview
// params, titles, document contents and native handles belong to live owners.
const id = z.string().regex(/^[a-zA-Z0-9_.:@-]{1,160}$/).refine(value => !(value in Object.prototype));
const ids = z.array(id).max(256).refine(values => new Set(values).size === values.length);
const rail = z.enum(["left", "right"]);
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

export const snapshot = z.object({
  arrangement: z.enum(["Chat", "Research", "Develop"]).optional(),
  geometry: z.unknown().transform(geometry),
  order: ids, hidden: ids, pins: ids, railSides: railSides.optional(), customized: z.boolean(),
  placements: z.record(id, z.object({ group: id, position: z.enum(["center", "top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"]), width: size, height: size,
    reopen: z.object({
      neighbor: id.optional(), position: z.enum(["left", "right", "top", "bottom", "center"]),
      index: z.number().int().nonnegative().optional(),
    }).optional(),
  })),
  resume: z.record(id, id),
});
export type WorkspaceLayout = z.output<typeof snapshot>;
// Saved names must stay on one line and exclude ASCII controls, including DEL.
// oxlint-disable-next-line no-control-regex
export const layoutName = z.string().trim().min(1).max(64).regex(/^[^\u0000-\u001f\u007f]+$/);
const saved = z.object({ id, name: layoutName, layout: snapshot });
export const layoutRecord = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  shortcuts: z.object({ order: ids, hidden: ids, pins: ids.optional(), railSides: railSides.optional() }),
  current: snapshot.nullable(),
  named: z.array(saved).max(100),
  undo: snapshot.nullable(),
});
export type LayoutRecord = z.output<typeof layoutRecord>;
export function initialRecord(): LayoutRecord {
  return { version: 1, revision: 0, shortcuts: { order: [], hidden: [] }, current: null, named: [], undo: null };
}
