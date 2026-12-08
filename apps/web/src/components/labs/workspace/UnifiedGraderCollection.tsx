import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../../common/CollectionRowDetails";
import { ErrorToast } from "../../common/ErrorToast";
import { useContext, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import type { z } from "zod";
import type { GraderCatalogPageSchema } from "openpond-sdk/learning";
import { useLocalLearningCatalog, useProjectLocalProfiles, localDatasetsForProject, profileDisplayName } from "./local-learning-catalog";
import { EvaluationTableState } from "./EvaluationTableState";
import { useCollectionWindow } from "../../workspace/ui/CollectionNextPage";
import type { Inventory, WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { CatalogSourceIcon, CatalogText } from "../CatalogIndicators";
import { WorkspaceSourceContext } from "../../workspace-diff/workspace-source-context";
import { desktopRouteFromLocation } from "../lab-primary-tab-state";
import { localGraderInspectionQuery } from "./local-grader-source";

type GraderPage = z.infer<typeof GraderCatalogPageSchema>;
type GraderRow = GraderPage["items"][number];
type Reward = GraderRow["reward"];
export type HostedGrader = Omit<GraderRow, "reward"> & {
  reward: Pick<Reward, "id" | "name" | "revision" | "contentHash"> & { implementation: Pick<Reward["implementation"], "kind"> };
};
export type HostedGraderCatalog = Omit<GraderPage, "items"> & { items: HostedGrader[] };
export function UnifiedGraderCollection({ nextPage, api, inventory, route, navigate, items, loading, error, retry, kind, sort, onSelectHosted }: {
  nextPage: React.ReactNode;
  api: WorkspaceApi; inventory?: Inventory | null; route: ModelsRoute; navigate: (value: ModelsRoute) => void;
  items: HostedGrader[]; loading: boolean; error?: string; retry: () => void; kind: string; sort: string;
  onSelectHosted: (reward: HostedGrader["reward"] | undefined) => void;
}) {
  const local = useLocalLearningCatalog(api);
  const sources = useContext(WorkspaceSourceContext);
  const queries = useQueryClient();
  const scope = useProjectLearningScope();
  const [detailsKey, setDetailsKey] = useState<string | null>(null);
  const associations = useProjectLocalProfiles(api);
  const localRows = localDatasetsForProject(local.data ?? [], api, inventory, associations.data ?? []).flatMap(dataset => dataset.graders
    .filter(grader => scope.allows("grader", "local", grader.id, dataset.summary.revision, grader.configurationHash) ||
      scope.allows("dataset", "local", dataset.summary.id, dataset.summary.revision, dataset.summary.contentHash))
    .map(grader => ({ dataset, grader })))
    .filter(({ grader }) => (!kind || grader.kind === kind) && (!route.query || `${grader.name} ${grader.graderId}`.toLowerCase().includes(route.query.toLowerCase())));
  const rows = [
    ...items.filter(({ reward }) => scope.allows("grader", "hosted", reward.id, reward.revision, reward.contentHash))
      .map(({ reward, projects, datasets, runs }) => ({ key: `hosted:${reward.id}`, name: reward.name, kind: reward.implementation.kind, version: String(reward.revision),
      profile: "—", workflow: "—", dataset: "—", checks: "Published", location: "hosted" as const, id: reward.id,
      projects, datasets, runs, revision: reward.revision, hash: reward.contentHash })),
    ...localRows.map(({ dataset, grader }) => ({ key: `local:${grader.id}`, name: grader.name, kind: grader.kind, version: grader.version,
      profile: profileDisplayName(dataset.profileTarget?.profileId), workflow: dataset.profileTarget?.workflowId ?? "—",
      dataset: dataset.summary.name, checks: grader.checkState, location: "local" as const, id: grader.id,
      projects: dataset.projectId ? 1 : null, datasets: 1, runs: null, revision: dataset.summary.revision, hash: grader.configurationHash })),
  ].sort((a, b) => (["projects", "datasets", "runs"].includes(sort) ? (b[sort as "projects" | "datasets" | "runs"] ?? -1) - (a[sort as "projects" | "datasets" | "runs"] ?? -1) : sort === "type" ? a.kind.localeCompare(b.kind) : sort === "version" ? Number(b.version) - Number(a.version) : a.name.localeCompare(b.name)) || a.key.localeCompare(b.key));
  const { visible, nextPage: moreLoadedRows } = useCollectionWindow(rows);
  const profiles = rows.some(row => row.profile !== "—");
  const workflows = rows.some(row => row.workflow !== "—");
  const open = (row: typeof rows[number]) => {
    if (row.location === "hosted") {
      onSelectHosted(items.find(({ reward }) => reward.id === row.id && reward.revision === row.revision && reward.contentHash === row.hash)?.reward);
    } else {
      const target = row.kind === "custom_verifier" ? localRows.find(({ grader, dataset }) => grader.id === row.id &&
        grader.configurationHash === row.hash && dataset.summary.revision === row.revision) : undefined;
      sources?.request(target ? {
        matchesSelection() {
          const active = desktopRouteFromLocation(window.location);
          return active?.kind === "models" && active.route.page === "graders" && active.route.executionLocation === "local" &&
            active.route.resourceId === row.id && active.route.revision === row.revision && active.route.contentHash === row.hash;
        },
        async read() {
          const result = await queries.fetchQuery(localGraderInspectionQuery(api, { datasetId: target.dataset.summary.id,
            graderId: target.grader.graderId, revision: row.revision, configurationHash: row.hash }));
          return result.source;
        },
      } : null);
    }
    navigate({ ...route, resourceId: row.id, executionLocation: row.location,
      revision: row.revision, contentHash: row.hash, detailTab: "overview", after: null });
  };
  return <>
    {associations.error ? <ErrorToast error={associations.error} prefix="Desktop Profile associations"><button className="training-text-button" onClick={() => void associations.refetch()}>Retry</button></ErrorToast> : null}
    {error ? <ErrorToast error={error} prefix="Hosted graders"><button className="training-text-button" onClick={retry}>Retry</button></ErrorToast> : null}
    {local.error ? <ErrorToast error={local.error} prefix="Desktop graders"><button className="training-text-button" onClick={() => void local.refetch()}>Retry</button></ErrorToast> : null}
    <div className="evaluation-table-scroll evaluation-table-frame dock-collection-frame"><table className="training-data-table evaluation-workspace-table evaluation-resource-table dock-collection-table grader-collection-table" role="table">
      <TechnicalTableHead><tr>
        <th data-row-column="name">Grader</th>
        {profiles && <th data-row-priority="detail">Profile</th>}
        {workflows && <th data-row-priority="detail">Workflow</th>}
        <th data-row-column="type">Type</th>
        <th data-row-column="version" data-row-priority="medium" className="evaluation-numeric">Version</th>
        <th data-row-priority="detail">Dataset</th>
        <th data-row-column="checks" data-row-priority="wide" className="evaluation-numeric">Checks</th>
        <CollectionDetailsHeading />
      </tr></TechnicalTableHead>
      <tbody>{visible.map(row => {
        const expanded = detailsKey === row.key;
        return <tr key={row.key} data-collection-expanded={expanded || undefined} tabIndex={0} onClick={() => open(row)}
          onKeyDown={event => { if (event.key === "Enter" && event.currentTarget === event.target) open(row); }}>
          <td data-row-column="name"><div className="catalog-named-cell"><CatalogSourceIcon location={row.location} />
            <CatalogText compact label={row.name} /></div></td>
          <CollectionDetailsToggle expanded={expanded} name={row.name || row.id} onToggle={() => setDetailsKey(expanded ? null : row.key)} />
          {profiles && <CollectionDetailCell label="Profile">{row.profile}</CollectionDetailCell>}
          {workflows && <CollectionDetailCell label="Workflow">{row.workflow}</CollectionDetailCell>}
          <td data-row-column="type">{row.kind.replaceAll("_", " ")}</td>
          <CollectionDetailCell label="Version" column="version" priority="medium" className="evaluation-numeric">{row.version}</CollectionDetailCell>
          <CollectionDetailCell label="Dataset"><span className="evaluation-cell-text" title={row.dataset}>{row.dataset}</span></CollectionDetailCell>
          <CollectionDetailCell label="Checks" column="checks" priority="wide" className="evaluation-numeric">{row.checks}</CollectionDetailCell>
        </tr>;
      })}<EvaluationTableState columns={6 + Number(profiles) + Number(workflows)} loading={!rows.length && (scope.loading || scope.evidencePending || loading || local.isPending || Boolean(api.projectId && associations.isPending))} empty={!rows.length}>{scope.projectKey ? "No graders linked to this project match this view." : "No graders associated with this selection."}</EvaluationTableState></tbody>
    </table>{moreLoadedRows ?? nextPage}</div>
  </>;
}
