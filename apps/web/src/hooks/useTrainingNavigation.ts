import { queryOptions, useQuery } from "@tanstack/react-query";
import type { TrainingNavigationResponse } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

export function trainingNavigationQuery(connection: ClientConnection | null, profileId: string) {
  const connectionScope = connectionQueryScope(connection);
  return queryOptions({
    queryKey: ["training-navigation", connectionScope, profileId],
    queryFn: ({ signal }) =>
      apiFetch<TrainingNavigationResponse>(
        connection!,
        `/v1/training/navigation?profileId=${encodeURIComponent(profileId)}`,
        { signal },
      ),
    enabled: Boolean(connection),
    staleTime: 30_000,
    gcTime: 300_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useTrainingNavigation(connection: ClientConnection | null, profileId: string) {
  return useQuery(trainingNavigationQuery(connection, profileId));
}
