import { infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";
import type { LocalExperimentRecordPageSchema } from "@openpond/contracts";
import type { HostedExperimentCatalogRow } from "./experiment-collection-record";
import type { ClientConnection } from "../../../api/api-client";
import { createWorkspaceTransport, type WorkspaceTransport } from "./workspace-transport";
import { resultsHistoryKeyPart, useResultsHistoryQuery } from "./results-history-refresh";

type HostedPage = { items: HostedExperimentCatalogRow[]; nextCursor: string | null };
type LocalPage = ReturnType<typeof LocalExperimentRecordPageSchema.parse>;

export const hostedEvaluationFirstPageSize = 30;

export function readHostedEvaluationPage(api: WorkspaceTransport, value: {
  limit: number;
  datasetHash?: string;
  search?: string;
  afterId?: string;
}, signal?: AbortSignal) {
  return api.readCatalog<HostedPage>("experiments", value, signal);
}

type CatalogRead = {
  search: string;
  datasetHash?: string;
  prefetch?: boolean;
  enabled?: boolean;
  results?: boolean;
  device?: boolean;
  localDatasetIds?: string[];
};

const evaluationIsActive = (status: string) => ["queued", "running", "cancelling"].includes(status);

export async function readLocalEvaluationPage(api: WorkspaceTransport, { search, datasetHash, device, localDatasetIds }: CatalogRead, afterId?: string, signal?: AbortSignal) {
  const [response, { LocalExperimentRecordPageSchema }] = await Promise.all([
    api.local(device ? "deviceList" : "list", {
      limit: 30,
      newestFirst: true,
      ...(localDatasetIds ? { localDatasetIds } : {}),
      includeUsage: true,
      ...(!device && api.projectId ? { projectId: api.projectId } : {}),
      ...(datasetHash ? { datasetHash } : {}),
      ...(search ? { search } : {}),
      ...(afterId ? { afterId } : {}),
    }, signal),
    import("@openpond/contracts"),
  ]);
  return LocalExperimentRecordPageSchema.parse(response);
}

function readHostedCatalogPage(api: WorkspaceTransport, { search, datasetHash }: CatalogRead, afterId?: string, signal?: AbortSignal) {
  return readHostedEvaluationPage(api, {
    limit: hostedEvaluationFirstPageSize,
    ...(datasetHash ? { datasetHash } : {}),
    ...(search ? { search } : {}),
    ...(afterId ? { afterId } : {}),
  }, signal);
}

export function localExperimentCatalogQuery(api: WorkspaceTransport, read: CatalogRead) {
  const { search, datasetHash, prefetch, enabled = true, results } = read;
  return infiniteQueryOptions({
    queryKey: ["unified-experiments", api.key, datasetHash, search, ...(read.device ? ["device", read.localDatasetIds] : []), ...(results ? [resultsHistoryKeyPart] : [])],
    enabled,
    staleTime: 5_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: LocalPage) => page.nextCursor ?? undefined,
    refetchInterval: results ? false : query => query.state.data?.pages.some(page =>
      page.items.some(item => evaluationIsActive(item.status)),
    ) ? 2000 : false,
    queryFn: context => readLocalEvaluationPage(api, read, context.pageParam, prefetch ? undefined : context.signal),
  });
}

export function hostedExperimentCatalogQuery(api: WorkspaceTransport, read: CatalogRead) {
  const { search, datasetHash, prefetch, enabled = true, results } = read;
  return infiniteQueryOptions({
    queryKey: ["unified-experiments", api.key, "catalog", datasetHash, search, ...(results ? [resultsHistoryKeyPart] : [])],
    enabled,
    staleTime: 5_000,
    initialPageParam: undefined as string | undefined,
    structuralSharing: false,
    getNextPageParam: (page: HostedPage) => page.nextCursor ?? undefined,
    refetchInterval: results ? false : query => query.state.data?.pages.some(page =>
      page.items.some(item => evaluationIsActive(item.summary.status)),
    ) ? 2000 : false,
    queryFn: context => readHostedCatalogPage(api, read, context.pageParam, prefetch ? undefined : context.signal),
  });
}

export function useEvaluationCatalogs(local: WorkspaceTransport, hosted: WorkspaceTransport, read: CatalogRead) {
  const refresh = { bounded: Boolean(read.results), active: read.enabled ?? true, interval: 2_000 };
  return {
    local: useResultsHistoryQuery(localExperimentCatalogQuery(local, read), {
      readPage: (cursor, signal) => readLocalEvaluationPage(local, read, cursor, signal),
      rowId: row => row.id,
      rowIsActive: row => evaluationIsActive(row.status),
    }, refresh),
    hosted: useResultsHistoryQuery(hostedExperimentCatalogQuery(hosted, read), {
      readPage: (cursor, signal) => readHostedCatalogPage(hosted, read, cursor, signal),
      rowId: row => row.summary.id,
      rowIsActive: row => evaluationIsActive(row.summary.status),
    }, refresh),
  };
}

export function prefetchBenchmarkCatalog(
  queries: QueryClient,
  connection: ClientConnection,
  scope: { teamId: string; actorId: string; accountKey: string },
  search: string,
) {
  const local = createWorkspaceTransport(connection, { ...scope, projectId: null, executionLocation: "local" });
  const hosted = createWorkspaceTransport(connection, { ...scope, projectId: null, executionLocation: "hosted" });
  // Finish the scoped prefetch even if a table observer attaches and detaches
  // during mount. Reads started by the table still use its cancellation signal.
  return Promise.all([
    queries.prefetchInfiniteQuery(localExperimentCatalogQuery(local, { search, prefetch: true })),
    queries.prefetchInfiniteQuery(hostedExperimentCatalogQuery(hosted, { search, prefetch: true })),
  ]);
}
