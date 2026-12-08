import { useCollectionWindow } from "../workspace/ui/CollectionNextPage";
import { WorkspaceCollectionSearch } from "../workspace/dock/WorkspaceCollectionSearch";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { RefreshCw } from "lucide-react";
import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../common/CollectionRowDetails";
import { useMemo, useState } from "react";
import { useHostedModelCatalog } from "../../hooks/useHostedModelCatalog";
import type { HostedModelProjectCatalog } from "../../hooks/hosted-model-project-types";
import { type ClientConnection } from "../../api/api-client";
import { BaseModelIcon } from "./BaseModelIcon";
import { HostedModelServeButton } from "./HostedModelServingSetup";
import { useHostedModelServingStatus } from "./HostedModelServingStatus";
import { useErrorToast } from "../../app/AppToastContext";
import { createWorkspaceApi } from "./workspace/workspace-api";


export function HostedServingModels({ connection, teamId, actorId, accountKey, modelProjectId, profileId }: {
  connection: ClientConnection;
  teamId: string;
  actorId: string;
  accountKey: string;
  modelProjectId: string | null;
  profileId: string;
}) {
  const [search, setSearch] = useState("");
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const api = useMemo(() => createWorkspaceApi(connection, { teamId, actorId, accountKey, projectId: null }), [connection, teamId, actorId, accountKey]);
  const { hostedCatalog, loadingHosted, failed, retryHosted } = useHostedModelCatalog(connection, profileId, accountKey, teamId);
  const status = useHostedModelServingStatus(api, !hostedCatalog || hostedCatalog.projects.length > 0);
  useErrorToast(status.error, { prefix: "Serving status" });
  const managing = status.error ? undefined : status.data;
  const pending = loadingHosted && !hostedCatalog;
  const rows = (hostedCatalog?.projects ?? []).filter(({ project }) =>
    project.teamId === teamId && (!modelProjectId || project.portableProjectId === modelProjectId)
    && (!search.trim() || `${project.name} ${project.objective}`.toLowerCase().includes(search.trim().toLowerCase())));
  const { visible, nextPage } = useCollectionWindow(rows);
  return <section className="labs-operational-section" aria-label="Serving models">
    <header className="workspace-collection-toolbar" aria-label="Serving catalog controls">
      <WorkspaceCollectionSearch modelSearch label="Search serving models" value={search} onChange={setSearch} />
      <WorkspaceActionButton label={failed || status.error ? "Retry serving catalog" : "Refresh serving catalog"}
        icon={<RefreshCw />} disabled={loadingHosted || status.isFetching} action={() => {
          void retryHosted();
          if (status.data || status.error) void status.refetch();
        }} />
    </header>
    <div className="training-table-wrap dock-collection-frame"><table className="training-data-table dock-collection-table serving-collection-table" role="table">
      <TechnicalTableHead><tr>
        <th data-row-column="name">Model</th>
        <th data-row-column="base-model" data-row-priority="medium">Starting model</th>
        <th data-row-column="updated" data-row-priority="wide">Updated</th>
        <th data-row-column="serving">Serving</th>
        <CollectionDetailsHeading />
      </tr></TechnicalTableHead>
      <tbody>
        {pending ? <tr><td colSpan={4}>Loading serving models…</td></tr> : null}
        {!pending && !failed && !rows.length ? <tr><td colSpan={4}>{search ? "No models match this search." : "No saved models in this workspace yet."}</td></tr> : null}
        {visible.map(({ project }) => <HostedServingModelRow key={project.id} project={project} api={api} managing={managing?.has(project.id)}
          expanded={detailsId === project.id} onToggle={() => setDetailsId(current => current === project.id ? null : project.id)} />)}
      </tbody>
    </table>{nextPage}</div>
  </section>;
}

function HostedServingModelRow({ project, api, managing, expanded, onToggle }: {
  project: HostedModelProjectCatalog["projects"][number]["project"];
  api: ReturnType<typeof createWorkspaceApi>;
  managing: boolean | undefined;
  expanded: boolean;
  onToggle: () => void;
}) {
  const baseModelId = project.trainingSetup.baseModel?.modelId ?? project.defaultBaseModel?.modelId;
  return <tr data-collection-expanded={expanded || undefined}>
    <td data-row-column="name"><strong className="catalog-text">{project.name}</strong>{project.objective ? <div className="training-muted">{project.objective}</div> : null}</td>
    <CollectionDetailsToggle name={project.name} expanded={expanded} onToggle={onToggle} />
    <CollectionDetailCell label="Starting model" column="base-model" priority="medium">
      <span className="labs-base-model"><BaseModelIcon modelId={baseModelId} />{baseModelId ?? "—"}</span>
    </CollectionDetailCell>
    <CollectionDetailCell label="Updated" column="updated" priority="wide">{new Date(project.updatedAt).toLocaleString()}</CollectionDetailCell>
    <td data-row-column="serving"><HostedModelServeButton api={api} modelId={project.id} name={project.name} managing={managing} compact /></td>
  </tr>;
}
