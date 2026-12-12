import { useEventCallback } from "../../hooks/useEventCallback";
import { memo, useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  File,
  FileImage,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
} from "../icons";
import type { SidebarFileStatus, WorkspaceDiffFile } from "@openpond/contracts";
import { endWorkspaceFileDrag } from "../../lib/workspace-file-drag";
import { buildFileTree, type FileTreeNode } from "./workspace-diff-summary-model";
import { WorkspaceFileBookmarkActions } from "./WorkspaceFileBookmarkActions";
import { useRunEvidenceTooltip } from "../training/useRunEvidenceTooltip";

export type WorkspaceFileTreeRoot = {
  value: string;
  label: string;
  description?: string;
  unavailable?: boolean;
  expanded: boolean;
};

export type WorkspaceRootContextMenu = (
  event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>, root: WorkspaceFileTreeRoot,
) => void;

export function WorkspaceFileTree({
  changedByPath,
  expandedFolderPaths,
  rootPath,
  roots,
  repoFiles,
  selectedPath,
  ide = false,
  dirtyFilePaths,
  getFileBookmarkStatus,
  onOpenFile,
  onDragFile,
  onPreviewFile,
  onSetFileBookmarkStatus,
  onToggleFolder,
  onToggleRoot,
  onRootContextMenu,
}: {
  changedByPath: Map<string, WorkspaceDiffFile>;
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
}) {
  const openFile = useEventCallback(onOpenFile);
  const dragFile = useEventCallback((transfer: DataTransfer, path: string) => onDragFile?.(transfer, path));
  const previewFile = useEventCallback((path: string) => onPreviewFile?.(path));
  const setBookmark = useEventCallback((path: string, status: SidebarFileStatus | "none") => onSetFileBookmarkStatus?.(path, status));
  const tree = useMemo(() => buildFileTree(repoFiles), [repoFiles]);
  const rootsByPath = useMemo(() => new Map(
    roots?.map(root => [`workspace-root:${encodeURIComponent(root.value)}`, root]),
  ), [roots]);
  const topLevel = useMemo<FileTreeNode[]>(() => rootsByPath.size ? [...rootsByPath].map(([path, root]) => ({
    type: "folder", path, name: root.label, children: root.expanded ? tree : [],
  })) : tree, [rootsByPath, tree]);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const visiblePaths = useMemo(() => {
    const paths = new Set<string>();
    if (!ide) return paths;
    const append = (nodes: FileTreeNode[]) => {
      for (const node of nodes) {
        const path = rootPath ? `${rootPath}/${node.path}` : node.path;
        paths.add(path);
        if (node.type === "folder" && expandedFolderPaths.has(path)) append(node.children);
      }
    };
    for (const [path, root] of rootsByPath) {
      paths.add(path);
      if (root.expanded) append(tree);
    }
    if (!rootsByPath.size) append(tree);
    return paths;
  }, [expandedFolderPaths, ide, rootPath, rootsByPath, tree]);
  const tabPath = focusedPath && visiblePaths.has(focusedPath) ? focusedPath
    : selectedPath && visiblePaths.has(selectedPath) ? selectedPath : visiblePaths.values().next().value;

  function toggleFolder(path: string) {
    const root = rootsByPath.get(path);
    if (root) {
      if (!root.unavailable) onToggleRoot?.(root.value);
    }
    else onToggleFolder(path);
  }

  function navigateRows(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.dataset.treePath) return;
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-tree-path]"));
    const index = rows.indexOf(target);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const expanded = target.getAttribute("aria-expanded");
    const path = target.dataset.treePath;
    const depth = Number(target.getAttribute("aria-level"));
    const next = rows[index + 1];
    if (event.key === "ArrowRight") {
      if (expanded === "false") toggleFolder(path);
      else if (expanded === "true" && Number(next?.getAttribute("aria-level")) > depth) next?.focus();
    } else if (event.key === "ArrowLeft") {
      if (expanded === "true") toggleFolder(path);
      else if (depth > 1) rows.find(row => row.dataset.treePath === target.dataset.treeParent)?.focus();
    } else {
      const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1
        : event.key === "ArrowUp" ? index - 1 : index + 1;
      rows[nextIndex]?.focus();
    }
  }

  return (
    <div className="workspace-file-tree-view">
      {!ide ? <div className="workspace-file-tree-header">
        <FolderOpen size={14} />
        <strong>{rootPath ? rootPath.split("/").at(-1) : "Files"}</strong>
        <span>{repoFiles.length}</span>
      </div> : null}
      <div className="workspace-file-tree" role={ide ? "tree" : undefined} aria-label={ide ? "Workspace folders and files" : undefined}
        onKeyDown={ide ? navigateRows : undefined}>
        {topLevel.map((node) => (
          <FileTreeNodeRow
            changedByPath={changedByPath}
            expandedFolderPaths={expandedFolderPaths}
            key={`${node.type}:${node.path}`}
            node={node}
            rootPath={rootPath}
            workspaceRoot={rootsByPath.get(node.path)}
            onRootContextMenu={onRootContextMenu}
            selectedPath={selectedPath}
            tabPath={tabPath}
            onFocusPath={ide ? setFocusedPath : undefined}
            dirtyFilePaths={dirtyFilePaths}
            getFileBookmarkStatus={getFileBookmarkStatus}
            onOpenFile={openFile}
            onDragFile={onDragFile && dragFile}
            onPreviewFile={onPreviewFile && previewFile}
            onSetFileBookmarkStatus={onSetFileBookmarkStatus && setBookmark}
            onToggleFolder={toggleFolder}
          />
        ))}
      </div>
    </div>
  );
}

function FileTreeNodeRow({
  changedByPath,
  depth = 0,
  expandedFolderPaths,
  node,
  rootPath,
  workspaceRoot,
  onRootContextMenu,
  parentPath,
  selectedPath,
  tabPath,
  onFocusPath,
  dirtyFilePaths,
  getFileBookmarkStatus,
  onOpenFile,
  onDragFile,
  onPreviewFile,
  onSetFileBookmarkStatus,
  onToggleFolder,
}: {
  changedByPath: Map<string, WorkspaceDiffFile>;
  depth?: number;
  expandedFolderPaths: ReadonlySet<string>;
  node: FileTreeNode;
  rootPath?: string | null;
  workspaceRoot?: WorkspaceFileTreeRoot;
  onRootContextMenu?: WorkspaceRootContextMenu;
  parentPath?: string;
  selectedPath?: string | null;
  tabPath?: string;
  onFocusPath?: (path: string) => void;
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
}) {
  const resolvedPath = rootPath && !workspaceRoot ? `${rootPath}/${node.path}` : node.path;
  const groupId = useId();
  const open = node.type === "folder" && (workspaceRoot?.expanded ?? expandedFolderPaths.has(resolvedPath));
  const changed = changedByPath.get(resolvedPath);
  const ide = Boolean(onFocusPath);
  const rowPadding = `min(${2 + depth * (ide ? 15 : 11)}px, 36cqw)`;
  const treeItem = ide ? {
    role: "treeitem",
    "aria-level": depth + 1,
    "data-tree-path": resolvedPath,
    "data-tree-parent": parentPath,
    tabIndex: tabPath === resolvedPath ? 0 : -1,
  } : {};
  if (node.type === "folder") {
    return (
      <div className="workspace-file-tree-node" role={ide ? "none" : undefined}>
        <button
          {...treeItem}
          type="button"
          className="workspace-file-tree-row folder"
          aria-expanded={open}
          aria-disabled={workspaceRoot?.unavailable || undefined}
          aria-haspopup={workspaceRoot && onRootContextMenu ? "menu" : undefined}
          data-workspace-folder-root={workspaceRoot ? "" : undefined}
          aria-owns={ide && open ? groupId : undefined}
          style={{ paddingInlineStart: rowPadding }}
          onFocus={() => onFocusPath?.(resolvedPath)}
          onContextMenu={workspaceRoot && onRootContextMenu ? event => onRootContextMenu(event, workspaceRoot) : undefined}
          onKeyDown={workspaceRoot && onRootContextMenu ? event => {
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onRootContextMenu(event, workspaceRoot);
          } : undefined}
          onClick={() => onToggleFolder(resolvedPath)}
        >
          {ide ? (open ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : null}
          {open ? <FolderOpen size={14} /> : <Folder size={14} />}
          <span>{node.name}</span>
        </button>
        {open ? <div id={ide ? groupId : undefined} className={ide ? "workspace-file-tree-children" : undefined}
          role={ide ? "group" : undefined} style={ide ? { "--folder-guide": `calc(${rowPadding} + 7px)` } as CSSProperties : undefined}>
          {node.children.map((child) => (
            <FileTreeNodeRow
              changedByPath={changedByPath}
              depth={depth + 1}
              expandedFolderPaths={expandedFolderPaths}
              key={`${child.type}:${child.path}`}
              node={child}
              rootPath={rootPath}
              parentPath={resolvedPath}
              selectedPath={selectedPath}
              tabPath={tabPath}
              onFocusPath={onFocusPath}
              dirtyFilePaths={dirtyFilePaths}
              getFileBookmarkStatus={getFileBookmarkStatus}
              onOpenFile={onOpenFile}
              onDragFile={onDragFile}
              onPreviewFile={onPreviewFile}
              onSetFileBookmarkStatus={onSetFileBookmarkStatus}
              onToggleFolder={onToggleFolder}
            />
          ))}
        </div> : null}
      </div>
    );
  }
  return <FileTreeLeaf
    name={node.name} resolvedPath={resolvedPath} rowPadding={rowPadding}
    depth={depth} parentPath={parentPath} tabStop={tabPath === resolvedPath}
    selected={selectedPath === resolvedPath} dirty={dirtyFilePaths?.has(resolvedPath)}
    additions={changed?.additions} deletions={changed?.deletions}
    bookmark={onSetFileBookmarkStatus ? getFileBookmarkStatus?.(resolvedPath) ?? null : null}
    onFocusPath={onFocusPath} onDragFile={onDragFile} onOpenFile={onOpenFile}
    onPreviewFile={onPreviewFile} onSetFileBookmarkStatus={onSetFileBookmarkStatus}
  />;
}

// Changes to a different file, the selected path or the root maps should
// not rebuild every leaf's tooltip, icons and bookmark controls.
const FileTreeLeaf = memo(function FileTreeLeaf({
  name, resolvedPath, rowPadding, depth, parentPath, tabStop, selected, dirty,
  additions, deletions, bookmark, onFocusPath, onDragFile, onOpenFile, onPreviewFile, onSetFileBookmarkStatus,
}: Pick<Parameters<typeof FileTreeNodeRow>[0], "parentPath" | "onFocusPath" | "onDragFile" | "onOpenFile" | "onPreviewFile" | "onSetFileBookmarkStatus"> & {
  name: string;
  resolvedPath: string;
  rowPadding: string;
  depth: number;
  tabStop: boolean;
  selected: boolean;
  dirty?: boolean;
  additions?: number;
  deletions?: number;
  bookmark: SidebarFileStatus | null;
}) {
  const tooltip = useRunEvidenceTooltip(resolvedPath);
  const ide = Boolean(onFocusPath);
  const changed = additions !== undefined;
  const Icon = !ide ? File : /\.(?:json|jsonl|ya?ml|toml)$/i.test(name) ? FileJson
    : /\.(?:ts|tsx|js|jsx|mjs|py|rs|go|java|css|html?)$/i.test(name) ? Code2
      : /\.(?:svg|png|jpe?g|webp|gif)$/i.test(name) ? FileImage : FileText;
  return (
    <div
      className={`workspace-file-tree-row file ${changed ? "changed" : ""} ${selected ? "selected" : ""}`}
      style={{ paddingInlineStart: rowPadding }}
      role={ide ? "none" : undefined}
    >
      <button
        type="button"
        {...(!ide ? tooltip.triggerProps : {
          role: "treeitem",
          "aria-level": depth + 1,
          "data-tree-path": resolvedPath,
          "data-tree-parent": parentPath,
          tabIndex: tabStop ? 0 : -1,
          onFocus: () => onFocusPath?.(resolvedPath),
        })}
        aria-selected={ide ? selected : undefined}
        className="workspace-file-tree-row-main"
        draggable={Boolean(onDragFile)}
        onDragStart={onDragFile ? event => {
          tooltip.hideTooltip();
          onDragFile(event.dataTransfer, resolvedPath);
        } : undefined}
        onDragEnd={onDragFile ? endWorkspaceFileDrag : undefined}
        onClick={() => onOpenFile(resolvedPath)}
      >
        <Icon size={13} />
        <span>{name}</span>
        <span className="workspace-file-tree-status">
          {dirty ? <small className="workspace-diff-tab-dirty" aria-label="Unsaved changes" />
            : changed && <small><span className="diff-addition">+{additions}</span>
              <span className="diff-deletion">-{deletions}</span></small>}
        </span>
      </button>
      {!ide && tooltip.tooltip}
      {/\.html?$/i.test(resolvedPath) && (
        <button type="button" className="workspace-file-tree-bookmark-actions workspace-file-tree-preview"
          title={onPreviewFile ? "Preview in Browser" : "View source"}
          aria-label={onPreviewFile ? `Preview ${name} in Browser` : `View source for ${name}`}
          onClick={() => onPreviewFile ? onPreviewFile(resolvedPath) : onOpenFile(resolvedPath, { source: true })}>
          {onPreviewFile ? <ExternalLink size={13} aria-hidden /> : <>&lt;/&gt;</>}
        </button>
      )}
      {onSetFileBookmarkStatus ? (
        <WorkspaceFileBookmarkActions
          className="workspace-file-tree-bookmark-actions"
          currentStatus={bookmark}
          onSetStatus={(status) => onSetFileBookmarkStatus(resolvedPath, status)}
        />
      ) : null}
    </div>
  );
});
