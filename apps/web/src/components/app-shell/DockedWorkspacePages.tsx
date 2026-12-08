import { Suspense, type ComponentProps } from "react";
import { hostedModelScope } from "../../lib/hosted-model-scope";
import { profileStateForRef } from "../../lib/profile-selection";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { DockedMainBody } from "./DockedMainBody";
import {
  AppsView,
  CollaborationTabs,
  CommunityView,
  GetStartedView,
  ProjectsPage,
  ScheduledWorkPage,
  TeamChatProView,
  TeamChatView,
} from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

export type ProjectFileActions = Pick<
  ComponentProps<typeof ProjectsPage>,
  "canChangeCheckout" | "onChangeProjectFolder" | "onBrowseProjectFolder" | "canDetachTrainingFolder"
>;

export function DockedWorkspacePages({
  pane,
  workspaceHidden,
  accountTeamScopeKey,
  projectFileActions,
}: {
  pane: MainPaneProps;
  workspaceHidden?: boolean;
  accountTeamScopeKey: string;
  projectFileActions: ProjectFileActions;
}) {
  const {
    bootstrap,
    onPayload,
    connection,
    showToast,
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
  const communities = dock.resume["team.section"] === "community";
  // Workflow discovery uses the library selection, independent of the current thread.
  const workflowRef = bootstrap?.profileLibrary?.lastUsed;
  const workflowGit =
    bootstrap?.profileLibrary && profileStateForRef(bootstrap.profileLibrary, workflowRef)?.git;
  return (
    <>
      <DockedMainBody tool="apps" chrome={view === "apps"}>
        <Suspense fallback={null}>
          <AppsView
            active={!workspaceHidden && dock.isVisible("apps")}
            payload={bootstrap}
            onPayload={onPayload}
            account={bootstrap?.account ?? null}
            connection={connection}
            defaultTeamId={bootstrap?.preferences.defaultTeamId ?? null}
            onToast={showToast}
          />
        </Suspense>
      </DockedMainBody>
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
      {!dock.tools.includes("team") && (
        <DockedMainBody tool="community" chrome={view === "community"}>
          <Suspense fallback={null}>
            <CommunityView
              {...community}
              active={!workspaceHidden && dock.isVisible("community")}
            />
          </Suspense>
        </DockedMainBody>
      )}
      <DockedMainBody tool="help" chrome={view === "get-started"}>
        <Suspense fallback={null}>
          <GetStartedView />
        </Suspense>
      </DockedMainBody>
      <DockedMainBody tool="automations" chrome={view === "scheduled"}>
        <Suspense fallback={null}>
          <ScheduledWorkPage
            key={accountTeamScopeKey}
            active={!workspaceHidden && dock.isVisible("automations")}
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
        </Suspense>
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
          />
        </Suspense>
      </DockedMainBody>
    </>
  );
}
