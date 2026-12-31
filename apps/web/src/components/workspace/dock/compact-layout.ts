import { Orientation, type SerializedDockview } from "dockview-react";
import { isWorkspaceTool, workspaceTool } from "./workspace-tools";
import { dockOptions, minDockSize, type DockSize } from "./dock-placement";

type Node = SerializedDockview["grid"]["root"];
const gap = dockOptions.theme.gap;

function leaves(node: Node): Node[] {
  return Array.isArray(node.data) ? node.data.flatMap(leaves) : [node];
}

// Keep deliberately grouped tabs together. Reflow whole cards into rows before
// borrowing tab space, leaving the original desktop geometry untouched.
export function compactLayout(original: SerializedDockview, bounds: DockSize, selected?: string, maxRows = Infinity): SerializedDockview {
  const width = Math.floor(bounds.width), height = Math.floor(bounds.height);
  const cards = leaves(original.grid.root);
  if (!cards.length) return original;
  const minimums = cards.map(card => minDockSize(card, Orientation.HORIZONTAL));
  const columns = Math.max(1, Math.floor((width + gap) / (Math.max(...minimums.map(m => m.width)) + gap)));
  const rows = Math.min(maxRows, Math.max(1, Math.floor((height + gap) / (minimums[0]!.height + gap))));
  let count = Math.min(cards.length, columns * rows);
  let columnSizes: number[] | undefined;
  // A wide editor need not impose its minimum on every other column.
  // Stack the widest cards together when that avoids merging any groups.
  if (count < cards.length) {
    const ordered = cards.map((card, index) => ({ card, width: minimums[index]!.width }))
      .sort((a, b) => b.width - a.width);
    const widths = ordered.filter((_, index) => index % rows === 0).map(item => item.width);
    const spare = width - widths.reduce((sum, size) => sum + size, (widths.length - 1) * gap);
    if (spare >= 0) {
      cards.splice(0, cards.length, ...ordered.map(item => item.card));
      count = cards.length;
      columnSizes = widths.map((size, i) => size + Math.floor(spare / widths.length) + Number(i < spare % widths.length));
    }
  }
  const usedColumns = columnSizes?.length ?? Math.min(columns, count);
  let activeGroup: string | undefined;
  const chat = cards.findIndex(item => !Array.isArray(item.data) && item.data.views.includes("chat"));
  if (chat >= count) cards.unshift(...cards.splice(chat, 1));
  const groups = cards.slice(0, count).map(card => {
    if (Array.isArray(card.data)) throw new Error("Expected a panel group");
    return { ...card, data: { ...card.data, views: [...card.data.views] } };
  });
  // Prefer related tools over covering Chat or Conversations on narrow windows.
  for (const extra of cards.slice(count)) {
    if (Array.isArray(extra.data)) continue;
    const tool = extra.data.views[0];
    const section = tool && isWorkspaceTool(tool) ? workspaceTool(tool).section : undefined;
    const cost = ({ data: { views } }: typeof groups[number]) =>
      (views.includes("chat") ? 1000 : views.includes("conversations") ? 100 : 0) +
      (views.some(id => isWorkspaceTool(id) && workspaceTool(id).section === section) ? 0 : 10) + views.length;
    const destination = groups.reduce((best, candidate) => cost(candidate) < cost(best) ? candidate : best);
    destination.data.views.push(...extra.data.views);
  }
  const cells = groups.map((card): Node => {
    const { views } = card.data;
    const activeView = selected && views.includes(selected) ? selected : card.data.activeView;
    if (activeView === selected) activeGroup = card.data.id;
    return { ...card, data: { ...card.data, views, activeView } };
  });
  const share = (total: number, n: number, i: number) =>
    Math.floor((total + gap) * (i + 1) / n) - Math.floor((total + gap) * i / n) - gap;
  const data = Array.from({ length: usedColumns }, (_, i): Node => {
    const column = columnSizes ? cells.slice(i * rows, (i + 1) * rows)
      : cells.slice(Math.floor(i * count / usedColumns), Math.floor((i + 1) * count / usedColumns));
    const size = columnSizes?.[i] ?? share(width, usedColumns, i);
    return column.length === 1 ? { ...column[0]!, size } : {
      type: "branch", size, data: column.map((card, j) => ({ ...card, size: share(height, column.length, j) })),
    };
  });
  return { panels: original.panels, activeGroup, grid: { width, height, orientation: Orientation.HORIZONTAL, root: { type: "branch", data } } };
}
