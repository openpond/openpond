import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DesktopProjectDeploymentsSchema } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { projectMembershipQueryKey, projectReadRetry, useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useCatalogVisible } from "./workspace/catalog-visibility";
import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { HostedServingModels } from "./HostedServingModels";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { CatalogText } from "./CatalogIndicators";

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
  const [scope, setScope] = useState<"project" | "workspace">("project");
  return <div className="labs-flat-body labs-serving-page">
    <ModelProjectPageHeader title="Serving" />
    {projectKey && <WorkspaceTabs className="workspace-integrated-tabs" label="Deployment scope" value={scope} onSelect={setScope}
      tabs={[{ value: "project", label: "This project" }, { value: "workspace", label: "All deployments" }]} />}
    {projectKey && scope === "project" ? <ProjectDeployments connection={connection} /> : connection && teamId && actorId && profileId ? (
      <HostedServingModels key={`${accountKey}:${actorId}:${teamId}`} connection={connection}
        teamId={teamId} actorId={actorId} accountKey={accountKey}
        modelProjectId={scope === "workspace" ? null : modelProjectId} profileId={profileId} />
    ) : <div className="labs-table-empty">Sign in and select a workspace to view your models.</div>}
  </div>;
}

function ProjectDeployments({ connection }: { connection: ClientConnection | null }) {
  const { hostedActivity, scope, projectKey, authorityLost, error, refresh } = useProjectMemberships();
  const visible = useCatalogVisible();
  const queryClient = useQueryClient();
  const [namespace, owner] = projectMembershipQueryKey(connection);
  const scopeIdentity = JSON.stringify(scope);
  const membershipKey = useMemo(() => [namespace, owner, scopeIdentity, projectKey] as const,
    [namespace, owner, scopeIdentity, projectKey]);
  const deploymentKey = useMemo(() => [...membershipKey, "deployments"] as const, [membershipKey]);
  const enabled = Boolean(visible && !authorityLost && connection && scope?.teamId && projectKey?.startsWith("training:"));
  const query = useQuery({
    queryKey: deploymentKey,
    enabled,
    initialData: hostedActivity && { projectKey: hostedActivity.projectKey, deployments: hostedActivity.deployments },
    initialDataUpdatedAt: () => queryClient.getQueryState(membershipKey)?.dataUpdatedAt,
    staleTime: 15_000,
    gcTime: 60_000,
    refetchInterval: enabled ? 30_000 : false,
    ...projectReadRetry,
    queryFn: async ({ signal }) => {
      const result = DesktopProjectDeploymentsSchema.parse(await apiFetch(connection!, "/v1/project-memberships", {
        method: "POST", signal, body: JSON.stringify({ action: "training_deployments", scope, projectKey }),
      }));
      if (result.projectKey !== projectKey) throw new Error("Deployment links returned another project.");
      return result;
    },
  });
  useEffect(() => {
    if (authorityLost) queryClient.removeQueries({ queryKey: deploymentKey, exact: true });
  }, [authorityLost, deploymentKey, queryClient]);
  useErrorToast(authorityLost ? error : query.error, { prefix: "Serving" });
  if (authorityLost) return <button className="training-text-button" type="button" onClick={refresh}>Retry deployments</button>;
  const deployments = query.data?.deployments ?? [];
  if (query.isLoading) return <p className="labs-table-empty" role="status">Loading deployments…</p>;
  if (query.error) return <button className="training-text-button" type="button" onClick={() => void query.refetch()}>Retry deployments</button>;
  if (!deployments.length) return <p className="labs-table-empty">No deployments are linked to this project.</p>;
  return <div className="training-table-wrap dock-collection-frame">
    <table className="training-data-table dock-collection-table" aria-label="Linked deployments">
      <TechnicalTableHead><tr><th scope="col">Deployment</th><th scope="col">Role</th><th scope="col">Pinned release</th></tr></TechnicalTableHead>
      <tbody>{deployments.map(deployment => <tr key={JSON.stringify(deployment)}>
        <td><CatalogText compact label={deployment.id} /></td><td>{deployment.role}</td><td>{deployment.release
          ? <CatalogText compact label={deployment.release.contentHash} shortLabel={deployment.release.id} /> : "—"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
