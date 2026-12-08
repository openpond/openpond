import { infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";
import type { LocalExperimentRecordPageSchema } from "@openpond/contracts";
import type { HostedExperimentCatalogRow } from "./experiment-collection-record";
import type { ClientConnection } from "../../../api/api-client";
import { createWorkspaceTransport, type WorkspaceTransport } from "./workspace-transport";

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
};

export function localExperimentCatalogQuery(api: WorkspaceTransport, { search, datasetHash, prefetch, enabled = true }: CatalogRead) {
  return infiniteQueryOptions({
    queryKey: ["unified-experiments", api.key, datasetHash, search],
    enabled,
    staleTime: 5_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: LocalPage) => page.nextCursor ?? undefined,
    refetchInterval: query => query.state.data?.pages.some(page =>
      page.items.some(item => ["queued", "running", "cancelling"].includes(item.status)),
    ) ? 2000 : false,
    queryFn: async (context) => {
      const [response, { LocalExperimentRecordPageSchema }] = await Promise.all([
        api.local("list", {
          limit: 30,
          ...(api.projectId ? { projectId: api.projectId } : {}),
          ...(datasetHash ? { datasetHash } : {}),
          ...(search ? { search } : {}),
          ...(context.pageParam ? { afterId: context.pageParam } : {}),
        }, prefetch ? undefined : context.signal),
        import("@openpond/contracts"),
      ]);
      return LocalExperimentRecordPageSchema.parse(response);
    },
  });
}

export function hostedExperimentCatalogQuery(api: WorkspaceTransport, { search, datasetHash, prefetch, enabled = true }: CatalogRead) {
  return infiniteQueryOptions({
    queryKey: ["unified-experiments", api.key, "catalog", datasetHash, search],
    enabled,
    staleTime: 5_000,
    initialPageParam: undefined as string | undefined,
    structuralSharing: false,
    getNextPageParam: (page: HostedPage) => page.nextCursor ?? undefined,
    refetchInterval: query => query.state.data?.pages.some(page =>
      page.items.some(item => ["queued", "running", "cancelling"].includes(item.summary.status)),
    ) ? 2000 : false,
    queryFn: (context) => readHostedEvaluationPage(api, {
      limit: hostedEvaluationFirstPageSize,
      ...(datasetHash ? { datasetHash } : {}),
      ...(search ? { search } : {}),
      ...(context.pageParam ? { afterId: context.pageParam } : {}),
    }, prefetch ? undefined : context.signal),
  });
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
