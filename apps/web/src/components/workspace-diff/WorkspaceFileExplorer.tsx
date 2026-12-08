import { ChevronsUp, RefreshCw, Search, Settings2 } from "lucide-react";
import { useId, useMemo, useRef, useState, type ComponentProps } from "react";
import { DropdownSelect } from "../DropdownSelect";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { CatalogText } from "../labs/CatalogIndicators";
import { WorkspaceDiffFiles } from "./WorkspaceDiffFiles";
import type { WorkspaceFileSourceSwitcher } from "./workspace-diff-panel-model";
import "../../styles/workspace-diff/workspace-editor.css";

type TreeProps = ComponentProps<typeof WorkspaceDiffFiles>;

export function WorkspaceFileExplorer({
  diff, fileRootPath, workspaceName, sourceSwitcher, status, busy, emptyMessage, paths, expandedFolders,
  selectedPath, dirtyFilePaths, onToggleFolder, onCollapseFolders, getFileBookmarkStatus,
  onSetFileBookmarkStatus, onOpenFile, onPreviewFile, onRefresh,
  onManageProject,
}: {
  diff: TreeProps["diff"];
  fileRootPath: string | null;
  workspaceName: string | null;
  sourceSwitcher: WorkspaceFileSourceSwitcher | null;
  status: { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null;
  busy: boolean;
  emptyMessage: string;
  paths: string[];
  expandedFolders: ReadonlySet<string>;
  selectedPath: TreeProps["selectedPath"];
  dirtyFilePaths: ReadonlySet<string>;
  onToggleFolder: TreeProps["onToggleFolder"];
  onCollapseFolders: () => void;
  getFileBookmarkStatus: TreeProps["getFileBookmarkStatus"];
  onSetFileBookmarkStatus: TreeProps["onSetFileBookmarkStatus"];
  onOpenFile: TreeProps["onOpenFile"];
  onPreviewFile: (path: string) => void;
  onRefresh: () => void;
  onManageProject?: () => void;
}) {
  const filterId = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const search = filter.trim().toLowerCase();
  const currentSource = sourceSwitcher?.options.find(source => source.value === sourceSwitcher.value);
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
      {sourceSwitcher ? <DropdownSelect compact compactText floating topLayer floatingMenuWidth={280} label="File source"
        tooltip={currentSource && [currentSource.label, currentSource.description].filter(Boolean).join("\n")}
        value={sourceSwitcher.value} options={sourceSwitcher.options}
        onChange={value => {
          const option = sourceSwitcher.options.find(item => item.value === value);
          if (option) sourceSwitcher.onChange(option.value);
        }} />
        : workspaceName && <strong><CatalogText label={workspaceName} /></strong>}
      {status ? <span className={`workspace-diff-source-status ${status.tone}`} title={status.label}>{status.label}</span> : null}
      <button type="button" className="workspace-action-button" ref={filterButton}
        aria-label="Filter workspace files" title="Filter workspace files" aria-expanded={filterOpen} aria-controls={filterId}
        onClick={() => {
          if (filterOpen) setFilter("");
          setFilterOpen(open => !open);
        }}><Search aria-hidden /></button>
      <WorkspaceActionButton label="Refresh files" icon={<RefreshCw />} disabled={busy} action={onRefresh} />
      <WorkspaceActionButton label="Collapse folders" icon={<ChevronsUp />} disabled={!expandedFolders.size || Boolean(search)} action={onCollapseFolders} />
      {onManageProject ? <WorkspaceActionButton label="Manage project folders" icon={<Settings2 />} action={onManageProject} /> : null}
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
    {filteredPaths.length ? <WorkspaceDiffFiles ide
      diff={diff} expandedFolderPaths={visibleFolders} rootPath={fileRootPath} repoFiles={filteredPaths}
      selectedPath={selectedPath} dirtyFilePaths={dirtyFilePaths} onOpenFile={onOpenFile} onPreviewFile={onPreviewFile}
      onToggleFolder={onToggleFolder} getFileBookmarkStatus={getFileBookmarkStatus} onSetFileBookmarkStatus={onSetFileBookmarkStatus}
    /> : <div className="workspace-diff-empty">{search ? "No matching files." : emptyMessage}</div>}
  </section>;
}
