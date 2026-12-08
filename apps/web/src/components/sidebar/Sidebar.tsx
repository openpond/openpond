import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { useCallback, useMemo, type ReactNode } from "react";
import { DesktopUpdateButton } from "./DesktopUpdateButton";
import { useChatResourceIndex } from "../../hooks/useChatResourceIndex";
import { usePonderWork } from "../ponder/usePonderWork";
import { SidebarSectionList } from "./SidebarSectionList";
import { useNativeConversationHistory } from "./NativeConversationSources";
import { ErrorToast } from "../common/ErrorToast";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";
import type { SidebarProps } from "./Sidebar.types";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { CatalogText } from "../labs/CatalogIndicators";

export function Sidebar(props: SidebarProps) {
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

  function renderLayout(threadControls?: ReactNode, sections?: ReactNode) {
    return (
      <WorkspaceFrame as="aside" panel="conversations" className="sidebar">
        <div className="sidebar-resource-new">
          <div className="conversation-actions">
            {threadControls}
            <DesktopUpdateButton hasRunningWork={props.runningSessionIds.size > 0 || Object.values(props.terminalSummaries).some((summary) => summary.tabCount > 0)} />
          </div>
          {view === "chat" && productArea === "chat" && props.onOpenPonder ? (
            <button type="button" className="sidebar-row sidebar-ponder-entry" onClick={props.onOpenPonder}>
              <span className="conversation-source-icon" aria-hidden="true"><img src={OPENPOND_ICON_URL} alt="" /></span>
              <span>Your pal</span>
            </button>
          ) : null}
        </div>
        <div className="sidebar-scroll">
          {props.openChats?.length ? <div className="sidebar-open-chats" role="group" aria-label="Open chats">
            <h3>Open chats</h3>
            {props.openChats.map(chat => <div key={chat.id} className="sidebar-row" data-active={chat.active || undefined}>
              <CatalogText compact label={chat.title} onClick={chat.select} />
            </div>)}
          </div> : null}
          {sections}
          {productArea === "chat" && view === "chat" ? <ErrorToast error={nativeHistory.error} /> : null}
        </div>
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
