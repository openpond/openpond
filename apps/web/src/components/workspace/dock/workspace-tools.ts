import {
  Activity, Bot, CalendarClock, ChartColumnIncreasing, Code2, Database, FileDiff, FileOutput, FlaskConical, Folder, Globe2,
  Inbox, Layers3, ListChecks, Logs, MessageCircle, MessagesSquare, MessageSquare, Plug, Radio,
  Settings2, Shapes, SquareTerminal, type LucideIcon,
} from "lucide-react";
import { modelsLocation, type DesktopRoute, type ModelsPage, type ModelsRoute } from "../../labs/lab-primary-tab-state";

export type DockPosition = "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right";
type Tool = {
  label: string;
  Icon: LucideIcon;
  position: DockPosition;
  width: number;
  section: number;
  route?: DesktopRoute;
  launcher?: boolean;
  team?: boolean;
  shortcut?: false;
};

const models = (page: ModelsPage): DesktopRoute => ({
  kind: "models", route: modelsLocation(page, null, { area: "console" }),
});

export const workspaceTools = {
  chat: { label: "Chat", Icon: MessageCircle, position: "center", width: 320, section: 0 },
  conversations: { label: "Conversations", Icon: MessagesSquare, position: "left", width: 240, section: 0 },
  files: { label: "Files", Icon: Folder, position: "right", width: 360, section: 0 },
  editor: { label: "Editor", Icon: Code2, position: "center", width: 460, section: 0, shortcut: false },
  browser: { label: "Browser", Icon: Globe2, position: "right", width: 360, section: 0 },
  changes: { label: "Changes", Icon: FileDiff, position: "right", width: 360, section: 0 },
  models: { label: "Models", Icon: Layers3, position: "bottom-left", width: 320, section: 1, route: models("models") },
  benchmarks: { label: "Benchmarks", Icon: FlaskConical, position: "bottom-left", width: 320, section: 1, route: models("experiments") },
  datasets: { label: "Datasets", Icon: Database, position: "top-right", width: 320, section: 1, route: models("datasets") },
  graders: { label: "Graders", Icon: ListChecks, position: "bottom-right", width: 320, section: 1, route: models("graders") },
  results: { label: "Results", Icon: ChartColumnIncreasing, position: "bottom", width: 320, section: 1, route: { kind: "models", route: modelsLocation("experiments", null, { area: "console", collection: "results" }) } },
  serving: { label: "Serving", Icon: Radio, position: "right", width: 320, section: 1, shortcut: false, route: models("serving") },
  inbox: { label: "Inbox", Icon: Inbox, position: "right", width: 320, section: 2, route: models("inbox") },
  agents: { label: "Agents", Icon: Bot, position: "right", width: 320, section: 2 },
  automations: { label: "Automations", Icon: CalendarClock, position: "bottom-left", width: 320, section: 2, route: { kind: "view", view: "scheduled" } },
  activity: { label: "Activity", Icon: Activity, position: "bottom", width: 320, section: 2, shortcut: false, route: { kind: "settings", section: "usage" } },
  apps: { label: "Connected apps", Icon: Shapes, position: "right", width: 320, section: 3, shortcut: false, route: { kind: "view", view: "apps" } },
  providers: { label: "Providers", Icon: Plug, position: "right", width: 320, section: 3, shortcut: false, route: { kind: "settings", section: "providers" } },
  harness: { label: "Harness", Icon: Settings2, position: "right", width: 320, section: 3, shortcut: false, route: { kind: "settings", section: "harness" } },
  team: { label: "Team chat", Icon: MessageSquare, position: "right", width: 320, section: 2, route: { kind: "view", view: "team" }, team: true },
  terminal: { label: "Terminal", Icon: SquareTerminal, position: "bottom", width: 240, section: 2 },
  logs: { label: "Logs", Icon: Logs, position: "bottom", width: 240, section: 2, route: { kind: "settings", section: "diagnostics" } },
  beside: { label: "Chat beside", Icon: MessageCircle, position: "right", width: 320, section: 0, shortcut: false },
  details: { label: "Details", Icon: Layers3, position: "right", width: 320, section: 0, shortcut: false },
  outputs: { label: "Generated outputs", Icon: FileOutput, position: "right", width: 320, section: 0, shortcut: false, route: { kind: "view", view: "outputs" } },
  projects: { label: "Projects", Icon: Folder, position: "center", width: 320, section: 0, shortcut: false, route: { kind: "view", view: "projects" } },
  community: { label: "Communities", Icon: Globe2, position: "right", width: 320, section: 0, shortcut: false, route: { kind: "view", view: "community" } },
  overview: { label: "Overview", Icon: Activity, position: "center", width: 320, section: 0, shortcut: false, route: models("home") },
  help: { label: "Walkthroughs", Icon: Globe2, position: "center", width: 320, section: 0, shortcut: false, route: { kind: "view", view: "get-started" } },
} as const satisfies Record<string, Tool>;

export type WorkspaceToolId = keyof typeof workspaceTools;
export const workspaceToolIds = Object.keys(workspaceTools) as WorkspaceToolId[];
export function isWorkspaceTool(id: string): id is WorkspaceToolId {
  return Object.hasOwn(workspaceTools, id);
}
export function workspaceTool(id: WorkspaceToolId): Tool {
  return workspaceTools[id];
}

export function toolForModelRoute(route: ModelsRoute): WorkspaceToolId {
  switch (route.page) {
    case "get-started": return "help";
    case "home": return "overview";
    case "experiments":
      if (route.collection === "results" || route.executionKind) return "results";
      if (!route.resourceId || route.collection === "drafts") return "benchmarks";
      return ["overview", "configuration", "versions"].includes(route.detailTab ?? "") ? "benchmarks" : "results";
    case "tasks":
    case "tasksets": return "datasets";
    case "rewards": return "graders";
    case "runs":
    case "evaluations": return "results";
    case "versions": return "models";
    case "labeling": return "inbox";
    default: return route.page;
  }
}

export function toolForRoute(route: DesktopRoute | null): WorkspaceToolId | null {
  if (!route || route.kind === "settings") return null;
  if (route.kind === "chat") return "chat";
  if (route.kind === "models") return toolForModelRoute(route.route);
  if (route.kind === "models_unavailable") return "overview";
  return route.view === "get-started" ? "help" : route.view === "scheduled" ? "automations" : route.view;
}

export const dockPositions: ReadonlyArray<[DockPosition, string]> = [
  ["top-left", "Top left"], ["top", "Top"], ["top-right", "Top right"],
  ["left", "Left"], ["center", "Center"], ["right", "Right"],
  ["bottom-left", "Bottom left"], ["bottom", "Bottom"], ["bottom-right", "Bottom right"],
];
