import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";

export function RegisteredProjectFolders() {
  const { sourceFolders } = useProjectMemberships();
  const dock = useWorkspaceDock();
  if (!sourceFolders.length) return null;
  return <section aria-label="Folders on this device">
    <header className="project-resources-heading">
      <h2>Folders on this device</h2>
      <button className="training-text-button" type="button" onClick={() => {
        dock.setResume("files", { section: "files" });
        dock.reveal("files");
      }}>Browse files</button>
    </header>
    <div className="training-table-wrap">
      <table className="training-data-table">
        <thead><tr><th scope="col">Registered folder</th><th scope="col">Path</th></tr></thead>
        <tbody>{sourceFolders.map(folder => <tr key={folder.path}>
          <td>{folder.projectName}</td><td className="project-resource-folder-path">{folder.path}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
