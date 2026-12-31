import { PanelHeaderSlot } from "../workspace/dock/PanelHeaderMenu";
import { CatalogText } from "../labs/CatalogIndicators";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { useCallback, useMemo, type ReactNode } from "react";
import { useChatResourceIndex } from "../../hooks/useChatResourceIndex";
import { usePonderWork } from "../ponder/usePonderWork";
import { SidebarSectionList } from "./SidebarSectionList";
import { useNativeConversationHistory } from "./NativeConversationSources";
import { ErrorToast } from "../common/ErrorToast";
import { Bot, Inbox, Layers3, ListChecks, Plus, Search, Settings, Users } from "../icons";
import { useTeamTasks } from "../team-chat/TeamTasks";
import type { SidebarProps } from "./Sidebar.types";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";

export function Sidebar(props: SidebarProps & {
  startChat(): void; search(): void; inbox(): void; showAgents(): void; showConsole(): void; accountSettings(): void;
}) {
  const tasks = useTeamTasks();
  const dock = useWorkspaceDock();
  const visible = dock.isVisible("conversations");

  const {
    productArea,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
    setView,
    view,
  } = props;
  const selectSession = useCallback(async (session: import("@openpond/contracts").Session) => {
    if (!await navigateDesktopRoute({ kind: "chat", sessionId: session.id })) return false;
    setSelectedSessionId(session.id);
    const projectId = props.sidebarProjectIdBySessionId[session.id] ?? null;
    setSelectedProjectId(projectId); setSelectedAppId(projectId ? null : session.appId);
    setView("chat"); props.requestComposerFocus(); return true;
  }, [setSelectedSessionId, setSelectedProjectId, setSelectedAppId, setView, props.sidebarProjectIdBySessionId, props.requestComposerFocus]);
  const accountScopeKey = JSON.stringify({ account: props.account?.activeProfile ?? null, baseUrl: props.account?.baseUrl ?? null,
    owner: props.account?.profile?.id ?? null, state: props.account?.state ?? null, teamId: props.selectedTeamId ?? null });
  const { trainingSessionIds } = useChatResourceIndex(props.connection,
    JSON.stringify([accountScopeKey, props.profile?.activeProfile, props.profile?.repoPath, props.resourceWorkspaceId]),
    visible && productArea === "chat");
  const { allSessions, activeSessions, archivedSessions } = props;
  const actorId = props.account?.profile?.id;
  const selectedTeamId = props.resourceWorkspaceId ?? props.selectedTeamId;
  const retainedWorkflowSessions = useMemo(() => {
    if (!actorId || !selectedTeamId) return [];
    return (allSessions ?? [...activeSessions, ...archivedSessions]).filter(session => {
      const owner = session.metadata?.ponderLocalOwner;
      return owner !== null && typeof owner === "object" && !Array.isArray(owner) &&
        "ownerUserId" in owner && owner.ownerUserId === actorId &&
        "teamId" in owner && owner.teamId === selectedTeamId;
    });
  }, [activeSessions, actorId, allSessions, archivedSessions, selectedTeamId]);
  const ponderEnabled = productArea === "chat" && props.account?.state === "signed_in" && retainedWorkflowSessions.length > 0;
  const ponderWork = usePonderWork(props.connection, ponderEnabled && visible, accountScopeKey, "sidebar");
  const localWorkflowGroups = ponderEnabled && ponderWork.data?.ownerScope ? ponderWork.data.localHandoffs.filter(item => item.workflow &&
    (["installationId", "profileId", "ownerUserId", "teamId"] as const).every(key => item.scope[key] === ponderWork.data!.ownerScope![key])) : [];
  const localWorkflowIds = new Set(localWorkflowGroups.flatMap(group => [group.prerequisite.sessionId,
    group.successor.sessionId, group.workflow?.preparationSessionId].filter((id): id is string => Boolean(id))));
  const localWorkflowSessions = retainedWorkflowSessions.filter(session => {
    const owner = session.metadata?.ponderLocalOwner;
    return localWorkflowIds.has(session.id) && owner !== null && typeof owner === "object" && !Array.isArray(owner) &&
      (["installationId", "profileId", "ownerUserId", "teamId"] as const).every(key =>
        (owner as Record<string, unknown>)[key] === ponderWork.data?.ownerScope?.[key]);
  });
  const selectedSession = props.selectedSessionId
    ? (allSessions ?? [...activeSessions, ...archivedSessions, ...Object.values(props.childSessionRowsByParentId ?? {}).flat()])
      .find(session => session.id === props.selectedSessionId)
    : null;
  const nativeHistory = useNativeConversationHistory({
    connection: productArea === "chat" ? props.connection : null,
    active: view === "chat",
    visible,
    selectedSessionId: props.selectedSessionId,
    selectedSession,
    onOpen: selectSession,
  });

  // Main chats are tabs in the Chat panel; only split chats have no other place to be found.
  const splitChats = (props.openChats ?? []).filter(chat => !chat.id.startsWith("main:"));
  function renderLayout(threadControls?: ReactNode, sections?: ReactNode) {
    return (
      <WorkspaceFrame as="aside" panel="conversations" className="sidebar">
        <div className="sidebar-resource-new">
          <PanelHeaderSlot>{threadControls}</PanelHeaderSlot>
        </div>
        <div className="sidebar-scroll">
          {productArea === "chat" && <nav aria-label="Workspace" className="chat-navigation">
            <button type="button" className="sidebar-row" onClick={props.startChat}><Plus size={16}/> New chat</button>
            <button type="button" className="sidebar-row" onClick={props.search}><Search size={16}/> Search</button>
            <button type="button" className="sidebar-row" onClick={props.inbox}><Inbox size={16}/> Inbox
              {!!tasks?.board?.home?.decisions.length && <span>{tasks.board.home.decisions.length}</span>}
            </button>
            <button type="button" className="sidebar-row" disabled={!tasks} onClick={() => tasks?.open({kind:"tasks"})}><ListChecks size={16}/> Tasks</button>
            <button type="button" className="sidebar-row" onClick={props.showAgents}><Bot size={16}/> Agents</button>
            <button type="button" className="sidebar-row" onClick={props.onOpenTeamChat}><Users size={16}/> Team Chat</button>
          </nav>}
          {productArea==="chat" && <h3 className="chat-nav-space">My Space</h3>}
          {splitChats.length ? <div className="sidebar-open-chats" role="group" aria-label="Split chats">
            <h3>Split chats</h3>
            {splitChats.map(chat => <div key={chat.id} className="sidebar-row" data-active={chat.active || undefined}>
              <CatalogText compact label={chat.title} onClick={chat.select} />
            </div>)}
          </div> : null}
          {sections}
          {productArea === "chat" && view === "chat" ? <ErrorToast error={nativeHistory.error} /> : null}
        </div>
        {productArea === "chat" && <footer className="chat-navigation">
          <button type="button" className="sidebar-row" onClick={props.showConsole}><Layers3 size={16}/> Console</button>
          <button type="button" className="sidebar-row" onClick={props.accountSettings}><Settings size={16}/> Account</button>
        </footer>}
      </WorkspaceFrame>
    );
  }

  return <SidebarSectionList
    {...props}
    trainingSessionIds={trainingSessionIds}
    workflowSessions={localWorkflowSessions}
    onSelectSession={nativeHistory.select}
    renderLayout={renderLayout}
  />;
}
