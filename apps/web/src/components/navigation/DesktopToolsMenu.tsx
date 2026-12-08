import { MoreHorizontal } from "lucide-react";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { isConsoleTool, workspaceTool } from "../workspace/dock/workspace-tools";
import { WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";

export function useDesktopToolActions(): ToolbarAction[] {
  const dock = useWorkspaceDock();
  return [
    ...dock.tools.map(id => {
      const { label, Icon, launcher } = workspaceTool(id);
      const pinned = dock.pinned(id);
      return {
        id, label, icon: <Icon size={16} />, action: () => isConsoleTool(id) ? dock.toggle(id) : dock.open(id),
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

export function DesktopToolsMenu({ label = "Tools", triggerClassName }: { label?: string; triggerClassName?: string }) {
  const actions = useDesktopToolActions();
  return <WorkspaceCommandMenu label={label} triggerClassName={triggerClassName} searchable icon={<MoreHorizontal size={17} />} actions={actions} />;
}
