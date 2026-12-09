import { useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, ApiRequestError, type ClientConnection } from "../api/api-client";
import { catalogAccessDenied, catalogSettled } from "../components/labs/workspace/workspace-transport";
import { useCatalogVisible } from "../components/labs/workspace/catalog-visibility";
import { useErrorToast } from "../app/AppToastContext";
import { connectionQueryScope } from "../lib/query-scope";
import type { HostedModelProjectCatalog } from "./hosted-model-project-types";

export function modelCatalogWorkspaceKey(serverUrl: string | null, profileId: string, teamId: string | null,
  apiOrigin: string | null, handle: string | null) {
  return JSON.stringify([serverUrl, profileId, teamId, apiOrigin, handle]);
}

export function useHostedModelCatalog(connection: ClientConnection | null, profileId: string,
  scope: string | null, teamId: string | null, modelIds?: readonly string[]) {
  const queries = useQueryClient();
  const owner = connectionQueryScope(connection);
  const key = ["hosted-model-catalog", owner, profileId, scope, teamId, ...(modelIds ? [modelIds] : [])] as const;
  const force = useRef(false);
  const visible = useCatalogVisible();
  const enabled = visible && Boolean(connection && scope && teamId && (!modelIds || modelIds.length));
  const catalog = useQuery({
    queryKey: key,
    enabled,
    staleTime: 15_000,
    retry: (attempt, error) => attempt < 2 && error instanceof ApiRequestError &&
      [403, 409, 502, 503, 504].includes(error.status),
    retryDelay: attempt => attempt ? 1200 : 350,
    queryFn: async ({ signal }) => {
      const refresh = force.current;
      force.current = false;
      const latest = !refresh && catalogSettled(queries.getQueryData<HostedModelProjectCatalog>(key)?.snapshotId);
      const query = new URLSearchParams({ profileId, refresh: String(refresh), latest: String(latest) });
      for (const id of modelIds ?? []) query.append("modelId", id);
      const result = await apiFetch<HostedModelProjectCatalog>(connection!,
        "/v1/training/hosted-model-projects?" + query, { signal });
      // The server resolves the active account independently of the requesting window.
      if (result.teamId !== teamId) throw new ApiRequestError("Waiting for the selected workspace.", 409);
      return result;
    },
  });
  const { refetch } = catalog;
  useErrorToast(enabled ? catalog.error : null, { prefix: modelIds ? "Models with project runs" : "Hosted models" });
  const lastError = catalog.error ?? catalog.failureReason;
  const hostedCatalog = connection && scope && teamId && !catalogAccessDenied(lastError) &&
    !(lastError instanceof ApiRequestError && lastError.status === 409) ? catalog.data ?? null : null;
  return {
    hostedCatalog,
    loadingHosted: catalog.isFetching,
    failed: Boolean(catalog.error || hostedCatalog?.refreshFailed),
    retryHosted() {
      if (!enabled) return;
      force.current = true;
      return refetch();
    },
  };
}
