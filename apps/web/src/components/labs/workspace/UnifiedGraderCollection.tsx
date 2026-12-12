import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../../common/CollectionRowDetails";
import { ErrorToast } from "../../common/ErrorToast";
import { useContext, useEffect, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { contentHash } from "@openpond/harness/common";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import type { z } from "zod";
import type { GraderCatalogPageSchema } from "openpond-sdk/learning";
import { DatasetPopulationPageSchema, type DatasetPopulationPage } from "openpond-sdk/dataset-workspaces";
import { useLocalLearningCatalog, useProjectLocalProfiles, localDatasetsForProject, profileDisplayName } from "./local-learning-catalog";
import { EvaluationTableState } from "./EvaluationTableState";
import { useCollectionWindow } from "../../workspace/ui/CollectionNextPage";
import type { Inventory, WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { CatalogSourceIcon, CatalogText } from "../CatalogIndicators";
import { useSelectLocalGrader } from "./local-grader-source";
import { authoredDatasetDetailQuery, authoredDatasetRef, useAuthoredDatasetCatalog } from "./authored-dataset-catalog";
import { ResearchCardBackButton } from "../ResearchCardBack";
import { WorkspaceCodeViewer } from "../../workspace/ui/WorkspaceViewer";
import type { AuthoredDatasetSourcesSchema, AuthoredDatasetSourceRef } from "@openpond/contracts";
import { DismissProjectWorkspaceSelection, ProjectChatAttachmentCell, ProjectChatAttachmentHeading, ProjectWorkspaceSelection, useProjectChatAttachment } from "../ProjectWorkspaceReference";
import { matchesResearchRevision, ResearchResultsFocus } from "./research-results-focus";
import { useCatalogVisible } from "./catalog-visibility";
import { GraderTypeIcon } from "./grader-presentation";
import { LocalExperimentArtifactDetail, useLocalExperimentArtifacts } from "./LocalExperimentArtifacts";

type GraderPage = z.infer<typeof GraderCatalogPageSchema>;
type AuthoredGrader = NonNullable<z.infer<typeof AuthoredDatasetSourcesSchema>["entries"][number]["graders"]>[number];
type DatasetGraderPin = DatasetPopulationPage["graders"][number];
type GraderRow = GraderPage["items"][number];
type Reward = GraderRow["reward"];
export type HostedGrader = Omit<GraderRow, "reward"> & {
  reward: Pick<Reward, "id" | "name" | "revision" | "contentHash"> & { implementation: Pick<Reward["implementation"], "kind"> };
};
export type HostedGraderCatalog = Omit<GraderPage, "items"> & { items: HostedGrader[] };
export function UnifiedGraderCollection({ nextPage, api, inventory, route, navigate, items, loading, error, kind, sort, onSelectHosted }: {
  nextPage: React.ReactNode;
  api: WorkspaceApi; inventory?: Inventory | null; route: ModelsRoute; navigate: (value: ModelsRoute) => void;
  items: HostedGrader[]; loading: boolean; error?: string; kind: string; sort: string;
  onSelectHosted: (reward: HostedGrader["reward"] | undefined) => void;
}) {
  const local = useLocalLearningCatalog(api);
  const selectLocalGrader = useSelectLocalGrader(api, route, navigate);
  const scope = useProjectLearningScope();
  const focus = useContext(ResearchResultsFocus);
  const visibleCatalog = useCatalogVisible();
  const hasChat = useProjectChatAttachment();
  const [detailsKey, setDetailsKey] = useState<string | null>(null);
  const localArtifacts = useLocalExperimentArtifacts(api.connection);
  const [selectedArtifact, setSelectedArtifact] = useState<{ key: string; projectKey: string | null } | null>(null);
  const requested = useContext(ProjectWorkspaceSelection);
  const dismissSelection = useContext(DismissProjectWorkspaceSelection);
  const [datasetGrader, setDatasetGrader] = useState<{ pin: DatasetGraderPin; projectKey: string | null } | null>(null);
  const [authoredGrader, setAuthoredGrader] = useState<{ source: AuthoredDatasetSourceRef; hash: string; name: string; projectKey: string | null; request?: typeof requested } | null>(null);
  const folderCatalog = useAuthoredDatasetCatalog(api.connection);
  const handled = useRef<typeof requested>(null);
  const selectedGrader = authoredGrader?.projectKey === scope.projectKey &&
    (!authoredGrader.request || authoredGrader.request === requested) ? authoredGrader : null;
  const authoredDetail = useQuery(authoredDatasetDetailQuery(api.connection, folderCatalog, selectedGrader?.source ?? null));
  const authoredDefinition = selectedGrader && authoredDetail.data?.draft.graders.find(grader => contentHash(grader) === selectedGrader.hash);
  const associations = useProjectLocalProfiles(api);
  const localRows = localDatasetsForProject(local.data ?? [], api, inventory, associations.data ?? []).flatMap(dataset => dataset.graders
    .filter(grader => scope.allows("grader", "local", grader.id, dataset.summary.revision, grader.configurationHash) ||
      scope.allows("dataset", "local", dataset.summary.id, dataset.summary.revision, dataset.summary.contentHash))
    .map(grader => ({ dataset, grader })))
    .filter(({ grader }) => (!kind || grader.kind === kind) && (!route.query || `${grader.name} ${grader.graderId}`.toLowerCase().includes(route.query.toLowerCase())));
  const relatedLocalRows = focus?.filterGraders && !focus.graderPins.length ? localRows.filter(({ dataset }) =>
    matchesResearchRevision(focus.datasetPins, dataset.summary.id, dataset.summary.revision, dataset.summary.contentHash)) : [];
  const filterGraders = focus?.filterGraders && Boolean(focus.graderPins.length || focus.datasetPins.length);
  const hostedDatasets = filterGraders ? [...new Map(focus.datasetPins.filter(pin =>
    scope.allows("dataset", "hosted", pin.id, pin.revision, pin.contentHash)).map(({ id, revision, contentHash }) =>
      [JSON.stringify([id, revision, contentHash]), { id, revision, contentHash }])).values()] : [];
  const datasetQueries = useQueries({ queries: hostedDatasets.map(release => ({
    queryKey: ["research-dataset-graders", api.key, release], enabled: visibleCatalog, staleTime: 30_000, retry: false as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const page = DatasetPopulationPageSchema.parse(await api.request("datasetPopulation", { release, view: "ids", limit: 1 }, signal));
      if (page.teamId !== api.teamId || !matchesResearchRevision([release], page.release.id, page.release.revision, page.release.contentHash)) {
        throw new Error("Grader bindings returned a different dataset revision.");
      }
      return page.graders;
    },
  })) });
  const datasetGraders = [...new Map(datasetQueries.flatMap(query => query.data ?? []).map(pin =>
    [JSON.stringify(pin.release ?? [pin.id, pin.contentHash]), pin])).values()];
  const validPins = [...(focus?.graderPins ?? []), ...datasetGraders.flatMap(pin => pin.release ? [pin.release] : [])];
  const hostedRows = items.filter(({ reward }) => scope.allows("grader", "hosted", reward.id, reward.revision, reward.contentHash) &&
    (!filterGraders || matchesResearchRevision(validPins, reward.id, reward.revision, reward.contentHash)));
  const authoredRows = new Map<string, { grader: AuthoredGrader;
    source: AuthoredDatasetSourceRef; name: string; datasets: number; updatedAt: string }>();
  for (const dataset of folderCatalog.enabled && !folderCatalog.query.error ? folderCatalog.query.data?.entries ?? [] : []) {
    for (const grader of dataset.graders ?? []) {
      if (kind && grader.kind !== kind) continue;
      const name = grader.label || grader.id;
      if (route.query && !`${name} ${grader.id}`.toLowerCase().includes(route.query.toLowerCase())) continue;
      const entry = authoredRows.get(grader.hash);
      if (entry) {
        entry.datasets++;
        if (dataset.updatedAt > entry.updatedAt) {
          entry.updatedAt = dataset.updatedAt;
          entry.source = authoredDatasetRef(dataset);
        }
      } else authoredRows.set(grader.hash, { grader, source: authoredDatasetRef(dataset), name, datasets: 1, updatedAt: dataset.updatedAt });
    }
  }
  const requestedReference = requested?.reference;
  const matchedFolder = requestedReference?.kind === "grader" && requestedReference.location === "folder" &&
    folderCatalog.query.data?.entries.find(dataset => dataset.graders?.some(grader => grader.hash === requestedReference.id));
  const matchedGrader = matchedFolder && matchedFolder.graders?.find(grader => grader.hash === requestedReference?.id);
  useEffect(() => {
    if (!requested || handled.current === requested || !matchedFolder || !matchedGrader) return;
    handled.current = requested;
    setAuthoredGrader({ source: authoredDatasetRef(matchedFolder), hash: matchedGrader.hash,
      name: matchedGrader.label || matchedGrader.id, projectKey: scope.projectKey, request: requested });
  }, [requested, matchedFolder, matchedGrader, scope.projectKey]);
  const rows = [
    ...(filterGraders || kind && kind !== "local_metric" ? [] : localArtifacts.rows
      .filter(artifact => artifact.kind === "grader" && `${artifact.name} ${artifact.id} ${artifact.method}`.toLowerCase().includes(route.query.trim().toLowerCase()))
      .map(artifact => ({ key: artifact.key, name: artifact.name, kind: "local_metric", version: String(artifact.version),
        profile: "—", workflow: "—", dataset: "—", checks: "—", location: "local" as const, id: artifact.id,
        projects: 1, datasets: null, runs: null, revision: null, hash: "", updatedAt: artifact.updatedAt, artifact }))),
    ...hostedRows
      .map(({ reward, projects, datasets, runs }) => ({ key: `hosted:${reward.id}`, name: reward.name, kind: reward.implementation.kind, version: String(reward.revision),
      profile: "—", workflow: "—", dataset: "—", checks: "Published", location: "hosted" as const, id: reward.id,
      projects, datasets, runs, revision: reward.revision, hash: reward.contentHash, updatedAt: "" })),
    ...(filterGraders ? relatedLocalRows : localRows).map(({ dataset, grader }) => ({ key: `local:${grader.id}`, name: grader.name, kind: grader.kind, version: grader.version,
      profile: profileDisplayName(dataset.profileTarget?.profileId), workflow: dataset.profileTarget?.workflowId ?? "—",
      dataset: dataset.summary.name, checks: grader.checkState, location: "local" as const, id: grader.id,
      projects: dataset.projectId ? 1 : null, datasets: 1, runs: null, revision: dataset.summary.revision, hash: grader.configurationHash,
      updatedAt: dataset.updatedAt })),
    ...datasetGraders.filter(pin => !pin.release || !hostedRows.some(({ reward }) =>
      matchesResearchRevision([pin.release!], reward.id, reward.revision, reward.contentHash)))
      .map(pin => ({ key: `dataset-grader:${pin.release?.contentHash ?? pin.contentHash}`, name: pin.name || pin.id,
        kind: "Dataset grader", version: String(pin.release?.revision ?? pin.version), profile: "—", workflow: "—",
        dataset: "Pinned release", checks: "—", location: "hosted" as const, id: pin.release?.id ?? pin.id,
        revision: pin.release?.revision ?? null, hash: pin.release?.contentHash ?? pin.contentHash,
        projects: null, datasets: 1, runs: null, datasetPin: pin, updatedAt: "" })),
    ...(filterGraders ? [] : [...authoredRows.values()]).map(({ grader, source, name, datasets, updatedAt }) => ({ key: `authored:${grader.hash}`, name,
      kind: grader.kind, version: grader.version, profile: "—", workflow: "—", dataset: `${datasets} ${datasets === 1 ? "dataset" : "datasets"}`,
      checks: "—", location: "local" as const, id: grader.id, projects: 1, datasets, runs: null,
      revision: null, hash: grader.hash, authoredSource: source, updatedAt })),
  ].sort((a, b) => {
    if (sort === "recent") return b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
    if (sort === "type") return a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key);
    if (sort === "version") return Number(b.version) - Number(a.version) || a.key.localeCompare(b.key);
    if (sort === "projects" || sort === "datasets" || sort === "runs") return (b[sort] ?? -1) - (a[sort] ?? -1) || a.key.localeCompare(b.key);
    return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });
  const { visible, nextPage: moreLoadedRows } = useCollectionWindow(rows);
  const profiles = rows.some(row => row.profile !== "—");
  const workflows = rows.some(row => row.workflow !== "—");
  const open = (row: typeof rows[number]) => {
    if ("artifact" in row) {
      setSelectedArtifact({ key: row.key, projectKey: localArtifacts.projectKey });
      return;
    }
    if ("datasetPin" in row && row.datasetPin) {
      setDatasetGrader({ pin: row.datasetPin, projectKey: scope.projectKey });
      return;
    }
    if ("authoredSource" in row && row.authoredSource) {
      setAuthoredGrader({ source: row.authoredSource, hash: row.hash, name: row.name, projectKey: scope.projectKey });
      return;
    }
    if (row.location === "hosted") {
      onSelectHosted(items.find(({ reward }) => reward.id === row.id && reward.revision === row.revision && reward.contentHash === row.hash)?.reward);
      navigate({ ...route, resourceId: row.id, executionLocation: row.location,
        revision: row.revision ?? undefined, contentHash: row.hash, detailTab: "overview", after: null });
      return;
    }
    const target = localRows.find(({ grader, dataset }) => grader.id === row.id &&
      grader.configurationHash === row.hash && dataset.summary.revision === row.revision);
    if (target && row.revision) selectLocalGrader(target.dataset.summary.id, row.revision, target.grader);
  };
  const localArtifact = selectedArtifact && selectedArtifact.projectKey === localArtifacts.projectKey
    ? rows.find(row => "artifact" in row && row.key === selectedArtifact.key) : undefined;
  if (localArtifact && "artifact" in localArtifact) return <LocalExperimentArtifactDetail key={localArtifact.key}
    artifact={localArtifact.artifact} connection={api.connection} onBack={() => setSelectedArtifact(null)} />;
  if (filterGraders && datasetGrader && datasetGrader.projectKey === scope.projectKey && datasetGraders.some(pin =>
    (pin.release?.contentHash ?? pin.contentHash) === (datasetGrader.pin.release?.contentHash ?? datasetGrader.pin.contentHash))) return <>
    <ResearchCardBackButton label="Back to graders" onBack={() => setDatasetGrader(null)} />
    <WorkspaceCodeViewer fillCard title={datasetGrader.pin.name || datasetGrader.pin.id} source={JSON.stringify(datasetGrader.pin, null, 2)} />
  </>;
  if (selectedGrader && folderCatalog.allowed) return <>
    <ResearchCardBackButton label="Back to graders" onBack={() => {
      if (selectedGrader.request) dismissSelection?.();
      setAuthoredGrader(null);
    }} />
    {authoredDetail.error ? <ErrorToast error={authoredDetail.error} prefix="Attached grader" /> : authoredDetail.isPending ?
      <p role="status">Loading grader…</p> : authoredDefinition ?
        <WorkspaceCodeViewer fillCard title={selectedGrader.name} source={JSON.stringify(authoredDefinition, null, 2)} /> :
        <p>The grader definition changed on disk. Refresh Graders to view it.</p>}
  </>;
  return <>
    {associations.error ? <ErrorToast error={associations.error} prefix="Desktop Profile associations" /> : null}
    {error ? <ErrorToast error={error} prefix="Hosted graders" /> : null}
    {local.error ? <ErrorToast error={local.error} prefix="Desktop graders" /> : null}
    {localArtifacts.error ? <ErrorToast error={localArtifacts.error} prefix="Local graders" /> : null}
    {folderCatalog.enabled && folderCatalog.query.error ? <ErrorToast error={folderCatalog.query.error} prefix="Attached graders" /> : null}
    <div className="evaluation-table-scroll evaluation-table-frame dock-collection-frame"><table className="training-data-table evaluation-workspace-table evaluation-resource-table dock-collection-table grader-collection-table" role="table">
      <TechnicalTableHead><tr>
        <ProjectChatAttachmentHeading />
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
          <ProjectChatAttachmentCell label={row.name || row.id} reference={"datasetPin" in row || "artifact" in row ? undefined : { kind: "grader", id: "authoredSource" in row ? row.hash : row.id,
              location: "authoredSource" in row ? "folder" : row.location, revision: row.revision ?? undefined, contentHash: row.hash,
              sourceId: row.location === "local" ? localRows.find(({ grader }) => grader.configurationHash === row.hash && grader.id === row.id)?.dataset.summary.id : undefined }} />
          <td data-row-column="name"><div className="catalog-named-cell"><CatalogSourceIcon location={row.location} />
            <CatalogText compact label={row.name} />
          </div></td>
          <CollectionDetailsToggle expanded={expanded} name={row.name || row.id} onToggle={() => setDetailsKey(expanded ? null : row.key)} />
          {profiles && <CollectionDetailCell label="Profile">{row.profile}</CollectionDetailCell>}
          {workflows && <CollectionDetailCell label="Workflow">{row.workflow}</CollectionDetailCell>}
          <td data-row-column="type"><GraderTypeIcon kind={row.kind} /></td>
          <CollectionDetailCell label="Version" column="version" priority="medium" className="evaluation-numeric">{row.version}</CollectionDetailCell>
          <CollectionDetailCell label="Dataset"><span className="evaluation-cell-text" title={row.dataset}>{row.dataset}</span></CollectionDetailCell>
          <CollectionDetailCell label="Checks" column="checks" priority="wide" className="evaluation-numeric">{row.checks}</CollectionDetailCell>
        </tr>;
      })}<EvaluationTableState columns={6 + Number(hasChat) + Number(profiles) + Number(workflows)} loading={!rows.length && (scope.loading || scope.evidencePending || loading || local.isPending || localArtifacts.loading || (folderCatalog.enabled && folderCatalog.query.isPending) || Boolean(api.projectId && associations.isPending) || datasetQueries.some(query => query.isPending))} empty={!rows.length}>{filterGraders ? "No graders could be verified for the selected inputs." : scope.projectKey ? "No graders linked to this project match this view." : "No graders yet. Create one from the panel menu."}</EvaluationTableState></tbody>
    </table>{moreLoadedRows ?? nextPage}</div>
  </>;
}
