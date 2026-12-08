import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../../common/CollectionRowDetails";
import { ErrorToast } from "../../common/ErrorToast";
import { useLocalLearningCatalog, useProjectLocalProfiles, localDatasetsForProject, profileDisplayName } from "./local-learning-catalog";
import { EvaluationStatus, EvaluationTime } from "./EvaluationPresentation";
import { EvaluationTableState } from "./EvaluationTableState";
import type { Inventory, WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { useState } from "react";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useCollectionWindow } from "../../workspace/ui/CollectionNextPage";
import { CatalogSourceIcon, CatalogText } from "../CatalogIndicators";
export function DatasetCollectionTable({ nextPage, api, inventory, route, navigate, loading, error, retry, showHistory }: {
  nextPage: React.ReactNode;
  api: WorkspaceApi; inventory: Inventory | null; route: ModelsRoute; navigate: (value: ModelsRoute) => void;
  loading?: boolean; error?: string; retry: () => void;
  showHistory: boolean;
}) {
  const local = useLocalLearningCatalog(api);
  const scope = useProjectLearningScope();
  const [detailsKey, setDetailsKey] = useState<string | null>(null);
  const associations = useProjectLocalProfiles(api);
  const authored = (inventory?.datasets.datasets ?? []).filter(item =>
    scope.allows("dataset", "hosted", item.id) ||
    Boolean(item.publication && scope.allows("dataset", "hosted", item.publication.tasksetId,
      item.publication.release.revision, item.publication.release.contentHash)));
  const authoredReleaseIds = new Set(authored.flatMap(row => row.publication ? [row.publication.tasksetId] : []));
  const search = route.query.trim().toLowerCase();
  const exactReleases = scope.hostedDatasets.filter(row => !search || row.name.toLowerCase().includes(search));
  const releaseRows = new Map([...(inventory?.releasedDatasets.items ?? []), ...exactReleases]
    .map(row => [row.id, row]));
  const released = [...releaseRows.values()].filter(row =>
    !authoredReleaseIds.has(row.id) && (
      scope.allows("dataset", "hosted", row.id, row.release.revision, row.release.contentHash) ||
      scope.allows("dataset", "hosted", row.release.id, row.release.revision, row.release.contentHash)
    ));
  const association = (releaseId: string | null) => inventory?.projects.projects.flatMap(project => project.content.targets)
    .flatMap(entry => entry.target.kind === "harness" ? [entry.target.source] : entry.target.kind === "suite" ? entry.target.sources : [])
    .find(source => source.externalDatasetBinding?.dataset.id === releaseId);
  const rows = [
    ...authored.map(item => ({ key: `hosted:${item.id}`, id: item.id, name: item.name, status: item.status === "draft" ? "Not published" : item.status,
      revision: item.revision, count: item.taskCount ?? null, updatedAt: item.updatedAt, location: "hosted" as const, release: null, source: association(item.publication?.release.id ?? null) })),
    ...released.map(item => ({ key: `hosted-release:${item.id}`, id: item.id, name: item.name, status: "Published", revision: item.release.revision,
      count: item.taskCount, updatedAt: item.createdAt, location: "hosted" as const, release: item.release, source: association(item.release.id) })),
    ...localDatasetsForProject(local.data ?? [], api, inventory, associations.data ?? []).filter(item =>
      scope.allows("dataset", "local", item.summary.id, item.summary.revision, item.summary.contentHash) &&
      (!route.query || item.summary.name.toLowerCase().includes(route.query.toLowerCase())))
      .map(item => ({ key: `local:${item.summary.id}`, id: item.summary.id, name: item.summary.name, status: item.summary.state,
        revision: item.summary.revision, count: item.summary.taskCount ?? null, updatedAt: item.updatedAt, location: "local" as const, release: null,
        source: item.profileTarget ? { profileId: item.profileTarget.profileId, target: item.profileTarget.workflowId ? { kind: "workflow" as const, workflowId: item.profileTarget.workflowId } : null } : null })),
  ].filter(row => showHistory || !row.id.startsWith("connected-")).sort((a, b) =>
    Number(b.id.startsWith("tool-captures-")) - Number(a.id.startsWith("tool-captures-")) ||
    (route.sort === "updated" ? b.updatedAt.localeCompare(a.updatedAt) : route.sort === "id" ? a.id.localeCompare(b.id) : a.name.localeCompare(b.name)));
  const { visible, nextPage: moreLoadedRows } = useCollectionWindow(rows);
  const profiles = rows.some(row => Boolean(row.source?.profileId));
  const workflows = rows.some(row => row.source?.target?.kind === "workflow");
  const open = (row: typeof rows[number]) => navigate({ ...route, resourceId: row.id, executionLocation: row.location,
    datasetKind: row.release ? "release" : undefined, detailTab: "tasks",
    revision: scope.projectKey ? row.release?.revision : undefined,
    contentHash: scope.projectKey ? row.release?.contentHash : undefined, after: null });
  return <>
    {associations.error ? <ErrorToast error={associations.error} prefix="Desktop Profile associations"><button className="training-text-button" onClick={() => void associations.refetch()}>Retry</button></ErrorToast> : null}
    {error ? <ErrorToast error={error} prefix="Hosted datasets"><button className="training-text-button" onClick={retry}>Retry</button></ErrorToast> : null}
    {local.error ? <ErrorToast error={local.error} prefix="Desktop datasets"><button className="training-text-button" onClick={() => void local.refetch()}>Retry</button></ErrorToast> : null}
    <div className="evaluation-table-scroll evaluation-table-frame dock-collection-frame"><table className="training-data-table evaluation-workspace-table evaluation-resource-table dock-collection-table dataset-collection-table" role="table">
      <TechnicalTableHead><tr>
        <th data-row-column="name">Dataset</th>
        <th data-row-column="tasks" className="evaluation-numeric">Tasks</th>
        {profiles && <th data-row-priority="detail">Profile</th>}
        {workflows && <th data-row-priority="detail">Workflow</th>}
        <th data-row-column="status">Status</th>
        <th data-row-priority="detail" className="evaluation-numeric">Revision</th>
        <th data-row-column="updated" data-row-priority="wide">Updated</th>
        <CollectionDetailsHeading />
      </tr></TechnicalTableHead>
      <tbody>{visible.map(row => {
        const expanded = detailsKey === row.key;
        const hasName = Boolean(row.name.trim());
        const name = hasName ? row.name : `Untitled dataset (${row.id.slice(-8)})`;
        return <tr key={row.key} data-collection-expanded={expanded || undefined} tabIndex={0} onClick={() => open(row)}
          onKeyDown={event => { if (event.key === "Enter" && event.currentTarget === event.target) open(row); }}>
          <td data-row-column="name"><div className="catalog-named-cell"><CatalogSourceIcon location={row.location} />
            <CatalogText compact label={hasName ? name : row.id} shortLabel={name} /></div></td>
          <CollectionDetailsToggle expanded={expanded} name={name} onToggle={() => setDetailsKey(expanded ? null : row.key)} />
          <td data-row-column="tasks" className="evaluation-numeric">{row.count ?? "—"}</td>
          {profiles && <CollectionDetailCell label="Profile">{profileDisplayName(row.source?.profileId)}</CollectionDetailCell>}
          {workflows && <CollectionDetailCell label="Workflow">{row.source?.target?.kind === "workflow" ? row.source.target.workflowId : "—"}</CollectionDetailCell>}
          <td data-row-column="status"><EvaluationStatus status={row.status} /></td>
          <CollectionDetailCell label="Revision" className="evaluation-numeric">{row.revision}</CollectionDetailCell>
          <CollectionDetailCell label="Updated" column="updated" priority="wide"><EvaluationTime value={row.updatedAt} /></CollectionDetailCell>
        </tr>;
      })}<EvaluationTableState columns={6 + Number(profiles) + Number(workflows)} loading={!rows.length && (scope.loading || scope.evidencePending || loading || local.isPending || Boolean(api.projectId && associations.isPending))} empty={!rows.length}>{scope.projectKey ? "No datasets linked to this project match this view." : "Create or discover a Dataset."}</EvaluationTableState></tbody>
    </table>{moreLoadedRows ?? nextPage}</div>
  </>;
}
