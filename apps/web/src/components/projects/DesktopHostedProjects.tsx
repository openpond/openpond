import { useId, useState, type ReactNode } from "react";
import type { DesktopTrainingProject } from "@openpond/contracts";
import { useErrorToast } from "../../app/AppToastContext";
import type { DesktopTrainingProjects } from "../../hooks/useDesktopTrainingProjects";
import { isLocalSidebarProjectItem, type SidebarProjectItem } from "../../lib/app-models";
import { DropdownSelect } from "../DropdownSelect";
import { CreationDialog } from "../dialogs/CreationDialog";
import { Archive, Cloud, FolderOpen, Plus } from "../icons";
import { ProjectFolders, type BrowseProjectFolder, type ChangeProjectFolder } from "./ProjectFolders";
import { ProjectResources, type ProjectResourcesProps } from "./ProjectResources";
import "../../styles/projects/project-dialogs.css";

export const trainingFolderIssueLabels = {
  missing: "Folder missing",
  review: "Project configuration needs review",
  conflict: "Conflicting project destinations",
  unavailable: "Configured project unavailable",
} as const;

export function DesktopHostedProjectList({ training, onSelect, onCreate }: {
  training: DesktopTrainingProjects;
  onSelect(id: string): void;
  onCreate(): void;
}) {
  useErrorToast(training.error, { prefix: "Projects" });
  return <section aria-label="Hosted projects">
    <header className="project-resources-heading">
      <h2>Hosted projects</h2>
      <div className="project-folder-actions">
        {training.error ? <button className="projects-cloud-button" type="button" onClick={() => void training.refresh()}>Retry</button> : null}
        {training.available ? <button className="projects-cloud-button" type="button" onClick={onCreate}><Plus size={15} /> New project</button> : null}
      </div>
    </header>
    {training.catalog?.projects.length ? <div className="projects-table-frame"><table className="projects-table">
      <thead><tr><th scope="col">Project</th><th scope="col">Visibility</th><th scope="col">Folders on this device</th></tr></thead>
      <tbody>{training.catalog.projects.map(project => {
        const key = `training:${project.id}`;
        const folders = training.catalog?.folders.filter(folder => folder.projectKey === key).length ?? 0;
        return <tr key={project.id}>
          <td><button className="projects-name-button" type="button" onClick={() => onSelect(key)}>
            <Cloud size={16} aria-hidden /><span className="projects-name-copy"><strong>{project.name}</strong>
              {project.archived ? <small>Archived</small> : null}</span>
          </button></td>
          <td>{project.ownerScope === "personal" ? "Personal" : "Shared with workspace"}</td>
          <td>{folders}</td>
        </tr>;
      })}</tbody>
    </table></div> : training.loading ? <p className="project-detail-empty" role="status">Loading projects…</p>
      : !training.available ? <p className="project-detail-empty">Sign in to work with hosted projects.</p> : null}
  </section>;
}

export function DesktopHostedProjectDetail({ children, project, training, sources, onBack, onNewChat, onRegisterFolder,
  onBrowseFolder, onChangeFolder, canDetachFolder, ...resources }: Omit<ProjectResourcesProps, "project"> & {
  children?: ReactNode;
  project: DesktopTrainingProject;
  training: DesktopTrainingProjects;
  sources: SidebarProjectItem[];
  onBack(): void;
  onNewChat(): void;
  onRegisterFolder(): void;
  onBrowseFolder?: BrowseProjectFolder;
  onChangeFolder?: ChangeProjectFolder;
  canDetachFolder?(localProjectKey: string): boolean;
}) {
  const projectKey = `training:${project.id}`;
  const foldersId = useId();
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const folders = training.catalog?.folders ?? [];
  const folderIssues = training.catalog?.folderIssues ?? [];
  const attached = folders.filter(link => link.projectKey === projectKey);
  const locals = sources.filter(isLocalSidebarProjectItem);
  const available = locals.filter(source => !folders.some(link => link.localProjectKey === source.id) &&
    !folderIssues.some(issue => issue.localProjectKey === source.id));
  useErrorToast(error, { prefix: "Project" });

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (error) { setError(error); }
    finally { setBusy(false); }
  }

  return <section className="projects-page hosted-project-detail" aria-label={project.name}>
    <header className="projects-page-header">
      <button className="projects-cloud-button" type="button" onClick={onBack}>All projects</button>
      <div className="projects-cloud-actions">
        <button className="projects-cloud-button" type="button" onClick={onNewChat}>New chat</button>
        <button className="projects-cloud-button" type="button" disabled={busy || project.archived} onClick={() => setEditing(true)}>Rename</button>
        <button className="projects-cloud-button" type="button" disabled={busy} onClick={() => void run(() => training.save({
          action: "archive_training_project", id: project.id, archived: !project.archived,
          expectedRevision: project.revision, operationId: crypto.randomUUID(),
        }))}><Archive size={15} />{project.archived ? "Restore" : "Archive"}</button>
      </div>
    </header>
    <div className="hosted-project-title">
      <h1>{project.name}</h1>
      <p className="project-scope-description">{project.ownerScope === "personal" ? "Personal project" : "Shared with workspace"}
        {project.archived ? " (archived)" : ""}</p>
      {project.description ? <p>{project.description}</p> : null}
    </div>
    {children}
    <ProjectResources project={{ id: projectKey, name: project.name, archived: project.archived }} {...resources} />
    <section aria-labelledby={foldersId}>
      <header className="project-resources-heading"><h2 id={foldersId}>Local sources</h2>
        <button className="projects-cloud-button" type="button" onClick={onRegisterFolder}><FolderOpen size={15} /> Register folder</button>
      </header>
      {attached.map(link => {
        const source = locals.find(item => item.id === link.localProjectKey);
        if (!source) return null;
        return <div key={link.localProjectKey}>
          <header className="project-resources-heading"><h3>{source.project.name}</h3>
            {link.source === "desktop" ? <button className="projects-cloud-button" type="button" disabled={busy}
              onClick={() => {
                if (canDetachFolder?.(source.id) === false) return;
                void run(() => training.changeFolder({ action: "detach_training_folder", projectKey, localProjectKey: source.id }));
              }}>Detach folder</button> : <span>From trusted project configuration</span>}
          </header>
          <ProjectFolders project={source} onBrowse={onBrowseFolder} onChange={onChangeFolder} />
        </div>;
      })}
      {folderIssues.filter(issue => issue.recordedProjectKey === projectKey).map(issue => {
        const source = locals.find(item => item.id === issue.localProjectKey);
        if (!source) return null;
        return <div key={source.id}>
          <header className="project-resources-heading">
            <div><h3>{source.project.name}</h3><span>{trainingFolderIssueLabels[issue.issue]}</span></div>
            <div className="project-folder-actions">
              {issue.issue !== "missing" ? <button className="projects-cloud-button" type="button" disabled={busy}
                onClick={() => void run(training.refresh)}>Check configuration again</button> : null}
              <button className="projects-cloud-button" type="button" disabled={busy}
                onClick={() => {
                  if (canDetachFolder?.(source.id) === false) return;
                  void run(() => training.changeFolder({ action: "detach_training_folder", projectKey, localProjectKey: source.id }));
                }}>Detach folder</button>
            </div>
          </header>
          <ProjectFolders project={source} onChange={onChangeFolder} />
        </div>;
      })}
      {!project.archived && available.length ? <div className="project-resource-picker-controls">
        <DropdownSelect label="Registered folder" value={folder} floating topLayer
          options={[{ value: "", label: "Choose a registered folder" }, ...available.map(source => ({
            value: source.id, label: source.project.name, description: source.project.workspacePath,
          }))]} onChange={setFolder} />
        <button type="button" className="projects-cloud-button" disabled={busy || !available.some(source => source.id === folder)}
          onClick={() => void run(async () => {
            await training.changeFolder({ action: "associate_training_folder", projectKey, localProjectKey: folder });
            setFolder("");
          })}>Attach folder</button>
      </div> : null}
    </section>
    {editing ? <DesktopHostedProjectDialog key={project.id} project={project} training={training}
      onClose={() => setEditing(false)} onSaved={() => setEditing(false)} /> : null}
  </section>;
}

export function DesktopHostedProjectDialog({ project, training, onClose, onSaved }: {
  project?: DesktopTrainingProject;
  training: DesktopTrainingProjects;
  onClose(): void;
  onSaved(project: DesktopTrainingProject): void;
}) {
  const [id] = useState(() => project?.id ?? crypto.randomUUID());
  const [name, setName] = useState(project?.name ?? "");
  const [selectedOwnerScope, setOwnerScope] = useState<DesktopTrainingProject["ownerScope"]>();
  const ownerScope = selectedOwnerScope ?? (training.catalog?.workspaceKind === "shared" ? "workspace" : "personal");
  const [request, setRequest] = useState<{ key: string; operationId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const title = project ? "Rename project" : "New project";
  useErrorToast(error, { prefix: title });

  async function save() {
    const label = name.trim();
    if (!label || busy) return;
    const key = JSON.stringify([label, ownerScope, project?.revision]);
    const operationId = request?.key === key ? request.operationId : crypto.randomUUID();
    setRequest({ key, operationId });
    setBusy(true);
    setError(null);
    try {
      const saved = await training.save(project
        ? { action: "rename_training_project", id, name: label, operationId, expectedRevision: project.revision }
        : { action: "create_training_project", id, name: label, operationId, ownerScope });
      onSaved(saved);
    } catch (error) { setError(error); }
    finally { setBusy(false); }
  }

  return <CreationDialog ariaLabel={title} className="training-dialog project-resource-dialog"
    dismissDisabled={busy} onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <h2>{title}</h2>
      <label className="project-folder-path-field">Name<input data-autofocus value={name} maxLength={200}
        onChange={event => setName(event.target.value)} disabled={busy} /></label>
      {!project ? <DropdownSelect label="Project visibility" value={ownerScope} floating topLayer disabled={busy}
        options={[{ value: "personal", label: "Personal" }, { value: "workspace", label: "Shared with workspace" }]}
        onChange={value => { if (value === "workspace" || value === "personal") setOwnerScope(value); }} /> : null}
      <footer className="project-resource-picker-footer">
        <button className="projects-cloud-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="training-button" type="submit" disabled={busy || !name.trim()}>{project ? "Save name" : "Create project"}</button>
      </footer>
    </form>
  </CreationDialog>;
}
