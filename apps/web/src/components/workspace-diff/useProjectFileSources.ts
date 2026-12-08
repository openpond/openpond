import { projectFolderWorkspaceId, type DesktopTrainingProjectFolder } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, type ClientConnection } from "../../api";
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
  hasSession: boolean;
  filesVisible: boolean;
  changesVisible: boolean;
  clearRequest: () => void;
  selectChatSource: (value: RightSidebarFileSource) => void;
};

function useFolderDiff(connection: ClientConnection | null, owner: string, folder: string | undefined, visible: boolean) {
  return useQuery({
    queryKey: ["project-folder-files", owner, connectionQueryScope(connection), folder],
    enabled: Boolean(connection && folder && visible),
    queryFn: ({ signal }) => api.workspaceDiff(connection!, folder!, { signal }),
    staleTime: 15_000,
    gcTime: 60_000,
    retry: false,
  });
}

export function useProjectFileSources({
  connection, projects, fileProject, trainingFolders = [], chat, scope, requestedFolder, requestedChatSource, candidateReview, hasSession,
  filesVisible, changesVisible, clearRequest, selectChatSource,
}: Sources) {
  const { projectKey, checkouts, checkoutDrafts, loading: checkoutLoading } = useProjectMemberships();
  const checkoutKey = fileProject?.kind === "cloud"
    ? checkouts.find(item => item.cloudProjectKey === fileProject.id)?.localProjectKey
    : undefined;
  const trainingFolderKeys = new Set(trainingFolders.filter(folder => folder.projectKey === projectKey).map(folder => folder.localProjectKey));
  const localFileProjects = fileProject?.kind === "local" ? [fileProject] : projects.filter(isLocalSidebarProjectItem)
    .filter(item => fileProject?.kind === "cloud" ? item.id === checkoutKey
      : projectKey ? trainingFolderKeys.has(item.id) : true);
  const fileProjectOwner = JSON.stringify([...scope, projectKey, fileProject?.id]);
  const [override, setFileSourceOverride] = useState<{ owner: string; value: string } | null>(null);
  const projectFolders = localFileProjects.flatMap(item => {
    const local = item.project;
    return (local.sourceFolders ?? [local.workspacePath]).map(folder => ({
      value: projectFolderWorkspaceId(local.id, folder),
      label: folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder,
      description: folder,
      folder,
      projectKey: item.id,
    }));
  });
  const options = [...projectFolders, ...chat.options.map(source => ({
    ...source,
    label: source.value === "local" ? "Chat workspace" : "Chat sandbox",
  }))];

  const restored = override?.owner === fileProjectOwner && options.some(item => item.value === override.value)
    ? override.value : null;
  const primary = projectFolders.find(source => fileProject?.kind === "local" && source.folder === fileProject.project.workspacePath);
  const bookmark = projectFolders.find(source => source.value === requestedFolder);
  const fileSource = bookmark?.value ?? requestedChatSource ?? restored ?? primary?.value ??
    (hasSession && !fileProject ? chat.source : projectFolders[0]?.value) ?? chat.source;
  const activeProjectFolder = candidateReview ? undefined : projectFolders.find(source => source.value === fileSource);
  const localFileProject = localFileProjects.find(project => project.id === activeProjectFolder?.projectKey) ?? localFileProjects[0];
  // Changes follows the session or candidate under review even when Files browses a secondary folder.
  const reviewProjectFolder = !hasSession && !candidateReview && fileProject?.kind === "local" ? primary : undefined;
  const folderDiff = useFolderDiff(connection, fileProjectOwner, activeProjectFolder?.value, filesVisible);
  const reviewFolderDiff = useFolderDiff(connection, fileProjectOwner, reviewProjectFolder?.value, changesVisible);
  const filesSourceSwitcher: WorkspaceFileSourceSwitcher | null = fileSource && (projectFolders.length || options.length > 1) ? {
    value: fileSource,
    options,
    onChange(value) {
      if (value === fileSource || !options.some(source => source.value === value)) return;
      clearRequest();
      if (projectFolders.length) setFileSourceOverride({ owner: fileProjectOwner, value });
      if (value === "local" || value === "sandbox") selectChatSource(value);
    },
  } : null;

  return {
    checkoutDrafts, checkoutLoading, localFileProject, fileProjectOwner, setFileSourceOverride,
    projectFolders, fileSource, activeProjectFolder, reviewProjectFolder, folderDiff, reviewFolderDiff,
    filesSourceSwitcher,
  };
}
