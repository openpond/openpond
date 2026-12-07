import { useState, type ComponentProps } from "react";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";
import { Search, Settings } from "../icons";
import { Menu } from "lucide-react";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { AccountMenu } from "./AccountMenu";
import { TeamAvatars } from "./TeamAvatars";
import type { SidebarProps } from "../sidebar/Sidebar.types";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import type { AppTopBar } from "./AppTopBar";
import { useDesktopToolActions } from "./DesktopToolsMenu";
import { useDesktopEditActions } from "./useDesktopEditActions";
import "../../styles/navigation/desktop-title-menu.css";

export function DesktopWorkspaceMenus({
  sidebar, topBar,
}: { sidebar: SidebarProps; topBar: ComponentProps<typeof AppTopBar> }) {
  const [accountOpen, setAccountOpen] = useState(false);
  const dock = useWorkspaceDock();
  const toolActions = useDesktopToolActions();
  const { actions: editActions, remember: rememberEditTarget } = useDesktopEditActions();
  const commands = useWorkspaceCommands();
  if (!commands) return null;
  const settings = () => void commands.open({ kind: "route", route: { kind: "settings", section: "account" } });
  const walkthroughs = () => void commands.open({ kind: "route", route: { kind: "view", view: "get-started" } });
  return <>
    <span className="workspace-title-brand"><img src={OPENPOND_ICON_URL} alt="OpenPond" /></span>
    <WorkspaceCommandMenu label="Main menu" icon={<Menu size={16} />} onTriggerFocus={rememberEditTarget} groups={[
      { id: "file", label: "File", actions: [
        { id: "new", label: "New chat", action: () => {
          void commands.open({ kind: "route", route: { kind: "chat", sessionId: null } }).then(open => {
            if (open) sidebar.openHomeChat();
          });
        } },
        { id: "chat-beside", label: "Open chat beside", action: () => void commands.open({ kind: "beside" }) },
        { id: "add-folder", label: "Add local folder", disabled: !topBar.projectActions, action: () => topBar.projectActions?.addFolder() },
        { id: "new-cloud", label: "New cloud project", disabled: !topBar.projectActions?.createCloud, action: () => topBar.projectActions?.createCloud?.() },
        { id: "projects", label: "Manage projects", action: () => void commands.open({ kind: "route", route: { kind: "view", view: "projects" } }) },
        { id: "files", label: "Workspace files", action: () => dock.open("files") },
        { id: "generated", label: "Generated files", action: () => void commands.open({ kind: "route", route: { kind: "view", view: "outputs" } }) },
        { id: "settings", label: "Settings", icon: <Settings size={16} />, action: settings },
      ] },
      { id: "edit", label: "Edit", actions: editActions },
      { id: "view", label: "View", actions: [
        { id: "back", label: "Back", disabled: !topBar.backAction && !window.history.state?.openpondNavigationIndex,
          action: () => { if (topBar.backAction) topBar.backAction.onSelect(); else window.history.back(); } },
        { id: "forward", label: "Forward", action: () => window.history.forward() },
        { id: "search", label: "Search chats and projects", icon: <Search size={16} />, action: topBar.onOpenSearch },
        { id: "overview", label: "Overview", action: () => void commands.overview() },
        { id: "conversations", label: "Conversations", active: dock.isOpen("conversations"), action: () => dock.toggle("conversations") },
        { id: "focus", label: dock.focused ? "Exit focus mode" : "Focus active panel", action: () => dock.toggleFocus() },
        ...(topBar.scopeActions ?? []),
      ] },
      { id: "tools", label: "Tools", actions: toolActions, searchable: true },
      { id: "help", label: "Help", actions: [
        { id: "walkthroughs", label: "Walkthroughs", action: walkthroughs },
        { id: "diagnostics", label: "Diagnostics", action: () => void commands.open({ kind: "route", route: { kind: "settings", section: "diagnostics" } }) },
      ] },
    ]} />
    {dock.menu}
    <div className="workspace-title-account">
      <AccountMenu account={sidebar.account} open={accountOpen} onOpenChange={setAccountOpen}
        hasRunningWork={sidebar.runningSessionIds.size > 0 || Object.values(sidebar.terminalSummaries).some(summary => summary.tabCount > 0)}
        organizations={sidebar.organizations} selectedTeamId={sidebar.selectedTeamId}
        onSelectTeam={sidebar.onSelectTeam} onLogOut={sidebar.onLogOut}
        walkthroughsActive={sidebar.view === "get-started"} onOpenWalkthroughs={walkthroughs}
        onOpenActivity={() => void commands.open({ kind: "route", route: { kind: "settings", section: "usage" } })}
        onOpenSettings={settings} />
    </div>
  </>;
}

export function DesktopWorkspacePeople({ sidebar }: { sidebar: SidebarProps }) {
  if (!sidebar.teamChatEnabled || !sidebar.teamChatOrganization || sidebar.teamChatOrganization.teamId !== sidebar.selectedTeamId) return null;
  return <TeamAvatars
    key={sidebar.selectedTeamId}
    members={sidebar.teamMembers}
    currentUserId={sidebar.currentUserId}
    teamName={sidebar.teamChatOrganization.displayName}
    onOpenDm={userId => {
      void (async () => {
        if (await navigateDesktopRoute({ kind: "view", view: "team" })) sidebar.openTeamDm(userId);
      })();
    }}
  />;
}
