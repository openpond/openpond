import { infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";
import { LocalExperimentRecordPageSchema } from "@openpond/contracts";
import type { OpenPondExperimentsClient } from "openpond-sdk/experiments";
import type { ClientConnection } from "../../../api/api-client";
import { localRequest } from "./local-workspace-api";
import { createWorkspaceApi, type WorkspaceApi } from "./workspace-api";

type HostedPage = Awaited<ReturnType<OpenPondExperimentsClient["list"]>>;
type LocalPage = ReturnType<typeof LocalExperimentRecordPageSchema.parse>;

export function localExperimentCatalogQuery(api: WorkspaceApi, search: string, datasetHash?: string) {
  return infiniteQueryOptions({
    queryKey: ["unified-experiments", api.key, datasetHash, search],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: LocalPage) => page.nextCursor ?? undefined,
    refetchInterval: query => query.state.data?.pages.some(page =>
      page.items.some(item => ["queued", "running", "cancelling"].includes(item.status)),
    ) ? 2000 : false,
    queryFn: ({ signal, pageParam }) => localRequest(api, LocalExperimentRecordPageSchema, "list", {
      limit: 30,
      ...(api.projectId ? { projectId: api.projectId } : {}),
      ...(datasetHash ? { datasetHash } : {}),
      ...(search ? { search } : {}),
      ...(pageParam ? { afterId: pageParam } : {}),
    }, signal),
  });
}

export function hostedExperimentCatalogQuery(api: WorkspaceApi, search: string, datasetHash?: string) {
  return infiniteQueryOptions({
    queryKey: ["unified-experiments", api.key, datasetHash, search],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: HostedPage) => page.nextCursor ?? undefined,
    refetchInterval: query => query.state.data?.pages.some(page =>
      page.items.some(item => ["queued", "running", "cancelling"].includes(item.summary.status)),
    ) ? 2000 : false,
    queryFn: ({ signal, pageParam }) => api.request<HostedPage>("experiments", {
      limit: 30,
      ...(datasetHash ? { datasetHash } : {}),
      ...(search ? { search } : {}),
      ...(pageParam ? { afterId: pageParam } : {}),
    }, signal),
  });
}

export function prefetchBenchmarkCatalog(
  queries: QueryClient,
  connection: ClientConnection,
  scope: { teamId: string; actorId: string; accountKey: string },
  search: string,
) {
  const local = createWorkspaceApi(connection, { ...scope, projectId: null, executionLocation: "local" });
  const hosted = createWorkspaceApi(connection, { ...scope, projectId: null, executionLocation: "hosted" });
  return Promise.all([
    queries.prefetchInfiniteQuery(localExperimentCatalogQuery(local, search)),
    queries.prefetchInfiniteQuery(hostedExperimentCatalogQuery(hosted, search)),
  ]);
}
