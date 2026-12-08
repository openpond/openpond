import { authoredDatasetReferenceId, type AuthoredDatasetSourceRef } from "@openpond/contracts";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../../common/CollectionRowDetails";
import { ErrorToast } from "../../common/ErrorToast";
import { useLocalLearningCatalog, useProjectLocalProfiles, localDatasetsForProject, profileDisplayName } from "./local-learning-catalog";
import { EvaluationStatus, EvaluationTime } from "./EvaluationPresentation";
import { EvaluationTableState } from "./EvaluationTableState";
import type { Inventory, WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { useContext, useState } from "react";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useCollectionWindow } from "../../workspace/ui/CollectionNextPage";
import { CatalogSourceIcon, CatalogText } from "../CatalogIndicators";
import { CatalogRowMenu, CatalogRowPin, type CatalogRowOrganization } from "../CatalogRowOrganization";
import { ProjectChatAttachmentCell, ProjectChatAttachmentHeading, useProjectChatAttachment } from "../ProjectWorkspaceReference";
import { authoredDatasetKey, authoredDatasetRef, authoredDatasetStatus, useAuthoredDatasetCatalog } from "./authored-dataset-catalog";
import { matchesResearchRevision, ResearchResultsFocus } from "./research-results-focus";
import { useLocalResourceDisplayName } from "./local-resource-display-name";

export function DatasetCollectionTable({ nextPage, api, inventory, route, navigate, onOpenAuthored, loading, error, retry, showHistory, organization }: {
  nextPage: React.ReactNode;
  api: WorkspaceApi; inventory: Inventory | null; route: ModelsRoute; navigate: (value: ModelsRoute) => void;
  loading?: boolean; error?: string; retry: () => void;
  showHistory: boolean;
  organization: CatalogRowOrganization;
  onOpenAuthored(source: AuthoredDatasetSourceRef): void;
}) {
  const local = useLocalLearningCatalog(api);
  const scope = useProjectLearningScope();
  const focus = useContext(ResearchResultsFocus);
  const hasChat = useProjectChatAttachment();
  const displayLocalName = useLocalResourceDisplayName();
  const [detailsKey, setDetailsKey] = useState<string | null>(null);
  const associations = useProjectLocalProfiles(api, !scope.projectKey);
  const { enabled: folderCatalogEnabled, query: folderCatalog } = useAuthoredDatasetCatalog(api.connection);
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
  const localRows = (scope.projectKey ? local.data ?? [] : localDatasetsForProject(local.data ?? [], api, inventory, associations.data ?? []))
    .filter(item => scope.allows("dataset", "local", item.summary.id, item.summary.revision, item.summary.contentHash) &&
      (!search || item.summary.name.toLowerCase().includes(search)));
  const savedIds = new Set(localRows.map(item => item.summary.id));
  const folderRows = (folderCatalogEnabled && !folderCatalog.error ? folderCatalog.data?.entries ?? [] : [])
    .filter(item => !savedIds.has(item.draftId) && (!search || item.name.toLowerCase().includes(search)));
  const rows = [
    ...authored.map(item => ({ key: `hosted:${item.id}`, id: item.id, name: item.name, status: item.status === "draft" ? "Not published" : item.status,
      revision: item.revision, count: item.taskCount ?? null, updatedAt: item.updatedAt, location: "hosted" as const, release: null, source: association(item.publication?.release.id ?? null) })),
    ...released.map(item => ({ key: `hosted-release:${item.id}`, id: item.id, name: item.name, status: "Published", revision: item.release.revision,
      count: item.taskCount, updatedAt: item.createdAt, location: "hosted" as const, release: item.release, source: association(item.release.id) })),
    ...localRows.map(item => ({ key: `local:${item.summary.id}`, id: item.summary.id, name: displayLocalName(item.summary.name), status: item.summary.state,
        revision: item.summary.revision, count: item.summary.taskCount ?? null, updatedAt: item.updatedAt, location: "local" as const, release: null, hash: item.summary.contentHash,
        source: item.profileTarget ? { profileId: item.profileTarget.profileId, target: item.profileTarget.workflowId ? { kind: "workflow" as const, workflowId: item.profileTarget.workflowId } : null } : null })),
    ...folderRows.map(item => ({ key: `authored:${authoredDatasetKey(item)}`, id: item.draftId, name: displayLocalName(item.name),
      status: item.status ? authoredDatasetStatus[item.status] : null,
      revision: item.revision, count: item.taskCount ?? null, updatedAt: item.updatedAt, location: "local" as const, release: null,
      source: null, authoredSource: authoredDatasetRef(item) })),
  ].filter(row => organization.includes(row.key) && (showHistory || !row.id.startsWith("connected-")) &&
    (!focus?.filterDatasets || (row.release && matchesResearchRevision(focus.datasetPins, row.release.id, row.revision, row.release.contentHash)) ||
      matchesResearchRevision(focus.datasetPins, row.id, row.revision, row.release?.contentHash ?? ("hash" in row ? row.hash : undefined)))).sort((a, b) =>
    organization.pinOrder(a.key, b.key) ||
    Number(b.id.startsWith("tool-captures-")) - Number(a.id.startsWith("tool-captures-")) ||
    (route.sort === "name" ? a.name.localeCompare(b.name) : route.sort === "id" ? a.id.localeCompare(b.id)
      : (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)) || a.key.localeCompare(b.key));
  const { visible, nextPage: moreLoadedRows } = useCollectionWindow(rows);
  const profiles = rows.some(row => Boolean(row.source?.profileId));
  const workflows = rows.some(row => row.source?.target?.kind === "workflow");
  function open(row: typeof rows[number]) {
    if ("authoredSource" in row && row.authoredSource) return onOpenAuthored(row.authoredSource);
    navigate({ ...route, resourceId: row.id, executionLocation: row.location, datasetKind: row.release ? "release" : undefined,
      detailTab: "tasks", revision: scope.projectKey ? row.release?.revision : undefined,
      contentHash: scope.projectKey ? row.release?.contentHash : undefined, after: null });
  }
  const waitingForLocal = local.isPending ||
    (folderCatalogEnabled && folderCatalog.isPending) ||
    (!scope.projectKey && Boolean(api.projectId) && associations.isPending);
  return <>
    {!scope.projectKey && associations.error ? <ErrorToast error={associations.error} prefix="Desktop Profile associations"><button className="training-text-button" onClick={() => void associations.refetch()}>Retry</button></ErrorToast> : null}
    {error ? <ErrorToast error={error} prefix="Hosted datasets"><button className="training-text-button" onClick={retry}>Retry</button></ErrorToast> : null}
    {local.error ? <ErrorToast error={local.error} prefix="Desktop datasets"><button className="training-text-button" onClick={() => void local.refetch()}>Retry</button></ErrorToast> : null}
    {folderCatalogEnabled && folderCatalog.error ? <ErrorToast error={folderCatalog.error} prefix="Attached datasets"><button className="training-text-button" onClick={() => void folderCatalog.refetch()}>Retry</button></ErrorToast> : null}
    <div className="evaluation-table-scroll evaluation-table-frame dock-collection-frame"><table className="training-data-table evaluation-workspace-table evaluation-resource-table dock-collection-table dataset-collection-table" role="table">
      <TechnicalTableHead><tr>
        <ProjectChatAttachmentHeading />
        <th data-row-column="name">Dataset</th>
        <th data-row-column="tasks" className="evaluation-numeric">Tasks</th>
        {profiles && <th data-row-priority="detail">Profile</th>}
        {workflows && <th data-row-priority="detail">Workflow</th>}
        <th data-row-column="status">Status</th>
        <th data-row-priority="detail" className="evaluation-numeric">Revision</th>
        <th data-row-column="updated" data-row-priority="wide">Updated</th>
        <CollectionDetailsHeading actions />
      </tr></TechnicalTableHead>
      <tbody>{visible.map(row => {
        const expanded = detailsKey === row.key;
        const hasName = Boolean(row.name.trim());
        const name = hasName ? row.name : `Untitled dataset (${row.id.slice(-8)})`;
        return <tr key={row.key} data-collection-expanded={expanded || undefined} tabIndex={0} onClick={() => open(row)}
          onKeyDown={event => { if (event.key === "Enter" && event.currentTarget === event.target) open(row); }}>
          <ProjectChatAttachmentCell label={name} reference={"authoredSource" in row && row.authoredSource ? {
              kind: "dataset", location: "folder", id: authoredDatasetReferenceId(row.authoredSource), revision: row.revision,
            } : {
              kind: "dataset", location: row.location, id: row.id, revision: row.revision,
              contentHash: row.release?.contentHash ?? ("hash" in row ? row.hash : undefined),
            }} />
          <td data-row-column="name"><div className="catalog-named-cell"><CatalogSourceIcon location={row.location}
              label={"authoredSource" in row ? "Local file in an attached folder" : undefined} />
            <CatalogText compact label={hasName ? name : row.id} shortLabel={name} />
            <CatalogRowPin pinned={organization.state(row.key) === "pinned"} /></div></td>
          <td data-row-column="tasks" className="evaluation-numeric">{row.count ?? "—"}</td>
          {profiles && <CollectionDetailCell label="Profile">{profileDisplayName(row.source?.profileId)}</CollectionDetailCell>}
          {workflows && <CollectionDetailCell label="Workflow">{row.source?.target?.kind === "workflow" ? row.source.target.workflowId : "—"}</CollectionDetailCell>}
          <td data-row-column="status">{row.status ? <EvaluationStatus status={row.status} /> : "—"}</td>
          <CollectionDetailCell label="Revision" className="evaluation-numeric">{row.revision}</CollectionDetailCell>
          <CollectionDetailCell label="Updated" column="updated" priority="wide"><EvaluationTime value={row.updatedAt} /></CollectionDetailCell>
          <CollectionDetailsToggle expanded={expanded} name={name} onToggle={() => setDetailsKey(expanded ? null : row.key)}
            actions={<CatalogRowMenu id={row.key} name={name} organization={organization} />} />
        </tr>;
      })}<EvaluationTableState columns={6 + Number(hasChat) + Number(profiles) + Number(workflows)} loading={!rows.length && (scope.loading || scope.evidencePending || loading || waitingForLocal)} empty={!rows.length}>{focus?.filterDatasets ? "The linked dataset revisions are unavailable in this Project." : organization.showArchived ? "No archived datasets match this view." : scope.projectKey ? "No datasets linked to this project match this view." : "Create or discover a Dataset."}</EvaluationTableState></tbody>
    </table>{moreLoadedRows ?? nextPage}</div>
  </>;
}
