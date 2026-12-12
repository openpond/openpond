import { registerDesktopNavigationGuard } from "../labs/lab-primary-tab-state";
import { Code2 } from "../icons";
import { WorkspaceActionButton, WorkspaceFrame, WorkspaceHeader } from "../workspace/ui/WorkspaceFrame";
import { ErrorToast } from "../common/ErrorToast";
import { htmlContentPreviewUrl, htmlPreviewUrl, isHtmlFilePath } from "../../lib/html-preview";
import { useHydratedClientChoice } from "../../lib/client-choice-storage";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { RuntimeEvent, SidebarFileBookmark, SubagentLifecycleAction, WorkspaceDiffFile, WorkspaceDiffSummary, WorkspaceEditorPreferences, WorkspaceKind, WorkspaceLspActionResponse, WorkspaceLspDiagnostic, WorkspaceLspServerStatus } from "@openpond/contracts";
import { sha256 } from "@openpond/harness/common";
import { api, type ClientConnection } from "../../api";
import { useWorkspaceImageUrl } from "../../hooks/useWorkspaceImageUrl";
import { localFileWorkspaceId } from "../../lib/local-file-workspace";
import { DEFAULT_APP_PREFERENCES } from "../../lib/app-models";
import type { GoalRuntimeStatus } from "../../lib/goal-runtime";
import type { SubagentRuntimeStatus } from "../../lib/subagent-runtime";
import { isWorkspaceImagePath } from "../../lib/workspace-images";
import { ImageLightbox } from "../common/ImageLightbox";
import { GoalDetailsView, type GoalDetailsCreateRuntime } from "../goal/GoalDetailsView";
import { SandboxWorkspaceSummary } from "./SandboxWorkspaceSummary";
import { TrainingRunSidebarSummary, type TrainingSidebarSummary } from "../training/TrainingRunSidebarSummary";
import { WorkspaceDiffFiles } from "./WorkspaceDiffFiles";
import { WorkspaceFileExplorer } from "./WorkspaceFileExplorer";
import { useEditorViewPreference, WorkspaceDockedEditor, WorkspaceEditorSidebarToggle } from "./WorkspaceDockedEditor";
import { EditorDocumentProvider, editorDocumentKey } from "./EditorDocuments";
import { isProjectEditorPath, projectEditorKey, projectEditorTarget, type ProjectEditorRoot } from "./project-editor-path";
import { useWorkspaceFileBookmarks } from "./useWorkspaceFileBookmarks";
import { WorkspaceDiffTabs, WorkspaceDiffToolbar } from "./WorkspaceDiffPanelChrome";
import { filterEditorFiles, resolveScopedEditorFile } from "./workspace-editor-search";
import { FileLoadTracker } from "./file-load-tracker";
import { WorkspaceFileRefresh } from "./WorkspaceFileRefresh";
import { canSplitEditorFile, WorkspaceEditorDocumentHeading } from "./WorkspaceEditorDocumentHeading";
import { FilePreview } from "./WorkspaceFilePreview";
import { WorkspaceFileBookmarkActions } from "./WorkspaceFileBookmarkActions";
import { detailedWorkspaceFile, FILE_TRUNCATED_MARKER, hasCompleteWorkspaceText, readSandboxFile, sandboxChangedFiles, sandboxRepoFiles, sandboxSourceReadbackDiffFromEvents, saveSandboxFile, type EditorWorkspaceFile } from "./workspace-diff-file-model";
import type { WorkspaceMonacoEditorHandle, WorkspaceMonacoLspActionInput } from "./WorkspaceMonacoEditor";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import {
  AGENTS_OVERVIEW_TAB_ID,
  WORKSPACE_TEMPLATE_CONFIG_PATH,
  cloneWorkspaceDiffPanelViewState,
  defaultWorkspaceDiffPanelViewState,
  isDirectoryLikeDiffFile,
  isMarkdownPath,
  isDocumentPath,
  normalizeWorkspaceDiffPanelViewState,
  normalizeWorkspaceDiffPath,
  placeholderFile,
  workspaceDiffPanelViewStatesEqual,
  type DiffTab,
  type FileDraft,
  type SandboxFileSource,
  type WorkspaceDiffPanelViewState,
  type WorkspaceDiffOpenFileRequest,
  type WorkspaceDocumentOrigin,
  type WorkspaceDiffRefreshOptions,
  type WorkspaceDiffSourceLine,
  type WorkspaceDiffSideChatTab,
  type WorkspaceDiffTabRequest,
  type WorkspaceFileSourceSwitcher,
} from "./workspace-diff-panel-model";
import { editorDiagnosticStatus as resolveEditorDiagnosticStatus, readEditorControlsVisible, writeEditorControlsVisible } from "./workspace-diff-editor-state";

const WORKSPACE_DIFF_REFRESH_INTERVAL_MS = 3_000;
const SANDBOX_FILE_TREE_MAX_ENTRIES = 2_000;
const EMPTY_WORKSPACE_DIFF_FILES: WorkspaceDiffFile[] = [];
const EMPTY_REPO_FILES: string[] = [];
type FileDockSurfaces = {
  explorer: HTMLElement | null;
  editor: HTMLElement | null;
  editorVisible: boolean;
  /** The Files panel is open, so the Editor does not need its own copy of the file tree. */
  explorerVisible?: boolean;
  editorSwitcher: WorkspaceFileSourceSwitcher | null;
  editorAddFolder?: ReactNode;
  returnToOrigin: (origin: WorkspaceDocumentOrigin) => void;
  owner: string;
  projectRoots?: readonly ProjectEditorRoot[];
  revealEditor: () => void;
  sourceChangeGuard?: RefObject<(() => boolean) | null>;
  checkoutDrafts?: Map<string, Record<string, FileDraft>>;
  recoveryKey?: string;
  captureCheckoutDrafts?: boolean;
};

export function WorkspaceDiffPanel({
  appId,
  workspaceId,
  workspaceKind,
  connection,
  runtimeEvents,
  diff,
  editorPreferences,
  loading,
  workspaceName,
  workspaceInitialized,
  workspaceError,
  expanded,
  visible = true,
  onHide,
  dockTool,
  dockSurfaces,
  fileRootPath,
  filesWithPreview = false,
  openFileRequest,
  readOnly = false,
  sideChatTabs,
  sourceSwitcher,
  tabRequest,
  renderOutputs,
  outputsLabel,
  additionalTabs,
  viewState,
  onRefresh,
  onResizeStart,
  onToggleExpanded,
  onOpenBrowser,
  onOpenSource,
  onOpenBrowserUrl,
  onViewStateChange,
  onCloseSideChat,
  onOpenSideChat,
  onSelectSideChat,
  goalDetails,
  sandboxFileSource,
  trainingSummary,
  sidebarFileBookmarks = [],
  sidebarFileSourceSessionId = null,
  onSetSidebarFileStatus,
  addProjectFolder,
  scopedProjectFolder = false,
}: {
  appId: string | null;
  workspaceId: string | null;
  workspaceKind: WorkspaceKind | null;
  connection: ClientConnection | null;
  runtimeEvents?: RuntimeEvent[];
  diff: WorkspaceDiffSummary | null;
  editorPreferences?: WorkspaceEditorPreferences | null;
  loading: boolean;
  workspaceName: string | null;
  workspaceInitialized: boolean;
  workspaceError: string | null;
  expanded: boolean;
  visible?: boolean;
  onHide?: () => void;
  dockTool?: "files" | "details";
  dockSurfaces?: FileDockSurfaces;
  fileRootPath?: string | null;
  filesWithPreview?: boolean;
  openFileRequest?: WorkspaceDiffOpenFileRequest | null;
  readOnly?: boolean;
  sideChatTabs?: WorkspaceDiffSideChatTab[];
  sourceSwitcher?: WorkspaceFileSourceSwitcher | null;
  tabRequest?: WorkspaceDiffTabRequest | null;
  renderOutputs?: (onOpenFile: () => void, tabId: number) => ReactNode;
  outputsLabel?: string;
  additionalTabs?: ReactNode;
  viewState?: WorkspaceDiffPanelViewState | null;
  onRefresh: (options?: WorkspaceDiffRefreshOptions) => Promise<void> | void;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleExpanded: () => void;
  onOpenBrowser?: () => void;
  onOpenSource?: (path: string, target?: WorkspaceDiffSourceLine) => void;
  onOpenBrowserUrl: (href: string, options?: { newTab?: boolean }) => void;
  onViewStateChange?: (state: WorkspaceDiffPanelViewState) => void;
  onCloseSideChat?: (panelId: string) => void;
  onOpenSideChat?: () => void;
  onSelectSideChat?: (panelId: string) => void;
  goalDetails?: WorkspaceGoalDetails | null;
  sandboxFileSource?: SandboxFileSource | null;
  trainingSummary?: TrainingSidebarSummary | null;
  sidebarFileBookmarks?: SidebarFileBookmark[];
  sidebarFileSourceSessionId?: string | null;
  onSetSidebarFileStatus?: (
    file: SidebarFileBookmark,
    status: "pinned" | "saved_for_later" | "none",
  ) => void;
  addProjectFolder?: ReactNode;
  scopedProjectFolder?: boolean;
}) {
  return (
    <WorkspaceDiffPanelInner
      appId={appId}
      workspaceId={workspaceId}
      workspaceKind={workspaceKind}
      connection={connection}
      runtimeEvents={runtimeEvents ?? []}
      diff={diff}
      editorPreferences={editorPreferences ?? null}
      loading={loading}
      workspaceName={workspaceName}
      workspaceInitialized={workspaceInitialized}
      workspaceError={workspaceError}
      expanded={expanded}
      visible={visible}
      onHide={onHide}
      dockTool={dockTool}
      dockSurfaces={dockSurfaces}
      fileRootPath={fileRootPath ?? null}
      filesWithPreview={filesWithPreview}
      openFileRequest={openFileRequest}
      readOnly={readOnly}
      sideChatTabs={sideChatTabs ?? []}
      sourceSwitcher={sourceSwitcher ?? null}
      tabRequest={tabRequest ?? null}
      additionalTabs={additionalTabs}
      renderOutputs={renderOutputs ?? null}
      outputsLabel={outputsLabel}
      viewState={viewState ?? null}
      onRefresh={onRefresh}
      onResizeStart={onResizeStart}
      onToggleExpanded={onToggleExpanded}
      onOpenBrowser={onOpenBrowser}
      onOpenSource={onOpenSource}
      onOpenBrowserUrl={onOpenBrowserUrl}
      onViewStateChange={onViewStateChange}
      onCloseSideChat={onCloseSideChat}
      onOpenSideChat={onOpenSideChat}
      onSelectSideChat={onSelectSideChat}
      goalDetails={goalDetails ?? null}
      sandboxFileSource={sandboxFileSource ?? null}
      trainingSummary={trainingSummary ?? null}
      sidebarFileBookmarks={sidebarFileBookmarks}
      sidebarFileSourceSessionId={sidebarFileSourceSessionId}
      onSetSidebarFileStatus={onSetSidebarFileStatus}
      addProjectFolder={addProjectFolder}
      scopedProjectFolder={scopedProjectFolder}
    />
  );
}

type WorkspaceGoalDetails = {
  active: boolean;
  createRuntime: GoalDetailsCreateRuntime | null;
  goalRuntime: GoalRuntimeStatus | null;
  subagentRuntime: SubagentRuntimeStatus | null;
};

function sourceStatusForDiff({
  changedFiles,
  checkpointStatus,
  dirty,
  error,
  loading,
  preservedReadback,
  sandboxMode,
  sourcePending,
}: {
  changedFiles: number;
  checkpointStatus: { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null;
  dirty: boolean;
  error: string | null;
  loading: boolean;
  preservedReadback: boolean;
  sandboxMode: boolean;
  sourcePending: boolean;
}): { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null {
  if (sourcePending) return { label: "sandbox pending", tone: "loading" };
  if (loading) return { label: "refreshing", tone: "loading" };
  if (sandboxMode && preservedReadback && checkpointStatus) return checkpointStatus;
  if (error) return { label: "status unavailable", tone: "error" };
  if (sandboxMode && checkpointStatus?.tone === "error") return checkpointStatus;
  if (sandboxMode && checkpointStatus && !dirty && changedFiles === 0) return checkpointStatus;
  if (dirty || changedFiles > 0) {
    const count = Math.max(1, changedFiles);
    const noun = count === 1 ? "change" : "changes";
    return {
      label: sandboxMode ? `${count} unpreserved ${noun}` : `${count} local ${noun}`,
      tone: "dirty",
    };
  }
  return { label: sandboxMode ? "sandbox clean" : "local clean", tone: "clean" };
}

function latestSandboxCheckpointStatus(
  runtimeEvents: RuntimeEvent[],
  sandboxId: string | null,
): { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null {
  if (!sandboxId) return null;
  for (let index = runtimeEvents.length - 1; index >= 0; index -= 1) {
    const item = runtimeEvents[index];
    if (item?.name !== "workspace_action_result") continue;
    const data = item.data && typeof item.data === "object" && !Array.isArray(item.data)
      ? item.data as Record<string, unknown>
      : null;
    const preservation = data?.sourcePreservation && typeof data.sourcePreservation === "object" && !Array.isArray(data.sourcePreservation)
      ? data.sourcePreservation as Record<string, unknown>
      : null;
    if (preservation?.attempted !== true) continue;
    if (preservation.sandboxId !== sandboxId) continue;
    if (preservation.ok !== true) return { label: "checkpoint failed", tone: "error" };
    if (preservation.preserved === true) return { label: "checkpoint saved", tone: "clean" };
    return { label: "checkpoint clean", tone: "clean" };
  }
  return null;
}

function folderPathAncestors(path: string): string[] {
  const parts = path.split("/").filter(Boolean);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

function WorkspaceDiffPanelInner({
  appId,
  workspaceId,
  workspaceKind,
  connection,
  runtimeEvents,
  diff,
  editorPreferences,
  loading,
  workspaceName,
  workspaceInitialized,
  workspaceError,
  expanded,
  visible,
  onHide,
  dockTool,
  dockSurfaces,
  fileRootPath,
  filesWithPreview,
  openFileRequest,
  readOnly,
  sideChatTabs,
  sourceSwitcher,
  tabRequest,
  renderOutputs,
  outputsLabel,
  additionalTabs,
  viewState,
  onRefresh,
  onResizeStart,
  onToggleExpanded,
  onOpenBrowser,
  onOpenSource,
  onOpenBrowserUrl,
  onViewStateChange,
  onCloseSideChat,
  onOpenSideChat,
  onSelectSideChat,
  goalDetails,
  sandboxFileSource,
  trainingSummary,
  sidebarFileBookmarks,
  sidebarFileSourceSessionId,
  onSetSidebarFileStatus,
  addProjectFolder,
  scopedProjectFolder,
}: {
  appId: string | null;
  workspaceId: string | null;
  workspaceKind: WorkspaceKind | null;
  connection: ClientConnection | null;
  runtimeEvents: RuntimeEvent[];
  diff: WorkspaceDiffSummary | null;
  editorPreferences: WorkspaceEditorPreferences | null;
  loading: boolean;
  workspaceName: string | null;
  workspaceInitialized: boolean;
  workspaceError: string | null;
  expanded: boolean;
  visible: boolean;
  onHide?: () => void;
  dockTool?: "files" | "details";
  dockSurfaces?: FileDockSurfaces;
  fileRootPath: string | null;
  filesWithPreview: boolean;
  openFileRequest?: WorkspaceDiffOpenFileRequest | null;
  readOnly: boolean;
  sideChatTabs: WorkspaceDiffSideChatTab[];
  sourceSwitcher: WorkspaceFileSourceSwitcher | null;
  tabRequest: WorkspaceDiffTabRequest | null;
  renderOutputs: ((onOpenFile: () => void, tabId: number) => ReactNode) | null;
  outputsLabel?: string;
  additionalTabs?: ReactNode;
  viewState: WorkspaceDiffPanelViewState | null;
  onRefresh: (options?: WorkspaceDiffRefreshOptions) => Promise<void> | void;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleExpanded: () => void;
  onOpenBrowser?: () => void;
  onOpenSource?: (path: string, target?: WorkspaceDiffSourceLine) => void;
  onOpenBrowserUrl: (href: string, options?: { newTab?: boolean }) => void;
  onViewStateChange?: (state: WorkspaceDiffPanelViewState) => void;
  onCloseSideChat?: (panelId: string) => void;
  onOpenSideChat?: () => void;
  onSelectSideChat?: (panelId: string) => void;
  goalDetails: WorkspaceGoalDetails | null;
  sandboxFileSource: SandboxFileSource | null;
  trainingSummary: TrainingSidebarSummary | null;
  sidebarFileBookmarks: SidebarFileBookmark[];
  sidebarFileSourceSessionId: string | null;
  onSetSidebarFileStatus?: (
    file: SidebarFileBookmark,
    status: "pinned" | "saved_for_later" | "none",
  ) => void;
  addProjectFolder?: ReactNode;
  scopedProjectFolder: boolean;
}) {
  const initialViewState = viewState ?? defaultWorkspaceDiffPanelViewState();
  const toast = useAppToast();
  const recoveryKey = dockSurfaces?.recoveryKey;
  const checkoutDrafts = dockSurfaces?.checkoutDrafts;
  const [recoveredDrafts] = useState(() => recoveryKey ? checkoutDrafts?.get(recoveryKey) : undefined);
  const preserveCheckoutDrafts = Boolean(dockSurfaces?.captureCheckoutDrafts || recoveredDrafts);
  const lastRecoveryCopy = useRef(recoveredDrafts);
  const [filesTabOpen, setFilesTabOpen] = useState(!renderOutputs || tabRequest?.tab === "files" || initialViewState.filesTabOpen);
  const [fileSidebarOpen, setFileSidebarOpen] = useState(true);
  const explorerVisible = dockSurfaces?.explorerVisible;
  useEffect(() => {
    if (explorerVisible !== undefined) setFileSidebarOpen(!explorerVisible);
  }, [explorerVisible]);
  const fileSidebarId = useId();
  const fileSidebarToggle = useRef<HTMLButtonElement>(null);
  const [overviewTabs, setOverviewTabs] = useState<number[]>(initialViewState.overviewTabs);
  const [activeOverviewId, setActiveOverviewId] = useState(initialViewState.activeOverviewId);
  const nextOverviewId = useRef(Math.max(0, ...initialViewState.overviewTabs) + 1);
  const [tabOrder, setTabOrder] = useState<string[]>(initialViewState.tabOrder);
  const [activeTab, setActiveTab] = useState<DiffTab>(tabRequest?.tab ?? (recoveredDrafts ? "file" : initialViewState.activeTab));
  const [menuOpen, setMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [openFilePaths, setOpenFilePaths] = useState<string[]>(() => recoveredDrafts ? Object.keys(recoveredDrafts) : [...initialViewState.openFilePaths]);
  const [selectedPath, setSelectedPath] = useState<string | null>(() => recoveredDrafts ? Object.keys(recoveredDrafts)[0] ?? null : initialViewState.selectedPath);
  const [besidePath, setBesidePath] = useState<string | null>(null);
  const [focusedEditorView, setFocusedEditorView] = useState("primary");
  const [navigation, setNavigation] = useState<Pick<WorkspaceDiffOpenFileRequest, "id" | "path" | "range"> | null>(null);
  const [documentDetails, setDocumentDetails] = useState<Record<string, Pick<WorkspaceDiffOpenFileRequest, "origin" | "documentLabel" | "documentRevision">>>({});
  const [wordWrap, setWordWrap] = useEditorViewPreference("word-wrap", false, Boolean(dockSurfaces));
  const [collapsed, setCollapsed] = useState(false);
  const [loadFullFiles, setLoadFullFiles] = useState(Boolean(dockSurfaces));
  const [renderMarkdown, setRenderMarkdown] = useEditorViewPreference("markdown-reader", !dockSurfaces, Boolean(dockSurfaces));
  const [editorControlsVisible, setEditorControlsVisible] = useState(readEditorControlsVisible);
  useHydratedClientChoice(() => setEditorControlsVisible(readEditorControlsVisible()));
  const [wordDiffs, setWordDiffs] = useState(false);
  const [hideWhiteSpace, setHideWhiteSpace] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [loadedFiles, setLoadedFiles] = useState<Record<string, EditorWorkspaceFile>>({});
  const providedLoads = useRef(new FileLoadTracker());
  const [providedSandboxIds, setProvidedSandboxIds] = useState<Record<string, string | null>>({});
  const [providedFilePaths, setProvidedFilePaths] = useState<Set<string>>(
    () => new Set()
  );
  const [providedImageUrlsByPath, setProvidedImageUrlsByPath] = useState<
    Record<string, string>
  >({});
  const [fileDrafts, setRenderedFileDrafts] = useState<Record<string, FileDraft>>(() => recoveredDrafts ?? {});
  const fileDraftsRef = useRef(fileDrafts);
  const setFileDrafts = useCallback((update: (current: Record<string, FileDraft>) => Record<string, FileDraft>) => {
    const current = fileDraftsRef.current;
    const next = update(current);
    if (next === current) return;
    fileDraftsRef.current = next;
    setRenderedFileDrafts(next);
    // A save from a closed editor can finish after another panel recovers the same folder.
    if (preserveCheckoutDrafts && checkoutDrafts && recoveryKey && checkoutDrafts.get(recoveryKey) === lastRecoveryCopy.current) {
      const dirty = Object.entries(next).filter(([, draft]) => draft.content !== draft.savedContent);
      if (dirty.length) {
        const copy = Object.fromEntries(dirty);
        checkoutDrafts.set(recoveryKey, copy);
        lastRecoveryCopy.current = copy;
      } else {
        checkoutDrafts.delete(recoveryKey);
        lastRecoveryCopy.current = undefined;
      }
    }
  }, [checkoutDrafts, preserveCheckoutDrafts, recoveryKey]);
  const [expandedFileTreeFolders, setExpandedFileTreeFolders] = useState<Set<string>>(() => new Set());
  const [sandboxDiff, setSandboxDiff] = useState<WorkspaceDiffSummary | null>(null);
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [lspDiagnosticsByPath, setLspDiagnosticsByPath] = useState<Record<string, WorkspaceLspDiagnostic[]>>({});
  const [lspServersByPath, setLspServersByPath] = useState<Record<string, WorkspaceLspServerStatus[]>>({});
  const [lspCheckingPath, setLspCheckingPath] = useState<string | null>(null);
  const [fileLoadingPath, setFileLoadingPath] = useState<string | null>(null);
  const [htmlPreviewError, setHtmlPreviewError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  useErrorToast(workspaceError, { prefix: "Workspace" });
  useErrorToast(sandboxError, { prefix: "Sandbox files" });
  const [fileReloadRequest, setFileReloadRequest] = useState<{ id: number; path: string } | null>(null);
  const [fileSaveErrors, setFileSaveErrors] = useState<Record<string, string>>({});
  const [savingPath, setSavingPath] = useState<string | null>(null);
  const [previewImagePath, setPreviewImagePath] = useState<string | null>(null);
  const [templateConfigPath, setTemplateConfigPath] = useState<string | null>(null);
  const activeEditorPreferences = editorPreferences ?? DEFAULT_APP_PREFERENCES.editor;
  const loadedFilesRef = useRef(loadedFiles);
  const appliedViewStateRef = useRef<WorkspaceDiffPanelViewState>(cloneWorkspaceDiffPanelViewState(initialViewState));
  const reportedViewStateRef = useRef<WorkspaceDiffPanelViewState>(cloneWorkspaceDiffPanelViewState(initialViewState));
  const lastOpenFileRequestIdRef = useRef<number | null>(null);
  const refreshRef = useRef(onRefresh);
  const refreshBusyRef = useRef(false);
  const savingPathRef = useRef<string | null>(null);
  const lspRequestSeqRef = useRef(0);
  const lspAbortControllerRef = useRef<AbortController | null>(null);
  const editorHandleRef = useRef<WorkspaceMonacoEditorHandle | null>(null);
  const sandboxId = sandboxFileSource?.sandboxId?.trim() || null;
  const sandboxMode = Boolean(sandboxFileSource);
  const summaryAvailable = Boolean(trainingSummary) || (sandboxMode && Boolean(sandboxId));
  const projectRoots = dockSurfaces?.projectRoots;
  const activeEditorRoot = projectRoots?.find(root => root.value === appId);
  const mountedRef = useRef(false);
  useLayoutEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const sourceKey = sandboxMode ? `sandbox:${sandboxId ?? "pending"}` : `workspace:${projectRoots ? dockSurfaces?.owner : appId ?? "none"}`;
  const canOpenRequestedFile = sandboxMode ? Boolean(sandboxId) : Boolean(appId || (connection && openFileRequest && localFileWorkspaceId(openFileRequest.path)));
  const previousSourceKeyRef = useRef(sourceKey);
  const hasGoalDetails = Boolean(goalDetails?.createRuntime || goalDetails?.goalRuntime || goalDetails?.subagentRuntime);
  const refreshSandboxWorkspace = useCallback(
    async (options: WorkspaceDiffRefreshOptions = {}) => {
      if (!sandboxMode) return;
      if (!connection) {
        setSandboxDiff(null);
        setSandboxError("OpenPond App server is not connected.");
        return;
      }
      if (!sandboxId) {
        setSandboxDiff(null);
        setSandboxError(null);
        return;
      }

      if (!options.silent) setSandboxLoading(true);
      try {
        const [filesResult, statusResult, diffResult] = await Promise.allSettled([
          api.sandboxFiles(connection, sandboxId, { recursive: true, maxEntries: SANDBOX_FILE_TREE_MAX_ENTRIES }),
          api.sandboxGitStatus(connection, sandboxId),
          api.sandboxGitDiff(connection, sandboxId, {}),
        ]);

        if (filesResult.status === "rejected") throw filesResult.reason;

        const repoFiles = sandboxRepoFiles(filesResult.value.files);
        const gitStatus = statusResult.status === "fulfilled" ? statusResult.value.status : null;
        const gitDiff = diffResult.status === "fulfilled" ? diffResult.value.diff : null;
        const files = sandboxChangedFiles(gitDiff, gitStatus);
        const additions = files.reduce((sum, file) => sum + file.additions, 0);
        const deletions = files.reduce((sum, file) => sum + file.deletions, 0);

        setSandboxDiff({
          appId: sandboxId,
          repoPath: "",
          initialized: true,
          dirty: gitStatus ? !gitStatus.clean : files.length > 0,
          filesChanged: files.length,
          additions,
          deletions,
          repoFiles,
          files,
          error: null,
          updatedAt: new Date().toISOString(),
        });
        setSandboxError(null);
      } catch (error) {
        setSandboxDiff(null);
        setSandboxError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!options.silent) setSandboxLoading(false);
      }
    },
    [connection, sandboxId, sandboxMode],
  );

  const sandboxSourceReadbackDiff = useMemo(
    () => sandboxSourceReadbackDiffFromEvents(runtimeEvents, sandboxId),
    [runtimeEvents, sandboxId],
  );
  const sandboxDiffHasInspectableFiles = Boolean(
    sandboxDiff && ((sandboxDiff.files?.length ?? 0) > 0 || (sandboxDiff.repoFiles?.length ?? 0) > 0),
  );
  const usingSandboxSourceReadback = sandboxMode && !sandboxDiffHasInspectableFiles && Boolean(sandboxSourceReadbackDiff);
  const displayDiff = sandboxMode
    ? sandboxDiffHasInspectableFiles
      ? sandboxDiff
      : sandboxSourceReadbackDiff ?? sandboxDiff
    : diff;
  const workspaceRootPath = displayDiff?.repoPath ?? null;
  const checkpointStatus = useMemo(
    () => latestSandboxCheckpointStatus(runtimeEvents, sandboxId),
    [runtimeEvents, sandboxId],
  );
  const rawFiles = displayDiff?.files ?? EMPTY_WORKSPACE_DIFF_FILES;
  const currentDiffFileByPath = useMemo(() => {
    const byPath = new Map<string, EditorWorkspaceFile>();
    for (const file of rawFiles) {
      const key = activeEditorRoot ? projectEditorKey(activeEditorRoot, normalizeWorkspaceDiffPath(file.path)) : file.path;
      if (key) byPath.set(key, file);
    }
    return byPath;
  }, [activeEditorRoot, rawFiles]);
  const displayDiffFileByPath = currentDiffFileByPath;
  const baseRepoFiles: string[] = displayDiff?.repoFiles ?? (rawFiles.length > 0
    ? rawFiles.map((file) => file.path)
    : EMPTY_REPO_FILES);
  const files = useMemo(
    () => rawFiles.filter((file) => !isDirectoryLikeDiffFile(file, baseRepoFiles)),
    [baseRepoFiles, rawFiles]
  );
  const repoFiles = useMemo(
    () =>
      templateConfigPath && !baseRepoFiles.includes(templateConfigPath)
        ? [templateConfigPath, ...baseRepoFiles]
        : baseRepoFiles,
    [baseRepoFiles, templateConfigPath]
  );
  const openFiles = useMemo(
    () =>
      openFilePaths
        .map(path => ({ ...(currentDiffFileByPath.get(path) ?? loadedFiles[path] ?? placeholderFile(path)), path })),
    [currentDiffFileByPath, loadedFiles, openFilePaths]
  );
  const openFileContentByPath = useMemo(() => {
    const next: Record<string, string> = {};
    for (const path of openFilePaths) {
      if (providedFilePaths.has(path) || isWorkspaceImagePath(path) || isDocumentPath(path)) continue;
      const file = detailedWorkspaceFile(currentDiffFileByPath.get(path), loadedFiles[path], displayDiffFileByPath.get(path), path);
      if (!file.snapshotRevision && hasCompleteWorkspaceText(file)) next[path] = file.content;
    }
    return next;
  }, [currentDiffFileByPath, displayDiffFileByPath, loadedFiles, openFilePaths, providedFilePaths]);
  const dirtyFilePaths = useMemo(() => {
    const paths = new Set<string>();
    for (const [path, draft] of Object.entries(fileDrafts)) {
      if (draft.content !== draft.savedContent) paths.add(path);
    }
    return paths;
  }, [fileDrafts]);
  const hasUnsavedFiles = dirtyFilePaths.size > 0;
  const sourceChangeGuard = dockSurfaces?.sourceChangeGuard;
  const confirmSourceChange = useCallback(() => !hasUnsavedFiles ||
    window.confirm("Switch file sources with unsaved edits? The current editor tabs will close."), [hasUnsavedFiles]);
  useEffect(() => {
    if (!sourceChangeGuard) return;
    sourceChangeGuard.current = confirmSourceChange;
    return () => { if (sourceChangeGuard.current === confirmSourceChange) sourceChangeGuard.current = null; };
  }, [sourceChangeGuard, confirmSourceChange]);
  useEffect(() => {
    if (dirtyFilePaths.size === 0) return;
    return registerDesktopNavigationGuard((destination, changingProject) => {
      if (!changingProject && destination === `${location.pathname}${location.search}${location.hash}`) return true;
      return window.confirm("Leave with unsaved file changes? Changes can be lost when this workspace closes.");
    });
  }, [dirtyFilePaths]);
  const filteredFiles = useMemo(() => filterEditorFiles(repoFiles, searchQuery, activeEditorRoot?.folder), [repoFiles, searchQuery, activeEditorRoot?.folder]);
  const searchScope = useRef<string | null>(null);
  searchScope.current = searchOpen ? JSON.stringify([appId, searchQuery]) : null;
  const openFileSearch = () => {
    setAddMenuOpen(false);
    if (!dockSurfaces || dockSurfaces.editorSwitcher?.options.some(folder => folder.value === appId)) setSearchOpen(true);
    else toast?.("Open a folder in the Editor to search its files.", "info");
  };
  const currentViewState = useMemo<WorkspaceDiffPanelViewState>(
    () => ({
      activeTab,
      openFilePaths,
      selectedPath,
      filesTabOpen,
      overviewTabs,
      activeOverviewId,
      tabOrder,
    }),
    [activeTab, openFilePaths, selectedPath, filesTabOpen, overviewTabs, activeOverviewId, tabOrder],
  );

  useEffect(() => {
    loadedFilesRef.current = loadedFiles;
  }, [loadedFiles]);

  useEffect(() => {
    setFileDrafts((current) => {
      let changed = false;
      const next = { ...current };
      const openPaths = new Set(openFilePaths);
      const diffUpdatedAt = diff?.updatedAt ? Date.parse(diff.updatedAt) : null;

      for (const [path, draft] of Object.entries(next)) {
        if (openPaths.has(path) || draft.content !== draft.savedContent) continue;
        delete next[path];
        changed = true;
      }

      for (const [path, content] of Object.entries(openFileContentByPath)) {
        const draft = next[path];
        if (!draft) {
          next[path] = { content, savedContent: content };
          changed = true;
          continue;
        }
        if (draft.content === draft.savedContent && draft.savedContent !== content) {
          if (draft.savedAt && (diffUpdatedAt === null || diffUpdatedAt < draft.savedAt)) continue;
          next[path] = { content, savedContent: content };
          changed = true;
        }
      }

      return changed ? next : current;
    });
  }, [diff?.updatedAt, openFileContentByPath, openFilePaths]);

  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  // The initial file request and layout hydration can run in the same commit.
  // Keep the request authoritative through effect replay until its tabs mount.
  const openingRequestedFile = Boolean(visible && openFileRequest &&
    (openFileRequest.file || canOpenRequestedFile) &&
    lastOpenFileRequestIdRef.current !== openFileRequest.id);
  useEffect(() => {
    if (!viewState || openingRequestedFile) return;
    const next = normalizeWorkspaceDiffPanelViewState(viewState, workspaceRootPath);
    if (providedFilePaths.size > 0) {
      appliedViewStateRef.current = next;
      return;
    }
    if (workspaceDiffPanelViewStatesEqual(appliedViewStateRef.current, next)) return;
    appliedViewStateRef.current = next;
    reportedViewStateRef.current = next;
    // Workspace hydration must not displace the explicit New tab request.
    setActiveTab(current => tabRequest?.tab === "outputs" && current === "outputs" ? current : next.activeTab);
    setOpenFilePaths(next.openFilePaths);
    setSelectedPath(next.selectedPath);
    setFilesTabOpen(!renderOutputs || next.filesTabOpen);
    setOverviewTabs(next.overviewTabs);
    setActiveOverviewId(next.activeOverviewId);
    setTabOrder(next.tabOrder);
    nextOverviewId.current = Math.max(0, ...next.overviewTabs) + 1;
  }, [viewState, workspaceRootPath, tabRequest?.tab, providedFilePaths, openingRequestedFile]);

  useEffect(() => {
    if (openingRequestedFile || providedFilePaths.size > 0) return;
    if (workspaceDiffPanelViewStatesEqual(reportedViewStateRef.current, currentViewState)) return;
    const next = cloneWorkspaceDiffPanelViewState(currentViewState);
    reportedViewStateRef.current = next;
    appliedViewStateRef.current = next;
    onViewStateChange?.(next);
  }, [currentViewState, onViewStateChange, providedFilePaths, openingRequestedFile]);

  useEffect(() => {
    if (!visible || readOnly || sandboxMode || !connection || !appId || !workspaceInitialized || diff || workspaceError) return;
    if (refreshBusyRef.current) return;

    refreshBusyRef.current = true;
    void Promise.resolve(refreshRef.current({ silent: true }))
      .catch(() => {
        // refreshWorkspaceDiff already surfaces errors in the app error state.
      })
      .finally(() => {
        refreshBusyRef.current = false;
      });
  }, [appId, connection, diff, readOnly, sandboxMode, visible, workspaceError, workspaceInitialized]);

  useEffect(() => {
    if (previousSourceKeyRef.current !== sourceKey) {
      previousSourceKeyRef.current = sourceKey;
      lspAbortControllerRef.current?.abort(new Error("lsp_diagnostics_source_changed"));
      lspAbortControllerRef.current = null;
      // Explicit local file tabs own their location. Project hydration or a
      // workspace switch must not erase an in-flight preview from this chat.
      const retained = new Set([...providedFilePaths].filter(path => localFileWorkspaceId(path) && providedSandboxIds[path] === null));
      setOpenFilePaths(current => current.filter(path => retained.has(path)));
      setSelectedPath(current => current && retained.has(current) ? current : null);
      setLoadedFiles(current => Object.fromEntries(Object.entries(current).filter(([path]) => retained.has(path))));
      setProvidedFilePaths(retained);
      setProvidedSandboxIds(current => Object.fromEntries(Object.entries(current).filter(([path]) => retained.has(path))));
      providedLoads.current.retain(retained);
      setProvidedImageUrlsByPath(current => Object.fromEntries(Object.entries(current).filter(([path]) => retained.has(path))));
      setFileDrafts(() => ({}));
      setExpandedFileTreeFolders(new Set());
      setSandboxDiff(null);
      setSandboxError(null);
      setSandboxLoading(false);
      setLspDiagnosticsByPath({});
      setLspServersByPath({});
      setLspCheckingPath(null);
      setFileLoadingPath(current => current && retained.has(current) ? current : null);
      setFileError(null);
      setFileReloadRequest(null);
      setFileSaveErrors({});
      savingPathRef.current = null;
      setSavingPath(null);
      setPreviewImagePath(null);
      setTemplateConfigPath(null);
    }
    return () => {
      lspAbortControllerRef.current?.abort(new Error("lsp_diagnostics_unmounted"));
      lspAbortControllerRef.current = null;
    };
  }, [sourceKey]);

  useEffect(() => {
    if (!visible || !openFileRequest || lastOpenFileRequestIdRef.current === openFileRequest.id) return;
    if (!openFileRequest.file && !canOpenRequestedFile) return;
    lastOpenFileRequestIdRef.current = openFileRequest.id;
    if (openFileRequest.file) {
      openProvidedFile(openFileRequest.file, openFileRequest.imageUrl, openFileRequest.source, openFileRequest);
      return;
    }
    const path = editorPath(openFileRequest.path, openFileRequest.exactPath);
    revealFileRange(openFileRequest, path);
    rememberDocumentOrigin(openFileRequest, path);
    openFile(openFileRequest.path, { source: openFileRequest.source || Boolean(openFileRequest.range), exact: openFileRequest.exactPath });
  }, [canOpenRequestedFile, openFileRequest, visible]);

  useEffect(() => {
    if (!visible || !sandboxMode) return undefined;
    void refreshSandboxWorkspace();
    if (!connection || !sandboxId) return undefined;

    let disposed = false;
    async function refresh() {
      if (disposed || refreshBusyRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshBusyRef.current = true;
      try {
        await refreshSandboxWorkspace({ silent: true });
      } finally {
        refreshBusyRef.current = false;
      }
    }

    const intervalId = window.setInterval(() => {
      void refresh();
    }, WORKSPACE_DIFF_REFRESH_INTERVAL_MS);
    const refreshOnFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", refreshOnFocus);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [connection, refreshSandboxWorkspace, sandboxId, sandboxMode, visible]);

  useEffect(() => {
    if (!visible || readOnly || sandboxMode || !connection || !appId || !workspaceInitialized) return undefined;

    let disposed = false;
    async function refresh() {
      if (disposed || refreshBusyRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshBusyRef.current = true;
      try {
        await refreshRef.current({ silent: true });
      } catch {
        // refreshWorkspaceDiff already surfaces errors in the app error state.
      } finally {
        refreshBusyRef.current = false;
      }
    }

    const intervalId = window.setInterval(() => {
      void refresh();
    }, WORKSPACE_DIFF_REFRESH_INTERVAL_MS);
    const refreshOnFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", refreshOnFocus);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [appId, connection, readOnly, sandboxMode, visible, workspaceInitialized]);

  useEffect(() => {
    if (sandboxMode || !connection || !appId || workspaceKind === "local_project") {
      setTemplateConfigPath(null);
      return undefined;
    }
    let cancelled = false;
    api
      .workspaceTemplateConfig(connection, appId)
      .then((config) => {
        if (!cancelled) setTemplateConfigPath(config.exists ? config.configPath ?? WORKSPACE_TEMPLATE_CONFIG_PATH : null);
      })
      .catch(() => {
        if (!cancelled) setTemplateConfigPath(null);
      });
    return () => {
      cancelled = true;
    };
  }, [appId, connection, sandboxMode, workspaceKind]);

  useEffect(() => {
    if (!selectedPath || repoFiles.includes(selectedPath) || openFilePaths.includes(selectedPath)) return;
    setSelectedPath(files[0]?.path ?? null);
  }, [files, openFilePaths, repoFiles, selectedPath]);

  useEffect(() => {
    if (goalDetails?.active && hasGoalDetails) setActiveTab("goal");
  }, [goalDetails?.active, hasGoalDetails]);

  useEffect(() => {
    if (!tabRequest) return;
    if (tabRequest.tab === "files") openFilesTab();
    if (tabRequest.tab === "outputs") {
      if (tabRequest.overview === "agents") {
        setOverviewTabs(current => current.includes(AGENTS_OVERVIEW_TAB_ID) ? current : [...current,AGENTS_OVERVIEW_TAB_ID]);
        setActiveOverviewId(AGENTS_OVERVIEW_TAB_ID);
        setTabOrder(current => current.includes(`overview-${AGENTS_OVERVIEW_TAB_ID}`) ? current : [...current,`overview-${AGENTS_OVERVIEW_TAB_ID}`]);
      } else if (tabRequest.overview === "experiments") {
        setOverviewTabs(current => current.includes(-1) ? current : [...current, -1]);
        setActiveOverviewId(-1);
        setTabOrder(current => current.includes("overview--1") ? current : [...current, "overview--1"]);
      } else if (tabRequest.overview === "new") {
        const id = overviewTabs.find(value => value >= 0) ?? nextOverviewId.current++;
        setOverviewTabs(current => current.includes(id) ? current : [...current, id]);
        setActiveOverviewId(id);
        setTabOrder(current => current.includes(`overview-${id}`) ? current : [...current, `overview-${id}`]);
      }
    }
    setActiveTab(tabRequest.tab);
  }, [tabRequest]);

  useEffect(() => {
    if (!hasGoalDetails && activeTab === "goal") setActiveTab("files");
  }, [activeTab, hasGoalDetails]);

  useEffect(() => {
    if (!summaryAvailable && activeTab === "summary") setActiveTab("files");
  }, [activeTab, summaryAvailable]);

  const selectedDetailPath = activeTab === "file" || (filesWithPreview && activeTab === "files")
    ? selectedPath
    : null;
  const detailTarget = selectedDetailPath ? projectEditorTarget(selectedDetailPath, projectRoots) : null;
  const detailWorkspaceId = detailTarget?.workspaceId ?? (selectedDetailPath && !isProjectEditorPath(selectedDetailPath) ? appId || localFileWorkspaceId(selectedDetailPath) : null);

  useEffect(() => {
    if (!connection || !selectedDetailPath || providedFilePaths.has(selectedDetailPath)) return undefined;
    if (isWorkspaceImagePath(selectedDetailPath)) {
      setFileError(null);
      setFileLoadingPath((current) => (current === selectedDetailPath ? null : current));
      return undefined;
    }
    const reload = fileReloadRequest?.path === selectedDetailPath ? fileReloadRequest : null;
    const diffFile = fileForPath(selectedDetailPath);
    if (readOnly && (diffFile?.content != null || diffFile?.patch || detailWorkspaceId?.startsWith("candidate:"))) {
      setFileError(null);
      setFileLoadingPath((current) => (current === selectedDetailPath ? null : current));
      return undefined;
    }
    if (!reload && (diffFile?.content != null || (diffFile?.patch && !loadFullFiles))) {
      setFileError(null);
      setFileLoadingPath((current) => (current === selectedDetailPath ? null : current));
      return undefined;
    }

    let cancelled = false;
    const loadedFile = loadedFilesRef.current[selectedDetailPath];
    if (loadedFile?.content == null && (loadFullFiles || !loadedFile?.patch)) setFileLoadingPath(selectedDetailPath);
    setFileError(null);
    const request: Promise<EditorWorkspaceFile> = sandboxMode
      ? sandboxId
        ? readSandboxFile(connection, sandboxId, selectedDetailPath, runtimeEvents)
        : Promise.reject(new Error(sandboxFileSource?.emptyMessage ?? "No sandbox filesystem is available."))
      : detailWorkspaceId
        ? api.workspaceFile(connection, detailWorkspaceId, detailTarget?.path ?? selectedDetailPath)
        : Promise.reject(new Error("Workspace files are unavailable."));
    request
      .then((file) => {
        if (cancelled) return;
        // An explicit reread can arrive before any new diff summary. Reset
        // an older clean baseline from those bytes without discarding edits.
        if (reload && !readOnly && !file.snapshotRevision && hasCompleteWorkspaceText(file)) {
          const { content } = file;
          setFileDrafts((current) => {
            const draft = current[selectedDetailPath];
            if (!draft?.savedAt || draft.savedAt >= reload.id || draft.content !== draft.savedContent) return current;
            return { ...current, [selectedDetailPath]: { content, savedContent: content } };
          });
        }
        setLoadedFiles((current) => {
          const currentFile = current[selectedDetailPath];
          if (
            currentFile?.content === file.content &&
            currentFile.contentType === file.contentType &&
            currentFile.contentEncoding === file.contentEncoding &&
            currentFile.snapshotRevision === file.snapshotRevision &&
            currentFile.patch === file.patch &&
            currentFile.status === file.status
          ) {
            return current;
          }
          return { ...current, [selectedDetailPath]: { ...file, path: selectedDetailPath } };
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setFileError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) {
          setFileLoadingPath((current) => (current === selectedDetailPath ? null : current));
          setFileReloadRequest((current) =>
            current && current.id === fileReloadRequest?.id && current.path === selectedDetailPath ? null : current,
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    detailWorkspaceId,
    detailTarget?.path,
    connection,
    fileReloadRequest,
    loadFullFiles,
    readOnly,
    runtimeEvents,
    sandboxFileSource?.emptyMessage,
    sandboxId,
    sandboxMode,
    selectedDetailPath,
    providedFilePaths,
    setFileDrafts,
  ]);

  function replaceNewTab(key: string) {
    const placeholder = activeTab === "outputs" || (renderOutputs && activeTab === "files" && !filesTabOpen)
      ? `overview-${activeOverviewId}` : null;
    if (placeholder) setOverviewTabs(current => current.filter(id => id !== activeOverviewId));
    setTabOrder(current => {
      if (current.includes(key)) return placeholder ? current.filter(tab => tab !== placeholder) : current;
      if (placeholder && current.includes(placeholder)) return current.map(tab => tab === placeholder ? key : tab);
      return [...current, key];
    });
  }

  function ensureNewTab() {
    if (overviewTabs.some(id => id >= 0)) {
      setActiveOverviewId(overviewTabs.filter(id => id >= 0).at(-1)!);
    } else {
      const id = nextOverviewId.current++;
      setOverviewTabs([id]);
      setActiveOverviewId(id);
      setTabOrder(current => [...current, `overview-${id}`]);
    }
    setActiveTab("outputs");
  }

  function editorPath(path: string, exact?: boolean) {
    const resolved = normalizeWorkspaceDiffPath(path, activeEditorRoot?.folder ?? workspaceRootPath, exact);
    return activeEditorRoot ? projectEditorKey(activeEditorRoot, resolved) ?? "" : resolved;
  }
  function openFile(path: string, options?: { source?: boolean; exact?: boolean }) {
    setHtmlPreviewError(null);
    const htmlWorkspaceId = sandboxMode ? sandboxId : appId;
    if (isHtmlFilePath(path) && !options?.source && connection && htmlWorkspaceId) {
      void htmlPreviewUrl(connection, htmlWorkspaceId, path, sandboxMode ? "sandbox" : "local").then(onOpenBrowserUrl)
        .catch((error) => setHtmlPreviewError(error instanceof Error ? error.message : "Could not open HTML preview."));
      return;
    }
    const normalizedPath = editorPath(path, options?.exact);
    if (!normalizedPath) return;
    dockSurfaces?.revealEditor();
    providedLoads.current.close(normalizedPath);
    setProvidedSandboxIds(current => {
      if (!Object.hasOwn(current, normalizedPath)) return current;
      const next = { ...current }; delete next[normalizedPath]; return next;
    });
    replaceNewTab(filesWithPreview ? "files" : normalizedPath);
    if (filesWithPreview) setFilesTabOpen(true);
    setProvidedFilePaths((current) => {
      if (!current.has(normalizedPath)) return current;
      const next = new Set(current);
      next.delete(normalizedPath);
      return next;
    });
    setLoadedFiles((current) => {
      if (!(normalizedPath in current)) return current;
      const next = { ...current };
      delete next[normalizedPath];
      return next;
    });
    setProvidedImageUrlsByPath((current) => {
      if (!(normalizedPath in current)) return current;
      const next = { ...current };
      delete next[normalizedPath];
      return next;
    });
    setFileReloadRequest({ id: Date.now(), path: normalizedPath });
    if (!filesWithPreview) {
      setOpenFilePaths((current) => (current.includes(normalizedPath) ? current : [...current, normalizedPath]));
    }
    setSelectedPath(normalizedPath);
    setActiveTab(filesWithPreview ? "files" : "file");
    if (!sandboxMode && connection && appId && isWorkspaceImagePath(normalizedPath)) setPreviewImagePath(normalizedPath);
    setAddMenuOpen(false);
    setSearchOpen(false);
    setSearchQuery("");
  }

  function openProvidedFile(file: WorkspaceDiffFile, imageUrl?: string, source = false, request?: WorkspaceDiffOpenFileRequest) {
    if (isHtmlFilePath(file.path) && file.content != null && !source && connection) {
      void htmlContentPreviewUrl(connection, file.path, file.content).then(onOpenBrowserUrl)
        .catch((error) => setHtmlPreviewError(error instanceof Error ? error.message : "Could not open HTML preview."));
      return;
    }
    const normalizedPath = localFileWorkspaceId(file.path) ? file.path : normalizeWorkspaceDiffPath(file.path, workspaceRootPath);
    if (!normalizedPath) return;
    const loadAction = providedLoads.current.receive(normalizedPath, request);
    if (loadAction === "ignore") return;
    const completing = loadAction === "complete";
    if (completing && !filesWithPreview && !openFilePaths.includes(normalizedPath)) return;
    if (request) {
      rememberDocumentOrigin(request, normalizedPath);
      revealFileRange(request, normalizedPath);
    }
    if (!completing) {
      dockSurfaces?.revealEditor();
      replaceNewTab(filesWithPreview ? "files" : normalizedPath);
      if (filesWithPreview) setFilesTabOpen(true);
    }
    if (request?.sandboxId !== undefined) setProvidedSandboxIds(current => ({ ...current, [normalizedPath]: request.sandboxId! }));
    const normalizedFile = { ...file, path: normalizedPath };
    setLoadedFiles((current) => request?.loading && current[normalizedPath]?.content != null
      ? current : { ...current, [normalizedPath]: normalizedFile });
    setProvidedFilePaths((current) => {
      const next = new Set(current);
      next.add(normalizedPath);
      return next;
    });
    setProvidedImageUrlsByPath((current) => {
      if (!imageUrl) {
        if (!(normalizedPath in current)) return current;
        const next = { ...current };
        delete next[normalizedPath];
        return next;
      }
      return current[normalizedPath] === imageUrl
        ? current
        : { ...current, [normalizedPath]: imageUrl };
    });
    if (completing) {
      if (selectedPath === normalizedPath) setFileError(request?.error ?? null);
      setFileLoadingPath(current => current === normalizedPath ? null : current);
      return;
    }
    setFileReloadRequest(null);
    setFileError(request?.error ?? null);
    setFileLoadingPath(request?.loading ? normalizedPath : null);
    if (!filesWithPreview) {
      setOpenFilePaths((current) =>
        current.includes(normalizedPath) ? current : [...current, normalizedPath],
      );
    }
    setSelectedPath(normalizedPath);
    setActiveTab(filesWithPreview ? "files" : "file");
    setAddMenuOpen(false);
    setSearchOpen(false);
    setSearchQuery("");
  }

  function rememberDocumentOrigin({ origin, documentLabel, documentRevision }: WorkspaceDiffOpenFileRequest, path: string) {
    if (!origin && !documentLabel) return;
    setDocumentDetails(current => ({ ...current, [path]: { origin, documentLabel, documentRevision } }));
  }

  function revealFileRange({ id, range }: WorkspaceDiffOpenFileRequest, path: string) {
    if (!range) return;
    setNavigation({ id, range, path });
    if (dockSurfaces && !isDocumentPath(path) && !isWorkspaceImagePath(path)) {
      setLoadFullFiles(true);
      if (isMarkdownPath(path)) setRenderMarkdown(false);
    }
  }

  const toggleEditorControlsVisible = useCallback(() => {
    setEditorControlsVisible((current) => {
      const next = !current;
      writeEditorControlsVisible(next);
      return next;
    });
  }, []);

  const fileForPath = (path: string): EditorWorkspaceFile =>
    detailedWorkspaceFile(
      currentDiffFileByPath.get(path),
      loadedFiles[path],
      displayDiffFileByPath.get(path),
      path,
    );

  const updateFileDraft = useCallback(
    (path: string, content: string) => {
      setFileDrafts((current) => {
        const draft = current[path];
        const savedContent = draft?.savedContent ?? openFileContentByPath[path] ?? fileForPath(path).content ?? "";
        return { ...current, [path]: { content, savedContent, savedAt: draft?.savedAt } };
      });
      setFileSaveErrors((current) => {
        if (!(path in current)) return current;
        const next = { ...current };
        delete next[path];
        return next;
      });
    },
    [currentDiffFileByPath, displayDiffFileByPath, loadedFiles, openFileContentByPath],
  );

  const refreshLspDiagnostics = useCallback(
    async (path: string, options: { content?: string; waitForDiagnostics?: boolean } = {}) => {
      if (sandboxMode || scopedProjectFolder) return;
      if (!connection || !appId || isWorkspaceImagePath(path)) return;
      const file = fileForPath(path);
      const content = options.content ?? fileDrafts[path]?.content ?? file.content ?? undefined;
      if (content?.endsWith(FILE_TRUNCATED_MARKER)) return;

      const requestSeq = lspRequestSeqRef.current + 1;
      lspRequestSeqRef.current = requestSeq;
      lspAbortControllerRef.current?.abort(new Error("lsp_diagnostics_superseded"));
      const controller = new AbortController();
      lspAbortControllerRef.current = controller;
      setLspCheckingPath(path);
      try {
        const response = await api.workspaceLspTouch(connection, appId, {
          path,
          content,
          waitForDiagnostics: options.waitForDiagnostics ?? true,
        }, {
          signal: controller.signal,
        });
        if (requestSeq !== lspRequestSeqRef.current) return;
        setLspDiagnosticsByPath((current) => ({ ...current, [response.path]: response.diagnostics }));
        setLspServersByPath((current) => ({ ...current, [response.path]: response.servers }));
      } catch (error) {
        if (controller.signal.aborted) return;
        if (requestSeq !== lspRequestSeqRef.current) return;
        const message = error instanceof Error ? error.message : String(error);
        setLspDiagnosticsByPath((current) => ({ ...current, [path]: [] }));
        setLspServersByPath((current) => ({
          ...current,
          [path]: [{ id: "lsp", root: "", status: "error", message }],
        }));
      } finally {
        if (lspAbortControllerRef.current === controller) lspAbortControllerRef.current = null;
        if (!controller.signal.aborted && requestSeq === lspRequestSeqRef.current) {
          setLspCheckingPath((current) => (current === path ? null : current));
        }
      }
    },
    [appId, connection, currentDiffFileByPath, displayDiffFileByPath, fileDrafts, loadedFiles, sandboxMode, scopedProjectFolder],
  );

  const runLspAction = useCallback(
    async (input: WorkspaceMonacoLspActionInput): Promise<WorkspaceLspActionResponse> => {
      if (sandboxMode || !connection || !appId) throw new Error("Workspace LSP is unavailable.");
      return api.workspaceLspAction(connection, appId, input);
    },
    [appId, connection, sandboxMode],
  );

  const saveFile = useCallback(
    async (path: string) => {
      const target = projectEditorTarget(path, projectRoots);
      const fileWorkspaceId = target?.workspaceId ?? (isProjectEditorPath(path) ? null : appId);
      const requestPath = target?.path ?? path;
      const sourceFile = detailedWorkspaceFile(currentDiffFileByPath.get(path), loadedFilesRef.current[path], undefined, path);
      if (readOnly || providedFilePaths.has(path) || sourceFile.snapshotRevision || usingSandboxSourceReadback || !connection ||
        !(sandboxMode ? sandboxId : fileWorkspaceId)) return;
      if (savingPathRef.current) return;
      const draft = fileDraftsRef.current[path];
      if (!draft || draft.content === draft.savedContent || draft.savedContent.endsWith(FILE_TRUNCATED_MARKER)) return;

      const contentToSave = draft.content;
      savingPathRef.current = path;
      setSavingPath(path);
      setFileSaveErrors((current) => {
        if (!(path in current)) return current;
        const next = { ...current };
        delete next[path];
        return next;
      });

      try {
        if (dockSurfaces && sandboxMode) {
          const current = await readSandboxFile(connection, sandboxId!, path);
          if (current.snapshotRevision || !hasCompleteWorkspaceText(current) || current.content !== draft.savedContent) {
            throw new Error("This file changed on disk. Reload its current version before saving.");
          }
        }
        if (!mountedRef.current) return;
        const savedFile = sandboxMode
          ? await saveSandboxFile(connection, sandboxId!, path, contentToSave)
          : await api.saveWorkspaceFile(connection, fileWorkspaceId!, {
            path: requestPath,
            content: contentToSave,
            expectedVersion: dockSurfaces ? `sha256:${sha256(draft.savedContent)}` : undefined,
          });
        const savedPath = target ? path : savedFile.path;
        const savedAt = Date.now();
        setLoadedFiles((current) => ({ ...current, [savedPath]: { ...savedFile, path: savedPath } }));
        setFileDrafts((current) => {
          const currentDraft = current[path];
          if (!currentDraft) return current;
          return {
            ...current,
            [path]: {
              content: currentDraft.content,
              savedContent: contentToSave,
              savedAt,
            },
          };
        });
      } catch (error) {
        setFileSaveErrors((current) => ({
          ...current,
          [path]: error instanceof Error ? error.message : String(error),
        }));
        return;
      } finally {
        if (savingPathRef.current === path) savingPathRef.current = null;
        setSavingPath((current) => (current === path ? null : current));
      }
      if (sandboxMode) {
        void api.preserveSandboxSource(connection, sandboxId!, { message: "Auto-preserve source after right sidebar save" })
          .catch(error => toast?.(error instanceof Error ? error.message : "Could not preserve saved sandbox source.", "error"))
          .finally(() => void refreshSandboxWorkspace({ silent: true }));
      } else {
        if (activeEditorPreferences.languageServers !== "off" && activeEditorPreferences.checkOnSave)
          void refreshLspDiagnostics(path, { content: contentToSave, waitForDiagnostics: true });
        void Promise.resolve(onRefresh({ silent: true })).catch(() => {});
      }
    },
    [
      activeEditorPreferences.checkOnSave,
      activeEditorPreferences.languageServers,
      appId,
      connection,
      currentDiffFileByPath,
      dockSurfaces,
      projectRoots,
      providedFilePaths,
      readOnly,
      onRefresh,
      refreshLspDiagnostics,
      refreshSandboxWorkspace,
      sandboxId,
      sandboxMode,
      toast,
      usingSandboxSourceReadback,
    ],
  );

  const selectedFileForEditor = selectedPath ? fileForPath(selectedPath) : null;
  const selectedFileReadOnly = Boolean(
    selectedPath && (providedFilePaths.has(selectedPath) || usingSandboxSourceReadback || selectedFileForEditor?.snapshotRevision)
  );
  const selectedFileContentForEditor = selectedPath
    ? fileDrafts[selectedPath]?.content ?? selectedFileForEditor?.content ?? null
    : null;
  const selectedFileShowsDiff = Boolean(selectedFileForEditor?.patch && !loadFullFiles);
  const selectedFileIsEditableSource = Boolean(
    !readOnly &&
      !selectedFileReadOnly &&
      activeTab === "file" &&
      !selectedFileShowsDiff &&
      selectedPath &&
      selectedFileContentForEditor != null &&
      !isWorkspaceImagePath(selectedPath) &&
      !isDocumentPath(selectedPath) &&
      selectedFileForEditor?.contentEncoding !== "base64" &&
      !(renderMarkdown && isMarkdownPath(selectedPath)) &&
      !selectedFileContentForEditor.endsWith(FILE_TRUNCATED_MARKER),
  );

  useEffect(() => {
    if (activeEditorPreferences.languageServers === "off" || !activeEditorPreferences.diagnosticsWhileEditing) {
      return undefined;
    }
    if (!selectedPath || !selectedFileIsEditableSource || selectedFileContentForEditor == null) return undefined;
    const timeout = window.setTimeout(() => {
      void refreshLspDiagnostics(selectedPath, {
        content: selectedFileContentForEditor,
        waitForDiagnostics: true,
      });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [
    activeEditorPreferences.diagnosticsWhileEditing,
    activeEditorPreferences.languageServers,
    refreshLspDiagnostics,
    selectedFileContentForEditor,
    selectedFileIsEditableSource,
    selectedPath,
  ]);

  useEffect(() => {
    function handleSaveShortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
      if (event.defaultPrevented || readOnly || !visible || activeTab !== "file" || !selectedPath) return;
      if (dockSurfaces && (!dockSurfaces.editorVisible || !dockSurfaces.editor?.contains(document.activeElement))) return;
      const focusedPath = document.activeElement?.closest<HTMLElement>("[data-editor-document]")?.dataset.editorDocument ?? selectedPath;
      event.preventDefault();
      void saveFile(focusedPath);
    }

    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [activeTab, dockSurfaces, readOnly, saveFile, selectedPath, visible]);

  const handleEditorSave = useCallback(() => {
    if (!selectedPath) return;
    if (editorHandleRef.current) editorHandleRef.current.save();
    else void saveFile(selectedPath);
  }, [saveFile, selectedPath]);

  const handleEditorUndo = useCallback(() => {
    editorHandleRef.current?.undo();
  }, []);

  const handleEditorRedo = useCallback(() => {
    editorHandleRef.current?.redo();
  }, []);

  const handleEditorCheck = useCallback(() => {
    if (!selectedPath) return;
    if (activeEditorPreferences.languageServers === "off") return;
    void refreshLspDiagnostics(selectedPath, {
      content: selectedFileContentForEditor ?? undefined,
      waitForDiagnostics: true,
    });
  }, [activeEditorPreferences.languageServers, refreshLspDiagnostics, selectedFileContentForEditor, selectedPath]);

  function closeFileTab(path: string, event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const target = projectEditorTarget(path, projectRoots);
    if (dirtyFilePaths.has(path) && !window.confirm(`Discard unsaved changes to ${target ? `${target.label}/${target.path}` : path}?`)) return;
    if (besidePath === path) setBesidePath(null);
    if (documentDetails[path]) setDocumentDetails(({ [path]: _closed, ...remaining }) => remaining);
    if (dirtyFilePaths.has(path)) {
      setFileDrafts((current) => {
        if (!(path in current)) return current;
        const next = { ...current };
        delete next[path];
        return next;
      });
      setFileSaveErrors((current) => {
        if (!(path in current)) return current;
        const next = { ...current };
        delete next[path];
        return next;
      });
    }
    providedLoads.current.close(path);
    setProvidedSandboxIds(current => {
      if (!Object.hasOwn(current, path)) return current;
      const next = { ...current }; delete next[path]; return next;
    });
    setOpenFilePaths((current) => current.filter((candidate) => candidate !== path));
    setTabOrder(current => current.filter(key => key !== path));
    if (providedFilePaths.has(path)) {
      setLoadedFiles((current) => {
        if (!(path in current)) return current;
        const next = { ...current };
        delete next[path];
        return next;
      });
    }
    setProvidedImageUrlsByPath((current) => {
      if (!(path in current)) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
    setProvidedFilePaths((current) => {
      if (!current.has(path)) return current;
      const next = new Set(current);
      next.delete(path);
      return next;
    });
    if (selectedPath === path) {
      const index = openFiles.findIndex(file => file.path === path);
      const nextFile = openFiles[index + 1] ?? openFiles[index - 1] ?? null;
      setSelectedPath(nextFile?.path ?? null);
      if (!nextFile && activeTab === "file") {
        if (renderOutputs) ensureNewTab();
        else setActiveTab("files");
      }
    }
  }

  function openFilesTab() {
    replaceNewTab("files");
    setFilesTabOpen(true);
    setActiveTab("files");
    setAddMenuOpen(false);
    setSearchOpen(false);
  }

  function toggleFileTreeFolder(path: string) {
    setExpandedFileTreeFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function selectBreadcrumbPath(path: string | null) {
    replaceNewTab("files");
    setFilesTabOpen(true);
    if (path) {
      setExpandedFileTreeFolders((current) => {
        const next = new Set(current);
        for (const folderPath of folderPathAncestors(path)) next.add(folderPath);
        return next;
      });
    }
    if (dockSurfaces) {
      setFileSidebarOpen(true);
      return;
    }
    setActiveTab("files");
    setAddMenuOpen(false);
    setSearchOpen(false);
  }

  function copyGitApplyCommand() {
    const patches = files.map((file) => file.patch).filter(Boolean).join("\n");
    const command = `git apply <<'PATCH'\n${patches}\nPATCH`;
    void navigator.clipboard?.writeText(command);
  }

  const hasChangedFiles = files.length > 0;
  const treeFiles = filesWithPreview ? files.map(file => file.path) : repoFiles;
  const hasRepoFiles = treeFiles.length > 0;
  const hasOpenFiles = openFilePaths.length > 0;
  const hasPanelContent = hasGoalDetails || summaryAvailable || hasChangedFiles || hasRepoFiles || hasOpenFiles;
  const visibleTab: DiffTab =
    activeTab === "outputs" && renderOutputs ? "outputs" :
    activeTab === "goal" && hasGoalDetails
      ? "goal"
      : activeTab === "summary" && summaryAvailable
        ? "summary"
        : activeTab === "file" && selectedPath
          ? "file"
          : renderOutputs && !filesTabOpen ? "outputs" : "files";
  useEffect(() => {
    if (visibleTab !== "outputs" || overviewTabs.length) return;
    // A workspace change can close its file tabs; keep the landing page backed
    // by a real New tab rather than leaving an empty tab strip.
    const id = nextOverviewId.current++;
    setOverviewTabs([id]);
    setActiveOverviewId(id);
    setTabOrder(current => [...current, `overview-${id}`]);
    setActiveTab("outputs");
  }, [overviewTabs.length, visibleTab]);

  const initializedLocalEmptyMessage = visibleTab === "files" ? "No files to show" : "No local changes";
  const missingWorkspace = Boolean(dockTool && workspaceKind === "local_project" && !appId && !workspaceInitialized);
  const waitingForLocalWorkspace = workspaceKind === "local_project" && !workspaceInitialized && !workspaceError;
  const panelLoading = sandboxMode ? sandboxLoading : loading;
  const panelError = sandboxMode ? sandboxError : workspaceError;
  const sourceStatus = sandboxMode ? sourceStatusForDiff({
    changedFiles: displayDiff?.filesChanged ?? files.length,
    checkpointStatus,
    dirty: Boolean(displayDiff?.dirty),
    error: panelError,
    loading: panelLoading,
    preservedReadback: usingSandboxSourceReadback,
    sandboxMode,
    sourcePending: sandboxMode && !sandboxId,
  }) : null;
  const emptyMessage = panelLoading
    ? "Loading workspace files"
    : panelError
      ? "Workspace files are unavailable"
      : sandboxMode && !sandboxId
        ? sandboxFileSource?.emptyMessage ?? "No sandbox filesystem is available."
      : missingWorkspace
        ? "Open a chat with a project folder to inspect its files and changes."
      : waitingForLocalWorkspace
        ? "Loading workspace files"
        : workspaceInitialized
          ? initializedLocalEmptyMessage
          : "No local files to show";
  const selectedProvidedImageSrc = selectedPath
    ? providedImageUrlsByPath[selectedPath] ?? null
    : null;
  const selectedWorkspaceImagePath =
    !selectedProvidedImageSrc &&
    !sandboxMode &&
    selectedPath &&
    isWorkspaceImagePath(selectedPath)
      ? selectedPath
      : null;
  const previewProvidedImageSrc = previewImagePath
    ? providedImageUrlsByPath[previewImagePath] ?? null
    : null;
  const previewWorkspaceImagePath =
    !previewProvidedImageSrc &&
    !sandboxMode &&
    previewImagePath &&
    isWorkspaceImagePath(previewImagePath)
      ? previewImagePath
      : null;
  function imageTarget(path: string | null) {
    return path && isProjectEditorPath(path) ? projectEditorTarget(path, projectRoots) : { workspaceId: appId, path };
  }
  const selectedImage = imageTarget(selectedWorkspaceImagePath), previewImage = imageTarget(previewWorkspaceImagePath);
  const selectedWorkspaceImageSrc = useWorkspaceImageUrl(connection, selectedImage?.workspaceId ?? null, selectedImage?.path ?? null);
  const previewWorkspaceImageSrc = useWorkspaceImageUrl(connection, previewImage?.workspaceId ?? null, previewImage?.path ?? null);
  const selectedImageSrc =
    selectedProvidedImageSrc ?? selectedWorkspaceImageSrc;
  const previewImageSrc = previewProvidedImageSrc ?? previewWorkspaceImageSrc;
  const activeToolbarPath = visibleTab === "file" || (filesWithPreview && visibleTab === "files")
    ? selectedPath
    : null;
  const showRenderMarkdownToggle = Boolean(activeToolbarPath && isMarkdownPath(activeToolbarPath));
  const activeDiagnostics = selectedPath ? lspDiagnosticsByPath[selectedPath] ?? [] : [];
  const activeServers = selectedPath ? lspServersByPath[selectedPath] ?? null : null;
  const editorDiagnosticsChecking = Boolean(selectedPath && lspCheckingPath === selectedPath);
  const showEditorCommandBar = editorControlsVisible && selectedFileIsEditableSource;
  const editorLspEnabled = !readOnly && !selectedFileReadOnly && !sandboxMode && !scopedProjectFolder && activeEditorPreferences.languageServers !== "off";
  const editorDiagnosticStatus = useMemo(
    () =>
      resolveEditorDiagnosticStatus({
        activeDiagnostics,
        activeServers,
        editorDiagnosticsChecking,
        editorLspEnabled,
        showEditorCommandBar,
      }),
    [activeDiagnostics, activeServers, editorDiagnosticsChecking, editorLspEnabled, showEditorCommandBar],
  );
  const runSubagentLifecycleAction = useCallback(
    async (input: { runId: string; action: SubagentLifecycleAction }) => {
      if (!connection) throw new Error("OpenPond server connection is unavailable.");
      await api.runSubagentLifecycleAction(connection, input.runId, {
        action: input.action,
        reason: "User requested from Goal details.",
      });
      await onRefresh({ silent: true });
    },
    [connection, onRefresh],
  );
  const sidebarFileWorkspaceKind = sandboxMode
    ? "sandbox" as const
    : workspaceKind === "local_project"
      ? "local" as const
      : null;
  const { getStatus: getSidebarFileStatus, setStatus: setSidebarFileStatusForPath } = useWorkspaceFileBookmarks({
    items: sidebarFileBookmarks, kind: sidebarFileWorkspaceKind, workspaceId, workspaceName,
    sessionId: sidebarFileSourceSessionId, onSetStatus: onSetSidebarFileStatus, projectRoots,
  });
  const canManageSidebarFiles = Boolean(
    sidebarFileWorkspaceKind && onSetSidebarFileStatus && (workspaceId || (sidebarFileWorkspaceKind==="local" && openFilePaths.some(path=>localFileWorkspaceId(path)))),
  );
  const sidebarFileHeaderActions = selectedPath && !selectedFileReadOnly ? <>
    {onOpenSource ? <WorkspaceActionButton label="Open in Editor" icon={<Code2 />}
      action={() => onOpenSource(selectedPath)} /> : null}
    {canManageSidebarFiles ? <WorkspaceFileBookmarkActions currentStatus={getSidebarFileStatus(selectedPath)}
      onSetStatus={(status) => setSidebarFileStatusForPath(selectedPath, status)} /> : null}
  </> : null;
  function editorDocument(path: string) {
    const target = projectEditorTarget(path, projectRoots);
    const file = target ? { ...fileForPath(path), path: target.path } : fileForPath(path);
    const readOnlyFile = readOnly || usingSandboxSourceReadback || providedFilePaths.has(path) || Boolean(file.snapshotRevision);
    const scope = JSON.stringify([dockSurfaces?.owner, readOnlyFile ? "read-only" : "working", target?.workspaceId ?? sourceKey, providedSandboxIds[path], file.snapshotRevision]);
    return { file, readOnlyFile, scope, target };
  }
  function renderFilePreview(selectedPath: string, beside = false) {
    const { file, readOnlyFile, scope, target } = editorDocument(selectedPath);
    const editable = beside ? !readOnlyFile && file.content != null && file.contentEncoding !== "base64" &&
      !file.content.endsWith(FILE_TRUNCATED_MARKER) && !isDocumentPath(selectedPath) && !isWorkspaceImagePath(selectedPath) &&
      !(renderMarkdown && isMarkdownPath(selectedPath)) : selectedFileIsEditableSource;
    const image = beside ? providedImageUrlsByPath[selectedPath] : selectedImageSrc;
    const details = documentDetails[selectedPath];
    const viewId = beside ? "beside" : "primary";
    return <div className="workspace-active-file-preview" data-editor-document={selectedPath}
      onFocusCapture={() => setFocusedEditorView(viewId)}>
    {dockSurfaces && beside ? <WorkspaceEditorDocumentHeading path={details?.documentLabel ?? file.path}
      revision={details?.documentRevision ?? file.snapshotRevision} readOnly={readOnlyFile} beside onSplit={() => setBesidePath(null)} /> : null}
    {!beside && !readOnlyFile ? <WorkspaceFileRefresh key={`${sourceKey}:${providedSandboxIds[selectedPath] ?? "local"}:${selectedPath}`} file={file} connection={connection}
      workspaceId={target?.workspaceId ?? appId} sandboxId={Object.hasOwn(providedSandboxIds, selectedPath) ? providedSandboxIds[selectedPath]! : sandboxMode ? sandboxId : null} dirty={dirtyFilePaths.has(selectedPath)}
      onReload={(file, imageUrl) => {
        setLoadedFiles(current => ({ ...current, [selectedPath]: { ...file, path: selectedPath } }));
        setFileDrafts(current => { const next = { ...current }; delete next[selectedPath]; return next; });
        if (imageUrl) setProvidedImageUrlsByPath(current => ({ ...current, [selectedPath]: imageUrl }));
        setFileError(null);
        if (!isDocumentPath(selectedPath) && !isWorkspaceImagePath(selectedPath)) setLoadFullFiles(true);
      }} /> : null}
    <FilePreview
      compactHeading={Boolean(dockSurfaces)}
      monacoReadOnly={Boolean(dockSurfaces && !editable)}
      modelScope={scope}
      viewId={viewId}
      showPosition={(besidePath ? focusedEditorView : "primary") === viewId}
      navigation={!beside && navigation?.path === selectedPath && navigation.range ? { id: navigation.id, range: navigation.range } : undefined}
      diagnostics={editorLspEnabled ? lspDiagnosticsByPath[selectedPath] ?? [] : []}
      draftContent={readOnlyFile ? undefined : fileDrafts[selectedPath]?.content}
      editorRef={beside ? undefined : editorHandleRef}
      editable={editable && !image}
      error={beside ? null : fileError}
      file={file}
      collapsed={collapsed}
      hideWhiteSpace={hideWhiteSpace}
      headerActions={beside || dockSurfaces ? undefined : sidebarFileHeaderActions}
      imageSrc={image}
      loading={fileLoadingPath === selectedPath}
      loadFullFiles={beside || loadFullFiles}
      saveError={fileSaveErrors[selectedPath] ?? null}
      saving={savingPath === selectedPath}
      onOpenImage={() => {
        if (image) setPreviewImagePath(selectedPath);
      }}
      onOpenLine={onOpenSource ? line => onOpenSource(selectedPath, { file, line, revision: file.snapshotRevision }) : undefined}
      onDraftContentChange={(content) => updateFileDraft(selectedPath, content)}
      onLspAction={!beside && editorLspEnabled ? runLspAction : undefined}
      onSave={() => void saveFile(selectedPath)}
      onSelectBreadcrumbPath={selectBreadcrumbPath}
      renderMarkdown={renderMarkdown}
      splitView={splitView}
      wordDiffs={wordDiffs}
      wordWrap={wordWrap}
      workspaceName={workspaceName}
      workspaceRootPath={target?.folder ?? workspaceRootPath}
    />
    </div>;
  }
  const selectedFilePreview = selectedPath ? renderFilePreview(selectedPath) : null;
  const fileControlsVisible = Boolean(
    (visibleTab === "file" || (filesWithPreview && visibleTab === "files")) && selectedPath &&
    !isDocumentPath(selectedPath) && !isWorkspaceImagePath(selectedPath) &&
    selectedFileForEditor?.contentEncoding !== "base64"
  );
  const fileToolbar = fileControlsVisible ? (
          <WorkspaceDiffToolbar
            inline
            canSaveActiveFile={Boolean(!readOnly && !selectedFileReadOnly && selectedPath && dirtyFilePaths.has(selectedPath) && savingPath !== selectedPath)}
            canCheckActiveFile={editorLspEnabled}
            collapsed={collapsed}
            editorControlsVisible={editorControlsVisible}
            editorDiagnosticStatus={editorDiagnosticStatus}
            editorDiagnosticsChecking={editorDiagnosticsChecking}
            hideWhiteSpace={hideWhiteSpace}
            loadFullFiles={loadFullFiles}
            menuOpen={menuOpen}
            renderMarkdown={renderMarkdown}
            showEditorCommandBar={showEditorCommandBar}
            showRenderMarkdownToggle={showRenderMarkdownToggle}
            splitView={splitView}
            wordDiffs={wordDiffs}
            wordWrap={wordWrap}
            onCopyGitApply={copyGitApplyCommand}
            onEditorCheck={handleEditorCheck}
            onEditorRedo={handleEditorRedo}
            onEditorSave={handleEditorSave}
            onEditorUndo={handleEditorUndo}
            onRefresh={() => void (sandboxMode ? refreshSandboxWorkspace() : onRefresh())}
            onToggleCollapsed={() => setCollapsed((value) => !value)}
            onToggleEditorControlsVisible={toggleEditorControlsVisible}
            onToggleHideWhiteSpace={() => setHideWhiteSpace((value) => !value)}
            onToggleLoadFullFiles={() => setLoadFullFiles((value) => !value)}
            onToggleMenu={(open) => setMenuOpen((current) => open ?? !current)}
            onToggleRenderMarkdown={() => setRenderMarkdown((value) => !value)}
            onToggleSplitView={() => { setSplitView((value) => !value); setLoadFullFiles(false); }}
            onToggleWordDiffs={() => setWordDiffs((value) => !value)}
            onToggleWordWrap={() => setWordWrap((value) => !value)}
          />
  ) : null;
  const sidebarToggle = <WorkspaceEditorSidebarToggle open={fileSidebarOpen} sidebarId={fileSidebarId}
    buttonRef={fileSidebarToggle} toggle={() => setFileSidebarOpen(open => !open)} />;
  const tabStrip = <WorkspaceDiffTabs
        dockEditor={Boolean(dockSurfaces)}
        addMenuOpen={addMenuOpen}
        expanded={expanded}
        filteredFiles={filteredFiles}
        openFiles={openFiles}
        projectRoots={projectRoots}
        dirtyFilePaths={dirtyFilePaths}
        goalDetailsAvailable={hasGoalDetails}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        searchScope={dockSurfaces ? activeEditorRoot?.label ?? workspaceName ?? undefined : undefined}
        selectedPath={selectedPath}
        sideChatTabs={sideChatTabs}
        summaryAvailable={summaryAvailable}
        onSelectOutputs={renderOutputs ? () => { setOverviewTabs(current=>current.includes(-1)?current:[...current,-1]);setActiveOverviewId(-1);setTabOrder(current=>current.includes("overview--1")?current:[...current,"overview--1"]);setActiveTab("outputs"); setAddMenuOpen(false); setSearchOpen(false); } : undefined}
        sourceStatus={dockSurfaces ? null : sourceStatus}
        sourceSwitcher={dockSurfaces ? null : sourceSwitcher}
        visibleTab={visibleTab}
        additionalTabs={additionalTabs}
        toolbarActions={dockSurfaces ? <div className="workspace-editor-file-actions">{selectedPath && visibleTab === "file" &&
          <WorkspaceEditorDocumentHeading beside={besidePath === selectedPath} readOnly={readOnly || selectedFileReadOnly} revision={documentDetails[selectedPath]?.documentRevision ?? selectedFileForEditor?.snapshotRevision}
            onBack={documentDetails[selectedPath]?.origin ? () => dockSurfaces.returnToOrigin(documentDetails[selectedPath]!.origin!) : undefined}
            onSplit={canSplitEditorFile(selectedFileForEditor, selectedPath) ? () => setBesidePath(besidePath === selectedPath ? null : selectedPath) : undefined} />}{fileToolbar}</div> : fileToolbar}
        toolbarLeading={dockSurfaces && !fileSidebarOpen ? sidebarToggle : undefined}
        tabOrder={tabOrder}
        filesTabOpen={!dockSurfaces && filesTabOpen}
        onCloseFilesTab={renderOutputs ? () => {
          setFilesTabOpen(false);
          setTabOrder(current => current.filter(key => key !== "files"));
          if (activeTab === "files") ensureNewTab();
        } : undefined}
        overviewTabs={renderOutputs ? overviewTabs : []}
        outputsLabel={outputsLabel}
        activeOverviewId={activeOverviewId}
        onNewOverview={renderOutputs ? () => {
          const id = nextOverviewId.current++;
          setOverviewTabs(current => [...current, id]);
          setTabOrder(current => [...current, `overview-${id}`]);
          setActiveOverviewId(id);
          setActiveTab("outputs");
          setAddMenuOpen(false);
          setSearchOpen(false);
        } : undefined}
        onSelectOverview={id => { setActiveOverviewId(id); setActiveTab("outputs"); }}
        onCloseOverview={id => {
          const remaining = overviewTabs.filter(tabId => tabId !== id);
          setOverviewTabs(remaining);
          setTabOrder(current => current.filter(key => key !== `overview-${id}`));
          if (id === activeOverviewId && activeTab === "outputs") {
            if (remaining.length) setActiveOverviewId(remaining[remaining.length - 1]!);
            else if (renderOutputs) {
              const nextId=nextOverviewId.current++;setOverviewTabs([nextId]);setActiveOverviewId(nextId);setActiveTab("outputs");
              setTabOrder(current=>[...current,`overview-${nextId}`]);
            }
            else if (openFiles.length && selectedPath) setActiveTab("file");
            else if (filesTabOpen) setActiveTab("files");
            else {
              const nextId = nextOverviewId.current++;
              setOverviewTabs([nextId]);
              setTabOrder(current => [...current, `overview-${nextId}`]);
              setActiveOverviewId(nextId);
            }
          }
        }}
        getFileBookmarkStatus={canManageSidebarFiles ? getSidebarFileStatus : undefined}
        onCloseFileTab={closeFileTab}
        onCloseSideChat={onCloseSideChat}
        onCloseSearch={() => setSearchOpen(false)}
        onOpenFile={path => {
          const options = dockSurfaces ? { source: true, exact: true } : undefined;
          if (!activeEditorRoot || repoFiles.includes(path)) { openFile(path, options); return; }
          if (!connection) return;
          const scope = searchScope.current;
          const current = () => mountedRef.current && searchScope.current === scope;
          void resolveScopedEditorFile(connection, activeEditorRoot, path).then(resolved => {
            if (current()) openFile(resolved, options);
          }).catch(error => { if (current()) toast?.(error instanceof Error ? error.message : "Could not locate this file.", "error"); });
        }}
        onOpenBrowser={onOpenBrowser ? () => {
          setAddMenuOpen(false);
          setSearchOpen(false);
          onOpenBrowser();
        } : undefined}
        onOpenSearch={openFileSearch}
        onOpenSideChat={
          onOpenSideChat
            ? () => {
                setAddMenuOpen(false);
                setSearchOpen(false);
                onOpenSideChat();
              }
            : undefined
        }
        onSearchQueryChange={setSearchQuery}
        onSetFileBookmarkStatus={!dockSurfaces && canManageSidebarFiles ? setSidebarFileStatusForPath : undefined}
        onSelectFile={(path) => {
          setSelectedPath(path);
          setActiveTab("file");
        }}
        onSelectFiles={dockSurfaces ? () => {
          setAddMenuOpen(false);
          setSearchOpen(false);
          setFileSidebarOpen(true);
          requestAnimationFrame(() => fileSidebarToggle.current?.focus());
        } : openFilesTab}
        onSelectGoal={() => setActiveTab("goal")}
        onSelectSummary={() => {
          setActiveTab("summary");
          setAddMenuOpen(false);
          setSearchOpen(false);
        }}
        onSelectSideChat={onSelectSideChat}
        onToggleAddMenu={() => {
          setAddMenuOpen((open) => !open);
          setSearchOpen(false);
        }}
        onToggleExpanded={onToggleExpanded}
      />;
  const imagePreview = <ImageLightbox open={Boolean(previewImageSrc)} src={previewImageSrc}
    title={previewImage?.path ?? ""} onClose={() => setPreviewImagePath(null)} />;
  const explorerPath = (key: string | null) => {
    const target = key && projectEditorTarget(key, projectRoots);
    return target ? (target.workspaceId === appId ? target.path : null) : key;
  };
  const explorer = (toolbarLeading?: ReactNode, editor = false, sources = editor ? dockSurfaces?.editorSwitcher : sourceSwitcher) => <WorkspaceFileExplorer toolbarLeading={toolbarLeading}
      diff={displayDiff} fileRootPath={fileRootPath} dragFileLink={editor ? sandboxMode ? { kind: "sandbox" } : { kind: "workspace", root: activeEditorRoot?.folder ?? workspaceRootPath } : undefined}
      sourceSwitcher={sources ? { ...sources, onChange: source => {
        if (source === sources.value || (!projectRoots?.some(root => root.value === source) && !confirmSourceChange())) return;
        sources.onChange(source);
      } } : null}
      status={sourceStatus} emptyMessage={editor && !sources?.options.length ? "Add a folder to the Editor." : emptyMessage} paths={editor && !sources?.options.some(root => root.value === sources.value) ? EMPTY_REPO_FILES : repoFiles} expandedFolders={expandedFileTreeFolders}
      selectedPath={explorerPath(selectedPath)} dirtyFilePaths={new Set([...dirtyFilePaths].map(explorerPath).filter(path => path !== null))}
      onToggleFolder={toggleFileTreeFolder}
      getFileBookmarkStatus={canManageSidebarFiles ? getSidebarFileStatus : undefined}
      onSetFileBookmarkStatus={canManageSidebarFiles ? setSidebarFileStatusForPath : undefined}
      onOpenFile={path => openFile(path, { source: true, exact: true })}
      onPreviewFile={path => openFile(path, { exact: true })}
      onRefresh={() => void (sandboxMode ? refreshSandboxWorkspace() : onRefresh())}
      addProjectFolder={editor ? dockSurfaces?.editorAddFolder : addProjectFolder}
    />;
  if (dockSurfaces) return <EditorDocumentProvider owner={dockSurfaces.owner} documentKeys={openFilePaths.map(path => {
    const { file, scope } = editorDocument(path);
    return editorDocumentKey(scope, file.path);
  })}>
    {dockSurfaces.explorer ? createPortal(explorer(), dockSurfaces.explorer) : null}
    {dockSurfaces.editor ? createPortal(
      <WorkspaceDockedEditor visible={dockSurfaces.editorVisible} sidebarOpen={fileSidebarOpen} sidebarId={fileSidebarId} onSidebarOpenChange={setFileSidebarOpen}
        sidebar={explorer(fileSidebarOpen ? sidebarToggle : undefined, true)} tabStrip={tabStrip} onSearch={openFileSearch}>
        {visibleTab === "file" && selectedFilePreview ? <div className="workspace-editor-documents" data-split={Boolean(besidePath && openFilePaths.includes(besidePath)) || undefined}>
          {selectedFilePreview}
          {besidePath && openFilePaths.includes(besidePath) ? renderFilePreview(besidePath, true) : null}
        </div> :
          <div className="workspace-diff-empty">Open a file to edit it.</div>}
      </WorkspaceDockedEditor>, dockSurfaces.editor) : null}
    {htmlPreviewError ? <ErrorToast error={htmlPreviewError} /> : null}
    {imagePreview}
  </EditorDocumentProvider>;

  return (
    <>
    <WorkspaceFrame as="aside" panel="files-and-changes" hidden={!visible} inert={!visible}
      className={`workspace-diff-panel${onHide ? " workspace-diff-has-header" : ""} ${visibleTab === "outputs" ? "workspace-diff-overview" : ""} ${expanded ? "expanded" : ""}`}
      id="right-sidebar-files-panel"
      role="tabpanel"
      aria-label="Workspace diffs"
    >
      {!expanded && (
        <div className="workspace-diff-resize-handle" role="separator" aria-orientation="vertical"
          aria-label="Resize diff panel" onPointerDown={onResizeStart} />
      )}
      {dockTool && workspaceName ? <small className="dock-file-scope" title={workspaceName}>{workspaceName}</small> :
        onHide ? <WorkspaceHeader title={visibleTab === "summary" ? "Changes" : "Workspace files"} scope={workspaceName} onHide={onHide} /> : null}
      {tabStrip}
      {htmlPreviewError && <ErrorToast error={htmlPreviewError} />}
      {renderOutputs ? overviewTabs.map(id=><div key={id} className="workspace-diff-tool-view" hidden={visibleTab!=="outputs"||activeOverviewId!==id} inert={visibleTab!=="outputs"||activeOverviewId!==id}>
        {renderOutputs(()=>{setSearchOpen(true);setAddMenuOpen(false);},id)}
      </div>) : null}
      {visibleTab === "outputs" && renderOutputs ? null : visibleTab === "goal" && hasGoalDetails ? (
        <GoalDetailsView
          createRuntime={goalDetails?.createRuntime ?? null}
          goalRuntime={goalDetails?.goalRuntime ?? null}
          subagentRuntime={goalDetails?.subagentRuntime ?? null}
          onRunSubagentLifecycleAction={connection ? runSubagentLifecycleAction : undefined}
        />
      ) : visibleTab === "summary" && summaryAvailable ? (
        trainingSummary ? <TrainingRunSidebarSummary summary={trainingSummary}/> : <SandboxWorkspaceSummary sandboxId={sandboxId} connection={connection}/>
      ) : !hasPanelContent ? (
        <div className="workspace-diff-empty">
          <span>{emptyMessage}</span>
        </div>
      ) : (
        <>


          {visibleTab === "files" && (filesWithPreview ? (
            <div className="workspace-diff-files-preview-layout">
              <WorkspaceDiffFiles
                diff={displayDiff}
                expandedFolderPaths={expandedFileTreeFolders}
                rootPath={fileRootPath}
                repoFiles={treeFiles}
                selectedPath={selectedPath}
                getFileBookmarkStatus={canManageSidebarFiles ? getSidebarFileStatus : undefined}
                onOpenFile={openFile}
                onSetFileBookmarkStatus={canManageSidebarFiles ? setSidebarFileStatusForPath : undefined}
                onToggleFolder={toggleFileTreeFolder}
              />
              {selectedFilePreview ?? (
                <div className="workspace-diff-files-preview-empty">Select a file to review its changes.</div>
              )}
            </div>
          ) : (
            <WorkspaceDiffFiles
              diff={displayDiff}
              expandedFolderPaths={expandedFileTreeFolders}
              rootPath={fileRootPath}
              repoFiles={treeFiles}
              selectedPath={selectedPath}
              getFileBookmarkStatus={canManageSidebarFiles ? getSidebarFileStatus : undefined}
              onOpenFile={openFile}
              onSetFileBookmarkStatus={canManageSidebarFiles ? setSidebarFileStatusForPath : undefined}
              onToggleFolder={toggleFileTreeFolder}
            />
          ))}
          {visibleTab === "file" && selectedPath && (
            selectedFilePreview
          )}
        </>
      )}
    </WorkspaceFrame>
    {imagePreview}
    </>
  );
}
