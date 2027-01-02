import Radio from "lucide-react/dist/esm/icons/radio.js";
import {
  Network, Activity, ChartColumnIncreasing, Code2, Database, FlaskConical, Folder, Globe2,
  Inbox, Layers3, ListChecks, Logs, MessageCircle, MessagesSquare, MessageSquare,
  Settings2, SquareTerminal, type LucideIcon,
} from "../../startup-icons";
import { modelsLocation, type DesktopRoute, type ModelsPage, type ModelsRoute } from "../../labs/lab-primary-tab-state";

export type DockPosition = "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right";
type Tool = {
  label: string;
  Icon: LucideIcon;
  position: DockPosition;
  width: number;
  initialWidth?: number;
  section: number;
  route?: DesktopRoute;
  launcher?: boolean;
  team?: boolean;
  shortcut?: false;
  internal?: boolean;
};

const models = (page: ModelsPage): DesktopRoute => ({
  kind: "models", route: modelsLocation(page, null, { area: "console" }),
});

export const workspaceTools = {
  chat: { label: "Chat", Icon: MessageCircle, position: "center", width: 320, section: 0 },
  conversations: { label: "Conversations", Icon: MessagesSquare, position: "left", width: 240, initialWidth: 320, section: 0 },
  outputs: { label: "Files", Icon: Folder, position: "right", width: 360, section: 0, shortcut: false, route: { kind: "view", view: "outputs" } },
  editor: { label: "Editor", Icon: Code2, position: "center", width: 460, section: 0, shortcut: false },
  browser: { label: "Browser", Icon: Globe2, position: "right", width: 360, section: 0 },
  models: { label: "Models", Icon: Layers3, position: "bottom-left", width: 320, section: 1,
    route: { kind: "models", route: modelsLocation("models") } },
  architecture: { label: "Architecture", Icon: Network, position: "right", width: 280, initialWidth: 500, section: 1,
    route: { kind: "models", route: modelsLocation("models", null, { detailTab: "architecture" }) } },
  benchmarks: { label: "Benchmarks", Icon: FlaskConical, position: "bottom-left", width: 320, section: 1, route: models("experiments") },
  datasets: { label: "Datasets", Icon: Database, position: "top-right", width: 320, section: 1, route: models("datasets") },
  graders: { label: "Graders", Icon: ListChecks, position: "bottom-right", width: 320, section: 1, route: models("graders") },
  results: { label: "Results", Icon: ChartColumnIncreasing, position: "bottom", width: 320, section: 1, route: { kind: "models", route: modelsLocation("experiments", null, { area: "console", collection: "results" }) } },
  inbox: { label: "Reviews", Icon: Inbox, position: "right", width: 320, section: 2, route: models("inbox") },
  live: { label: "Live", Icon: Radio, position: "right", width: 300, initialWidth: 360, section: 2 },
  agents: { label: "Activity", Icon: Activity, position: "right", width: 320, section: 2 },
  harness: { label: "Harness", Icon: Settings2, position: "right", width: 320, section: 3, shortcut: false, route: { kind: "settings", section: "harness" } },
  team: { label: "Team", Icon: MessageSquare, position: "center", width: 320, section: 2, route: { kind: "view", view: "team" } },
  terminal: { label: "Terminal", Icon: SquareTerminal, position: "bottom", width: 240, section: 2 },
  variables: { label: "Variables", Icon: ListChecks, position: "right", width: 320, section: 2, shortcut: false, internal: true },
  logs: { label: "Logs", Icon: Logs, position: "bottom", width: 240, section: 2, route: { kind: "settings", section: "diagnostics" } },
  beside: { label: "Split Chat", Icon: MessageCircle, position: "right", width: 320, section: 0, shortcut: false, internal: true },
  details: { label: "Details", Icon: Layers3, position: "right", width: 320, section: 0, shortcut: false },
} as const satisfies Record<string, Tool>;

export type WorkspaceToolId = keyof typeof workspaceTools;
export const consoleTools = ["terminal", "logs"] as const;
export function isConsoleTool(id: WorkspaceToolId): id is typeof consoleTools[number] {
  return id === "terminal" || id === "logs";
}
export const workspaceToolIds = Object.keys(workspaceTools) as WorkspaceToolId[];
export function isWorkspaceTool(id: string): id is WorkspaceToolId {
  return Object.hasOwn(workspaceTools, id);
}
export function workspaceTool(id: WorkspaceToolId): Tool {
  return workspaceTools[id];
}

export function toolForModelRoute(route: ModelsRoute): WorkspaceToolId {
  if (route.page === "models" && route.detailTab === "architecture") return "architecture";
  switch (route.page) {
    case "get-started":
    case "home": return "models";
    case "experiments":
      if (route.collection === "results" || route.executionKind) return "results";
      if (!route.resourceId || route.collection === "drafts") return "benchmarks";
      return ["overview", "configuration", "versions"].includes(route.detailTab ?? "") ? "benchmarks" : "results";
    case "tasks":
    case "tasksets": return "datasets";
    case "rewards": return "graders";
    case "runs": return route.collection === "new" || (route.collection === "default" && route.modelId && !route.resourceId) ? "models" : "results";
    case "evaluations": return "results";
    case "versions":
    case "serving": return "models";
    case "labeling": return "inbox";
    default: return route.page;
  }
}

export function toolForRoute(route: DesktopRoute | null): WorkspaceToolId | null {
  if (!route || route.kind === "settings") return null;
  if (route.kind === "chat") return "chat";
  if (route.kind === "models") return toolForModelRoute(route.route);
  if (route.kind === "models_unavailable") return "models";
  switch (route.view) {
    case "scheduled": return "agents";
    case "community": return "team";
    case "apps":
    case "projects": return null;
    default: return route.view;
  }
}

export const dockPositions: ReadonlyArray<[DockPosition, string]> = [
  ["top-left", "Top left"], ["top", "Top"], ["top-right", "Top right"],
  ["left", "Left"], ["center", "Center"], ["right", "Right"],
  ["bottom-left", "Bottom left"], ["bottom", "Bottom"], ["bottom-right", "Bottom right"],
];
