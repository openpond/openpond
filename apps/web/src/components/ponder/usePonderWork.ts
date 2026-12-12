import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PonderDesktopHandoffPresentationSchema } from "@openpond/contracts";
import { apiFetch, ApiRequestError, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import type { PonderLinkedLocalWork } from "./ponder-local-work";
import type { PonderLinkedWork } from "./PonderResultAttention";

function palDisabled(error: unknown) {
  return error instanceof ApiRequestError && (error.code ?? error.message) === "ponder_pal_disabled";
}

/** The panel and sidebar share one scoped poll and never retain another connection's projection. */
export function usePonderWork(
  connection: ClientConnection | null,
  enabled: boolean,
  accountScopeKey: string,
  surface: "ponder" | "sidebar" = "ponder",
) {
  const [sidebarReady, setSidebarReady] = useState(false);
  useEffect(() => {
    if (!connection || !enabled || sidebarReady || surface !== "sidebar") return;
    const ready = window.setTimeout(() => setSidebarReady(true), 2_500);
    return () => window.clearTimeout(ready);
  }, [connection, enabled, sidebarReady, surface]);
  return useQuery({
    queryKey: ["ponder-work", connectionQueryScope(connection), accountScopeKey],
    enabled: Boolean(connection && enabled && (surface !== "sidebar" || sidebarReady)),
    staleTime: surface === "sidebar" ? 15_000 : 2_000,
    queryFn: async ({ signal }) => {
      const options = { signal, priority: surface === "sidebar" ? "low" : "auto" } as const;
      const work = await apiFetch<{
        items: PonderLinkedWork[];
        localItems: PonderLinkedLocalWork[];
        localHandoffs: unknown;
      }>(connection!, "/v1/ponder/work", options);
      const localHandoffs = PonderDesktopHandoffPresentationSchema.array().parse(work.localHandoffs);
      // Only local workflow groups use the desktop owner. Keep the exact
      // owner check for those groups without reserving a second connection
      // during every sidebar refresh.
      const desktop = localHandoffs.some(item => item.workflow)
        ? await apiFetch<{
            ownerScope: {
              installationId: string;
              profileId: string;
              ownerUserId: string;
              teamId: string;
            } | null;
          }>(connection!, "/v1/ponder/desktop", options)
        : null;
      return { ...work, localHandoffs, ownerScope: desktop?.ownerScope ?? null };
    },
    retry: (attempt, error) => !palDisabled(error) && attempt < 1,
    refetchInterval: query => palDisabled(query.state.error) ? 5 * 60_000
      : surface === "sidebar" ? 30_000 : 3_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !palDisabled(query.state.error),
    refetchOnReconnect: true,
  });
}
