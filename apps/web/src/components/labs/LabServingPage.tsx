import type { ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { HostedServingModels } from "./HostedServingModels";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";

export function LabServingPage({
  modelProjectId = null, connection, teamId, actorId, accountKey, profileId,
}: {
  connection: ClientConnection | null;
  teamId: string | null;
  actorId: string | null;
  accountKey: string;
  profileId?: string;
  modelProjectId?: string | null;
}) {
  const { projectKey } = useProjectMemberships();
  return <div className="labs-flat-body labs-serving-page">
    <ModelProjectPageHeader title="Serving" />
    {projectKey ? <ProjectDeployments /> : connection && teamId && actorId && profileId ? (
      <HostedServingModels key={`${accountKey}:${actorId}:${teamId}`} connection={connection}
        teamId={teamId} actorId={actorId} accountKey={accountKey} modelProjectId={modelProjectId} profileId={profileId} />
    ) : <div className="labs-table-empty">Sign in and select a workspace to view your models.</div>}
  </div>;
}

function ProjectDeployments() {
  const { hostedActivity, loading, error, refresh } = useProjectMemberships();
  useErrorToast(error, { prefix: "Serving" });
  const deployments = hostedActivity?.deployments ?? [];
  if (loading) return <p className="labs-table-empty" role="status">Loading deployments…</p>;
  if (error) return <button className="training-text-button" type="button" onClick={refresh}>Retry deployments</button>;
  if (!deployments.length) return <p className="labs-table-empty">No deployments are linked to this project.</p>;
  return <div className="training-table-wrap dock-collection-frame">
    <table className="training-data-table dock-collection-table" aria-label="Linked deployments">
      <TechnicalTableHead><tr><th scope="col">Deployment</th><th scope="col">Role</th><th scope="col">Pinned release</th></tr></TechnicalTableHead>
      <tbody>{deployments.map(deployment => <tr key={JSON.stringify(deployment)}>
        <td>{deployment.id}</td><td>{deployment.role}</td><td>{deployment.release
          ? <code title={deployment.release.contentHash}>{deployment.release.id}</code> : "—"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
