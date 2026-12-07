import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";

export function RegisteredProjectFolders() {
  const { sourceFolders, recheckFolders } = useProjectMemberships();
  const dock = useWorkspaceDock();
  if (!sourceFolders.length) return null;
  return <section aria-label="Folders on this device">
    <header className="project-resources-heading">
      <h2>Folders on this device</h2>
      <div className="project-folder-actions">
        {sourceFolders.some(folder => folder.unavailable) ?
          <button className="training-text-button" type="button" onClick={recheckFolders}>Check folders again</button> : null}
        <button className="training-text-button" type="button" disabled={sourceFolders.every(folder => folder.unavailable)} onClick={() => {
          dock.setResume("files", { section: "files" });
          dock.reveal("files");
        }}>Browse files</button>
      </div>
    </header>
    <div className="training-table-wrap">
      <table className="training-data-table">
        <thead><tr><th scope="col">Registered folder</th><th scope="col">Path</th></tr></thead>
        <tbody>{sourceFolders.map(folder => <tr key={folder.path}>
          <td>{folder.projectName}{folder.unavailable ? <small className="projects-name-copy">Folder unavailable</small> : null}</td>
          <td className="project-resource-folder-path">{folder.path}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
