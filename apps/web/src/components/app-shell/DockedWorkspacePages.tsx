import { afterWorkspacePaint } from "../../startup/after-workspace-paint";
import { PanelLoading } from "../common/PanelState";
import { Activity, startTransition, Suspense, useEffect, useState } from "react";
import { profileStateForRef } from "../../lib/profile-selection";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { TeamTaskWorkspace, useTeamTasks } from "../team-chat/TeamTasks";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { ActivityMonitor } from "../schedules/ActivityMonitor";
import { DockedMainBody } from "./DockedMainBody";
import {
  CollaborationTabs,
  CommunityView,
  ScheduledWorkPage,
  TeamChatProView,
  TeamChatView,
  TeamOverview,
} from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

export function DockedWorkspacePages({
  pane,
  onAuthor,
  workspaceHidden,
  accountTeamScopeKey,
  selectionRequest,
}: {
  pane: MainPaneProps;
  onAuthor(kind: "agent" | "action"): void;
  workspaceHidden?: boolean;
  accountTeamScopeKey: string;
  selectionRequest?: { sessionId: string; version: number };
}) {
  const {
    bootstrap,
    connection,
    view,
    community,
    teamChat,
    scheduledDetailOpen,
    diffPanelExpanded,
    onScheduledDetailOpenChange,
    onDiffPanelResizeStart,
    onToggleDiffPanelExpanded,
    onOpenSession,
  } = pane;
  const dock = useWorkspaceDock();
  const scheduledVisible = !workspaceHidden && dock.isVisible("agents");
  // Give the editor its first paint before mounting the secondary feed.
  // An explicit Activity selection always opens immediately.
  const [activityReady, setActivityReady] = useState(() => !globalThis.window?.openpond || view !== "chat" || !!pane.selectedSessionId);
  const showActivity = activityReady || view === "scheduled" || !!selectionRequest || dock.isActive("agents");
  const [scheduledVisited, setScheduledVisited] = useState(false);
  useEffect(() => {
    if (activityReady) return;
    if (showActivity) { setActivityReady(true); return; }
    return afterWorkspacePaint(() => startTransition(() => setActivityReady(true)));
  }, [activityReady, showActivity]);
  useEffect(() => {
    if (scheduledVisible && showActivity) setScheduledVisited(true);
  }, [scheduledVisible, showActivity]);
  const tasks = useTeamTasks();
  const section = dock.resume["team.section"];
  const communities = section === "community";
  const hasTeams = pane.teamWorkspace.organizations.length > 0;
  const showTasks = !!tasks && (section === "tasks" || (!section && !teamChat.teamId && !hasTeams));
  const overview = !communities && !showTasks && (!teamChat.teamId || section !== "team");
  const taskWorkspace = (showTasks || tasks?.page) && (
    <Activity mode={showTasks ? "visible" : "hidden"}>
      <TeamTaskWorkspace key={accountTeamScopeKey} />
    </Activity>
  );
  // Workflow discovery uses the library selection, independent of the current thread.
  const workflowRef = bootstrap?.profileLibrary?.lastUsed;
  const workflowGit =
    bootstrap?.profileLibrary && profileStateForRef(bootstrap.profileLibrary, workflowRef)?.git;
  return (
    <>
      <DockedMainBody tool="team" chrome={view === "team" || view === "community"}>
        <Suspense fallback={null}>
          <CollaborationTabs
            tasksEnabled={!!tasks}
            messagesEnabled={!!teamChat.teamId}
            onSelect={next => {
              if (next === "tasks") tasks?.open(tasks.page ?? { kind: "tasks" });
              else if (next === "overview") void navigateDesktopRoute({ kind: "view", view: "team", section: "overview" });
              else void navigateDesktopRoute({ kind: "view", view: next });
            }}
            view={communities ? "community" : showTasks ? "tasks" : overview ? "overview" : "team"}
          />
          {overview && (hasTeams || teamChat.teamId
            ? <TeamOverview key={accountTeamScopeKey} {...teamChat} workspace={pane.teamWorkspace} />
            : <TeamChatProView />)}
          {teamChat.teamId ? (
            <Activity mode={communities || overview ? "hidden" : "visible"}>
              <TeamChatView {...teamChat} tasksActive={showTasks} active={!workspaceHidden && !overview && !communities && dock.isVisible("team")}>
                {taskWorkspace}
              </TeamChatView>
            </Activity>
          ) : taskWorkspace}
          {communities && <CommunityView {...community} active={!workspaceHidden && dock.isVisible("team")} />}
        </Suspense>
      </DockedMainBody>
      {showActivity ? <ActivityMonitor pane={pane} scopeKey={accountTeamScopeKey} active={!workspaceHidden} visible={scheduledVisible}>
      <DockedMainBody tool="agents" chrome={view === "scheduled"}>
        <div className="workspace-integrated-tool">
          <div className="workspace-integrated-body">
          {scheduledVisible || scheduledVisited ? <Suspense fallback={<PanelLoading label="Loading activity" />}>
          <ScheduledWorkPage
            onAuthor={onAuthor}
            key={accountTeamScopeKey}
            active={scheduledVisible}
            selectionRequest={selectionRequest}
            scopeKey={accountTeamScopeKey}
            connection={connection}
            hostedAvailable={bootstrap?.account.state === "signed_in"}
            selectedProfileKey={
              workflowRef
                ? JSON.stringify([workflowRef, workflowGit?.head, workflowGit?.dirty])
                : null
            }
            onOpenSession={onOpenSession}
            detailOpen={scheduledDetailOpen}
            detailExpanded={diffPanelExpanded}
            onDetailOpenChange={onScheduledDetailOpenChange}
            onDetailResizeStart={onDiffPanelResizeStart}
            onToggleDetailExpanded={onToggleDiffPanelExpanded}
          />
          </Suspense> : null}
          </div>
        </div>
      </DockedMainBody>
      </ActivityMonitor> : <DockedMainBody tool="agents" chrome={false}>
        <PanelLoading label="Loading activity" />
      </DockedMainBody>}
    </>
  );
}
