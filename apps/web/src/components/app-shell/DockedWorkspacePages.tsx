import { Suspense, useEffect, useState, type ReactNode } from "react";
import { profileStateForRef } from "../../lib/profile-selection";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { DockedMainBody } from "./DockedMainBody";
import {
  CollaborationTabs,
  CommunityView,
  ScheduledWorkPage,
  TeamChatProView,
  TeamChatView,
} from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

export function DockedWorkspacePages({
  pane,
  workspaceHidden,
  accountTeamScopeKey,
  runningAgents,
}: {
  pane: MainPaneProps;
  workspaceHidden?: boolean;
  accountTeamScopeKey: string;
  runningAgents: ReactNode;
}) {
  const {
    bootstrap,
    connection,
    view,
    community,
    teamChat,
    setView,
    scheduledDetailOpen,
    diffPanelExpanded,
    onScheduledDetailOpenChange,
    onDiffPanelResizeStart,
    onToggleDiffPanelExpanded,
    onOpenSession,
  } = pane;
  const dock = useWorkspaceDock();
  const agentSection = dock.resume["agents.section"] === "scheduled" ? "scheduled" : "running";
  const scheduledVisible = !workspaceHidden && dock.isVisible("agents") && agentSection === "scheduled";
  const [scheduledVisited, setScheduledVisited] = useState(false);
  useEffect(() => {
    if (scheduledVisible) setScheduledVisited(true);
  }, [scheduledVisible]);
  const communities = dock.resume["team.section"] === "community";
  // Workflow discovery uses the library selection, independent of the current thread.
  const workflowRef = bootstrap?.profileLibrary?.lastUsed;
  const workflowGit =
    bootstrap?.profileLibrary && profileStateForRef(bootstrap.profileLibrary, workflowRef)?.git;
  return (
    <>
      <DockedMainBody tool="team" chrome={view === "team" || view === "community"}>
        <Suspense fallback={null}>
          <CollaborationTabs
            onSelect={(next) => {
              dock.setResume("team", { section: next });
              setView(next);
            }}
            view={communities ? "community" : "team"}
          />
          {communities ? (
            <CommunityView {...community} active={!workspaceHidden && dock.isVisible("team")} />
          ) : teamChat.teamId ? (
            <TeamChatView {...teamChat} />
          ) : (
            <TeamChatProView />
          )}
        </Suspense>
      </DockedMainBody>
      <DockedMainBody tool="agents" chrome={view === "scheduled"}>
        <div className="workspace-integrated-tool">
          <WorkspaceTabs className="workspace-integrated-tabs" label="Agents" value={agentSection} onSelect={section => dock.setResume("agents", { section })}
            tabs={[{ value: "running", label: "Running" }, { value: "scheduled", label: "Scheduled" }]} />
          <div className="workspace-integrated-body" hidden={agentSection !== "running"} inert={agentSection !== "running"}>
            {runningAgents}
          </div>
          <div className="workspace-integrated-body" hidden={agentSection !== "scheduled"} inert={agentSection !== "scheduled"}>
          {scheduledVisible || scheduledVisited ? <Suspense fallback={<p role="status">Loading schedules…</p>}>
          <ScheduledWorkPage
            key={accountTeamScopeKey}
            active={scheduledVisible}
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
    </>
  );
}
