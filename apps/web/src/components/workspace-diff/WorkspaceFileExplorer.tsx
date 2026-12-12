import { RefreshCw, Search } from "lucide-react";
import { useContext, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ChatContextAccountScope } from "../../hooks/useChatContextSelection";
import { chatFileBadgeMarkdown } from "../../lib/chat-file-links";
import { beginWorkspaceFileDrag } from "../../lib/workspace-file-drag";
import { useFilePathContextMenu } from "../common/FilePathContextMenu";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { WorkspaceDiffFiles } from "./WorkspaceDiffFiles";
import type { WorkspaceFileSourceSwitcher } from "./workspace-diff-panel-model";
import "../../styles/workspace-diff/workspace-editor.css";

type TreeProps = ComponentProps<typeof WorkspaceDiffFiles>;

export function WorkspaceFileExplorer({
  diff, fileRootPath, sourceSwitcher, status, emptyMessage, paths, expandedFolders,
  selectedPath, dirtyFilePaths, onToggleFolder, getFileBookmarkStatus,
  onSetFileBookmarkStatus, onOpenFile, onPreviewFile, onRefresh,
  addProjectFolder, toolbarLeading, dragFileLink,
}: {
  diff: TreeProps["diff"];
  fileRootPath: string | null;
  sourceSwitcher: WorkspaceFileSourceSwitcher | null;
  status: { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null;
  emptyMessage: string;
  paths: string[];
  expandedFolders: ReadonlySet<string>;
  selectedPath: TreeProps["selectedPath"];
  dirtyFilePaths: ReadonlySet<string>;
  onToggleFolder: TreeProps["onToggleFolder"];
  getFileBookmarkStatus: TreeProps["getFileBookmarkStatus"];
  onSetFileBookmarkStatus: TreeProps["onSetFileBookmarkStatus"];
  onOpenFile: TreeProps["onOpenFile"];
  onPreviewFile: (path: string) => void;
  onRefresh: () => void;
  addProjectFolder?: ReactNode;
  toolbarLeading?: ReactNode;
  dragFileLink?: { kind: "workspace" | "sandbox"; root?: string | null };
}) {
  const owner = useContext(ChatContextAccountScope);
  const filterId = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [collapsedRoot, setCollapsedRoot] = useState<string | null>(null);
  const { openFilePathMenu, filePathMenu } = useFilePathContextMenu();
  const search = filter.trim().toLowerCase();
  const roots = sourceSwitcher?.options.map(option => ({
    ...option,
    expanded: !option.unavailable && option.value === sourceSwitcher.value && (Boolean(search) || collapsedRoot !== option.value),
  }));
  const filteredPaths = useMemo(() => search ? paths.filter(path => path.toLowerCase().includes(search)) : paths, [paths, search]);
  const visibleFolders = useMemo(() => {
    if (!search) return expandedFolders;
    const folders = new Set(expandedFolders);
    for (const path of filteredPaths) {
      let directory = path;
      while (directory.includes("/")) {
        directory = directory.slice(0, directory.lastIndexOf("/"));
        folders.add(directory);
      }
    }
    return folders;
  }, [expandedFolders, filteredPaths, search]);

  return <section className="workspace-file-explorer" aria-label="Workspace file explorer">
    <div className="workspace-file-explorer-toolbar">
      {toolbarLeading}
      {status ? <span className={`workspace-diff-source-status ${status.tone}`} title={status.label}>{status.label}</span> : null}
      <button type="button" className="workspace-action-button" ref={filterButton}
        aria-label="Filter workspace files" title="Filter workspace files" aria-expanded={filterOpen} aria-controls={filterId}
        onClick={() => {
          if (filterOpen) setFilter("");
          setFilterOpen(open => !open);
        }}><Search aria-hidden /></button>
      <WorkspaceActionButton label="Refresh files" icon={<RefreshCw />} action={onRefresh} />
      {addProjectFolder}
    </div>
    <div hidden={!filterOpen} id={filterId} className="workspace-file-explorer-search">
      {filterOpen ? <input autoFocus type="search" aria-label="Filter files by path" placeholder="Filter files"
        value={filter} onChange={event => setFilter(event.target.value)} onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          setFilter("");
          setFilterOpen(false);
          filterButton.current?.focus();
        }} /> : null}
    </div>
    <WorkspaceDiffFiles ide
      diff={diff} expandedFolderPaths={visibleFolders} rootPath={fileRootPath} repoFiles={filteredPaths} roots={roots}
      selectedPath={selectedPath} dirtyFilePaths={dirtyFilePaths} onOpenFile={onOpenFile} onPreviewFile={onPreviewFile}
      onDragFile={dragFileLink ? (transfer, path) => {
        const root = dragFileLink.root?.replace(/[\\/]+$/, "");
        const target = root && !/^(?:[~/\\]|[A-Za-z]:)/.test(path) ? `${root}/${path}` : path;
        beginWorkspaceFileDrag(transfer, owner, chatFileBadgeMarkdown(dragFileLink.kind, target));
      } : undefined}
      onToggleFolder={onToggleFolder} getFileBookmarkStatus={getFileBookmarkStatus} onSetFileBookmarkStatus={onSetFileBookmarkStatus}
      onRootContextMenu={sourceSwitcher?.options.some(option => option.removeFromEditor) ? (event, root) => {
        const option = sourceSwitcher?.options.find(item => item.value === root.value);
        if (!option?.description) return;
        openFilePathMenu(event, option.description, root.label, {
          onUnlink: option.removeFromEditor,
          removeLabel: "Remove from Editor",
        });
      } : undefined}
      emptyMessage={!filteredPaths.length && (!roots?.length || roots.some(root => root.expanded))
        ? search ? "No matching files." : emptyMessage : undefined}
      onToggleRoot={value => {
        if (value !== sourceSwitcher?.value) {
          setCollapsedRoot(null);
          sourceSwitcher?.onChange(value);
        } else {
          setCollapsedRoot(current => current === value ? null : value);
        }
        if (search) setFilter("");
      }}
    />
    {filePathMenu}
  </section>;
}
