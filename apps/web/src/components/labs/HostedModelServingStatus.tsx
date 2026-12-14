import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import type { WorkspaceApi } from "./workspace/workspace-api";
import { useCatalogVisible } from "./workspace/catalog-visibility";

type Scope = { teamId: string; apiOrigin: string };
type Status = Scope & { connection: ClientConnection; actorId: string; accountHandle: string | null };
const HostedModelServingStatusContext = createContext<Status | null>(null);

export function HostedModelServingStatusProvider({ connection, scope, actorId, accountHandle, children }: {
  connection: ClientConnection | null;
  scope: Scope | null;
  actorId: string | null;
  accountHandle: string | null;
  children: ReactNode;
}) {
  const teamId = scope?.teamId;
  const apiOrigin = scope?.apiOrigin;
  const value = useMemo(() => connection && teamId && apiOrigin && actorId
    ? { connection, teamId, apiOrigin, actorId, accountHandle } : null,
  [connection, teamId, apiOrigin, actorId, accountHandle]);
  return <HostedModelServingStatusContext.Provider value={value}>{children}</HostedModelServingStatusContext.Provider>;
}

export function useHostedModelServingStatus(api: WorkspaceApi | null, enabled: boolean) {
  const authority = useContext(HostedModelServingStatusContext);
  const visible = useCatalogVisible();
  const scope = api && authority?.connection === api.connection && authority.teamId === api.teamId && authority.actorId === api.actorId
    ? authority : null;
  const { connection, apiOrigin, teamId, actorId, accountHandle } = scope ?? {};
  return useQuery({
    queryKey: ["saved-model-serving", "status", connectionQueryScope(connection ?? null), apiOrigin, teamId, actorId, accountHandle],
    enabled: visible && enabled && Boolean(scope),
    queryFn: async ({ signal }) => {
      const query = new URLSearchParams({ teamId: teamId!, actorId: actorId!, apiOrigin: apiOrigin! });
      const [{ HostedModelServingStatusSchema }, data] = await Promise.all([
        import("openpond-sdk/model-projects"),
        apiFetch(connection!, `/v1/training/model-serving-status?${query}`, { signal }),
      ]);
      const value = HostedModelServingStatusSchema.parse(data);
      if (value.teamId !== teamId) throw new Error("Serving status belongs to a different workspace.");
      return new Set(value.managingModelProjectIds);
    },
    staleTime: 30_000,
    refetchInterval: visible && enabled && scope ? 30_000 : false,
    retry: false,
  });
}

export function useHostedModelManaging(api: WorkspaceApi | null, modelId: string) {
  const status = useHostedModelServingStatus(api, Boolean(modelId));
  return Boolean(!status.error && status.data?.has(modelId));
}
