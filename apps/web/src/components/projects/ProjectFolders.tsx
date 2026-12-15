import { useId, useState } from "react";
import type { LocalProject } from "@openpond/contracts";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import type { SidebarProjectItem } from "../../lib/app-models";
import { AppDialog } from "../dialogs/AppDialog";
import { CreationDialog } from "../dialogs/CreationDialog";
import { FolderOpen, FolderPlus, Plus } from "../icons";
import "../../styles/projects/project-dialogs.css";

export type ChangeProjectFolder = (
  project: SidebarProjectItem,
  folder: string,
  action: "add" | "remove",
) => Promise<void | boolean | LocalProject>;

export type BrowseProjectFolder = (project: SidebarProjectItem, folder: string) => void;

export function ProjectFolderAddButton({ project, onChange, compact = false }: {
  project: Extract<SidebarProjectItem, { kind: "local" }>;
  onChange: ChangeProjectFolder;
  compact?: boolean;
}) {
  const [folder, setFolder] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useErrorToast(error, { fallback: "The project folder could not be added." });
  const nativePicker = window.openpond?.selectFolder;

  async function pickFolder() {
    setError(null);
    if (!nativePicker) {
      setFolder("");
      return;
    }
    setPicking(true);
    try {
      const result = await nativePicker();
      if (!result.canceled && result.path) setFolder(result.path);
    } catch (error) { setError(error); }
    finally { setPicking(false); }
  }

  async function addFolder() {
    if (!folder?.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (await onChange(project, folder.trim(), "add") !== false) setFolder(null);
    } catch (error) { setError(error); }
    finally { setBusy(false); }
  }

  return <>
    <button className={compact ? "workspace-action-button workspace-project-folder-add" : "projects-cloud-button"} type="button"
      aria-label={compact ? "Add project folder" : undefined} title={compact ? "Add project folder" : undefined}
      disabled={picking || busy} onClick={() => void pickFolder()}>
      {compact ? <Plus size={15} aria-hidden /> : <><FolderPlus size={15} aria-hidden /> Add folder</>}
    </button>
    {folder !== null ? <CreationDialog ariaLabel="Add project folder"
      className="training-dialog project-resource-dialog project-folder-dialog" dismissDisabled={busy} onClose={() => setFolder(null)}>
      <form onSubmit={event => { event.preventDefault(); void addFolder(); }}>
        <h2>Add project folder</h2>
        <p>Adding a folder makes it available to project agents. Its files stay on this computer.</p>
        {nativePicker ? <p className="project-resource-folder-path">{folder}</p>
          : <label className="project-folder-path-field">
            Folder path on the connected computer
            <input data-autofocus value={folder} onChange={event => setFolder(event.target.value)}
              placeholder="/path/to/folder" disabled={busy} />
          </label>}
        <footer className="project-resource-picker-footer">
          <button className="projects-cloud-button" type="button" disabled={busy} onClick={() => setFolder(null)}>Cancel</button>
          <button className="training-button" type="submit" disabled={busy || !folder.trim()}>Add folder</button>
        </footer>
      </form>
    </CreationDialog> : null}
  </>;
}

export function ProjectFolders({ project, onChange, onBrowse }: {
  project: Extract<SidebarProjectItem, { kind: "local" }>;
  onChange?: ChangeProjectFolder;
  onBrowse?: BrowseProjectFolder;
}) {
  const headingId = useId();
  const [pending, setPending] = useState<string | null>(null);
  const primary = project.project.workspacePath;
  const folders = project.project.sourceFolders ?? [primary];
  const { unavailableFolders, recheckFolders } = useProjectMemberships();

  return <section aria-labelledby={headingId}>
    <header className="project-resources-heading">
      <h2 id={headingId}>Folders on this device</h2>
      <div className="project-folder-actions">
        {folders.some(folder => unavailableFolders.has(folder)) ?
          <button className="projects-cloud-button" type="button" onClick={recheckFolders}>Check folders again</button> : null}
        {onChange ? <ProjectFolderAddButton project={project} onChange={onChange} /> : null}
      </div>
    </header>
    <div className="project-detail-table-frame">
      <table className="project-detail-table project-resource-table project-source-folders-table">
        <thead><tr><th scope="col">Folder</th><th scope="col">Use</th><th scope="col" aria-label="Folder actions" /></tr></thead>
        <tbody>{folders.map(folder => <tr key={folder}>
          <td className="project-resource-folder-path">{folder}</td>
          <td>{folder === primary ? "Working directory" : "Additional folder"}
            {unavailableFolders.has(folder) ? <small className="projects-name-copy">Folder unavailable</small> : null}</td>
          <td><div className="project-folder-actions">
            {onBrowse ? <button type="button" className="projects-cloud-button" disabled={unavailableFolders.has(folder)} aria-label={`Browse ${folder}`}
              onClick={() => onBrowse(project, folder)}><FolderOpen size={14} aria-hidden /> Browse</button> : null}
            {onChange && folder !== primary && folder !== project.project.path ? <button type="button" className="projects-cloud-button"
              aria-label={`Unlink ${folder}`} onClick={() => setPending(folder)}>Unlink</button> : null}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>
    {pending && onChange ? <ProjectFolderUnlinkDialog folder={pending}
      onUnlink={() => onChange(project, pending, "remove")} onClose={() => setPending(null)} /> : null}
  </section>;
}

export function ProjectFolderUnlinkDialog({ folder, onUnlink, onClose }: {
  folder: string;
  onUnlink: () => ReturnType<ChangeProjectFolder>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useErrorToast(error, { fallback: "The project folder could not be unlinked." });
  async function unlink() {
    setBusy(true);
    setError(null);
    try {
      const removed = await onUnlink();
      setBusy(false);
      if (removed !== false) onClose();
    } catch (error) {
      setError(error);
      setBusy(false);
    }
  }

  return <AppDialog ariaLabel="Unlink project folder"
      className="training-dialog project-resource-dialog project-folder-dialog" dismissDisabled={busy}
      onClose={onClose}>
      <form onSubmit={event => { event.preventDefault(); void unlink(); }}>
        <h2>Unlink project folder</h2>
        <p>This removes the folder from the project. Its files stay on disk.</p>
        <p className="project-resource-folder-path">{folder}</p>
        <footer className="project-resource-picker-footer">
          <button className="projects-cloud-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="training-button" type="submit" disabled={busy}>Unlink folder</button>
        </footer>
      </form>
    </AppDialog>;
}
