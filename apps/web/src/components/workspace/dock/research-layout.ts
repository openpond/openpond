import { Orientation, type SerializedDockview } from "dockview-react";
import { dockOptions, type DockSize } from "./dock-placement";
import { isWorkspaceTool, workspaceTool, type WorkspaceToolId } from "./workspace-tools";

type Node = SerializedDockview["grid"]["root"];
const gap = dockOptions.theme.gap;
const minimumHeight = 160;
const inputTools = new Set<WorkspaceToolId>(["models", "benchmarks", "datasets", "graders"]);

export function researchInputs(layout: SerializedDockview): WorkspaceToolId[] | null {
  const root = layout.grid.root.data;
  if (layout.grid.orientation !== Orientation.HORIZONTAL || !Array.isArray(root) || root.length !== 2) return null;
  const [chat, right] = root;
  if (!chat || Array.isArray(chat.data) || chat.data.id !== "research-chat" || chat.data.views.length !== 1 ||
      !right || !Array.isArray(right.data) || right.data.length !== 2) return null;
  const [inputs, results] = right.data;
  if (!inputs || !results || Array.isArray(results.data) || results.data.id !== "research-results" || results.data.views.length !== 1) return null;
  const groups = Array.isArray(inputs.data) ? inputs.data : [inputs];
  if (groups.some(group => Array.isArray(group.data) || !group.data.id.startsWith("research-input-"))) return null;
  const tools = groups.flatMap(group => Array.isArray(group.data) ? [] : group.data.views);
  if (Object.keys(layout.panels).length !== tools.length + 2 || !tools.every(isWorkspaceTool) || !tools.every(id => inputTools.has(id))) return null;
  return tools;
}

export function researchSize(tools: readonly WorkspaceToolId[]): DockSize {
  const inputWidth = Math.max(workspaceTool("results").width, ...tools.map(id => workspaceTool(id).width));
  return {
    width: workspaceTool("chat").width + Math.min(2, tools.length) * (inputWidth + gap),
    height: minimumHeight * 2 + gap,
  };
}

export function researchLayout(panels: SerializedDockview["panels"], tools: readonly WorkspaceToolId[], viewport: DockSize, selected: string = "chat"): SerializedDockview {
  const width = Math.floor(viewport.width);
  const height = Math.floor(viewport.height);
  const chatMinimum = workspaceTool("chat").width;
  const inputMinimum = Math.max(workspaceTool("results").width, ...tools.map(id => workspaceTool(id).width));
  let activeGroup = "research-chat";
  function leaf(id: string, views: WorkspaceToolId[], size: number): Node {
    const activeView = isWorkspaceTool(selected) && views.includes(selected) ? selected : views[0];
    if (activeView === selected) activeGroup = id;
    return { type: "leaf", size, data: { id, views, activeView } };
  }
  let data: Node[];
  if (width < chatMinimum + gap + inputMinimum) {
    data = [leaf("research-chat", ["chat", ...tools, "results"], width)];
  } else {
    const chatWidth = Math.max(chatMinimum, Math.min(Math.round(width * .29), width - gap - inputMinimum));
    const sideWidth = width - gap - chatWidth;
    const chat = leaf("research-chat", ["chat"], chatWidth);
    if (height < minimumHeight * 2 + gap) {
      data = [chat, leaf("research-right", [...tools, "results"], sideWidth)];
    } else {
      const count = Math.min(2, tools.length, Math.floor((width - chatMinimum) / (inputMinimum + gap)));
      const rightWidth = Math.max(sideWidth, count * inputMinimum + (count - 1) * gap);
      chat.size = width - gap - rightWidth;
      const topHeight = Math.max(minimumHeight, Math.min(height - gap - minimumHeight, Math.round(height * .575)));
      const usableWidth = rightWidth - (count - 1) * gap;
      // Give the primary research table room for more columns. Keep both
      // groups above their minimum where the window just fits two columns.
      const primaryWidth = count === 2
        ? Math.max(inputMinimum, Math.min(usableWidth - inputMinimum, Math.round(usableWidth * .64)))
        : usableWidth;
      const row = Array.from({ length: count }, (_, index) => {
        const start = Math.floor(tools.length * index / count);
        const end = Math.floor(tools.length * (index + 1) / count);
        const size = index === 0 ? primaryWidth : usableWidth - primaryWidth;
        return leaf(`research-input-${index}`, tools.slice(start, end), size);
      });
      const top = count === 1 ? { ...row[0]!, size: topHeight } : { type: "branch" as const, size: topHeight, data: row };
      data = [chat, { type: "branch", size: rightWidth, data: [top, leaf("research-results", ["results"], height - gap - topHeight)] }];
    }
  }
  return { panels, activeGroup, grid: { width, height, orientation: Orientation.HORIZONTAL, root: { type: "branch", data } } };
}
