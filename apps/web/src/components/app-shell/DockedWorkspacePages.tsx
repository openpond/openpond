import { lazy, Suspense, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { hostedModelScope } from "../../lib/hosted-model-scope";
import { profileStateForRef } from "../../lib/profile-selection";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { modelsLocation, navigateModelsRoute } from "../labs/lab-primary-tab-state";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { DockedMainBody } from "./DockedMainBody";
import {
  CollaborationTabs,
  CommunityView,
  ProjectsPage,
  ScheduledWorkPage,
  TeamChatProView,
  TeamChatView,
} from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

const ConnectedHome = lazy(() => import("../labs/workspace/ConnectedHome").then(module => ({ default: module.ConnectedHome })));

export type ProjectFileActions = Pick<
  ComponentProps<typeof ProjectsPage>,
  "canChangeCheckout" | "onChangeProjectFolder" | "onBrowseProjectFolder" | "canDetachTrainingFolder"
>;

export function DockedWorkspacePages({
  pane,
  workspaceHidden,
  accountTeamScopeKey,
  projectFileActions,
  runningAgents,
}: {
  pane: MainPaneProps;
  workspaceHidden?: boolean;
  accountTeamScopeKey: string;
  projectFileActions: ProjectFileActions;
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
    projectsScopeKey,
    projectDetailId,
    onProjectDetail,
    projectCloudDestination,
    projectsAccountBaseUrl,
    onNewCloudProject,
    onNewLocalProject,
    onNewProjectTask,
    onToggleProjectPinned,
    onUploadLocalProject,
    projectResourceCatalog,
    resourceWorkspaceId,
    trainingSessions,
    projects,
    projectTaskCounts,
    projectsTeamName,
    trainingProjects,
    onNewHostedProject,
    onNewHostedProjectChat,
  } = pane;
  const dock = useWorkspaceDock();
  const { projectKey } = useProjectMemberships();
  const [showActivity, setShowActivity] = useState(false);
  const activityProject = projectKey?.startsWith("training:") ? projectKey.slice("training:".length) : null;
  const actorId = bootstrap?.account.profile?.id ?? null;
  const activityTeam = projectResourceCatalog?.teamId ?? resourceWorkspaceId;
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
      <DockedMainBody tool="projects" chrome={view === "projects"}>
        <Suspense fallback={null}>
          <ProjectsPage
            key={projectsScopeKey}
            selectedProjectId={projectDetailId}
            onSelectProject={onProjectDetail}
            cloudDestination={projectCloudDestination}
            accountBaseUrl={projectsAccountBaseUrl}
            connection={connection}
            onNewCloudProject={onNewCloudProject}
            onNewLocalProject={onNewLocalProject}
            onNewTask={onNewProjectTask}
            onTogglePinned={onToggleProjectPinned}
            onUploadLocalProject={onUploadLocalProject}
            resourceCatalog={
              projectResourceCatalog ?? {
                teamId: resourceWorkspaceId,
                actorId: bootstrap?.account.profile?.id ?? null,
                accountKey: projectsScopeKey,
                models: [],
              }
            }
            resourceSessions={trainingSessions}
            resourceWorkspace={hostedModelScope(
              bootstrap?.account,
              projectResourceCatalog?.teamId ?? resourceWorkspaceId,
            )}
            {...projectFileActions}
            projects={projects}
            taskCountByProjectId={projectTaskCounts}
            teamName={projectsTeamName}
            trainingProjects={trainingProjects}
            onNewHostedProject={onNewHostedProject}
            onNewHostedProjectChat={onNewHostedProjectChat}
          >
            {connection && actorId && activityTeam && (!projectKey || activityProject) &&
              <details className="projects-recorded-activity" open={showActivity} onToggle={event => setShowActivity(event.currentTarget.open)}>
                <summary>Recorded activity</summary>
                {showActivity && !workspaceHidden && dock.isVisible("projects") && <Suspense fallback={<p role="status">Loading activity…</p>}>
                  <ConnectedHome connection={connection} teamId={activityTeam} actorId={actorId} accountKey={projectsScopeKey}
                    projectId={activityProject} onOpenSources={projectId =>
                      void navigateModelsRoute(modelsLocation("datasets", null, { area: "console", projectId }))} />
                </Suspense>}
              </details>}
          </ProjectsPage>
        </Suspense>
      </DockedMainBody>
    </>
  );
}
