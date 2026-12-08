import { useId, useState } from "react";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import type { SidebarProjectItem } from "../../lib/app-models";
import { AppDialog } from "../dialogs/AppDialog";
import { CreationDialog } from "../dialogs/CreationDialog";
import { FolderOpen, FolderPlus } from "../icons";

export type ChangeProjectFolder = (
  project: SidebarProjectItem,
  folder: string,
  action: "add" | "remove",
) => Promise<void | boolean>;

export type BrowseProjectFolder = (project: SidebarProjectItem, folder: string) => void;

export function ProjectFolders({ project, onChange, onBrowse }: {
  project: Extract<SidebarProjectItem, { kind: "local" }>;
  onChange?: ChangeProjectFolder;
  onBrowse?: BrowseProjectFolder;
}) {
  const headingId = useId();
  const [pending, setPending] = useState<{ action: "add" | "remove"; folder: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useErrorToast(error, { fallback: "The project folder could not be updated." });
  const primary = project.project.workspacePath;
  const folders = project.project.sourceFolders ?? [primary];
  const { unavailableFolders, recheckFolders } = useProjectMemberships();
  const nativePicker = window.openpond?.selectFolder;
  const FolderDialog = pending?.action === "add" ? CreationDialog : AppDialog;

  async function addFolder() {
    setError(null);
    if (!nativePicker) {
      setPending({ action: "add", folder: "" });
      return;
    }
    setPicking(true);
    try {
      const result = await nativePicker();
      if (!result.canceled && result.path) setPending({ action: "add", folder: result.path });
    } catch (error) { setError(error); }
    finally { setPicking(false); }
  }

  async function changeFolder() {
    if (!pending || !onChange) return;
    setBusy(true);
    setError(null);
    try {
      if (await onChange(project, pending.folder.trim(), pending.action) !== false) setPending(null);
    } catch (error) { setError(error); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby={headingId}>
    <header className="project-resources-heading">
      <h2 id={headingId}>Folders on this device</h2>
      <div className="project-folder-actions">
        {folders.some(folder => unavailableFolders.has(folder)) ?
          <button className="projects-cloud-button" type="button" onClick={recheckFolders}>Check folders again</button> : null}
        {onChange ? <button className="projects-cloud-button" type="button" disabled={picking}
          onClick={() => void addFolder()}><FolderPlus size={15} aria-hidden /> Add folder</button> : null}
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
            {onChange && folder !== primary ? <button type="button" className="projects-cloud-button"
              aria-label={`Unlink ${folder}`} onClick={() => { setError(null); setPending({ action: "remove", folder }); }}>Unlink</button> : null}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>
    {pending ? <FolderDialog ariaLabel={pending.action === "add" ? "Add project folder" : "Unlink project folder"}
      className="training-dialog project-resource-dialog project-folder-dialog" dismissDisabled={busy}
      onClose={() => setPending(null)}>
      <form onSubmit={event => { event.preventDefault(); void changeFolder(); }}>
        <h2>{pending.action === "add" ? "Add project folder" : "Unlink project folder"}</h2>
        {pending.action === "add" ? <p>Adding a folder makes it available to project agents. Its files stay on this computer.</p>
          : <p>This removes the folder from the project. Its files stay on disk.</p>}
        {pending.action === "add" && !nativePicker ? <label className="project-folder-path-field">
          Folder path on the connected computer
          <input data-autofocus value={pending.folder} onChange={event => setPending({ action: "add", folder: event.target.value })}
            placeholder="/path/to/folder" disabled={busy} />
        </label> : <p className="project-resource-folder-path">{pending.folder}</p>}
        <footer className="project-resource-picker-footer">
          <button className="projects-cloud-button" type="button" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
          <button className="training-button" type="submit" disabled={busy || !pending.folder.trim()}>
            {pending.action === "add" ? "Add folder" : "Unlink folder"}
          </button>
        </footer>
      </form>
    </FolderDialog> : null}
  </section>;
}
