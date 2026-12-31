import { useState, type ComponentProps } from "react";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";
import { Menu, Search, Settings } from "../icons";
import { chatSetupUrl } from "../app-shell/CollaborationHome";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { workspaceTools } from "../workspace/dock/workspace-tools";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { AccountMenu } from "./AccountMenu";
import { openExternalUrl, SIDEBAR_HELP_ITEMS } from "./AccountHelpSubmenu";
import { TeamAvatars } from "./TeamAvatars";
import type { SidebarProps } from "../sidebar/Sidebar.types";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import type { AppTopBar } from "./AppTopBar";
import { useDesktopToolActions } from "./DesktopToolsMenu";
import { useDesktopEditActions } from "./useDesktopEditActions";
import { DesktopAboutDialog } from "./DesktopAboutDialog";
import "../../styles/navigation/desktop-title-menu.css";

export function DesktopWorkspaceMenus({
  sidebar, topBar, hasRunningWork,
}: { sidebar: SidebarProps; topBar: ComponentProps<typeof AppTopBar>; hasRunningWork: boolean }) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const dock = useWorkspaceDock();
  const toolActions = useDesktopToolActions(sidebar.relatedWorkspaceTools);
  const { actions: editActions, remember: rememberEditTarget } = useDesktopEditActions();
  const commands = useWorkspaceCommands();
  const board = useTeamTasks()?.board;
  const reviews = board?.home?.decisions.length;
  const inboxUrl = board?.home && chatSetupUrl(sidebar.account?.baseUrl, board.teamId, "inbox");
  if (!commands) return null;
  const settings = () => void commands.open({ kind: "route", route: { kind: "settings", section: "account" } });
  const showAbout = window.openpond?.getDesktopRuntimeInfo ? () => setAboutOpen(true) : undefined;
  return <>
    <span className="workspace-title-brand"><img src={OPENPOND_ICON_URL} alt="OpenPond" /></span>
    <WorkspaceCommandMenu label="Main menu" icon={<Menu size={16} />} onTriggerFocus={rememberEditTarget} groups={[
      { id: "file", label: "File", actions: [
        { id: "new", label: "New chat", action: () => {
          void commands.open({ kind: "route", route: { kind: "chat", sessionId: null } }).then(open => {
            if (open) sidebar.openHomeChat();
          });
        } },
        { id: "add-folder", label: "Add local folder", disabled: !topBar.projectActions, action: () => topBar.projectActions?.addFolder() },
        { id: "new-cloud", label: "New project", disabled: !topBar.projectActions?.createCloud, action: () => topBar.projectActions?.createCloud?.() },
        { id: "projects", label: "Manage projects", disabled: !topBar.projectActions, action: () => topBar.projectActions?.manage() },
        { id: "files", label: "Workspace files", action: dock.showFiles },
        { id: "settings", label: "Settings", icon: <Settings size={16} />, action: settings },
      ] },
      { id: "edit", label: "Edit", actions: editActions },
      { id: "view", label: "View", actions: [
        { id: "back", label: "Back", disabled: !topBar.backAction && !window.history.state?.openpondNavigationIndex,
          action: () => { if (topBar.backAction) topBar.backAction.onSelect(); else window.history.back(); } },
        { id: "forward", label: "Forward", action: () => window.history.forward() },
        { id: "search", label: "Search chats and projects", icon: <Search size={16} />, action: topBar.onOpenSearch },
        { id: "conversations", label: "Conversations", active: dock.isOpen("conversations"), action: () => dock.toggle("conversations") },
        { id: "inbox", label: reviews ? `Inbox (${reviews})` : "Inbox", action: () => {
          if (inboxUrl) window.open(inboxUrl, "_blank", "noopener,noreferrer");
          else void commands.open({ kind: "route", route: workspaceTools.inbox.route });
        } },
        { id: "agents", label: "Agents", action: () => {
          dock.setResume("agents", { section: "agents", filter: "catalog" });
          dock.reveal("agents");
        } },
        { id: "console", label: "Console", action: () => void commands.open({ kind: "route", route: workspaceTools.models.route }) },
        { id: "focus", label: dock.focused ? "Exit focus mode" : "Focus active panel", action: () => dock.toggleFocus() },
        ...(topBar.scopeActions ?? []),
      ] },
      { id: "tools", label: "Tools", actions: toolActions, searchable: true },
      { id: "help", label: "Help", actions: [
        ...(showAbout ? [{ id: "about", label: "About OpenPond", action: showAbout }] : []),
        { id: "diagnostics", label: "Diagnostics", action: () => void commands.open({ kind: "route", route: { kind: "settings", section: "diagnostics" } }) },
        ...SIDEBAR_HELP_ITEMS.map(item => ({ id: `help-${item.label}`, label: item.label, icon: <item.icon size={16} />,
          action: () => void openExternalUrl(item.url) })),
      ] },
    ]} />
    {dock.menu}
    <div className="workspace-title-account">
      <AccountMenu account={sidebar.account} open={accountOpen} onOpenChange={setAccountOpen}
        hasRunningWork={hasRunningWork}
        organizations={sidebar.organizations} selectedTeamId={sidebar.selectedTeamId}
        onSelectTeam={sidebar.onSelectTeam} onLogOut={sidebar.onLogOut}
        onOpenSettings={settings} />
    </div>
    {aboutOpen && <DesktopAboutDialog onClose={() => setAboutOpen(false)} />}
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
