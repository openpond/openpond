import { useProjectLearningScope } from "../../../../hooks/useProjectLearningScope";
import { useMemo, useState } from "react";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { verifyExperimentRunDetails } from "openpond-sdk/experiments";
import { LocalExperimentRecordPageSchema, LocalExperimentRecordSchema } from "@openpond/contracts";
import type { TrainingExecutionPage } from "openpond-sdk/training";
import { createWorkspaceApi, type WorkspaceApi } from "../workspace-api";
import type { ClientConnection } from "../../../../api/api-client";
import { evaluationEntry, trainingEntry, WorkspaceLogEntries, type LogEntry, type LogPreferencesStore } from "./WorkspaceLogEntries";
import { localEvaluationLogModel, logSourceKey, logSourceLabel, readEvaluationDiagnostics, readTrainingLogs, workspaceLogPollInterval, workspaceLogQueryKey, workspaceLogReadPolicy, type AgentLogSource, type EvaluationLogSource, type LogSource } from "./workspace-log-sources";
import { isProjectEvaluation, isProjectExecution } from "../project-experiment-scope";
import type { HostedExperimentCatalogRow } from "../experiment-collection-record";
import { hostedEvaluationFirstPageSize, readHostedEvaluationPage } from "../experiment-catalog-queries";
import { hostedTrainingFirstPageSize, readHostedTrainingPage } from "../training-history-catalog";
import { readLogPreview } from "../result-reads";
import { catalogStatus } from "../workspace-transport";
import { readAgentLogPage } from "./agent-log-sources";
import type { Session } from "@openpond/contracts";

export type WorkspaceLogScope = {
  connection: ClientConnection;
  accountKey: string;
  actorId: string;
  teamId: string;
  projectId: string | null;
  modelIds?: { local: string | null; hosted: string | null };
  benchmark?: { id: string; location: "local" | "hosted" };
  agentSessions?: readonly Session[];
  label: string;
};

const batchSize = 4;
type CatalogRun = Omit<EvaluationLogSource, "api">;
type CatalogPage = { items: CatalogRun[]; nextCursor: string | null; snapshotId?: string };

export function WorkspaceLogCatalog({ scope, tab, memory, name, open, agentSources }: {
  scope: WorkspaceLogScope;
  tab: "all" | "evaluation" | "training" | "agent";
  memory: LogPreferencesStore;
  name: string;
  open: (source: LogSource) => void;
  agentSources: AgentLogSource[];
}) {
  const project = useProjectLearningScope();
  const [refreshing, setRefreshing] = useState(memory.get(name)?.refreshing ?? false);
  const [selectedPreviews, setSelectedPreviews] = useState<ReadonlySet<string>>(() => new Set());
  const { connection, accountKey, actorId, teamId, projectId, modelIds, benchmark } = scope;
  const hostedApi = useMemo(() => createWorkspaceApi(connection, { accountKey, actorId, teamId, projectId }), [connection, accountKey, actorId, teamId, projectId]);
  const localApi = useMemo(() => createWorkspaceApi(connection, { accountKey, actorId, teamId, projectId, executionLocation: "local" }), [connection, accountKey, actorId, teamId, projectId]);
  const linkedProjectId = project.deviceTraining?.projectId ?? null;
  const linkedApi = useMemo(() => createWorkspaceApi(connection, { accountKey, actorId, teamId, projectId: linkedProjectId }),
    [connection, accountKey, actorId, teamId, linkedProjectId]);
  const queryKey = [...workspaceLogQueryKey(connection), "catalog", hostedApi.key, project.projectKey,
    modelIds?.local ?? null, modelIds?.hosted ?? null, benchmark?.id ?? null, benchmark?.location ?? null];
  const refetchInterval = refreshing ? workspaceLogPollInterval : false;
  const evaluations = tab === "all" || tab === "evaluation";
  const training = (tab === "all" || tab === "training") && !benchmark && (!modelIds || !!modelIds.hosted);
  const directTraining = training && (!project.projectKey || Boolean(projectId));
  const linkedTraining = training && Boolean(linkedProjectId && linkedProjectId !== projectId && project.deviceTraining?.jobs.length);
  const agents = tab === "all" || tab === "agent" ? agentSources : [];
  const includeLocal = evaluations && (!modelIds || !!modelIds.local) && (!benchmark || benchmark.location === "local");
  const includeHosted = evaluations && (!modelIds || !!modelIds.hosted) && (!benchmark || benchmark.location === "hosted");
  const local = useInfiniteQuery({
    queryKey: [...queryKey, "local"],
    enabled: includeLocal,
    ...workspaceLogReadPolicy,
    refetchInterval,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CatalogPage, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: async ({ signal, pageParam }): Promise<CatalogPage> => {
      const page = benchmark
        ? { items: [LocalExperimentRecordSchema.parse(await localApi.local("read", { id: benchmark.id }, signal))], nextCursor: null }
        : LocalExperimentRecordPageSchema.parse(await localApi.local("list", {
          limit: batchSize, ...(projectId ? { projectId } : {}), ...(pageParam ? { afterId: pageParam } : {}),
        }, signal));
      return { nextCursor: page.nextCursor, items: page.items.flatMap(run => {
        const request = run.configuration.request;
        if (run.teamId !== teamId || projectId && request.project?.id !== projectId || benchmark && run.id !== benchmark.id) return [];
        const { projectId: modelProjectId } = localEvaluationLogModel(run);
        if (modelIds && modelProjectId !== modelIds.local) return [];
        return [{ id: run.id, executionProjectId: request.project?.id ?? null, manifestHash: run.executionHash,
          label: request.name ?? run.id, modelProjectId }];
      }) };
    },
  });
  const selectedBenchmark = useQuery({
    queryKey: [...queryKey, "benchmark"],
    enabled: includeHosted && Boolean(benchmark),
    ...workspaceLogReadPolicy,
    queryFn: async ({ signal }): Promise<CatalogRun | null> => {
      const run = await verifyExperimentRunDetails(await hostedApi.request("experiment", { id: benchmark!.id }, signal));
      if (run.summary.id !== benchmark!.id || run.summary.teamId !== teamId ||
          (projectId && run.request.project?.id !== projectId) ||
          (modelIds && run.summary.modelProjectId !== modelIds.hosted)) return null;
      return hostedLogSource(run);
    },
  });
  const hosted = useInfiniteQuery({
    queryKey: [...queryKey, "evaluation"],
    enabled: includeHosted,
    ...workspaceLogReadPolicy,
    refetchInterval,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CatalogPage, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: async ({ signal, pageParam }): Promise<CatalogPage> => {
      // Share the authorized first-page snapshot with Results. Logs owns its older cursors.
      const page = await readHostedEvaluationPage(hostedApi, {
        limit: pageParam ? batchSize : hostedEvaluationFirstPageSize, ...(pageParam ? { afterId: pageParam } : {}),
      }, signal);
      return { nextCursor: page.nextCursor, snapshotId: catalogStatus(page)?.snapshotId, items: page.items.filter(run => run.summary.teamId === teamId &&
        (!projectId || run.request.project?.id === projectId) &&
        (!modelIds || run.summary.modelProjectId === modelIds.hosted) &&
        (!benchmark || run.summary.id === benchmark.id || run.configuration.sourceExperimentId === benchmark.id))
        .map(hostedLogSource) };
    },
  });
  const trained = useLogTrainingCatalog(hostedApi, queryKey, directTraining, refetchInterval);
  const linked = useLogTrainingCatalog(linkedApi, queryKey, linkedTraining, refetchInterval);
  const catalogs = [...(includeLocal ? [local] : []), ...(includeHosted ? [hosted] : []),
    ...(directTraining ? [trained] : []), ...(linkedTraining ? [linked] : [])];
  const evaluationSources = [{ catalog: local, api: localApi, include: includeLocal },
    { catalog: hosted, api: hostedApi, include: includeHosted }].map(({ catalog, api, include }) =>
    include && !catalog.error ? catalog.data?.pages.flatMap(page => page.items
      .filter(item => isProjectEvaluation(project, api.location, item))
      .map(item => ({ ...item, api }))) ?? [] : []);
  const focusedBenchmark = includeHosted && benchmark && !selectedBenchmark.error && selectedBenchmark.data &&
    isProjectEvaluation(project, "hosted", selectedBenchmark.data) ? [{ ...selectedBenchmark.data, api: hostedApi }] : [];
  const trainingSources: LogSource[] = [
    { api: hostedApi, catalog: trained, include: directTraining },
    { api: linkedApi, catalog: linked, include: linkedTraining },
  ].flatMap(({ api, catalog, include }) => include && !catalog.error ? (catalog.data?.pages.flatMap(page => page.items) ?? [])
    .filter(run => run.job.teamId === teamId &&
      (isProjectExecution(project, api.projectId) ||
        Boolean(api.projectId && project.deviceTrainingRunProject(run.job.id, run.job.modelProjectId) === api.projectId)) &&
      (!modelIds || run.job.modelProjectId === modelIds.hosted))
    .map(run => ({ kind: "training" as const, api, id: run.job.id, modelProjectId: run.job.modelProjectId,
      executionProjectId: api.projectId, manifestHash: run.job.submissionHash, label: run.name })) : []);
  const groups = [trainingSources, ...evaluationSources, focusedBenchmark, agents];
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
    ...workspaceLogReadPolicy,
    refetchInterval: refreshing && initialKeys.has(logSourceKey(source)) ? workspaceLogPollInterval : false as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => readLogPreview(async () => {
      if (source.kind === "agent") return { kind: source.kind, entries: (await readAgentLogPage(source, Number.MAX_SAFE_INTEGER, signal)).events };
      if (source.kind === "training") return { kind: source.kind, entries: await readTrainingLogs(source, signal) };
      return { kind: "evaluation" as const, entries: (await readEvaluationDiagnostics(source, signal)).events };
    }, signal),
  })) });
  const entries = snapshots.flatMap<LogEntry>((snapshot, index) => {
    const source = previews[index];
    if (snapshot.error || !snapshot.data || !source) return [];
    const { kind, entries } = snapshot.data;
    return kind === "agent" ? entries.map(entry => ({ ...entry, source })) : kind === "training" ? entries.map(entry => trainingEntry(source, entry))
      : entries.map(event => evaluationEntry(source, event));
  });
  const status = [...catalogs, ...(benchmark && includeHosted ? [selectedBenchmark] : []), ...snapshots];
  const failed = status.find(query => query.error)?.error;
  const loadedPreviews = snapshots.filter(query => query.isSuccess).length;
  const note = `Search and filters cover previews loaded from ${loadedPreviews} of ${sources.length} sources. Open a source for its available history.`;
  const more = catalogs.filter(query => query.hasNextPage);
  return <>
    <section className="workspace-log-runs" aria-label="Log runs">
      {sources.length ? <table aria-label="Run sources">
        <thead><tr><th>Run</th><th>Source</th></tr></thead>
        <tbody>{sources.map(source => <tr key={logSourceKey(source)}>
          <td><button type="button" onClick={() => open(source)}>{source.label || source.id}</button></td>
          <td>{logSourceLabel(source)} / {source.api.location}</td>
        </tr>)}</tbody>
      </table> : status.some(query => query.isFetching)
        ? <p className="workspace-log-note">Loading run sources…</p>
        : failed ? null : <p className="workspace-log-note">{more.length ? "No matching sources on the loaded pages." : "No sources found in this scope."}</p>}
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
        if (directTraining) hostedApi.refreshCatalog("trainingExecutions");
        if (linkedTraining) linkedApi.refreshCatalog("trainingExecutions");
        for (const query of status) void query.refetch();
      } : undefined} />
  </>;
}

function useLogTrainingCatalog(api: WorkspaceApi, key: readonly unknown[], enabled: boolean, interval: false | typeof workspaceLogPollInterval) {
  return useInfiniteQuery({
    queryKey: [...key, "training", api.key],
    enabled,
    ...workspaceLogReadPolicy,
    refetchInterval: interval,
    structuralSharing: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: TrainingExecutionPage, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: ({ signal, pageParam }) => readHostedTrainingPage(api, {
      limit: pageParam ? batchSize : hostedTrainingFirstPageSize, ...(pageParam ? { cursor: pageParam } : {}),
    }, signal),
  });
}

function hostedLogSource(run: Pick<HostedExperimentCatalogRow, "summary" | "request" | "configuration">): CatalogRun {
  return {
    id: run.summary.id,
    executionProjectId: run.request.project?.id ?? null,
    manifestHash: run.summary.manifestHash,
    label: run.request.name ?? run.summary.id,
    modelProjectId: run.summary.modelProjectId,
    sourceBenchmarkId: run.configuration.sourceExperimentId,
  };
}
