import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { ClientConnection } from "../../../api";
import { useHostedModelCatalog } from "../../../hooks/useHostedModelCatalog";
import type { useTraining } from "../../../hooks/useTraining";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { EvaluationStatus, EvaluationTime } from "./EvaluationPresentation";
import { EvaluationTableState } from "./EvaluationTableState";
import { createWorkspaceApi, type Inventory } from "./workspace-api";
import { ConnectedHome } from "./ConnectedHome";
import { RegisteredProjectFolders } from "../../projects/RegisteredProjectFolders";
import { UnifiedExperimentCollection } from "./UnifiedExperimentCollection";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { ModelProjectPageHeader } from "../ModelProjectPageHeader";
import { useLocalLearningCatalog } from "./local-learning-catalog";
import { catalogAccessDenied, datasetCatalogPageSize } from "./workspace-transport";
import { useCatalogVisible } from "./catalog-visibility";
import "../../../styles/labs/connected-overview.css";

function OverviewSection({
  title,
  onViewAll,
  children,
}: {
  title: string;
  onViewAll(): void;
  children: ReactNode;
}) {
  return (
    <section className="connected-overview-section" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button className="training-text-button" type="button" onClick={onViewAll}>
          View all
        </button>
      </header>
      {children}
    </section>
  );
}

/** The Console overview uses the same account-bound collections as their full pages. */
export function ConnectedOverview({
  connection,
  teamId,
  actorId,
  accountKey,
  apiOrigin,
  profileId,
  projectId,
  training,
  onNavigate,
}: {
  connection: ClientConnection;
  teamId: string;
  actorId: string;
  accountKey: string;
  apiOrigin: string;
  profileId: string;
  projectId: string | null;
  training: ReturnType<typeof useTraining>;
  onNavigate(route: ModelsRoute): void;
}) {
  const scope = useProjectLearningScope();
  const visible = useCatalogVisible();
  const api = useMemo(
    () => createWorkspaceApi(connection, { teamId, actorId, accountKey, projectId }),
    [connection, teamId, actorId, accountKey, projectId],
  );
  const [opening, setOpening] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const models = useHostedModelCatalog(connection, profileId, JSON.stringify([accountKey, actorId]), teamId);
  const readDatasets = !scope.projectKey || scope.hasHostedDatasetLinks;
  const authoredDatasets = useInfiniteQuery({
    queryKey: ["evaluation-workspace", api.key, "datasets", undefined, "", "updated", "catalogSnapshot"],
    enabled: visible && readDatasets,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => api.readCatalog<Inventory["datasets"]>("datasets", { limit: datasetCatalogPageSize, cursor: pageParam, sort: "updated" }, signal),
    getNextPageParam: (page, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    staleTime: 15_000,
    structuralSharing: false,
    retry: false,
  });
  const releasedDatasets = useInfiniteQuery({
    queryKey: ["evaluation-workspace", api.key, "catalogDatasets", undefined, "", "updated", "catalogSnapshot"],
    enabled: visible && readDatasets,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => api.readCatalog<Inventory["releasedDatasets"]>("catalogDatasets", { limit: datasetCatalogPageSize, afterId: pageParam, sort: "updated" }, signal),
    getNextPageParam: (page, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    staleTime: 15_000,
    structuralSharing: false,
    retry: false,
  });
  const localDatasets = useLocalLearningCatalog(api);
  const modelRows = [
    ...(training.payload?.modelProjects ?? [])
      .filter(model => !model.hosted && scope.allows("model", "local", model.id))
      .map(project => ({ project, hosted: false })),
    ...(models.hostedCatalog?.projects ?? []).filter(({ project }) => scope.allows("model", "hosted", project.id))
      .map(({ project }) => ({ project, hosted: true })),
  ].sort((a, b) => b.project.updatedAt.localeCompare(a.project.updatedAt));
  const authored = (catalogAccessDenied(authoredDatasets.error) ? [] : authoredDatasets.data?.pages.flatMap(page => page.datasets) ?? []).filter(row => scope.allows("dataset", "hosted", row.id) ||
    Boolean(row.publication && scope.allows("dataset", "hosted", row.publication.tasksetId,
      row.publication.release.revision, row.publication.release.contentHash)));
  const publishedIds = new Set(
    authored.flatMap((row) => (row.publication ? [row.publication.tasksetId] : [])),
  );
  const releaseRows = new Map([...(catalogAccessDenied(releasedDatasets.error) ? [] : releasedDatasets.data?.pages.flatMap(page => page.items) ?? []), ...scope.hostedDatasets]
    .map(row => [row.id, row]));
  const datasets = [
    ...authored.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      tasks: row.taskCount,
      updatedAt: row.updatedAt,
      release: false,
      location: "hosted" as const,
    })),
    ...[...releaseRows.values()]
      .filter(row => !publishedIds.has(row.id) && (
        scope.allows("dataset", "hosted", row.id, row.release.revision, row.release.contentHash) ||
        scope.allows("dataset", "hosted", row.release.id, row.release.revision, row.release.contentHash)
      ))
      .map((row) => ({
        id: row.id,
        name: row.name,
        status: "published",
        tasks: row.taskCount,
        updatedAt: row.createdAt,
        release: true,
        location: "hosted" as const,
      })),
    ...(localDatasets.data ?? []).filter(({ summary }) =>
      scope.allows("dataset", "local", summary.id, summary.revision, summary.contentHash)).map(({ summary, updatedAt }) => ({
      id: summary.id, name: summary.name, status: summary.state, tasks: null, updatedAt,
      release: false, location: "local" as const,
    })),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Apply project membership before limiting the preview. A linked dataset
  // may be older than the first workspace page.
  const moreAuthored = Boolean(visible && readDatasets && scope.projectKey && authored.length < 6 && authoredDatasets.hasNextPage && !authoredDatasets.isError);
  const moreReleased = Boolean(visible && readDatasets && scope.projectKey && datasets.filter(row => row.release).length < 6 && releasedDatasets.hasNextPage && !releasedDatasets.isError);
  useEffect(() => {
    if (moreAuthored && !authoredDatasets.isFetching) void authoredDatasets.fetchNextPage();
    if (moreReleased && !releasedDatasets.isFetching) void releasedDatasets.fetchNextPage();
  }, [moreAuthored, moreReleased, authoredDatasets.isFetching, releasedDatasets.isFetching,
    authoredDatasets.fetchNextPage, releasedDatasets.fetchNextPage, authoredDatasets.data, releasedDatasets.data]);
  const route = (page: ModelsRoute["page"]) =>
    modelsLocation(page, null, page === "models" ? {} : { area: "console", projectId });
  async function openModel(id: string) {
    if (opening) return;
    setOpening(id);
    try {
      const result = await training.actions.openHostedModelProject(id, teamId, apiOrigin);
      if (result && live.current) onNavigate(modelsLocation("models", result.project.id));
    } finally {
      setOpening(null);
    }
  }
  return (
    <main className="evaluation-workspace connected-overview">
      <div className="connected-overview-content">
        <ModelProjectPageHeader
          title="Overview"
          description={scope.projectKey ? "Models, benchmarks and datasets linked to this project." : "Models, benchmarks, datasets, and activity in your workspace."}
        />
        <div className="connected-overview-grid">
          <OverviewSection title="Models" onViewAll={() => onNavigate(modelsLocation("models"))}>
            {projectId && !scope.projectKey ? <p className="training-muted">All models in this workspace</p> : null}
            <div className="training-table-wrap">
              <table className="training-data-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Starting model</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {modelRows.slice(0, 6).map(({ project, hosted }) => (
                    <tr key={`${hosted}:${project.id}`}>
                      <td>
                        <button
                          className="labs-version-row-button"
                          type="button"
                          disabled={Boolean(opening)}
                          onClick={() => hosted ? void openModel(project.id) : onNavigate(modelsLocation("models", project.id))}
                        >
                          {opening === project.id ? "Opening…" : project.name}
                        </button>
                      </td>
                      <td>
                        {project.trainingSetup.baseModel?.modelId ??
                          project.defaultBaseModel?.modelId ??
                          "—"}
                      </td>
                      <td>
                        <EvaluationTime value={project.updatedAt} />
                      </td>
                    </tr>
                  ))}
                  <EvaluationTableState
                    columns={3}
                    loading={!modelRows.length && (scope.loading || models.loadingHosted)}
                    empty={!modelRows.length}
                  >
                    {models.failed ? <button type="button" className="training-text-button" onClick={() => void models.retryHosted()}>Retry</button> : scope.projectKey ? "No models are linked to this project." : "Create a model to start training."}
                  </EvaluationTableState>
                </tbody>
              </table>
            </div>
          </OverviewSection>
          <OverviewSection title="Benchmarks" onViewAll={() => onNavigate(route("experiments"))}>
            <UnifiedExperimentCollection
              api={api}
              route={route("experiments")}
              navigate={onNavigate}
              previewLimit={6}
            />
          </OverviewSection>
        </div>
        <OverviewSection title="Datasets" onViewAll={() => onNavigate(route("datasets"))}>
          <div className="training-table-wrap">
            <table className="training-data-table">
              <thead>
                <tr>
                  <th>Dataset</th>
                  <th>Tasks</th>
                  <th>Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {datasets.slice(0, 6).map((row) => (
                  <tr key={`${row.location}:${row.release}:${row.id}`}>
                    <td>
                      <button
                        className="labs-version-row-button"
                        type="button"
                        onClick={() =>
                          onNavigate({
                            ...route("datasets"),
                            resourceId: row.id,
                            detailTab: "tasks",
                            executionLocation: row.location,
                            ...(row.release ? { datasetKind: "release" as const } : {}),
                          })
                        }
                      >
                        {row.name}
                      </button>
                    </td>
                    <td>{row.tasks ?? "—"}</td>
                    <td>
                      <EvaluationStatus status={row.status} />
                    </td>
                    <td>
                      <EvaluationTime value={row.updatedAt} />
                    </td>
                  </tr>
                ))}
                <EvaluationTableState
                  columns={4}
                  loading={!datasets.length && (scope.loading || scope.evidencePending || moreAuthored || moreReleased || (readDatasets && (authoredDatasets.isPending || releasedDatasets.isPending)) || localDatasets.isLoading)}
                  empty={!datasets.length}
                  error={(localDatasets.error ?? (readDatasets ? authoredDatasets.error ?? releasedDatasets.error : null))?.message}
                  retry={() => {
                    if (localDatasets.isError) void localDatasets.refetch();
                    if (readDatasets && authoredDatasets.isError) void authoredDatasets.refetch();
                    if (readDatasets && releasedDatasets.isError) void releasedDatasets.refetch();
                  }}
                >
                  {scope.projectKey ? "No linked datasets match this project view." : "Create or import a dataset."}
                </EvaluationTableState>
              </tbody>
            </table>
          </div>
        </OverviewSection>
        <RegisteredProjectFolders />
        {!scope.projectKey || projectId ? <ConnectedHome
          connection={connection}
          teamId={teamId}
          actorId={actorId}
          accountKey={accountKey}
          projectId={projectId}
          embedded
          onOpenSources={(id) => onNavigate({ ...route("datasets"), projectId: id })}
        /> : null}
      </div>
    </main>
  );
}
