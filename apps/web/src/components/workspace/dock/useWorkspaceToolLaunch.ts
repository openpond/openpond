import { useRef } from "react";
import { modelsPath, navigateDesktopRoute, type ModelsRoute } from "../../labs/lab-primary-tab-state";
import type { SidebarProps } from "../../sidebar/Sidebar.types";
import { toolForModelRoute, workspaceTool, type WorkspaceToolId } from "./workspace-tools";

type ToolScope = Pick<SidebarProps, "relatedWorkspaceTools" | "isWorkspaceToolFixed" | "workspaceToolRoute" | "selectedSessionId">;

function contextualRoute(scope: ToolScope, id: WorkspaceToolId): ModelsRoute | undefined {
  const base = workspaceTool(id).route;
  if (base?.kind !== "models") return;
  const links = scope.relatedWorkspaceTools?.filter(link => toolForModelRoute(link.route) === id) ?? [];
  const page = base.route.page;
  const fixedPage = [page, ...links.map(link => link.route.page)].find(candidate => scope.isWorkspaceToolFixed?.(candidate));
  const fixed = fixedPage && scope.workspaceToolRoute?.(fixedPage);
  if (fixed && toolForModelRoute(fixed) === id) return fixed;
  if (links.length === 1) return links[0].route;
  if (links.length > 1) {
    const collection = scope.workspaceToolRoute?.(page);
    if (collection && toolForModelRoute(collection) === id) return collection;
  }
}

export function useWorkspaceToolLaunch(scope: ToolScope, isCurrentOwner: () => boolean) {
  const current = useRef(scope);
  current.current = scope;

  return function openContextualTool(id: WorkspaceToolId, reveal: () => void) {
    const route = contextualRoute(scope, id);
    if (!route) return false;

    const destination = modelsPath(route);
    const previousAddress = window.location.href;
    const sameConversation = () => isCurrentOwner() && current.current.selectedSessionId === scope.selectedSessionId;
    void navigateDesktopRoute({ kind: "models", route }, "push", () => {
      if (!sameConversation()) return false;
      const latest = contextualRoute(current.current, id);
      return Boolean(latest && modelsPath(latest) === destination);
    }).then(opened => {
      // A changed address activates the panel through the shell's route listener.
      if (opened && window.location.href === previousAddress && sameConversation()) reveal();
    });
    return true;
  };
}
