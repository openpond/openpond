import { useMemo, useState, type ReactNode } from "react";
import type { Session } from "@openpond/contracts";
import { useErrorToast } from "../../app/AppToastContext";
import type { ClientConnection } from "../../api";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import type { DesktopTrainingProjects } from "../../hooks/useDesktopTrainingProjects";
import type { hostedModelScope } from "../../lib/hosted-model-scope";
import {
  isLocalSidebarProjectItem,
  type SidebarProjectItem,
} from "../../lib/app-models";
import "../../styles/projects/projects-page.css";
import {
  Cloud,
  CloudUpload,
  ExternalLink,
  FolderGit2,
  Pin,
  PinOff,
  SquarePen,
} from "../icons";
import { ProjectDetailView } from "./ProjectDetailView";
import { RegisteredProjectFolders } from "./RegisteredProjectFolders";
import { DesktopHostedProjectDetail, DesktopHostedProjectList, trainingFolderIssueLabels } from "./DesktopHostedProjects";
import type { CheckoutChangeGuard } from "./ProjectCheckout";
import type { BrowseProjectFolder, ChangeProjectFolder } from "./ProjectFolders";
import type { ProjectResourceCatalogScope } from "./project-resource-catalog";
import {
  cloudProjectRepositoryUrl,
  displayRepositoryUrl,
  openProjectUrl,
} from "./project-links";

type ProjectsPageProps = {
  children?: ReactNode;
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  accountBaseUrl: string | null;
  connection: ClientConnection | null;
  projects: SidebarProjectItem[];
  taskCountByProjectId: Record<string, number>;
  teamName: string;
  cloudDestination: string | null;
  onNewCloudProject: () => void;
  onNewLocalProject: () => void;
  onNewTask: (project: SidebarProjectItem) => void;
  onTogglePinned: (project: SidebarProjectItem) => void;
  onUploadLocalProject: (project: SidebarProjectItem) => void;
  resourceCatalog: ProjectResourceCatalogScope;
  resourceSessions: readonly Session[];
  resourceWorkspace: ReturnType<typeof hostedModelScope>;
  onChangeProjectFolder?: ChangeProjectFolder;
  onBrowseProjectFolder?: BrowseProjectFolder;
  canChangeCheckout?: CheckoutChangeGuard;
  canDetachTrainingFolder?(localProjectKey: string): boolean;
  trainingProjects: DesktopTrainingProjects;
  onNewHostedProject(): void;
  onNewHostedProjectChat(id: string): void;
};

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function ProjectsPage({
  children,
  selectedProjectId, onSelectProject: setSelectedProjectId,
  accountBaseUrl,
  connection,
  projects,
  taskCountByProjectId,
  teamName,
  cloudDestination,
  onNewCloudProject,
  onNewLocalProject,
  onNewTask,
  onTogglePinned,
  onUploadLocalProject,
  resourceCatalog,
  resourceSessions,
  resourceWorkspace,
  onChangeProjectFolder,
  onBrowseProjectFolder,
  canChangeCheckout,
  canDetachTrainingFolder,
  trainingProjects,
  onNewHostedProject,
  onNewHostedProjectChat,
}: ProjectsPageProps) {
  const { checkouts, owner } = useProjectMemberships();
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<unknown>(null);
  useErrorToast(folderError, { prefix: "Project folder" });
  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const selectedHostedProject = trainingProjects.catalog?.projects.find(project => `training:${project.id}` === selectedProjectId);

  async function forgetFolder(localProjectKey: string) {
    if (canDetachTrainingFolder?.(localProjectKey) === false) return;
    setForgetting(localProjectKey);
    setFolderError(null);
    try { await trainingProjects.changeFolder({ action: "forget_unavailable_training_folder", localProjectKey }); }
    catch (error) { setFolderError(error); }
    finally { setForgetting(null); }
  }

  if (selectedHostedProject) return <DesktopHostedProjectDetail key={selectedHostedProject.id}
    project={selectedHostedProject} training={trainingProjects} sources={projects} onBack={() => setSelectedProjectId(null)}
    onNewChat={() => onNewHostedProjectChat(selectedHostedProject.id)} onRegisterFolder={onNewLocalProject}
    connection={connection} scope={resourceCatalog} sessions={resourceSessions} workspace={resourceWorkspace}
    onChangeFolder={onChangeProjectFolder} onBrowseFolder={onBrowseProjectFolder} canDetachFolder={canDetachTrainingFolder}>
    {children}
  </DesktopHostedProjectDetail>;

  if (selectedProject) {
    return (
      <ProjectDetailView
        key={JSON.stringify([owner, selectedProject.id])}
        accountBaseUrl={accountBaseUrl}
        connection={connection}
        onBack={() => setSelectedProjectId(null)}
        onOpenProject={setSelectedProjectId}
        onNewLocalProject={onNewLocalProject}
        onNewTask={onNewTask}
        onTogglePinned={onTogglePinned}
        onUploadLocalProject={onUploadLocalProject}
        project={selectedProject}
        projects={projects}
        taskCount={taskCountByProjectId[selectedProject.id] ?? 0}
        cloudDestination={cloudDestination}
        resourceCatalog={resourceCatalog}
        resourceSessions={resourceSessions}
        resourceWorkspace={resourceWorkspace}
        onChangeProjectFolder={onChangeProjectFolder}
        onBrowseProjectFolder={onBrowseProjectFolder}
        canChangeCheckout={canChangeCheckout}
      />
    );
  }

  if (selectedProjectId) return <section className="projects-page">
    <button className="project-detail-back" onClick={() => setSelectedProjectId(null)} type="button">All projects</button>
    <p className="project-detail-empty" role="status">
      {selectedProjectId.startsWith("training:") && trainingProjects.loading ? "Loading project…" : "This project is unavailable in the current workspace."}
    </p>
  </section>;

  return (
    <section aria-label="Projects" className="projects-page">
      <DesktopHostedProjectList training={trainingProjects} onSelect={setSelectedProjectId} onCreate={onNewHostedProject} />
      <header className="projects-page-header" aria-label={`Sources for ${teamName}`}>
        <h2>Local folders and repositories</h2>
        <div className="projects-cloud-actions">
          {trainingProjects.unavailableFolders.size || trainingProjects.catalog?.folderIssues.length ?
            <button className="projects-cloud-button" type="button" onClick={() => void trainingProjects.refresh()}>
              Check folders again
            </button> : null}
          <button className="projects-cloud-button" onClick={onNewLocalProject} type="button">
            <FolderGit2 aria-hidden="true" size={15} />
            <span>Register folder</span>
          </button>
          <button className="projects-cloud-button" onClick={onNewCloudProject} disabled={!cloudDestination} title={cloudDestination ? `Create a project in ${cloudDestination}` : "Select a workspace with project management access"} type="button">
            <Cloud aria-hidden="true" size={15} />
            <span>New repository</span>
          </button>
        </div>
      </header>

      {projects.length === 0 ? (
        <div className="projects-empty">
          <FolderGit2 aria-hidden="true" size={24} />
          <h3>No folders or repositories</h3>
        </div>
      ) : (
        <div className="projects-table-frame">
          <table className="projects-table">
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Location</th>
                <th scope="col">Tasks</th>
                <th scope="col">Updated</th>
                <th aria-label="Project actions" scope="col" />
              </tr>
            </thead>
            <tbody>
              {projects.map((project) => {
                const updatedAt = project.project.updatedAt;
                const folderIssue = trainingProjects.catalog?.folderIssues.find(issue => issue.localProjectKey === project.id);
                const unavailable = project.kind === "local" && trainingProjects.unavailableFolders.has(project.project.workspacePath);
                const trainingFolder = trainingProjects.catalog?.folders.find(folder => folder.localProjectKey === project.id);
                const hostedProject = trainingProjects.catalog?.projects.find(item => `training:${item.id}` === trainingFolder?.projectKey);
                const checkout = checkouts.find(item => item.cloudProjectKey === project.id || item.localProjectKey === project.id);
                const cloud = checkout && projects.find(item => item.id === checkout.cloudProjectKey);
                return (
                  <tr key={project.id}>
                    <td>
                      <button
                        className="projects-name-button"
                        onClick={() => setSelectedProjectId(project.id)}
                        type="button"
                      >
                        <span className={`projects-kind-icon ${projectScope(project, Boolean(checkout))}`}>
                          {isLocalSidebarProjectItem(project) ? (
                            <FolderGit2 aria-hidden="true" size={16} />
                          ) : (
                            <Cloud aria-hidden="true" size={16} />
                          )}
                        </span>
                        <span className="projects-name-copy">
                          <strong>{project.project.name}</strong>
                          {project.kind === "cloud" ? <small>{checkout ? "Cloud with local checkout" : "Cloud"}</small> :
                            <small>{folderIssue ? trainingFolderIssueLabels[folderIssue.issue] : unavailable ? "Folder unavailable" : hostedProject?.name
                              ?? (cloud ? `Checkout of ${cloud.project.name}` : "On this device")}</small>}
                        </span>
                      </button>
                    </td>
                    <td>
                      {isLocalSidebarProjectItem(project) ? (
                        <div className="projects-location-cell">
                          <span className="projects-location" title={project.project.path}>
                            {project.project.path}
                          </span>
                          <button
                            className="projects-upload-button"
                            onClick={() => onUploadLocalProject(project)}
                            disabled={!cloudDestination || unavailable}
                            title={cloudDestination ? `Upload ${project.project.name} to ${cloudDestination}` : "Select a workspace with project management access"}
                            type="button"
                          >
                            <CloudUpload aria-hidden="true" size={13} />
                            <span>Upload</span>
                          </button>
                          {folderIssue?.canForget ? <button className="projects-upload-button" type="button" disabled={forgetting !== null}
                            aria-label={`Detach unavailable project from ${project.project.name}`}
                            onClick={() => void forgetFolder(project.id)}>Detach unavailable project</button> : null}
                        </div>
                      ) : (
                        <ProjectLocationLink
                          accountBaseUrl={accountBaseUrl}
                          project={project}
                        />
                      )}
                    </td>
                    <td>{taskCountByProjectId[project.id] ?? 0}</td>
                    <td>
                      {updatedAt ? (
                        <time dateTime={updatedAt}>{formatDate(updatedAt)}</time>
                      ) : (
                        <span className="projects-table-muted">—</span>
                      )}
                    </td>
                    <td>
                      <div className="projects-row-actions">
                        <button
                          aria-label={`Start a new task in ${project.project.name}`}
                          onClick={() => onNewTask(project)}
                          disabled={unavailable}
                          title="New task"
                          type="button"
                        >
                          <SquarePen aria-hidden="true" size={15} />
                        </button>
                        <button
                          aria-label={`${project.pinned ? "Unpin" : "Pin"} ${project.project.name}`}
                          onClick={() => onTogglePinned(project)}
                          title={project.pinned ? "Unpin project" : "Pin project"}
                          type="button"
                        >
                          {project.pinned ? (
                            <PinOff aria-hidden="true" size={15} />
                          ) : (
                            <Pin aria-hidden="true" size={15} />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <RegisteredProjectFolders />
      {children}
    </section>
  );
}

function projectScope(project: SidebarProjectItem, associated: boolean): "desktop" | "cloud" | "linked" {
  if (!isLocalSidebarProjectItem(project)) return "cloud";
  return associated || project.project.linkedSandboxProject && project.cloudLinkTrusted
    ? "linked"
    : "desktop";
}

function ProjectLocationLink({
  accountBaseUrl,
  project,
}: {
  accountBaseUrl: string | null;
  project: Extract<SidebarProjectItem, { kind: "cloud" }>;
}) {
  const href = cloudProjectRepositoryUrl(project, accountBaseUrl);
  if (!href) return <span className="projects-table-muted">Repository unavailable</span>;
  return (
    <a
      className="projects-location-link"
      href={href}
      onClick={(event) => {
        event.preventDefault();
        void openProjectUrl(href);
      }}
      title={href}
    >
      <span>{displayRepositoryUrl(href)}</span>
      <ExternalLink aria-hidden="true" size={12} />
    </a>
  );
}

function formatDate(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? dateFormatter.format(timestamp) : value;
}
