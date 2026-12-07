import type { Session } from "@openpond/contracts";
import { createContext, useContext } from "react";
import { modelsLocation, navigateDesktopRoute, type DesktopRoute, type ModelsRoute } from "../../labs/lab-primary-tab-state";
import type { SidebarProps } from "../../sidebar/Sidebar.types";

export type LiveTool = "files" | "browser" | "agents" | "changes" | "terminal";
export type WorkspaceTarget =
  | { kind: "route"; route: DesktopRoute }
  | { kind: "tool"; tool: LiveTool }
  | { kind: "beside"; sessionId?: string; session?: Session };

type LiveActions = Record<LiveTool, { show: () => void; hide?: () => void }>;

export function workspaceCommands({
  sidebar, actions, openBeside, visible, isCurrentOwner,
}: {
  sidebar: SidebarProps;
  isCurrentOwner: () => boolean;
  actions: LiveActions;
  visible: Partial<Record<LiveTool, boolean>>;
  openBeside: (sessionId?: string, session?: Session) => void;
}) {
  async function open(target: WorkspaceTarget): Promise<boolean> {
    if (!isCurrentOwner()) return false;
    if (target.kind === "tool") {
      actions[target.tool].show();
      return true;
    }
    if (target.kind === "beside") {
      openBeside(target.sessionId, target.session);
      return true;
    }
    const route = target.route;
    if (!await navigateDesktopRoute(route, "push", isCurrentOwner)) return false;
    sidebar.setSectionMenuOpen(null);
    if (route.kind === "models") {
      sidebar.setView("labs");
    } else if (route.kind === "view") {
      sidebar.setView(route.view);
    } else if (route.kind === "chat") {
      sidebar.setView("chat");
    }
    return true;
  }

  return {
    open,
    openResource: (route: ModelsRoute) => open({ kind: "route", route: { kind: "models", route } }),
    hide: (tool: LiveTool) => { if (isCurrentOwner()) actions[tool].hide?.(); },
    shown: (tool: LiveTool) => Boolean(visible[tool]),
    toggle(tool: LiveTool) {
      if (!isCurrentOwner()) return;
      if (visible[tool]) actions[tool].hide?.();
      else actions[tool].show();
    },
    overview: () => open({ kind: "route", route: { kind: "models", route: modelsLocation("home", null, { area: "console" }) } }),
  };
}

export const WorkspaceCommandsContext = createContext<ReturnType<typeof workspaceCommands> | null>(null);
export const useWorkspaceCommands = () => useContext(WorkspaceCommandsContext);
