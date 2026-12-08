import { MoreHorizontal } from "lucide-react";
import type { RelatedWorkspaceView } from "../labs/workspace/workspace-relations";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { isConsoleTool, toolForModelRoute, workspaceTool, type WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";

export function relatedToolAttention(id: WorkspaceToolId, visible: boolean, related?: readonly RelatedWorkspaceView[]) {
  if (visible || !related?.length) return undefined;
  const matches = related.filter(link => toolForModelRoute(link.route) === id);
  if (matches.length === 1) return matches[0].label;
  if (matches.length > 1) return `${matches.length} related items available`;
}

export function useDesktopToolActions(related?: readonly RelatedWorkspaceView[]): ToolbarAction[] {
  const dock = useWorkspaceDock();
  return [
    ...dock.tools.map(id => {
      const { label, Icon, launcher } = workspaceTool(id);
      const pinned = dock.pinned(id);
      const hint = relatedToolAttention(id, dock.isVisible(id), related);
      return {
        id, label, hint,
        icon: hint ? <span className="desktop-tools-context-icon">
          <Icon size={16} /><span className="desktop-rail-context-dot" />
        </span> : <Icon size={16} />,
        action: () => isConsoleTool(id) ? dock.toggle(id) : dock.open(id),
        shortcut: launcher || isConsoleTool(id) ? undefined : {
          visible: pinned,
          toggle: () => dock.pin(id),
          label: `Pin ${label} to a rail`,
          title: pinned ? "Remove rail pin" : "Pin to rail",
        },
      };
    }),
    { id: "show-all", label: "Show all tools", action: () => dock.showAll() },
    { id: "customize", label: "Customize rails", action: () => dock.openCustomize() },
    { id: "restore-default", label: "Reset workspace layout", action: () => dock.resetLayout() },
  ];
}

export function DesktopToolsMenu({ label = "Tools", triggerClassName, related }: {
  label?: string;
  triggerClassName?: string;
  related?: readonly RelatedWorkspaceView[];
}) {
  const actions = useDesktopToolActions(related);
  return <WorkspaceCommandMenu label={label} triggerClassName={triggerClassName} searchable icon={<MoreHorizontal size={17} />} actions={actions} />;
}
