export const AGENTS_OVERVIEW_TAB_ID = -2;
import type { WorkspaceDiffFile } from "@openpond/contracts";
import type { FileLocationRange } from "../../lib/file-locations";
import type { DesktopRoute } from "../labs/lab-primary-tab-state";
export type { FileLocationRange } from "../../lib/file-locations";

export type DiffTab = "goal" | "summary" | "files" | "file" | "outputs";

export type WorkspaceDiffPanelViewState = {
  activeTab: DiffTab;
  openFilePaths: string[];
  selectedPath: string | null;
  filesTabOpen: boolean;
  overviewTabs: number[];
  activeOverviewId: number;
  tabOrder: string[];
};

export type WorkspaceDiffTabRequest = {
  overview?: "new" | "experiments" | "agents";
  id: number;
  tab: Extract<DiffTab, "files" | "summary" | "file" | "outputs">;
};

export type WorkspaceDiffOpenFileRequest = {
  id: number;
  path: string;
  file?: WorkspaceDiffFile;
  loading?: boolean;
  loadId?: number;
  sandboxId?: string | null;
  error?: string;
  imageUrl?: string;
  source?: boolean;
  projectFolderWorkspaceId?: string;
  workingSource?: { kind: "local" | "sandbox"; workspaceId: string };
  exactPath?: boolean;
  range?: FileLocationRange;
  origin?: WorkspaceDocumentOrigin | null;
  documentLabel?: string;
  documentRevision?: string;
};

export type WorkspaceDocumentOrigin = DesktopRoute | { kind: "candidate-review"; owner: string } |
  { kind: "skill"; source: "native-skill" | "skill-package"; owner: string };

export type WorkspaceDiffSourceLine = { file: WorkspaceDiffFile; line: number; revision?: string };

export type WorkspaceDiffSideChatTab = {
  id: string;
  title: string;
  running?: boolean;
};

export type WorkspaceFileSourceOption = {
  value: string;
  label: string;
  description?: string;
  unavailable?: boolean;
  removeFromEditor?: () => void;
};

export type WorkspaceFileSourceSwitcher = {
  value: string;
  options: WorkspaceFileSourceOption[];
  onChange: (value: string) => void;
};

export type WorkspaceDiffRefreshOptions = {
  silent?: boolean;
};

export type FileDraft = {
  content: string;
  savedContent: string;
  savedAt?: number;
};

export type SandboxFileSource = {
  sandboxId: string | null;
  emptyMessage: string;
};

export const WORKSPACE_TEMPLATE_CONFIG_PATH = "openpond.config.json";

export function workspaceSnapshotPath(identity: readonly unknown[], path: string): string {
  const name = path.split(/[\\/]/).filter(Boolean).at(-1) ?? "source.txt";
  return `openpond-source:/${encodeURIComponent(JSON.stringify([...identity, path]))}/${name}`;
}

export type RovingTabKey = "ArrowRight" | "ArrowLeft" | "Home" | "End";

export function nextRovingTabIndex(
  currentIndex: number,
  tabCount: number,
  key: RovingTabKey,
): number {
  if (tabCount <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return tabCount - 1;
  if (key === "ArrowRight") return (currentIndex + 1) % tabCount;
  return (currentIndex - 1 + tabCount) % tabCount;
}

export function defaultWorkspaceDiffPanelViewState(): WorkspaceDiffPanelViewState {
  return {
    activeTab: "files",
    openFilePaths: [],
    selectedPath: null,
    filesTabOpen: false,
    overviewTabs: [0],
    activeOverviewId: 0,
    tabOrder: ["overview-0"],
  };
}

export function cloneWorkspaceDiffPanelViewState(
  state: WorkspaceDiffPanelViewState,
): WorkspaceDiffPanelViewState {
  return {
    activeTab: state.activeTab,
    openFilePaths: [...state.openFilePaths],
    selectedPath: state.selectedPath,
    filesTabOpen: state.filesTabOpen,
    overviewTabs: [...state.overviewTabs],
    activeOverviewId: state.activeOverviewId,
    tabOrder: [...state.tabOrder],
  };
}

export function normalizeWorkspaceDiffPanelViewState(
  state: WorkspaceDiffPanelViewState,
  workspaceRootPath: string | null | undefined = null,
): WorkspaceDiffPanelViewState {
  const openFilePaths = uniqueWorkspaceDiffPaths(
    state.openFilePaths
      .map((path) => normalizeWorkspaceDiffPath(path, workspaceRootPath))
      .filter(Boolean),
  );
  const selectedPath = state.selectedPath
    ? normalizeWorkspaceDiffPath(state.selectedPath, workspaceRootPath) || null
    : null;
  return {
    ...cloneWorkspaceDiffPanelViewState(state),
    activeTab: state.activeTab === "file" && !selectedPath ? "files" : state.activeTab,
    openFilePaths,
    selectedPath,
  };
}

export function workspaceDiffPanelViewStatesEqual(
  left: WorkspaceDiffPanelViewState,
  right: WorkspaceDiffPanelViewState,
): boolean {
  return (
    left.activeTab === right.activeTab &&
    left.selectedPath === right.selectedPath &&
    left.filesTabOpen === right.filesTabOpen &&
    left.activeOverviewId === right.activeOverviewId &&
    left.overviewTabs.length === right.overviewTabs.length &&
    left.overviewTabs.every((id, index) => id === right.overviewTabs[index]) &&
    left.tabOrder.length === right.tabOrder.length &&
    left.tabOrder.every((id, index) => id === right.tabOrder[index]) &&
    left.openFilePaths.length === right.openFilePaths.length &&
    left.openFilePaths.every((path, index) => path === right.openFilePaths[index])
  );
}

export function normalizeWorkspaceDiffPath(
  value: string,
  workspaceRootPath: string | null | undefined = null,
  exact = false,
): string {
  let normalized = normalizeWorkspaceDiffPathValue(value);
  const root = workspaceRootPath?.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!root) return normalized;
  if (normalized === root) return "";
  if (normalized.startsWith(`${root}/`)) return normalized.slice(root.length + 1);
  if (exact) return normalized;
  const rootName = root.split("/").filter(Boolean).at(-1);
  if (rootName && normalized.startsWith(`${rootName}/`)) normalized = normalized.slice(rootName.length + 1);
  return normalized;
}

export function isAbsoluteWorkspaceDiffPath(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:\//.test(value);
}

export function placeholderFile(path: string): WorkspaceDiffFile {
  return {
    path,
    status: "unchanged",
    additions: 0,
    deletions: 0,
    patch: "",
    content: null,
  };
}

export function isDirectoryLikeDiffFile(file: WorkspaceDiffFile, repoFiles: string[]): boolean {
  const normalizedPath = normalizeDiffPath(file.path);
  if (!normalizedPath || file.path.endsWith("/")) return true;
  if (file.content == null && /Could not access .+\/null['"]?/.test(file.patch)) return true;

  return repoFiles.some((candidate) => {
    const normalizedCandidate = normalizeDiffPath(candidate);
    return Boolean(normalizedCandidate && normalizedCandidate.startsWith(`${normalizedPath}/`));
  });
}

export function isMarkdownPath(filePath: string): boolean {
  return /\.(?:md|markdown|mdx)$/i.test(filePath) || /(?:^|\/)readme$/i.test(filePath);
}

export function isDocumentPath(filePath: string): boolean {
  return /\.(?:doc|docx|pdf|pptx)$/i.test(filePath);
}

export function isPresentationFile(file: Pick<WorkspaceDiffFile, "path" | "contentType">): boolean {
  return /\.pptx$/i.test(file.path) || file.contentType === "application/vnd.openxmlformats-officedocument.presentationml.presentation";
}

function normalizeWorkspaceDiffPathValue(value: string): string {
  let normalized = value.trim().replace(/^['"`]+|['"`]+$/g, "");
  if (/^file:\/\//i.test(normalized)) {
    try {
      normalized = decodeURIComponent(new URL(normalized).pathname);
    } catch {
      normalized = normalized.replace(/^file:\/\//i, "");
    }
  }
  return normalized.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

function uniqueWorkspaceDiffPaths(paths: string[]): string[] {
  return Array.from(new Set(paths));
}

function normalizeDiffPath(path: string): string | null {
  const normalized = path.replace(/\\/g, "/").replace(/^\.\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  return parts.join("/");
}
