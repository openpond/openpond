import { AGENTS_OVERVIEW_TAB_ID } from "./workspace-diff-panel-model";
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import {
  BookOpenText,
  CircleAlert,
  CircleCheck,
  FileText,
  FolderOpen,
  Globe2,
  Info,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreVertical,
  Plus,
  Redo2,
  Save,
  Search,
  Undo2,
  WrapText,
  X,
} from "../icons";
import type { SidebarFileStatus, WorkspaceDiffFile } from "@openpond/contracts";
import { DiffOptionsMenu } from "./WorkspaceDiffOptions";
import { WorkspaceFileBookmarkActions } from "./WorkspaceFileBookmarkActions";
import { workspaceFileDisplayName } from "./WorkspaceFileLocation";
import { projectEditorFullPath, projectEditorTarget, type ProjectEditorRoot } from "./project-editor-path";
import { useFilePathContextMenu } from "../common/FilePathContextMenu";
import {
  nextRovingTabIndex,
  type DiffTab,
  type RovingTabKey,
  type WorkspaceDiffSideChatTab,
  type WorkspaceFileSourceSwitcher,
} from "./workspace-diff-panel-model";

export function WorkspaceDiffTabs({
  dockEditor = false,
  addMenuOpen,
  expanded,
  filteredFiles,
  dirtyFilePaths,
  openFiles,
  projectRoots,
  goalDetailsAvailable,
  searchOpen,
  searchQuery,
  searchScope,
  selectedPath,
  sideChatTabs = [],
  summaryAvailable,
  sourceStatus,
  sourceSwitcher,
  visibleTab,
  toolbarActions,
  toolbarLeading,
  additionalTabs,
  tabOrder = [],
  filesTabOpen = true,
  onCloseFilesTab,
  overviewTabs = [],
  outputsLabel = "Training",
  activeOverviewId,
  onNewOverview,
  onSelectOverview,
  onCloseOverview,
  getFileBookmarkStatus,
  onCloseFileTab,
  onCloseSideChat,
  onCloseSearch,
  onOpenFile,
  onOpenBrowser,
  onOpenSearch,
  onOpenSideChat,
  onSearchQueryChange,
  onSetFileBookmarkStatus,
  onSelectFile,
  onSelectFiles,
  onSelectOutputs,
  onSelectGoal,
  onSelectSummary,
  onSelectSideChat,
  onToggleAddMenu,
  onToggleExpanded,
}: {
  dockEditor?: boolean;
  addMenuOpen: boolean;
  expanded: boolean;
  filteredFiles: string[];
  dirtyFilePaths: ReadonlySet<string>;
  openFiles: WorkspaceDiffFile[];
  projectRoots?: readonly ProjectEditorRoot[];
  goalDetailsAvailable: boolean;
  searchOpen: boolean;
  searchQuery: string;
  searchScope?: string;
  selectedPath: string | null;
  sideChatTabs?: WorkspaceDiffSideChatTab[];
  summaryAvailable?: boolean;
  sourceStatus?: { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null;
  sourceSwitcher?: WorkspaceFileSourceSwitcher | null;
  visibleTab: DiffTab;
  toolbarActions?: ReactNode;
  toolbarLeading?: ReactNode;
  additionalTabs?: ReactNode;
  tabOrder?: string[];
  filesTabOpen?: boolean;
  onCloseFilesTab?: () => void;
  overviewTabs?: number[];
  outputsLabel?: string;
  activeOverviewId?: number;
  onNewOverview?: () => void;
  onSelectOverview?: (id: number) => void;
  onCloseOverview?: (id: number) => void;
  getFileBookmarkStatus?: (path: string) => SidebarFileStatus | null;
  onCloseFileTab: (path: string, event: MouseEvent<HTMLButtonElement>) => void;
  onCloseSideChat?: (panelId: string) => void;
  onCloseSearch: () => void;
  onOpenFile: (path: string) => void;
  onOpenBrowser?: () => void;
  onOpenSearch: () => void;
  onOpenSideChat?: () => void;
  onSearchQueryChange: (value: string) => void;
  onSetFileBookmarkStatus?: (
    path: string,
    status: SidebarFileStatus | "none",
  ) => void;
  onSelectFile: (path: string) => void;
  onSelectFiles: () => void;
  onSelectOutputs?: () => void;
  onSelectGoal: () => void;
  onSelectSummary?: () => void;
  onSelectSideChat?: (panelId: string) => void;
  onToggleAddMenu: () => void;
  onToggleExpanded: () => void;
}) {
  const addAnchorRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const { openFilePathMenu, filePathMenu } = useFilePathContextMenu();
  useEffect(() => {
    tabsRef.current?.querySelector<HTMLButtonElement>('button[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeOverviewId, openFiles.length, selectedPath, visibleTab]);

  useEffect(() => {
    if (!addMenuOpen && !searchOpen) return undefined;
    function closeOpenControls() {
      if (addMenuOpen) onToggleAddMenu();
      if (searchOpen) onCloseSearch();
    }
    function handlePointerDown(event: PointerEvent) {
      if (addAnchorRef.current?.contains(event.target as Node)) return;
      closeOpenControls();
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") closeOpenControls();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [addMenuOpen, onCloseSearch, onToggleAddMenu, searchOpen]);

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      onCloseSearch();
      return;
    }
    if (event.key === "Enter" && (filteredFiles[0] || searchQuery.trim())) onOpenFile(filteredFiles[0] || searchQuery.trim());
  }

  function handleTabListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || target.getAttribute("role") !== "tab") return;
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
    );
    const currentIndex = tabs.indexOf(target);
    if (currentIndex < 0 || tabs.length === 0) return;
    event.preventDefault();
    const nextIndex = nextRovingTabIndex(
      currentIndex,
      tabs.length,
      event.key as RovingTabKey,
    );
    const next = tabs[nextIndex];
    if (!next) return;
    next.focus();
    next.click();
    const nextId = next.id;
    if (nextId) {
      window.requestAnimationFrame(() => document.getElementById(nextId)?.focus());
    }
  }

  const trainingView = visibleTab === "outputs" && activeOverviewId === -1;
  const tabNodes = [
    ...overviewTabs.filter(id => !trainingView || id < 0).map(id => (
          <div className={`workspace-diff-tab file ${visibleTab === "outputs" && activeOverviewId === id ? "active" : ""}`} key={`overview-${id}`}>
            <button type="button" className="workspace-diff-tab-main" role="tab" aria-selected={visibleTab === "outputs" && activeOverviewId === id}
              tabIndex={visibleTab === "outputs" && activeOverviewId === id ? 0 : -1}
              onClick={() => onSelectOverview?.(id)}><FileText className="workspace-diff-tab-icon" size={14} /><span>{id===AGENTS_OVERVIEW_TAB_ID?"Agents":id===-1?outputsLabel:"New tab"}</span></button>
            <button type="button" className="workspace-diff-tab-close" aria-label={id===AGENTS_OVERVIEW_TAB_ID?"Close Agents":id===-1?`Close ${outputsLabel}`:"Close new tab"}
              onClick={() => onCloseOverview?.(id)}><X size={12} /></button>
          </div>
    )),
    goalDetailsAvailable ? (
          <button
            type="button"
            key="goal"
            className={`workspace-diff-tab ${visibleTab === "goal" ? "active" : ""}`}
            role="tab"
            aria-selected={visibleTab === "goal"}
            onClick={onSelectGoal}
          >
            <FileText size={14} />
            <span>Goal</span>
          </button>
    ) : null,
    summaryAvailable && onSelectSummary ? (
          <button
            type="button"
            key="summary"
            className={`workspace-diff-tab ${visibleTab === "summary" ? "active" : ""}`}
            role="tab"
            aria-selected={visibleTab === "summary"}
            onClick={onSelectSummary}
          >
            <Info size={14} />
            <span>Summary</span>
          </button>
    ) : null,
    filesTabOpen ? <div key="files" className={`workspace-diff-tab file ${visibleTab === "files" ? "active" : ""}`}>
          <button type="button" className="workspace-diff-tab-main" role="tab" id="right-sidebar-files-tab"
            aria-controls="right-sidebar-files-panel" aria-selected={visibleTab === "files"}
            tabIndex={visibleTab === "files" ? 0 : -1} onClick={onSelectFiles}>
            <FolderOpen className="workspace-diff-tab-icon" size={14} /><span>Files</span>
          </button>
          {onCloseFilesTab ? <button type="button" className="workspace-diff-tab-close" aria-label="Close files tab" onClick={onCloseFilesTab}><X size={12} /></button> : null}
        </div> : null,
    ...openFiles.map((file) => {
      const target = projectEditorTarget(file.path, projectRoots);
      const name = workspaceFileDisplayName(target?.path ?? file.path);
      const duplicateName = dockEditor && openFiles.some(other => other !== file
        && workspaceFileDisplayName(projectEditorTarget(other.path, projectRoots)?.path ?? other.path) === name);
      const label = duplicateName && target ? `${target.label}/${target.path}` : name;
      const fullPath = target ? projectEditorFullPath(target) : file.path;
      return (
          <div
            className={`workspace-diff-tab file ${visibleTab === "file" && selectedPath === file.path ? "active" : ""}`}
            key={file.path}
          >
            <button
              type="button"
              className="workspace-diff-tab-main"
              role="tab"
              aria-selected={visibleTab === "file" && selectedPath === file.path}
              title={fullPath}
              onContextMenu={event => openFilePathMenu(event, fullPath, name)}
              onClick={() => onSelectFile(file.path)}
            >
              <FileText className="workspace-diff-tab-icon" size={13} />
              <span>{label}</span>
            </button>
            {onSetFileBookmarkStatus ? (
              <WorkspaceFileBookmarkActions
                className="workspace-diff-tab-bookmark-actions"
                currentStatus={getFileBookmarkStatus?.(file.path) ?? null}
                onSetStatus={(status) => onSetFileBookmarkStatus(file.path, status)}
              />
            ) : null}
            {dirtyFilePaths.has(file.path) && <span className="workspace-diff-tab-dirty" role="img" aria-label="Unsaved changes" />}
            <button
              type="button"
              className="workspace-diff-tab-close"
              title={`Close ${target ? label : file.path}`}
              aria-label={`Close ${target ? label : file.path}`}
              onClick={(event) => onCloseFileTab(file.path, event)}
            >
              <X size={12} />
            </button>
          </div>
      );
    }),
    ...sideChatTabs.map((chat) => (
          <div className="workspace-diff-tab right-chat-tab" key={chat.id}>
            <button
              type="button"
              className="workspace-diff-tab-main"
              role="tab"
              id={`right-chat-tab-${chat.id}`}
              aria-controls={`right-chat-panel-${chat.id}`}
              aria-selected={false}
              tabIndex={-1}
              title={chat.title}
              onClick={() => onSelectSideChat?.(chat.id)}
            >
              {chat.running ? (
                <span className="right-chat-status-dot" aria-label="Running" />
              ) : null}
              <span>{chat.title}</span>
            </button>
            {onCloseSideChat ? (
              <button
                type="button"
                className="workspace-diff-tab-close"
                title={`Close ${chat.title}`}
                aria-label={`Close ${chat.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseSideChat(chat.id);
                }}
              >
                <X size={12} />
              </button>
            ) : null}
          </div>
    )),
  ].filter(node => node !== null);
  const positions = new Map(tabOrder.map((key, index) => [key, index]));
  tabNodes.sort((a, b) => (positions.get(String(a.key)) ?? tabOrder.length) - (positions.get(String(b.key)) ?? tabOrder.length));

  return (
    <div className="workspace-diff-topbar">
      {toolbarLeading}
      <div
        className="workspace-diff-tabs"
        role="tablist"
        aria-label={dockEditor ? "Open editor files" : "Right sidebar views"}
        ref={tabsRef}
        onKeyDown={handleTabListKeyDown}
      >
        {tabNodes}
        {additionalTabs}
      </div>
        <div className="workspace-diff-add-anchor" ref={addAnchorRef}>
          {!trainingView ? <button
            type="button"
            className={`workspace-diff-add-tab ${!onNewOverview && (addMenuOpen || searchOpen) ? "active" : ""}`}
            title="Add"
            aria-label={dockEditor ? "Editor actions" : onNewOverview ? "New tab" : "Add to right sidebar"}
            onClick={onNewOverview ?? onToggleAddMenu}
          >
            <Plus size={15} />
          </button> : null}
          {addMenuOpen && !trainingView && (
            <div className="workspace-diff-add-menu" role="menu">
              {onSelectOutputs ? <button type="button" role="menuitem" onClick={onSelectOutputs}><FileText size={14} /><span>Training</span><kbd /></button> : null}
              {onOpenSideChat ? (
                <button type="button" role="menuitem" onClick={onOpenSideChat}>
                  <MessageSquare size={14} />
                  <span>New task</span>
                  <kbd />
                </button>
              ) : null}
              <button type="button" role="menuitem" onClick={onSelectFiles}>
                <FolderOpen size={14} />
                <span>Files</span>
                <kbd />
              </button>
              {summaryAvailable && onSelectSummary ? (
                <button type="button" role="menuitem" onClick={onSelectSummary}>
                  <Info size={14} />
                  <span>Summary</span>
                  <kbd />
                </button>
              ) : null}
              <button type="button" role="menuitem" onClick={onOpenSearch}>
                <Search size={14} />
                <span>Open file</span>
                {dockEditor ? <kbd>Ctrl+P</kbd> : <kbd />}
              </button>
              {onOpenBrowser && !dockEditor ? (
                <button type="button" role="menuitem" onClick={onOpenBrowser}>
                  <Globe2 size={14} />
                  <span>Browser</span>
                  <kbd>Ctrl+I</kbd>
                </button>
              ) : null}
            </div>
          )}
          {searchOpen && (
            <div className="workspace-file-search-popover">
              <input
                autoFocus
                aria-label={searchScope ? `Search files in ${searchScope}` : "Search files"}
                placeholder="Search files"
                value={searchQuery}
                onChange={(event) => onSearchQueryChange(event.target.value)}
                onKeyDown={handleSearchKeyDown}
              />
              <span>{searchScope ?? "Files"}</span>
              <div className="workspace-file-search-results">
                {filteredFiles.length === 0 ? (
                  <small>{searchQuery.trim() ? "No matching files. Press Enter to check the path." : "Type to search for files"}</small>
                ) : (
                  filteredFiles.map((path) => (
                    <button type="button" key={path} onClick={() => onOpenFile(path)}>
                      {path}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      {visibleTab!=="outputs"&&(sourceSwitcher || sourceStatus) ? (
        <div className="workspace-diff-source-bar" aria-label="Workspace source">
          {sourceSwitcher ? (
            <div className="workspace-diff-source-toggle" role="group" aria-label="File source">
              {sourceSwitcher.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={sourceSwitcher.value === option.value ? "active" : ""}
                  aria-pressed={sourceSwitcher.value === option.value}
                  onClick={() => sourceSwitcher.onChange(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}
          {sourceStatus ? (
            <span className={`workspace-diff-source-status ${sourceStatus.tone}`}>
              {sourceStatus.label}
            </span>
          ) : null}
        </div>
      ) : null}
      {toolbarActions}
      {filePathMenu}
      {!dockEditor ? <button
        type="button"
        className="diff-icon-button"
        title={expanded ? "Restore files panel" : "Expand files panel"}
        aria-label={expanded ? "Restore files panel" : "Expand files panel"}
        onClick={onToggleExpanded}
      >
        {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button> : null}
    </div>
  );
}

export function WorkspaceDiffToolbar({
  inline = false,
  canCheckActiveFile,
  canSaveActiveFile,
  collapsed,
  editorControlsVisible,
  editorDiagnosticStatus,
  editorDiagnosticsChecking,
  hideWhiteSpace,
  loadFullFiles,
  menuOpen,
  renderMarkdown,
  showEditorCommandBar,
  showRenderMarkdownToggle,
  splitView,
  wordDiffs,
  wordWrap,
  onCopyGitApply,
  onEditorCheck,
  onEditorRedo,
  onEditorSave,
  onEditorUndo,
  onRefresh,
  onToggleCollapsed,
  onToggleEditorControlsVisible,
  onToggleHideWhiteSpace,
  onToggleLoadFullFiles,
  onToggleMenu,
  onToggleRenderMarkdown,
  onToggleSplitView,
  onToggleWordDiffs,
  onToggleWordWrap,
}: {
  inline?: boolean;
  canCheckActiveFile: boolean;
  canSaveActiveFile: boolean;
  collapsed: boolean;
  editorControlsVisible: boolean;
  editorDiagnosticStatus: EditorDiagnosticStatus | null;
  editorDiagnosticsChecking: boolean;
  hideWhiteSpace: boolean;
  loadFullFiles: boolean;
  menuOpen: boolean;
  renderMarkdown: boolean;
  showEditorCommandBar: boolean;
  showRenderMarkdownToggle: boolean;
  splitView: boolean;
  wordDiffs: boolean;
  wordWrap: boolean;
  onCopyGitApply: () => void;
  onEditorCheck: () => void;
  onEditorRedo: () => void;
  onEditorSave: () => void;
  onEditorUndo: () => void;
  onRefresh: () => void;
  onToggleCollapsed: () => void;
  onToggleEditorControlsVisible: () => void;
  onToggleHideWhiteSpace: () => void;
  onToggleLoadFullFiles: () => void;
  onToggleMenu: (open?: boolean) => void;
  onToggleRenderMarkdown: () => void;
  onToggleSplitView: () => void;
  onToggleWordDiffs: () => void;
  onToggleWordWrap: () => void;
}) {
  return (
    <div className={`workspace-diff-toolbar ${inline ? "inline" : ""}`}>
      <div className="workspace-diff-toolbar-actions">
        {showEditorCommandBar && (
          <div className="workspace-editor-command-bar" aria-label="Editor controls">
            <button
              type="button"
              className="diff-icon-button"
              title="Save file"
              aria-label="Save file"
              disabled={!canSaveActiveFile}
              onClick={onEditorSave}
            >
              <Save size={14} />
            </button>
            <button
              type="button"
              className="diff-icon-button"
              title="Undo"
              aria-label="Undo"
              onClick={onEditorUndo}
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="diff-icon-button"
              title="Redo"
              aria-label="Redo"
              onClick={onEditorRedo}
            >
              <Redo2 size={14} />
            </button>
            <button
              type="button"
              className="diff-icon-button"
              title="Check file"
              aria-label="Check file"
              disabled={!canCheckActiveFile}
              onClick={onEditorCheck}
            >
              {editorDiagnosticsChecking ? (
                <LoaderCircle className="spinning" size={14} />
              ) : (
                <CircleCheck size={14} />
              )}
            </button>
            {editorDiagnosticStatus && (
              <span className={`workspace-editor-diagnostic-chip ${editorDiagnosticStatus.severity}`}>
                {editorDiagnosticStatus.severity === "error" ||
                editorDiagnosticStatus.severity === "warning" ||
                editorDiagnosticStatus.severity === "unavailable" ? (
                  <CircleAlert size={13} />
                ) : (
                  <CircleCheck size={13} />
                )}
                <span>{editorDiagnosticStatus.label}</span>
              </span>
            )}
          </div>
        )}
        {showRenderMarkdownToggle && (
          <button
            type="button"
            className={`diff-icon-button ${renderMarkdown ? "active" : ""}`}
            title={renderMarkdown ? "Show Markdown source" : "Render Markdown"}
            aria-label={renderMarkdown ? "Show Markdown source" : "Render Markdown"}
            aria-pressed={renderMarkdown}
            onClick={onToggleRenderMarkdown}
          >
            <BookOpenText size={14} />
          </button>
        )}
        {/* The inline Editor toolbar keeps word wrap in its options menu, like VS Code's overflow actions. */}
        {!inline && <button
          type="button"
          className={`diff-icon-button ${wordWrap ? "active" : ""}`}
          title="Word wrap"
          aria-label="Word wrap"
          aria-pressed={wordWrap}
          onClick={onToggleWordWrap}
        >
          <WrapText size={14} />
        </button>}
        <div className="workspace-diff-menu-anchor">
          <button
            type="button"
            className="diff-icon-button"
            title="Diff options"
            aria-label="Diff options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => onToggleMenu()}
          >
            <MoreVertical size={15} />
          </button>
          {menuOpen && (
            <DiffOptionsMenu
              collapsed={collapsed}
              editorControlsVisible={editorControlsVisible}
              hideWhiteSpace={hideWhiteSpace}
              loadFullFiles={loadFullFiles}
              renderMarkdown={renderMarkdown}
              splitView={splitView}
              wordDiffs={wordDiffs}
              wordWrap={wordWrap}
              onClose={() => onToggleMenu(false)}
              onCopyGitApply={onCopyGitApply}
              onRefresh={onRefresh}
              onToggleCollapsed={onToggleCollapsed}
              onToggleEditorControlsVisible={onToggleEditorControlsVisible}
              onToggleHideWhiteSpace={onToggleHideWhiteSpace}
              onToggleLoadFullFiles={onToggleLoadFullFiles}
              onToggleRenderMarkdown={onToggleRenderMarkdown}
              onToggleSplitView={onToggleSplitView}
              onToggleWordDiffs={onToggleWordDiffs}
              onToggleWordWrap={onToggleWordWrap}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export type EditorDiagnosticStatus = {
  label: string;
  severity: "none" | "error" | "warning" | "info" | "unavailable";
};
