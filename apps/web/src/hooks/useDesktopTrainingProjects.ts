import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DesktopTrainingProjectCatalogSchema, DesktopTrainingProjectSchema,
  DesktopProjectBackfillStatusSchema,
  type DesktopTrainingProject, type DesktopTrainingProjectFolder, type ProjectMembershipScope,
} from "@openpond/contracts";
import { ApiRequestError, apiFetch, type ClientConnection } from "../api/api-client";
import { ConnectionRequestError } from "../api/connection-status";
import { connectionQueryScope } from "../lib/query-scope";
import { projectMembershipQueryKey } from "./useProjectMemberships";

type FolderCommand = Pick<DesktopTrainingProjectFolder, "projectKey" | "localProjectKey"> & {
  action: "associate_training_folder" | "detach_training_folder";
};
type CreateCommand = { action: "create_training_project"; id: string; operationId: string;
  name: string; ownerScope: DesktopTrainingProject["ownerScope"] };
type RenameCommand = { action: "rename_training_project"; id: string; operationId: string;
  name: string; expectedRevision: number };
type ArchiveCommand = { action: "archive_training_project"; id: string; operationId: string;
  archived: boolean; expectedRevision: number };

export const desktopTrainingProjectQueryKey = (connection: ClientConnection | null) =>
  ["desktop-training-projects", connectionQueryScope(connection)] as const;

export function useDesktopTrainingProjects(connection: ClientConnection | null, scope: ProjectMembershipScope | null) {
  const queryClient = useQueryClient();
  const prefix = desktopTrainingProjectQueryKey(connection);
  const queryKey = [...prefix, JSON.stringify(scope)] as const;
  const available = Boolean(connection && scope?.actorId && scope.teamId);
  const query = useQuery({
    queryKey, enabled: available, staleTime: 15_000, gcTime: 60_000, retry: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => DesktopTrainingProjectCatalogSchema.parse(await apiFetch(connection!, "/v1/project-memberships", {
      method: "POST", body: JSON.stringify({ action: "training_catalog", scope }), signal,
    })),
  });
  const assignmentKey = [...queryKey, "default-resource-assignment"] as const;
  const offline = query.error instanceof ConnectionRequestError ||
    query.error instanceof ApiRequestError && query.error.status === 503;

  async function update(command: CreateCommand | RenameCommand | ArchiveCommand | FolderCommand) {
    if (!connection || !scope?.teamId) throw new Error("Select an accessible OpenPond workspace.");
    return apiFetch(connection, "/v1/project-memberships", { method: "POST", body: JSON.stringify({ ...command, scope }) });
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: prefix }),
      queryClient.invalidateQueries({ queryKey: projectMembershipQueryKey(connection) }),
    ]);
  }

  return {
    available, catalog: available && !query.error ? query.data : undefined, resolved: query.isSuccess && !query.error, offline,
    loading: available && query.isPending, error: available ? query.error : null, refresh,
    async assignDefaultResources(isCurrent: () => boolean) {
      if (!connection || !scope?.teamId) return null;
      const cached = queryClient.getQueryData<ReturnType<typeof DesktopProjectBackfillStatusSchema.parse>>(assignmentKey);
      if (cached?.complete) return cached;
      let status;
      do {
        if (!isCurrent()) return null;
        status = DesktopProjectBackfillStatusSchema.parse(await apiFetch(connection, "/v1/project-memberships", {
          method: "POST", body: JSON.stringify({ action: "training_backfill", scope }),
        }));
      } while (!status.complete);
      queryClient.setQueryData(assignmentKey, status);
      await refresh();
      return status;
    },
    async save(command: CreateCommand | RenameCommand | ArchiveCommand) {
      const project = DesktopTrainingProjectSchema.parse(await update(command));
      queryClient.setQueryData(queryKey, (previous: typeof query.data) => previous && {
        ...previous,
        projects: [...previous.projects.filter(item => item.id !== project.id), project],
      });
      await refresh();
      return project;
    },
    async changeFolder(command: FolderCommand) {
      await update(command);
      await refresh();
    },
  };
}

export type DesktopTrainingProjects = ReturnType<typeof useDesktopTrainingProjects>;
