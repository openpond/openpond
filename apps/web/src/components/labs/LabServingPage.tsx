import type { ClientConnection } from "../../api/api-client";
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
  return <div className="labs-flat-body labs-serving-page">
    <ModelProjectPageHeader title="Serving" />
    {connection && teamId && actorId && profileId ? (
      <HostedServingModels key={`${accountKey}:${actorId}:${teamId}`} connection={connection}
        teamId={teamId} actorId={actorId} accountKey={accountKey} modelProjectId={modelProjectId} profileId={profileId} />
    ) : <div className="labs-table-empty">Sign in and select a workspace to view your models.</div>}
  </div>;
}
