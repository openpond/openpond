import { useProjectLearningScope } from "../../../../hooks/useProjectLearningScope";
import { useMemo, useState } from "react";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { verifyExperimentRunDetails } from "openpond-sdk/experiments";
import { LocalExperimentRecordPageSchema, LocalExperimentRecordSchema } from "@openpond/contracts";
import { TrainingExecutionPageSchema, type TrainingExecutionPage } from "openpond-sdk/training";
import { createWorkspaceApi } from "../workspace-api";
import type { ClientConnection } from "../../../../api/api-client";
import { evaluationEntry, trainingEntry, WorkspaceLogEntries, type LogPreferencesStore } from "./WorkspaceLogEntries";
import { logSourceKey, readEvaluationDiagnostics, readTrainingLogs, workspaceLogQueryKey, type EvaluationLogSource, type LogSource } from "./workspace-log-sources";
import { isProjectEvaluation } from "../project-experiment-scope";
import type { HostedExperimentCatalogRow } from "../experiment-collection-record";
import { readLogPreview } from "../result-reads";
import { catalogStatus } from "../workspace-transport";

export type WorkspaceLogScope = {
  connection: ClientConnection;
  accountKey: string;
  actorId: string;
  teamId: string;
  projectId: string | null;
  modelIds?: { local: string | null; hosted: string | null };
  benchmark?: { id: string; location: "local" | "hosted" };
  label: string;
};

const batchSize = 4;
type CatalogRun = Omit<EvaluationLogSource, "api">;
type CatalogPage = { items: CatalogRun[]; nextCursor: string | null; snapshotId?: string };

export function WorkspaceLogCatalog({ scope, tab, memory, name, open }: {
  scope: WorkspaceLogScope;
  tab: "all" | "evaluation" | "training";
  memory: LogPreferencesStore;
  name: string;
  open: (source: LogSource) => void;
}) {
  const project = useProjectLearningScope();
  const [openedAt] = useState(Date.now);
  const [refreshing, setRefreshing] = useState(memory.get(name)?.refreshing ?? false);
  const [selectedPreviews, setSelectedPreviews] = useState<ReadonlySet<string>>(() => new Set());
  const { connection, accountKey, actorId, teamId, projectId, modelIds, benchmark } = scope;
  const hostedApi = useMemo(() => createWorkspaceApi(connection, { accountKey, actorId, teamId, projectId }), [connection, accountKey, actorId, teamId, projectId]);
  const localApi = useMemo(() => createWorkspaceApi(connection, { accountKey, actorId, teamId, projectId, executionLocation: "local" }), [connection, accountKey, actorId, teamId, projectId]);
  const queryKey = [...workspaceLogQueryKey(connection), "catalog", hostedApi.key, project.projectKey,
    modelIds?.local ?? null, modelIds?.hosted ?? null, benchmark?.id ?? null, benchmark?.location ?? null];
  const freshRead = { retry: false, staleTime: 0, refetchOnMount: "always" as const, refetchOnWindowFocus: false };
  const refetchInterval = refreshing ? 15_000 : false;
  const evaluations = tab !== "training";
  const training = tab !== "evaluation" && !benchmark && (!modelIds || !!modelIds.hosted);
  const includeLocal = evaluations && (!modelIds || !!modelIds.local) && (!benchmark || benchmark.location === "local");
  const includeHosted = evaluations && (!modelIds || !!modelIds.hosted) && (!benchmark || benchmark.location === "hosted");
  const local = useInfiniteQuery({
    queryKey: [...queryKey, "local"],
    enabled: includeLocal,
    ...freshRead,
    refetchInterval,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CatalogPage, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: async ({ signal, pageParam }): Promise<CatalogPage> => {
      const page = benchmark
        ? { items: [LocalExperimentRecordSchema.parse(await localApi.local("read", { id: benchmark.id }, signal))], nextCursor: null }
        : LocalExperimentRecordPageSchema.parse(await localApi.local("list", {
          limit: batchSize, ...(projectId ? { projectId } : {}), ...(pageParam ? { afterId: pageParam } : {}),
        }, signal));
      return { nextCursor: page.nextCursor, items: page.items.filter(run => run.teamId === teamId &&
        (!projectId || run.configuration.request.project?.id === projectId) &&
        (!modelIds || run.configuration.request.modelProjectId === modelIds.local) && (!benchmark || run.id === benchmark.id))
        .map(run => ({ id: run.id, modelProjectId: run.configuration.request.modelProjectId, manifestHash: run.executionHash, label: run.configuration.request.name ?? run.id })) };
    },
  });
  const hosted = useInfiniteQuery({
    queryKey: [...queryKey, "evaluation"],
    enabled: includeHosted,
    ...freshRead,
    refetchInterval,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CatalogPage, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: async ({ signal, pageParam }): Promise<CatalogPage> => {
      const page = benchmark
        ? { items: [await verifyExperimentRunDetails(await hostedApi.request("experiment", { id: benchmark.id }, signal))], nextCursor: null }
        : await hostedApi.readCatalog<{ items: HostedExperimentCatalogRow[]; nextCursor: string | null }>("experiments", {
          limit: batchSize, ...(pageParam ? { afterId: pageParam } : {}),
        }, signal);
      return { nextCursor: page.nextCursor, snapshotId: catalogStatus(page)?.snapshotId, items: page.items.filter(run => run.summary.teamId === teamId &&
        (!projectId || run.request.project?.id === projectId) &&
        (!modelIds || run.summary.modelProjectId === modelIds.hosted) && (!benchmark || run.summary.id === benchmark.id))
        .map(run => ({ id: run.summary.id, modelProjectId: run.summary.modelProjectId,
          sourceBenchmarkId: run.configuration.sourceExperimentId, manifestHash: run.summary.manifestHash, label: run.request.name ?? run.summary.id })) };
    },
  });
  const trained = useInfiniteQuery({
    queryKey: [...queryKey, "training"],
    enabled: training,
    ...freshRead,
    refetchInterval,
    structuralSharing: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: TrainingExecutionPage, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: async ({ signal, pageParam }) => {
      const page = await hostedApi.readCatalog("trainingExecutions", {
        limit: batchSize, ...(pageParam ? { cursor: pageParam } : {}),
      }, signal, TrainingExecutionPageSchema.parse);
      if (page.teamId !== teamId || page.projectId !== projectId) throw new Error("Training history returned another scope.");
      return page;
    },
  });
  const catalogs = [...(includeLocal ? [local] : []), ...(includeHosted ? [hosted] : []), ...(training ? [trained] : [])];
  const evaluationSources = [{ catalog: local, api: localApi, include: includeLocal },
    { catalog: hosted, api: hostedApi, include: includeHosted }].map(({ catalog, api, include }) =>
    include && catalog.dataUpdatedAt >= openedAt && !catalog.error ? catalog.data?.pages.flatMap(page => page.items
      .filter(item => projectId || isProjectEvaluation(project, api.location, item))
      .map(item => ({ ...item, api }))) ?? [] : []);
  const trainingSources: LogSource[] = training && trained.dataUpdatedAt >= openedAt && !trained.error ? (trained.data?.pages.flatMap(page => page.items) ?? [])
    .filter(run => run.job.teamId === teamId &&
      (projectId || project.allows("model", "hosted", run.job.modelProjectId)) &&
      (!modelIds || run.job.modelProjectId === modelIds.hosted))
    .map(run => ({ kind: "training", api: hostedApi, id: run.job.id, modelProjectId: run.job.modelProjectId, manifestHash: run.job.submissionHash, label: run.name })) : [];
  const groups = [trainingSources, ...evaluationSources];
  const unique = (rows: LogSource[]) => [...new Map(rows.map(source => [logSourceKey(source), source])).values()];
  const sources = unique(groups.flat());
  const initialPreviews = unique(groups.flatMap(rows => rows.slice(0, 1)));
  const initialKeys = new Set(initialPreviews.map(logSourceKey));
  const previews = sources.filter(source => {
    const key = logSourceKey(source);
    return initialKeys.has(key) || selectedPreviews.has(key);
  });
  const snapshots = useQueries({ queries: previews.map(source => ({
    queryKey: [...workspaceLogQueryKey(connection), "preview", logSourceKey(source)],
    ...freshRead,
    refetchInterval: refreshing && initialKeys.has(logSourceKey(source)) ? 15_000 : false as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => readLogPreview(async () => source.kind === "training"
      ? { kind: "training" as const, entries: await readTrainingLogs(source, signal) }
      : { kind: "evaluation" as const, entries: (await readEvaluationDiagnostics(source, signal)).events }, signal),
  })) });
  const entries = snapshots.flatMap((snapshot, index) => {
    const source = previews[index];
    if (snapshot.dataUpdatedAt < openedAt || snapshot.error || !snapshot.data || !source) return [];
    const { kind, entries } = snapshot.data;
    return kind === "training" ? entries.map(entry => trainingEntry(source, entry))
      : entries.map(event => evaluationEntry(source, event));
  });
  const status = [...catalogs, ...snapshots];
  const failed = status.find(query => query.error)?.error;
  const loadedPreviews = snapshots.filter(query => query.dataUpdatedAt >= openedAt && query.isSuccess).length;
  const note = `Search and filters cover previews loaded from ${loadedPreviews} of ${sources.length} runs. Open a run for its available history.`;
  const more = catalogs.filter(query => query.hasNextPage);
  return <>
    <section className="workspace-log-runs" aria-label="Log runs">
      {sources.length ? <table aria-label="Run sources">
        <thead><tr><th>Run</th><th>Source</th></tr></thead>
        <tbody>{sources.map(source => <tr key={logSourceKey(source)}>
          <td><button type="button" onClick={() => open(source)}>{source.label || source.id}</button></td>
          <td>{source.kind === "training" ? "Training" : "Evaluation"} / {source.api.location}</td>
        </tr>)}</tbody>
      </table> : catalogs.some(query => query.isFetching)
        ? <p className="workspace-log-note">Loading run sources…</p>
        : catalogs.some(query => query.error) ? null : <p className="workspace-log-note">No runs found in this scope.</p>}
    </section>
    {more.length || sources.length > previews.length ? <div className="workspace-log-controls">
      {more.length ? <button type="button" disabled={more.every(query => query.isFetching)} onClick={() => {
        for (const query of more) if (!query.isFetching) void query.fetchNextPage();
      }}>Load older runs</button> : null}
      {sources.length > previews.length ? <button type="button" onClick={() => setSelectedPreviews(new Set(sources.map(logSourceKey)))}>
        Load previews for all shown runs
      </button> : null}
    </div> : null}
    <WorkspaceLogEntries name={name} memory={memory} visible entries={entries}
      error={failed} loading={status.some(query => query.isFetching)} note={note} open={open}
      refreshing={refreshing} toggleRefresh={status.length ? () => setRefreshing(value => !value) : undefined}
      refresh={status.length ? () => {
        if (includeHosted) hostedApi.refreshCatalog("experiments");
        if (training) hostedApi.refreshCatalog("trainingExecutions");
        for (const query of status) void query.refetch();
      } : undefined} />
  </>;
}
