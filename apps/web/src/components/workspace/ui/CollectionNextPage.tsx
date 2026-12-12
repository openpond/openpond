import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type PageQuery = {
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
};

// A record can move across a cursor while a sorted catalog is being refreshed.
export function collectionRows<Page, Row>(
  pages: readonly Page[] | undefined,
  rows: (page: Page) => readonly Row[],
  id: (row: Row) => string,
) {
  const unique = new Map<string, Row>();
  for (const page of pages ?? []) {
    for (const row of rows(page)) unique.set(id(row), row);
  }
  return Array.from(unique.values());
}

/** Observe the end inside the table's scroll container. Stop automatic paging after a failed read. */
export function CollectionNextPage({ query, label, manual = false }: { query: PageQuery; label: string; manual?: boolean }) {
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  if (!hasNextPage || (isFetchNextPageError && !manual)) return null;
  return <PageBoundary load={isFetching || isFetchNextPageError || manual ? undefined : fetchNextPage}>
    {manual && !isFetching
      ? <button type="button" className="training-text-button" disabled={isFetching}
          onClick={() => void fetchNextPage()}>Load more {label}</button>
      : <span role="status">{isFetching ? `Loading more ${label}…` : null}</span>}
  </PageBoundary>;
}

function PageBoundary({ load, children }: { load?: () => void; children?: React.ReactNode }) {
  const marker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = marker.current;
    if (!node || !load) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [load]);
  return <div ref={marker} className="collection-next-page">{children}</div>;
}

/** Already-local rows still mount expensive per-row controls. Reveal them in batches. */
export function useCollectionWindow<T>(rows: T[], minimum = 0) {
  const [expanded, setExpanded] = useState(25);
  const limit = Math.max(expanded, minimum);
  const more = useCallback(() => setExpanded(limit + 25), [limit]);
  return {
    visible: useMemo(() => rows.slice(0, limit), [rows, limit]),
    nextPage: useMemo(() => rows.length > limit ? <PageBoundary load={more} /> : null, [rows.length, limit, more]),
  };
}
