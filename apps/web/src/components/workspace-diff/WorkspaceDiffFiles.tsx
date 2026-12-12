import { useMemo } from "react";
import type { SidebarFileStatus, WorkspaceDiffSummary } from "@openpond/contracts";
import { WorkspaceFileTree, type WorkspaceFileTreeRoot, type WorkspaceRootContextMenu } from "./WorkspaceFileTree";

export function WorkspaceDiffFiles({
  diff,
  expandedFolderPaths,
  rootPath,
  roots,
  repoFiles,
  selectedPath,
  ide,
  dirtyFilePaths,
  getFileBookmarkStatus,
  onOpenFile,
  onDragFile,
  onPreviewFile,
  onSetFileBookmarkStatus,
  onToggleFolder,
  onToggleRoot,
  onRootContextMenu,
  emptyMessage,
}: {
  diff: WorkspaceDiffSummary | null;
  expandedFolderPaths: ReadonlySet<string>;
  rootPath?: string | null;
  roots?: readonly WorkspaceFileTreeRoot[];
  repoFiles: string[];
  selectedPath?: string | null;
  ide?: boolean;
  dirtyFilePaths?: ReadonlySet<string>;
  getFileBookmarkStatus?: (path: string) => SidebarFileStatus | null;
  onOpenFile: (path: string, options?: { source?: boolean }) => void;
  onDragFile?: (transfer: DataTransfer, path: string) => void;
  onPreviewFile?: (path: string) => void;
  onSetFileBookmarkStatus?: (
    path: string,
    status: SidebarFileStatus | "none",
  ) => void;
  onToggleFolder: (path: string) => void;
  onToggleRoot?: (value: string) => void;
  onRootContextMenu?: WorkspaceRootContextMenu;
  emptyMessage?: string;
}) {
  const files = diff?.files ?? [];
  const changedByPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files]);
  const normalizedRootPath = rootPath?.replace(/^\/+|\/+$/g, "") || null;
  const visibleRepoFiles = useMemo(() => {
    if (!normalizedRootPath) return repoFiles;
    const prefix = `${normalizedRootPath}/`;
    return repoFiles
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length))
      .filter(Boolean);
  }, [normalizedRootPath, repoFiles]);

  return (
    <div className="workspace-diff-files-view">
      <WorkspaceFileTree
        changedByPath={changedByPath}
        expandedFolderPaths={expandedFolderPaths}
        rootPath={normalizedRootPath}
        roots={roots}
        repoFiles={visibleRepoFiles}
        selectedPath={selectedPath}
        ide={ide}
        dirtyFilePaths={dirtyFilePaths}
        getFileBookmarkStatus={getFileBookmarkStatus}
        onOpenFile={onOpenFile}
        onDragFile={onDragFile}
        onPreviewFile={onPreviewFile}
        onSetFileBookmarkStatus={onSetFileBookmarkStatus}
        onToggleFolder={onToggleFolder}
        onToggleRoot={onToggleRoot}
        onRootContextMenu={onRootContextMenu}
      />
      {emptyMessage ? <div className="workspace-diff-empty">{emptyMessage}</div> : null}
    </div>
  );
}
