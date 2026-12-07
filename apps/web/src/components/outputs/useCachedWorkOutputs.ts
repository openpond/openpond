import { skipToken, useQuery } from "@tanstack/react-query";
import { api, type ClientConnection } from "../../api";
import { isApiAccessDenied } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { sortOutputFilesNewestFirst } from "./output-file-model";

export function useCachedWorkOutputs(connection: ClientConnection | null, scope: string, active: boolean) {
  const query = useQuery({
    queryKey: ["desktop-work-outputs", connectionQueryScope(connection), scope],
    queryFn: connection
      ? async () => sortOutputFilesNewestFirst((await api.workOutputs(connection)).outputs)
      : skipToken,
    enabled: active,
    retry: false,
    staleTime: 15_000,
  });
  return {
    outputs: isApiAccessDenied(query.error) ? [] : query.data ?? [],
    loading: query.isLoading,
    error: active ? query.error?.message ?? null : null,
  };
}
