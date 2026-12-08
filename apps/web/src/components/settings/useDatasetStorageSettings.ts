import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ClientConnection } from "../../api";
import { isApiAccessDenied } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";

export function useDatasetStorageSettings({ connection, scope, profileId, enabled }: {
  connection: ClientConnection | null;
  scope: string;
  profileId: string;
  enabled: boolean;
}) {
  const client = useQueryClient();
  const prefix = ["desktop-dataset-storage", connectionQueryScope(connection)];
  const stateKey = [...prefix, "location", scope];
  const catalogKey = [...prefix, "catalog", scope, profileId];
  const location = useQuery({
    queryKey: stateKey, enabled, retry: false,
    queryFn: connection ? ({ signal }) => api.datasetStorageState(connection, signal) : skipToken,
  });
  const catalog = useQuery({
    queryKey: catalogKey, enabled, retry: false,
    queryFn: connection ? ({ signal }) => api.datasetCatalog(connection, profileId, signal) : skipToken,
  });
  const save = useMutation({
    mutationFn: ({ connection, datasetStorePath }: { connection: ClientConnection; datasetStorePath: string }) =>
      api.updateDatasetStorage(connection, datasetStorePath),
    onSuccess: async (state) => {
      await client.cancelQueries({ queryKey: prefix });
      await client.invalidateQueries({ queryKey: prefix, refetchType: "none" });
      client.setQueryData(stateKey, state);
      await client.refetchQueries({ queryKey: [...prefix, "catalog"], type: "active" });
    },
  });
  return {
    state: isApiAccessDenied(location.error) ? null : location.data ?? null,
    catalog: isApiAccessDenied(catalog.error) ? null : catalog.data ?? null,
    busy: save.isPending ? "save" as const : location.isFetching ? "load" as const : null,
    catalogLoading: catalog.isFetching,
    error: save.error ?? location.error ?? catalog.error,
    onRefresh: async () => {
      if (!connection) return;
      save.reset();
      await Promise.all([location.refetch(), catalog.refetch()]);
    },
    onSave: async (datasetStorePath: string | null) => {
      if (!connection || !datasetStorePath) return false;
      return save.mutateAsync({ connection, datasetStorePath }).then(() => true, () => false);
    },
  };
}
