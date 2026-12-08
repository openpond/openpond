import { AuthoredDatasetSourcesSchema, type AuthoredDatasetSourceRef } from "@openpond/contracts";
import { TasksetDraftSchema, type TasksetDraftStatus } from "@openpond/contracts/taskset-drafts";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch, type ClientConnection } from "../../../api/api-client";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { useCatalogVisible } from "./catalog-visibility";

export const authoredDatasetStatus = {
  draft: "Draft",
  validating: "Validating",
  needs_review: "Needs review",
  published: "Published",
} satisfies Record<TasksetDraftStatus, string>;

export const authoredDatasetCatalogKey = (owner: string, projectKey: string | null) =>
  ["authored-dataset-sources", owner, projectKey] as const;

export function authoredDatasetRef({ localProjectKey, localProjectCreatedAt, folderPath, relativePath, draftId }: AuthoredDatasetSourceRef): AuthoredDatasetSourceRef {
  return { localProjectKey, localProjectCreatedAt, folderPath, relativePath, draftId };
}

export function authoredDatasetKey(source: AuthoredDatasetSourceRef) {
  return JSON.stringify(authoredDatasetRef(source));
}

const detailSchema = z.object({ draft: TasksetDraftSchema, sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export function authoredDatasetDetailQuery(connection: ClientConnection,
  { allowed, key, projectKey, scope }: Pick<ReturnType<typeof useAuthoredDatasetCatalog>, "allowed" | "key" | "projectKey" | "scope">,
  source: AuthoredDatasetSourceRef | null,
) {
  return {
    queryKey: [...key, source && authoredDatasetKey(source)], enabled: allowed && Boolean(source), retry: false as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => detailSchema.parse(await apiFetch(connection, "/v1/project-memberships", {
      method: "POST", signal, body: JSON.stringify({ action: "read_authored_dataset", scope, projectKey, source }),
    })),
  };
}

export function useAuthoredDatasetCatalog(connection: ClientConnection, list = true) {
  const { scope, owner, projectKey, sourceFolders, authorityLost, inventoryBlock } = useProjectMemberships();
  const visible = useCatalogVisible();
  const allowed = visible && Boolean(projectKey && scope && !authorityLost && !inventoryBlock);
  const enabled = allowed && list && sourceFolders.length > 0;
  const key = authoredDatasetCatalogKey(owner, projectKey);
  const query = useQuery({
    queryKey: key, enabled, retry: false, staleTime: 10_000, refetchOnMount: "always",
    queryFn: async ({ signal }) => AuthoredDatasetSourcesSchema.parse(await apiFetch(connection, "/v1/project-memberships", {
      method: "POST", signal, body: JSON.stringify({ action: "authored_dataset_sources", scope, projectKey }),
    })),
  });
  return { allowed, enabled, key, projectKey, query, scope };
}
