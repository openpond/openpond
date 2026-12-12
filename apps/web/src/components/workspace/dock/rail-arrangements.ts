import type { WorkspaceToolId } from "./workspace-tools";

export type RailArrangement = "Chat" | "Research" | "Develop";

/**
 * Which pinned shortcuts each arrangement shows in the rails. A tool you have opened always shows, wherever it
 * lives, so this only decides which pinned shortcuts are worth the space for the work the arrangement is for.
 * Console tools (Terminal and Logs) are not listed because they always show.
 */
export const arrangementRailTools: Record<RailArrangement, ReadonlySet<WorkspaceToolId>> = {
  Chat: new Set<WorkspaceToolId>(["chat", "conversations", "agents", "team", "inbox", "browser"]),
  Research: new Set<WorkspaceToolId>(["chat", "conversations", "agents", "inbox", "models", "benchmarks", "datasets", "graders", "results", "architecture"]),
  Develop: new Set<WorkspaceToolId>(["chat", "conversations", "agents", "files", "editor", "browser", "details"]),
};
