import { TrainingExecutionPageSchema, type TrainingExecutionListQuery } from "openpond-sdk/training";
import { catalogAccessDenied, type WorkspaceTransport } from "./workspace-transport";
import { resultsHistoryKeyPart, useResultsHistoryQuery } from "./results-history-refresh";

export const hostedTrainingFirstPageSize = 15;

export async function readHostedTrainingPage(api: WorkspaceTransport, value: Omit<TrainingExecutionListQuery, "projectId">, signal: AbortSignal) {
  const page = await api.readCatalog("trainingExecutions", value, signal, TrainingExecutionPageSchema.parse);
  if (page.teamId !== api.teamId || page.projectId !== api.projectId) {
    throw new Error("Training history returned another scope.");
  }
  return page;
}

export function useTrainingHistory(api: WorkspaceTransport | null, { active, datasetHash, search, limit, results, projectTotals }: {
  projectTotals?: boolean;
  active: boolean;
  datasetHash?: string;
  search: string;
  limit: number;
  results: boolean;
}) {
  const readPage = (cursor: string | undefined, signal: AbortSignal) => {
    if (!api) throw new Error("No training workspace selected.");
    return readHostedTrainingPage(api, { limit, datasetHash, search: search || undefined, cursor }, signal);
  };
  const rowIsActive = ({ job }: Awaited<ReturnType<typeof readPage>>["items"][number]) =>
    !["succeeded", "failed", "cancelled", "budget_exhausted"].includes(job.state);
  return useResultsHistoryQuery({
    queryKey: ["unified-experiments", api?.key, "training", datasetHash, search, limit, ...(projectTotals ? ["project-cost"] : []), ...(results ? [resultsHistoryKeyPart] : [])],
    enabled: active && Boolean(api),
    staleTime: 5_000,
    retry: (attempt, error) => attempt < 2 && !catalogAccessDenied(error),
    structuralSharing: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page, _pages, _cursor, cursors) => page.nextCursor && !cursors.includes(page.nextCursor) ? page.nextCursor : undefined,
    refetchInterval: results ? false : query =>
      active && !query.state.error && query.state.data?.pages.some(page => page.items.some(rowIsActive))
        ? 5_000
        : false,
    queryFn: ({ signal, pageParam }) => readPage(pageParam, signal),
  }, { readPage, rowId: row => row.job.id, rowIsActive }, {
    bounded: results, active: active && Boolean(api), interval: 5_000,
    // Keep live jobs at five seconds. Catalog events and explicit refreshes
    // still invalidate idle projects immediately.
    intervalWhenIdle: api?.projectId ? 30_000 : false,
  });
}
