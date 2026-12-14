import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DesktopTrainingProjectCatalogSchema, DesktopTrainingProjectSchema,
  DesktopProjectBackfillStatusSchema, DesktopProjectFocusPreferenceSchema, DesktopProjectFocusSchema,
  DesktopUnavailableFolderPathsSchema,
  type AccountState, type OpenPondProfileState, type DesktopTrainingProject, type DesktopTrainingProjectFolder, type ProjectMembershipScope,
} from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";
import { isTemporaryProjectReadError, projectMembershipQueryKey, projectReadRetry } from "./useProjectMemberships";

type FolderCommand = Pick<DesktopTrainingProjectFolder, "projectKey" | "localProjectKey"> & {
  action: "associate_training_folder" | "detach_training_folder";
} | { action: "forget_unavailable_training_folder"; localProjectKey: string };
type CreateCommand = { action: "create_training_project"; id: string; operationId: string;
  name: string; ownerScope: DesktopTrainingProject["ownerScope"] };
type RenameCommand = { action: "rename_training_project"; id: string; operationId: string;
  name: string; expectedRevision: number };
type ArchiveCommand = { action: "archive_training_project"; id: string; operationId: string;
  archived: boolean; expectedRevision: number };

export const desktopTrainingProjectQueryKey = (connection: ClientConnection | null) =>
  ["desktop-training-projects", connectionQueryScope(connection)] as const;

export function retainedProjectScopeKey(
  account: AccountState | null | undefined,
  profile: OpenPondProfileState | undefined,
  defaultTeamId: string | null | undefined,
) {
  return account?.state === "signed_in" && account.activeProfile?.handle
    ? JSON.stringify([account.activeProfile, account.apiBaseUrl, defaultTeamId, profile?.activeProfile, profile?.repoPath])
    : null;
}

export function savedProjectFocusQuery(
  connection: ClientConnection | null, scope: ProjectMembershipScope | null, localScopeKey: string | null,
  startupSignal?: AbortSignal,
) {
  return queryOptions({
    queryKey: [...desktopTrainingProjectQueryKey(connection), JSON.stringify(scope), "saved-project-focus", localScopeKey],
    // The desktop reads from its local server even when the machine is offline.
    enabled: Boolean(connection), networkMode: "always", staleTime: Infinity, retry: false,
    queryFn: async ({ signal }) => DesktopProjectFocusPreferenceSchema.parse(await apiFetch(connection!, "/v1/project-memberships", {
      method: "POST", body: JSON.stringify({ action: "read_project_focus" }),
      signal: startupSignal ? AbortSignal.any([signal, startupSignal]) : signal,
    })),
  });
}

const noUnavailableFolders: ReadonlySet<string> = new Set();

export function useDesktopTrainingProjects(connection: ClientConnection | null, scope: ProjectMembershipScope | null, localScopeKey: string | null) {
  const queryClient = useQueryClient();
  const prefix = desktopTrainingProjectQueryKey(connection);
  const queryKey = [...prefix, JSON.stringify(scope)] as const;
  const available = Boolean(connection && scope?.actorId && scope.teamId);
  const query = useQuery<ReturnType<typeof DesktopTrainingProjectCatalogSchema.parse>>({
    queryKey, enabled: available, staleTime: 15_000, gcTime: 60_000, ...projectReadRetry,
    refetchOnWindowFocus: true,
    refetchInterval: current => isTemporaryProjectReadError(current.state.error) ? 30_000 : false,
    queryFn: async ({ signal }) => DesktopTrainingProjectCatalogSchema.parse(await apiFetch(connection!, "/v1/project-memberships", {
      method: "POST", body: JSON.stringify({ action: "training_catalog", scope }), signal,
    })),
  });
  const assignmentKey = [...queryKey, "default-resource-assignment"] as const;
  const folderHealthKey = ["desktop-project-folder-health", prefix[1]] as const;
  const folderHealth = useQuery({
    queryKey: folderHealthKey, enabled: Boolean(connection), staleTime: 15_000,
    refetchOnWindowFocus: "always", retry: false,
    queryFn: async ({ signal }) => new Set(DesktopUnavailableFolderPathsSchema.parse(await apiFetch(connection!, "/v1/project-memberships", {
      method: "POST", body: JSON.stringify({ action: "local_folder_health" }), signal,
    }))),
  });
  const savedFocus = useQuery(savedProjectFocusQuery(connection, scope, localScopeKey));
  const offline = isTemporaryProjectReadError(query.error);

  async function update(command: CreateCommand | RenameCommand | ArchiveCommand | FolderCommand) {
    if (!connection || !scope?.teamId) throw new Error("Select an accessible OpenPond workspace.");
    return apiFetch(connection, "/v1/project-memberships", { method: "POST", body: JSON.stringify({ ...command, scope }) });
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: prefix }),
      queryClient.invalidateQueries({ queryKey: folderHealthKey }),
      queryClient.invalidateQueries({ queryKey: projectMembershipQueryKey(connection) }),
    ]);
  }

  return {
    available, catalog: available && !query.error ? query.data : undefined, resolved: query.isSuccess && !query.error, offline,
    loading: available && (query.isPending || !query.data && query.isFetching), error: available ? query.error : null, refresh,
    unavailableFolders: folderHealth.data ?? noUnavailableFolders,
    savedFocus: savedFocus.data,
    savedFocusLoading: savedFocus.isPending && !savedFocus.error,
    savedFocusError: savedFocus.error,
    async rememberFocus(focus: ReturnType<typeof DesktopProjectFocusSchema.parse>) {
      const retainedScope = available || scope?.actorId === null ? scope : savedFocus.data?.scope;
      if (!connection || !retainedScope) return;
      await apiFetch(connection, "/v1/project-memberships", { method: "POST",
        body: JSON.stringify({ action: "save_project_focus", scope: retainedScope, focus }) });
    },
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
