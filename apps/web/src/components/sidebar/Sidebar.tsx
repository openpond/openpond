import { useCallback, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { PanelLeft } from "../icons";
import { DesktopNewMenu } from "../chat/DesktopNewMenu";
import { DesktopUpdateButton } from "./DesktopUpdateButton";
import { useChatResourceIndex } from "../../hooks/useChatResourceIndex";
import {
  SidebarNavigation,
} from "./SidebarNavigation";
import { usePonderWork } from "../ponder/usePonderWork";
import { SidebarSectionList } from "./SidebarSectionList";
import { SidebarTeamAvatars } from "./SidebarTeamAvatars";
import { useNativeConversationHistory } from "./NativeConversationSources";
import { ErrorToast } from "../common/ErrorToast";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";
import type { SidebarProps } from "./Sidebar.types";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import type { SidebarSectionMenuId } from "../../app/app-state";

export function Sidebar(props: SidebarProps & { open?: boolean }) {
  const { trainingSessionIds } = useChatResourceIndex(
    props.productArea === "chat" ? props.connection : null,
  );

  const {
    productArea,
    setSectionMenuOpen,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
    setSidebarOpen,
    setView,
    view,
    modelProjects,
    teamChatEnabled,
    teamChatOrganization,
    selectedTeamId,
    teamMembers,
    currentUserId,
    openTeamDm,
  } = props;
  const setSidebarSectionMenuOpen = useCallback<
    Dispatch<SetStateAction<SidebarSectionMenuId | null>>
  >(
    (value) => {
      setSectionMenuOpen(value);
    },
    [setSectionMenuOpen],
  );

  const selectSession = useCallback(async (session: import("@openpond/contracts").Session) => {
    if (!await navigateDesktopRoute({ kind: "chat", sessionId: session.id })) return false;
    setSelectedSessionId(session.id);
    const projectId = props.sidebarProjectIdBySessionId[session.id] ?? null;
    setSelectedProjectId(projectId); setSelectedAppId(projectId ? null : session.appId);
    setView("chat"); props.requestComposerFocus(); return true;
  }, [setSelectedSessionId, setSelectedProjectId, setSelectedAppId, setView, props.sidebarProjectIdBySessionId, props.requestComposerFocus]);
  const accountScopeKey = JSON.stringify({ account: props.account?.activeProfile ?? null, baseUrl: props.account?.baseUrl ?? null,
    owner: props.account?.profile?.id ?? null, state: props.account?.state ?? null, teamId: props.selectedTeamId ?? null });
  const ponderEnabled = productArea === "chat" && props.account?.state === "signed_in";
  const ponderWork = usePonderWork(props.connection, ponderEnabled, accountScopeKey);
  const localWorkflowGroups = ponderEnabled && ponderWork.data?.ownerScope ? ponderWork.data.localHandoffs.filter(item => item.workflow &&
    (["installationId", "profileId", "ownerUserId", "teamId"] as const).every(key => item.scope[key] === ponderWork.data!.ownerScope![key])) : [];
  const localWorkflowIds = new Set(localWorkflowGroups.flatMap(group => [group.prerequisite.sessionId,
    group.successor.sessionId, group.workflow?.preparationSessionId].filter((id): id is string => Boolean(id))));
  const localWorkflowSessions = (props.allSessions ?? [...props.activeSessions, ...props.archivedSessions]).filter(session => {
    const owner = session.metadata?.ponderLocalOwner;
    return localWorkflowIds.has(session.id) && owner !== null && typeof owner === "object" && !Array.isArray(owner) &&
      (["installationId", "profileId", "ownerUserId", "teamId"] as const).every(key =>
        (owner as Record<string, unknown>)[key] === ponderWork.data?.ownerScope?.[key]);
  });
  const nativeHistory = useNativeConversationHistory({ connection: productArea === "chat" ? props.connection : null, active: view === "chat", selectedSessionId: props.selectedSessionId, selectedSession: [...props.activeSessions, ...props.archivedSessions, ...Object.values(props.childSessionRowsByParentId ?? {}).flat()].find((session) => session.id === props.selectedSessionId) ?? null, onOpen: selectSession });

  function renderLayout(threadControls?: ReactNode, sections?: ReactNode) {
    return (
      <aside className="sidebar" inert={props.open === false}>
        <div className="sidebar-toolbar" role="group" aria-label="Sidebar controls">
          <button
            type="button"
            className="sidebar-icon"
            aria-label="Hide sidebar"
            data-tooltip="Hide sidebar"
            data-tooltip-placement="bottom"
            onClick={() => {
              setSectionMenuOpen(null);
              setSidebarOpen(false);
            }}
          >
            <PanelLeft size={16} />
          </button>
          <span className="sidebar-brand">OpenPond</span>
          {teamChatEnabled && teamChatOrganization?.teamId === selectedTeamId ? (
            <SidebarTeamAvatars
              key={`${props.account?.activeProfile ?? ""}:${selectedTeamId}`}
              members={teamMembers}
              currentUserId={currentUserId}
              teamName={teamChatOrganization.displayName}
              onOpenDm={(userId) => {
                void (async () => {
                  if (await navigateDesktopRoute({ kind: "view", view: "team" })) openTeamDm(userId);
                })();
              }}
            />
          ) : null}
          {threadControls}
          <DesktopUpdateButton hasRunningWork={props.runningSessionIds.size > 0 || Object.values(props.terminalSummaries).some((summary) => summary.tabCount > 0)} />
        </div>

        {view === "chat" || view === "labs" ? <div className="sidebar-resource-new">
          <DesktopNewMenu sidebar />
          {view === "chat" && productArea === "chat" && props.onOpenPonder ? (
            <button type="button" className="sidebar-row sidebar-ponder-entry" onClick={props.onOpenPonder}>
              <span className="conversation-source-icon" aria-hidden="true"><img src={OPENPOND_ICON_URL} alt="" /></span>
              <span>Your pal</span>
            </button>
          ) : null}
        </div> : null}
        <div className="sidebar-scroll">
          {view === "labs" ? <SidebarNavigation modelProjects={modelProjects} connection={props.connection}
            account={props.account} resourceWorkspaceId={props.resourceWorkspaceId} /> : null}
          {sections}
          {productArea === "chat" && view === "chat" ? <ErrorToast error={nativeHistory.error} /> : null}
        </div>
      </aside>
    );
  }

  if (productArea !== "chat" || view !== "chat") return renderLayout();
  return <SidebarSectionList
    {...props}
    trainingSessionIds={trainingSessionIds}
    workflowGroups={localWorkflowGroups}
    workflowSessions={localWorkflowSessions}
    onSelectSession={nativeHistory.select}
    setSectionMenuOpen={setSidebarSectionMenuOpen}
    renderLayout={renderLayout}
  />;
}
