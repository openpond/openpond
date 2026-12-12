import { splitFileLocation } from "./file-locations";

export type ChatFilePathMatch = {
  displayPath: string;
  path: string;
  end: number;
};

export type ChatFilePathOptions = {
  workspaceRootPath?: string | null;
  fileBasePath?: string | null;
  /** Decode URL escapes only at an explicit Markdown href boundary. */
  href?: boolean;
};

export type ChatWorkspaceRootOptions = {
  projectTargetDetail: string;
  projectTargetValue: string;
  workspaceRepoPath?: string | null;
  workspaceTargetValue: string;
};

const FILE_EXTENSIONS = new Set([
  "bash",
  "c",
  "cc",
  "cjs",
  "cpp",
  "css",
  "csv",
  "docx",
  "env",
  "gif",
  "go",
  "graphql",
  "h",
  "hpp",
  "html",
  "htm",
  "ico",
  "java",
  "jpeg",
  "jpg",
  "js",
  "json",
  "jsx",
  "lock",
  "lockb",
  "md",
  "mdx",
  "m4v",
  "mjs",
  "mov",
  "mp4",
  "pdf",
  "pptx",
  "png",
  "py",
  "rs",
  "scss",
  "sh",
  "sql",
  "svg",
  "toml",
  "ts",
  "tsx",
  "txt",
  "xlsx",
  "webp",
  "webm",
  "yaml",
  "yml",
  "zsh",
]);

const EXTENSIONLESS_FILES = new Set(["AGENTS.md", "Dockerfile", "LICENSE", "Makefile", "README"]);
const SEGMENT = String.raw`[A-Za-z0-9_.@+-]+`;
const PATH_WITH_SLASH = new RegExp(
  String.raw`^(?:(?:\.{1,2}|~)?[\\/]|[A-Za-z]:[\\/])?(?:${SEGMENT}[\\/])+${SEGMENT}(?::\d+(?::\d+)?)?`,
);
const SINGLE_FILE = new RegExp(String.raw`^${SEGMENT}(?::\d+(?::\d+)?)?`);
const RESOURCE_FILE_REF = /^(?:workspace|sandbox):file:[^\s<>()]+/;

export function chatFileBadgeMarkdown(kind: "workspace" | "sandbox", path: string) {
  const name = (path.split(/[\\/]/).at(-1) || path).replace(/[\\[\]\r\n]/g, " ").slice(0, 500);
  const href = encodeURIComponent(path).replaceAll("(", "%28").replaceAll(")", "%29");
  return `[${name}](${kind}:file:${href})`;
}

export function parseChatFileBadgeHref(href: string) {
  const match = /^(workspace|sandbox):file:([^\s]{1,6000})$/.exec(href);
  if (!match) return null;
  try {
    const path = decodeURIComponent(match[2]!).replace(/\\/g, "/");
    if (!path || /[\u0000\r\n]/.test(path)) return null;
    return match[1] === "sandbox" ? path.replace(/^\/workspace\/(?:app\/)?/, "") : path;
  } catch { return null; }
}

export function resolveChatWorkspaceRootPath({
  projectTargetDetail,
  projectTargetValue,
  workspaceRepoPath,
  workspaceTargetValue,
}: ChatWorkspaceRootOptions): string | null {
  const repoPath = workspaceRepoPath?.trim();
  if (repoPath) return repoPath;
  if (
    workspaceTargetValue !== "local" ||
    !projectTargetValue.startsWith("local:")
  ) {
    return null;
  }
  return projectTargetDetail.trim() || null;
}

export function matchChatFilePathAt(
  content: string,
  start: number,
  options: ChatFilePathOptions = {},
): ChatFilePathMatch | null {
  if (!isPathBoundary(content[start - 1])) return null;
  const slice = content.slice(start);
  if (slice[0] === '"' || slice[0] === "'") {
    const closing = slice.indexOf(slice[0], 1);
    const quoted = closing > 1 ? slice.slice(1, closing) : "";
    if (/^(?:[~/\\]|[A-Za-z]:[\\/])/.test(quoted)) {
      const normalized = normalizeChatFilePath(quoted, options);
      if (normalized) return { ...normalized, end: start + closing + 1 };
    }
  }
  const root = options.workspaceRootPath?.replace(/[\\/]+$/, "");
  if (root && slice.startsWith(`${root}/`)) {
    const relative = slice.slice(root.length + 1);
    const match = PATH_WITH_SLASH.exec(relative) ?? SINGLE_FILE.exec(relative);
    const normalized = match && normalizeChatFilePath(`${root}/${match[0]}`, options);
    if (normalized) return { ...normalized, end: start + normalized.displayPath.length };
  }
  const resourceMatch = RESOURCE_FILE_REF.exec(slice);
  const slashMatch = resourceMatch ? null : PATH_WITH_SLASH.exec(slice);
  const singleMatch = resourceMatch || slashMatch ? null : SINGLE_FILE.exec(slice);
  const raw = trimTrailingPathPunctuation((resourceMatch ?? slashMatch ?? singleMatch)?.[0] ?? "");
  if (!raw) return null;
  const normalized = normalizeChatFilePath(raw, options);
  if (!normalized) return null;
  return { ...normalized, end: start + raw.length };
}

export function normalizeChatFilePath(
  value: string,
  options: ChatFilePathOptions = {},
): Omit<ChatFilePathMatch, "end"> | null {
  const displayPath = cleanChatFileReference(value);
  if (!displayPath || /^https?:\/\//i.test(displayPath)) return null;
  const pathWithResourceRef = normalizeFileUrlPath(normalizeResourceFileRefPath(displayPath), options.href);
  const pathWithoutLine = splitFileLocation(pathWithResourceRef).path;
  if (!isLikelyFilePath(pathWithoutLine.replace(/(\.html?)[?#].*$/i, "$1"), options.href)) return null;
  return {
    displayPath,
    path: normalizeWorkspacePath(
      options.fileBasePath && !/^(?:workspace|sandbox):file:/i.test(displayPath) && !/^(?:[~/\\]|[A-Za-z]:|(?:workspace|sandbox):file:)/.test(pathWithoutLine)
        ? `${options.fileBasePath.replace(/[\\/]+$/, "")}/${pathWithoutLine.replace(/^\.\//, "")}`
        : pathWithoutLine,
    ),
  };
}

export function cleanChatFileReference(value: string): string {
  const cleaned = trimTrailingPathPunctuation(value.trim().replace(/^['"`]+|['"`]+$/g, "").trim());
  if (!cleaned.endsWith("\\")) return cleaned;
  const withoutBreak = cleaned.slice(0, -1).trimEnd();
  const { path } = splitFileLocation(withoutBreak);
  // A Markdown hard break after a file reference is not a directory separator.
  return !/[\\/]$/.test(path) && isLikelyFilePath(path, true) ? withoutBreak : cleaned;
}

function normalizeResourceFileRefPath(path: string): string {
  const resourceMatch = /^(workspace|sandbox):file:(.*)$/i.exec(path);
  if (!resourceMatch) return path;
  const kind = resourceMatch[1]?.toLowerCase();
  let value = resourceMatch[2] ?? "";
  if (kind === "sandbox") {
    value = value.replace(/^\/workspace\/app\//, "").replace(/^\/workspace\//, "");
  }
  return value;
}

function normalizeFileUrlPath(path: string, href = false): string {
  if (!/^file:\/\//i.test(path)) {
    if (href) { try { return decodeURIComponent(path); } catch { /* Literal percent signs remain valid. */ } }
    return path;
  }
  try {
    const url = new URL(path);
    return decodeURIComponent(url.pathname) + (/\.html?$/i.test(url.pathname) ? url.search + url.hash : /^#L\d+/.test(url.hash) ? url.hash : "");
  } catch {
    return path.replace(/^file:\/\//i, "");
  }
}

function normalizeWorkspacePath(path: string): string {
  // Keep explicit locations intact until the server resolves the link across
  // all project folders; the sidebar can shorten the display path afterwards.
  return path.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

function isLikelyFilePath(path: string, href = false): boolean {
  if (/[\n\r]/.test(path) || (!href && /^[^/\\]*\s/.test(path)) || /[=;?<>|]/.test(path)) return false;
  if (/[\\/]$/.test(path) && /[^.~/\\]/.test(path)) return true;
  const fileName = path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? path;
  if (EXTENSIONLESS_FILES.has(fileName)) return true;
  if (/^\.[A-Za-z_]/.test(fileName)) return true;
  const extension = fileName.includes(".") ? fileName.split(".").at(-1)?.toLowerCase() : null;
  return Boolean(extension && FILE_EXTENSIONS.has(extension));
}

function isPathBoundary(value: string | undefined): boolean {
  return !value || /[\s([{<"'`]/.test(value);
}

function trimTrailingPathPunctuation(value: string): string {
  return value.replace(/[.,;!?]+$/, "").replace(/[\])}]+$/, "");
}

/** Only an explicit file-list declaration supplies a base for the following list. */
export function chatFileListDirectory(content: string): string | null {
  const match = /^(?:#{1,6}\s*)?(?:\*\*)?(?:(?:the|both|all)\s+)?(?:updated\s+)?(?:files|outputs|deliverables|everything|slide\s+and\s+deck)(?:\*\*)?\s*(?:(?:is|are)\s+)?(?:\(\s*)?(?:in|at|under|:)\s*`((?:~[\/]|[\/]|[A-Za-z]:[\/])[^`\n]+[\/])`/i.exec(content.trim());
  return match?.[1] ?? null;
}
