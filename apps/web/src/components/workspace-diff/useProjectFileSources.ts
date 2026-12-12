import { projectFolderWorkspaceId, type DesktopTrainingProjectFolder, type WorkspaceDiffSummary } from "@openpond/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, type ClientConnection } from "../../api";
import type { RevalidatedApiData } from "../../api/api-client";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { isLocalSidebarProjectItem, type SidebarProjectItem } from "../../lib/app-models";
import { connectionQueryScope } from "../../lib/query-scope";
import type { resolveRightSidebarFileSource, RightSidebarFileSource } from "../../lib/right-sidebar-file-source";
import type { WorkspaceFileSourceSwitcher } from "./workspace-diff-panel-model";

type Sources = {
  connection: ClientConnection | null;
  projects: SidebarProjectItem[];
  fileProject?: SidebarProjectItem;
  trainingFolders?: readonly DesktopTrainingProjectFolder[];
  chat: ReturnType<typeof resolveRightSidebarFileSource>;
  scope: readonly (string | null | undefined)[];
  requestedFolder?: string | null;
  requestedChatSource?: RightSidebarFileSource;
  candidateReview: boolean;
  filesVisible: boolean;
  clearRequest: () => void;
};

function selectFolderDiff(result: RevalidatedApiData<WorkspaceDiffSummary>): WorkspaceDiffSummary {
  return result.data;
}

function useFolderDiff(connection: ClientConnection | null, owner: string, folder: string | undefined, visible: boolean) {
  const client = useQueryClient();
  const queryKey = ["project-folder-files", owner, connectionQueryScope(connection), folder];
  const fetchFolderDiff = (signal: AbortSignal, refresh = false) => api.revalidateWorkspaceDiff(
    connection!, folder!, client.getQueryData<RevalidatedApiData<WorkspaceDiffSummary>>(queryKey), { signal, refresh },
  );
  const query = useQuery({
    queryKey,
    enabled: Boolean(connection && folder && visible),
    queryFn: ({ signal }) => fetchFolderDiff(signal),
    select: selectFolderDiff,
    staleTime: 15_000,
    gcTime: 60_000,
    retry: false,
  });
  async function refresh() {
    if (!connection || !folder) return;
    await client.cancelQueries({ queryKey, exact: true });
    await client.fetchQuery({
      queryKey,
      queryFn: ({ signal }) => fetchFolderDiff(signal, true),
      staleTime: 0,
      retry: false,
    }).catch(() => {});
  }
  return { query, refresh };
}

export function useProjectFileSources({
  connection, projects, fileProject, trainingFolders = [], chat, scope, requestedFolder, requestedChatSource, candidateReview,
  filesVisible, clearRequest,
}: Sources) {
  const { projectKey, checkouts, checkoutDrafts, loading: checkoutLoading, unavailableFolders } = useProjectMemberships();
  const selectedProjectKey = projectKey ?? fileProject?.id;
  const checkoutKey = checkouts.find(item => item.cloudProjectKey === selectedProjectKey)?.localProjectKey;
  const trainingFolderKeys = new Set(trainingFolders.filter(folder => folder.projectKey === selectedProjectKey).map(folder => folder.localProjectKey));
  const selectedLocal = fileProject?.kind === "local" && fileProject.id === selectedProjectKey ? fileProject : undefined;
  const localFileProjects = selectedLocal ? [selectedLocal] : projects.filter(isLocalSidebarProjectItem)
    .filter(item => item.id === selectedProjectKey || item.id === checkoutKey || trainingFolderKeys.has(item.id));
  const fileProjectOwner = JSON.stringify([...scope, selectedProjectKey]);
  const [override, setFileSourceOverride] = useState<{ owner: string; value: string } | null>(null);
  const projectFolders = localFileProjects.flatMap(item => {
    const local = item.project;
    return (local.sourceFolders ?? [local.workspacePath]).map(folder => ({
      value: projectFolderWorkspaceId(local.id, folder),
      label: folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder,
      description: folder,
      folder,
      projectKey: item.id,
      unavailable: unavailableFolders.has(folder),
    }));
  });
  const availableFolders = projectFolders.filter(folder => !folder.unavailable);
  const restored = override?.owner === fileProjectOwner &&
    (availableFolders.some(item => item.value === override.value) || (!selectedProjectKey && chat.options.some(item => item.value === override.value)))
    ? override.value : null;
  const preferredRegistration = localFileProjects.find(item => item.id === selectedProjectKey || item.id === checkoutKey);
  const primary = availableFolders.find(folder => folder.projectKey === preferredRegistration?.id &&
    folder.folder === preferredRegistration.project.workspacePath);
  const bookmark = availableFolders.find(source => source.value === requestedFolder);
  const fileSource = bookmark?.value ?? requestedChatSource ?? restored ?? primary?.value ?? availableFolders[0]?.value ?? chat.source;
  const activeProjectFolder = candidateReview ? undefined : availableFolders.find(source => source.value === fileSource);
  const localFileProject = localFileProjects.find(project => project.id === activeProjectFolder?.projectKey) ?? localFileProjects[0];
  const { query: folderDiff, refresh: refreshFolderFiles } = useFolderDiff(
    connection, fileProjectOwner, activeProjectFolder?.value, filesVisible,
  );
  const filesSourceSwitcher: WorkspaceFileSourceSwitcher | null = projectFolders.length ? {
    value: fileSource ?? "",
    options: projectFolders,
    onChange(value) {
      if (value === fileSource || !availableFolders.some(source => source.value === value)) return;
      clearRequest();
      setFileSourceOverride({ owner: fileProjectOwner, value });
    },
  } : null;

  return {
    checkoutDrafts, checkoutLoading, localFileProject, fileProjectOwner, setFileSourceOverride,
    projectFolders, fileSource, activeProjectFolder, folderDiff, refreshFolderFiles,
    defaultProjectFolder: primary ?? projectFolders[0],
    filesSourceSwitcher,
  };
}
