import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps } from "react";
import { X } from "lucide-react";
import { ProjectManagementMemberships } from "../../hooks/useProjectMemberships";
import { hostedModelScope } from "../../lib/hosted-model-scope";
import { CreationDialog } from "../dialogs/CreationDialog";
import { modelsLocation, navigateModelsRoute } from "../labs/lab-primary-tab-state";
import { ProjectsPage } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";
import "../../styles/app-shell/workspace-projects.css";

const ConnectedHome = lazy(() => import("../labs/workspace/ConnectedHome").then(module => ({ default: module.ConnectedHome })));

export type ProjectFileActions = Pick<ComponentProps<typeof ProjectsPage>,
  "canChangeCheckout" | "onChangeProjectFolder" | "onBrowseProjectFolder" | "canDetachTrainingFolder">;

export function WorkspaceProjects({ pane, projectId, onClose, projectFileActions }: {
  pane: MainPaneProps;
  projectId: string | null;
  onClose(): void;
  projectFileActions: ProjectFileActions;
}) {
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => { content.current?.scrollTo(0, 0); }, [projectId]);
  const accessibleId = projectId && (pane.projects.some(project => project.id === projectId) ||
    pane.trainingProjects.catalog?.projects.some(project => `training:${project.id}` === projectId)) ? projectId : null;
  return <CreationDialog ariaLabel="Projects" className="workspace-projects-dialog" initialFocusKey={projectId} onClose={onClose}>
    <header className="workspace-projects-header">
      <h2>Projects</h2>
      <button type="button" className="desktop-rail-button" data-autofocus aria-label="Close Projects" onClick={onClose}>
        <X size={18} aria-hidden />
      </button>
    </header>
    <div className="workspace-projects-content" ref={content}>
      <ProjectManagementMemberships projectKey={accessibleId}>
        <Suspense fallback={<p role="status">Loading projects…</p>}>
          <ProjectsPage key={pane.projectsScopeKey} selectedProjectId={projectId} onSelectProject={pane.onProjectDetail}
            cloudDestination={pane.projectCloudDestination} accountBaseUrl={pane.projectsAccountBaseUrl}
            connection={pane.connection} onNewCloudProject={pane.onNewCloudProject} onNewLocalProject={pane.onNewLocalProject}
            onNewTask={pane.onNewProjectTask} onTogglePinned={pane.onToggleProjectPinned} onUploadLocalProject={pane.onUploadLocalProject}
            resourceCatalog={pane.projectResourceCatalog ?? {
              teamId: pane.resourceWorkspaceId, actorId: pane.bootstrap?.account.profile?.id ?? null,
              accountKey: pane.projectsScopeKey, models: [],
            }}
            resourceSessions={pane.trainingSessions}
            resourceWorkspace={hostedModelScope(pane.bootstrap?.account, pane.projectResourceCatalog?.teamId ?? pane.resourceWorkspaceId)}
            {...projectFileActions}
            projects={pane.projects} taskCountByProjectId={pane.projectTaskCounts} teamName={pane.projectsTeamName}
            trainingProjects={pane.trainingProjects} onNewHostedProject={pane.onNewHostedProject} onNewHostedProjectChat={pane.onNewHostedProjectChat}>
            <RecordedProjectActivity key={projectId ?? "directory"} pane={pane} projectId={projectId} onClose={onClose} />
          </ProjectsPage>
        </Suspense>
      </ProjectManagementMemberships>
    </div>
  </CreationDialog>;
}

function RecordedProjectActivity({ pane, projectId, onClose }: { pane: MainPaneProps; projectId: string | null; onClose(): void }) {
  const [showActivity, setShowActivity] = useState(false);
  const actorId = pane.bootstrap?.account.profile?.id;
  const teamId = pane.projectResourceCatalog?.teamId ?? pane.resourceWorkspaceId;
  const activityProject = projectId?.startsWith("training:") ? projectId.slice("training:".length) : null;
  if (!pane.connection || !actorId || !teamId || projectId && !activityProject) return null;
  return <details className="projects-recorded-activity" open={showActivity} onToggle={event => setShowActivity(event.currentTarget.open)}>
    <summary>Recorded activity</summary>
    {showActivity && <Suspense fallback={<p role="status">Loading activity…</p>}>
      <ConnectedHome connection={pane.connection} teamId={teamId} actorId={actorId} accountKey={pane.projectsScopeKey}
        projectId={activityProject} onOpenSources={id => {
          void navigateModelsRoute(modelsLocation("datasets", null, { area: "console", projectId: id })).then(opened => {
            if (opened) onClose();
          });
        }} />
    </Suspense>}
  </details>;
}
