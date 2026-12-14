import { useQuery } from "@tanstack/react-query";
import { ModelProjectBaseModelCandidateSchema } from "openpond-sdk/model-projects";
import { z } from "zod";
import { apiFetch, type ClientConnection } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

const CatalogSchema = z.object({
  teamId: z.string(),
  actorId: z.string(),
  models: ModelProjectBaseModelCandidateSchema.array().max(1000),
});

export function exactManagedBase(candidate: z.infer<typeof ModelProjectBaseModelCandidateSchema>) {
  const { source, revision, tokenizerRevision, chatTemplateHash } = candidate.preference;
  return (
    candidate.available &&
    source === "managed" &&
    Boolean(revision && tokenizerRevision && chatTemplateHash)
  );
}

type CatalogScope = { teamId: string | null; actorId: string | null; apiOrigin?: string | null };

export function useManagedStartingModels(connection: ClientConnection | null, scope: CatalogScope | null) {
  const { teamId, actorId, apiOrigin } = scope ?? {};
  return useQuery({
    queryKey: ["managed-starting-models", connectionQueryScope(connection), apiOrigin, actorId, teamId],
    enabled: Boolean(connection && teamId && actorId && apiOrigin),
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ teamId: teamId! });
      const catalog = CatalogSchema.parse(await apiFetch(connection!, `/v1/training/setup/starting-models?${params}`, { signal }));
      if (catalog.teamId !== teamId || catalog.actorId !== actorId)
        throw new Error("The starting models belong to a different account or workspace.");
      return catalog.models;
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
