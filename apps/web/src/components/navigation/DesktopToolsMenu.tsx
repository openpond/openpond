import { MoreHorizontal } from "lucide-react";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { workspaceTool } from "../workspace/dock/workspace-tools";
import { WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";

export function useDesktopToolActions(): ToolbarAction[] {
  const dock = useWorkspaceDock();
  const commands = useWorkspaceCommands();
  return [
    ...dock.tools.map(id => {
      const { label, Icon, launcher } = workspaceTool(id);
      const pinned = dock.pinned(id);
      return {
        id, label, icon: <Icon size={16} />, action: () => dock.open(id),
        shortcut: launcher ? undefined : {
          visible: pinned,
          toggle: () => dock.pin(id),
          label: `Pin ${label} to a rail`,
          title: pinned ? "Remove rail pin" : "Pin to rail",
        },
      };
    }),
    { id: "generated", label: "Generated files", action: () => void commands?.open({ kind: "route", route: { kind: "view", view: "outputs" } }) },
    ...(dock.tools.includes("team") ? [{ id: "team-communities", label: "Communities", action: () => void commands?.open({ kind: "route", route: { kind: "view", view: "community" } }) }] : []),
    { id: "show-all", label: "Show all tools", action: () => dock.showAll() },
    { id: "customize", label: "Customize rails", action: () => dock.openCustomize() },
    { id: "restore-default", label: "Reset workspace layout", action: () => dock.resetLayout() },
  ];
}

export function DesktopToolsMenu({ label = "Tools", triggerClassName }: { label?: string; triggerClassName?: string }) {
  const actions = useDesktopToolActions();
  return <WorkspaceCommandMenu label={label} triggerClassName={triggerClassName} searchable icon={<MoreHorizontal size={17} />} actions={actions} />;
}
