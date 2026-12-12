import { hashKey, replaceEqualDeep, useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient, type QueryKey, type UseInfiniteQueryOptions } from "@tanstack/react-query";
import { useEffect } from "react";
import { catalogAccessDenied, catalogStatus } from "./workspace-transport";

export const resultsHistoryKeyPart = "results-history";
export const resultsLiveHistoryFamily = "results-live-history";

type Cursor = string | undefined;
type CursorPage = { items: readonly unknown[]; nextCursor: string | null };
type HistoryData<Page> = InfiniteData<Page, Cursor>;
type PageReader<Page extends CursorPage> = {
  readPage(cursor: Cursor, signal: AbortSignal): Promise<Page>;
  rowId(row: Page["items"][number]): string;
  rowIsActive(row: Page["items"][number]): boolean;
};
type RefreshFailure = { error: Error; head: CursorPage; dataUpdatedAt: number; dataUpdateCount: number };

export async function refreshResultsHistory<Page extends CursorPage>(
  queries: QueryClient,
  historyKey: QueryKey,
  { readPage, rowId, rowIsActive }: PageReader<Page>,
  signal: AbortSignal,
): Promise<RefreshFailure | null> {
  const original = queries.getQueryState<HistoryData<Page>>(historyKey);
  if (!original?.data || original.fetchStatus !== "idle" || original.isInvalidated || original.error) return null;
  const { pages, pageParams } = original.data;
  const head = pages[0];
  if (!head) return null;
  const current = () => {
    signal.throwIfAborted();
    // Pagination, invalidation and another authoritative read all replace the query state.
    return queries.getQueryState(historyKey) === original;
  };
  const refreshed = pages.slice();
  let reconcile = false;
  try {
    for (const [index, page] of pages.entries()) {
      if (index !== 0 && !page.items.some(rowIsActive)) continue;
      if (!current()) return null;
      const next = await readPage(pageParams[index], signal);
      if (!current()) return null;
      if (page.nextCursor !== next.nextCursor || page.items.length !== next.items.length ||
          page.items.some((row, offset) => rowId(row) !== rowId(next.items[offset]))) {
        reconcile = true;
        break;
      }
      // Snapshot status lives outside the response object. Reuse a page only
      // when both its data and its refresh/authority metadata are identical.
      const status = catalogStatus(page);
      if (replaceEqualDeep(status, catalogStatus(next)) !== status || replaceEqualDeep(page, next) !== page) {
        refreshed[index] = next;
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    const latest = queries.getQueryState<HistoryData<Page>>(historyKey);
    // Appending a page preserves the authorized head. Denial still applies to it.
    if (catalogAccessDenied(error) ? latest?.data?.pages[0] !== head : latest !== original) return null;
    return {
      error: error instanceof Error ? error : new Error(String(error)),
      head,
      dataUpdatedAt: original.dataUpdatedAt,
      dataUpdateCount: original.dataUpdateCount,
    };
  }
  if (reconcile) {
    // Existing continuation cursors can point at the wrong rows after membership changes.
    await queries.refetchQueries({ queryKey: historyKey, exact: true, type: "active" }, { cancelRefetch: false });
  } else if (refreshed.some((page, index) => page !== pages[index])) {
    queries.setQueryData<HistoryData<Page>>(historyKey, { pages: refreshed, pageParams });
  }
  return null;
}

export function useResultsHistoryQuery<Page extends CursorPage, Key extends QueryKey>(
  options: UseInfiniteQueryOptions<Page, Error, InfiniteData<Page>, Key, Cursor>,
  reader: PageReader<Page>,
  { bounded, active, interval, intervalWhenIdle = false }: {
    bounded: boolean; active: boolean; interval: number; intervalWhenIdle?: number | false;
  },
) {
  const queries = useQueryClient();
  // A full authorized read establishes a new head even when its rows have not changed.
  const history = useInfiniteQuery({
    ...options, subscribed: active,
    ...(bounded ? { structuralSharing: false } : {}),
  });
  const state = queries.getQueryState(options.queryKey);
  const currentFailure = (failure: RefreshFailure | null | undefined) => {
    if (!failure) return null;
    if (catalogAccessDenied(failure.error)) return history.data?.pages[0] === failure.head ? failure.error : null;
    return failure.dataUpdatedAt === state?.dataUpdatedAt && failure.dataUpdateCount === state.dataUpdateCount
      ? failure.error : null;
  };
  const liveKey = bounded ? [resultsLiveHistoryFamily, ...options.queryKey.slice(1)] : [resultsLiveHistoryFamily];
  const liveQueryHash = hashKey(liveKey);
  const historyQueryHash = hashKey(options.queryKey);
  const live = useQuery<RefreshFailure | null>({
    queryKey: liveKey,
    subscribed: bounded && active,
    enabled: query => Boolean(bounded && active && history.data && !history.error &&
      !catalogAccessDenied(currentFailure(query.state.data))),
    initialData: null,
    staleTime: Infinity,
    structuralSharing: false,
    retry: false,
    refetchInterval: bounded && active && history.data
      ? (history.data.pages.some(page => page.items.some(reader.rowIsActive)) ? interval : intervalWhenIdle)
      : false,
    queryFn: ({ signal }) => refreshResultsHistory(queries, options.queryKey, reader, signal),
  });
  useEffect(() => {
    if (!bounded || active) return;
    let obsolete = false;
    // Let all observers in this render register their visibility before cancelling shared work.
    queueMicrotask(() => {
      if (obsolete) return;
      void queries.cancelQueries({ predicate: query =>
        (query.queryHash === historyQueryHash || query.queryHash === liveQueryHash) && !query.isActive() });
    });
    return () => { obsolete = true; };
  }, [active, bounded, historyQueryHash, liveQueryHash, queries]);
  const liveError = currentFailure(live.data);
  const error = catalogAccessDenied(liveError) ? liveError : history.error ?? liveError;
  const failureReason = history.failureReason ?? liveError;
  return {
    data: history.data,
    isLoading: history.isLoading,
    isFetching: history.isFetching,
    isFetchingNextPage: history.isFetchingNextPage,
    isFetchNextPageError: history.isFetchNextPageError,
    hasNextPage: (!bounded || !catalogAccessDenied(error ?? failureReason)) && history.hasNextPage,
    fetchNextPage: history.fetchNextPage,
    refetch: history.refetch,
    error,
    failureReason,
  };
}
