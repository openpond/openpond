import type { Stats } from "node:fs";
import {
  open,
  lstat,
  readdir,
  readFile,
  realpath,
  stat,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { previewAgentImport } from "../connected-evidence/imports.js";
import { connectedJsonLines, object } from "../connected-evidence/normalize.js";
import { claudeGraph } from "../connected-evidence/sources/claude-branches.js";
import { contentHash } from "@openpond/harness";
import { listDatabaseSessions, readDatabaseSession } from "./database.js";
import { claudeConversationTitle, retainedConversationTitle } from "./titles.js";
import { NativeSessionNotReadyError } from "./readiness.js";
import { inspectCodexWindow } from "./codex-window-inventory.js";
import {
  NATIVE_READ_LIMIT,
  type NativeSession,
  type NativeSource,
  type NativeBranchInspection,
  type NativeBranchAnchor,
} from "./contracts.js";

const NATIVE_HISTORY_FILE_LIMIT = 10_000;

async function selectedPath(
  source: NativeSource,
  path: string,
  boundSize = true,
) {
  const root = await realpath(source.root),
    target = await realpath(resolve(root, path));
  const child = relative(root, target);
  if (child.startsWith(`..${sep}`) || child === ".." || isAbsolute(child))
    throw new Error("History path is outside the selected source.");
  if (boundSize && (await stat(target)).size > NATIVE_READ_LIMIT)
    throw new Error("Source file exceeds 32 MiB.");
  return target;
}
async function readSelectedFile(source: NativeSource, path: string, signal?: AbortSignal) {
  const target = await selectedPath(source, path),
    bytes = await readFile(target, { signal });
  signal?.throwIfAborted();
  if (bytes.byteLength > NATIVE_READ_LIMIT)
    throw new Error("Source changed beyond the retained limit.");
  const decoded = target.endsWith(".zst")
    ? zstdDecompressSync(bytes, { maxOutputLength: 64 * 1024 * 1024 })
    : bytes;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(decoded);
  // A writer may be appending its last line. Only complete JSONL records enter snapshots.
  if (target.endsWith(".jsonl") && text && !text.endsWith("\n")) {
    const last = text.lastIndexOf("\n");
    try {
      JSON.parse(text.slice(last + 1));
    } catch {
      return text.slice(0, last + 1);
    }
  }
  return text;
}

export async function inspectSessionWindow(source: NativeSource, session: NativeSession, input: {
  since: string | null; until: string; check(): Promise<void>;
}) {
  if (source.source !== "codex" || source.acquisition !== "files" || session.issue
    || !(session.path || source.root).endsWith(".jsonl")) return null;
  if (session.sourceInstanceId !== source.instanceId) throw new Error("Native session belongs to another selected source.");
  return inspectCodexWindow({ ...input, path: await selectedPath(source, session.path, false), sessionId: session.nativeSessionId });
}
async function pathsBelow(source: NativeSource, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if ((await lstat(source.root)).isFile()) return [""];
  const roots =
    source.source === "codex"
      ? ["sessions", "archived_sessions"]
      : source.source === "grok_build"
        ? ["sessions"]
        : source.source === "claude_code"
          ? ["projects"]
          : source.source === "pi" || source.source === "oh_my_pi"
            ? ["sessions"]
            : [""];
  const paths: string[] = [];
  async function walk(directory: string, depth: number) {
    signal?.throwIfAborted();
    if (depth > 12)
      throw new Error("Selected history exceeds directory depth limit.");
    let entries;
    try {
      entries = await readdir(join(source.root, directory), {
        withFileTypes: true,
      });
    } catch (error) {
      signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    signal?.throwIfAborted();
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(path, depth + 1);
      else if (
        entry.isFile() &&
        (source.source === "openclaw"
          ? entry.name === "manifest.json"
          : source.source === "grok_build"
            ? entry.name === "updates.jsonl"
            : /\.jsonl(?:\.zst)?$/u.test(entry.name))
      )
        paths.push(path);
      if (paths.length > NATIVE_HISTORY_FILE_LIMIT)
        throw new Error(
          "Select a narrower source directory (more than 10,000 history files).",
        );
    }
  }
  for (const root of roots) await walk(root, 0);
  // Explicit export directories need not mimic the application's home layout.
  if (!paths.length && roots[0] !== "") await walk("", 0);
  signal?.throwIfAborted();
  return paths.sort();
}
function sessionFileJson(source: NativeSource, path: string) {
  return (path || source.root).endsWith(".json");
}

function parseBoundedJsonl(text: string) {
  const rows: Record<string, unknown>[] = [];
  let start = 0;
  while (start < text.length && rows.length < 12) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const lineEnd = newline !== -1 && text[end - 1] === "\r" ? end - 1 : end;
    if (lineEnd > start) rows.push(object(JSON.parse(text.slice(start, lineEnd))));
    start = end + 1;
  }
  return rows;
}

type SessionListInput = {
  since?: string;
  cursor?: string;
  parentNativeSessionId?: string;
  claudeMetadataCache?: Map<string, NativeSession>;
};

export async function listSessions(
  source: NativeSource,
  input: SessionListInput & { limit?: number } = {},
) {
  if (!source.available || !source.capabilities.history)
    throw new Error(source.reason ?? "Native history is unavailable.");
  const limit = input.limit ?? 50;
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (input.since && !Number.isFinite(Date.parse(input.since)))
  )
    throw new Error("Invalid history page or date range.");
  if (source.acquisition === "sqlite")
    return listDatabaseSessions(source, { ...input, limit });
  return listFileSessions(source, { ...input, limit });
}

/** Walk the bounded file tree once for the full inventory or selected-path validation. */
export async function listFileSessionInventory(source: NativeSource, signal?: AbortSignal, selectedPaths?: ReadonlySet<string>, codexMetadata?: Map<string, NativeSession>) {
  if (!source.available || !source.capabilities.history || source.acquisition === "sqlite")
    throw new Error(source.reason ?? "Native file history is unavailable.");
  return (await listFileSessions(source, { limit: NATIVE_HISTORY_FILE_LIMIT, signal, selectedPaths, codexMetadata })).items;
}

const EPOCH = new Date(0).toISOString();

function fileSessionIssue(source: NativeSource, path: string, error: unknown): NativeSession {
  const name = basename(path || source.root);
  return {
    nativeSessionId: name, sourceInstanceId: source.instanceId, path, title: name,
    cwd: null, updatedAt: EPOCH,
    issue: error instanceof Error ? error.message : "Unable to inspect native session",
  };
}

function fileRevision(modified: Stats) {
  return [modified.dev, modified.ino, modified.size, modified.mtimeMs, modified.ctimeMs].join(":");
}

async function inspectCodexFile(source: NativeSource, path: string, modified: Stats, signal?: AbortSignal, metadata?: Map<string, NativeSession>) {
  const revision = fileRevision(modified);
  const cached = metadata?.get(path);
  if (cached?.sourceInstanceId === source.instanceId && cached.storageRevision === revision) return cached;
  const item = await inspectFileSession(source, path, modified, revision, signal);
  if (metadata) {
    const after = await lstat(join(source.root, path));
    signal?.throwIfAborted();
    if (after.isFile() && fileRevision(after) === revision) metadata.set(path, item);
  }
  return item;
}

type RankedSessionFile = { path: string; modified: Stats; upperBound: string };

export type CodexRecentInventory = {
  sourceInstanceId: string;
  root: string;
  ranked: RankedSessionFile[];
  items: NativeSession[];
  nextIndex: number;
  recentCount: number;
};

async function rankCodexSessionFiles(source: NativeSource, signal?: AbortSignal): Promise<CodexRecentInventory> {
  const ranked: RankedSessionFile[] = [];
  const items: NativeSession[] = [];
  for (const path of await pathsBelow(source, signal)) {
    signal?.throwIfAborted();
    try {
      const modified = await lstat(join(source.root, path));
      if (!modified.isFile()) continue;
      const date = modified.mtime.getTime() >= 0 ? modified.mtime.toISOString() : EPOCH;
      // A read error sorts at the epoch even when the file has a different mtime.
      const upperBound = date.localeCompare(EPOCH) > 0 ? date : EPOCH;
      ranked.push({ path, modified, upperBound });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") items.push(fileSessionIssue(source, path, error));
    }
  }
  // The stable sort retains the original path order when mtimes are equal.
  ranked.sort((a, b) => b.upperBound.localeCompare(a.upperBound));
  return { sourceInstanceId: source.instanceId, root: source.root, ranked, items, nextIndex: 0, recentCount: 0 };
}

/** Resolve an exact unfiltered prefix, deferring reads that cannot outrank it. */
export async function listRecentCodexSessions(
  source: NativeSource, count: number, previous?: CodexRecentInventory, signal?: AbortSignal, metadata?: Map<string, NativeSession>,
): Promise<CodexRecentInventory> {
  if (source.source !== "codex" || source.acquisition !== "files" || !source.available || !source.capabilities.history)
    throw new Error(source.reason ?? "Native Codex history is unavailable.");
  const saved = previous?.sourceInstanceId === source.instanceId && previous.root === source.root
    ? previous : await rankCodexSessionFiles(source, signal);
  let { recentCount, nextIndex } = saved;
  const items = [...saved.items];
  while (nextIndex < saved.ranked.length && recentCount < count) {
    signal?.throwIfAborted();
    const { path, modified } = saved.ranked[nextIndex++]!;
    try {
      const item = await inspectCodexFile(source, path, modified, signal, metadata);
      items.push(item);
      if (Date.parse(item.updatedAt) >= 0 && item.updatedAt.localeCompare(EPOCH) > 0) recentCount++;
    } catch (error) {
      signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") items.push(fileSessionIssue(source, path, error));
    }
  }
  signal?.throwIfAborted();
  // Full listing breaks equal timestamps (including issues) by the original path order.
  items.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { ...saved, items, nextIndex, recentCount };
}

async function inspectFileSession(
  source: NativeSource, path: string, modified: Stats, storageRevision: string, signal?: AbortSignal,
): Promise<NativeSession> {
  let text: string;
  if (
    source.acquisition !== "bundle" &&
    !sessionFileJson(source, path) &&
    source.source !== "hermes" &&
    !(path || source.root).endsWith(".zst")
  ) {
    const handle = await open(await selectedPath(source, path, false), "r");
    try {
      signal?.throwIfAborted();
      const buffer = Buffer.alloc(256 * 1024),
        read = await handle.read(buffer, 0, buffer.length, 0);
      signal?.throwIfAborted();
      const prefix = buffer.subarray(0, read.bytesRead).toString("utf8"),
        end = prefix.lastIndexOf("\n");
      text = prefix;
      if (!prefix.endsWith("\n")) {
        try {
          JSON.parse(prefix.slice(end + 1));
        } catch {
          text = prefix.slice(0, end + 1);
        }
      }
      // Claude appends custom titles and summaries to the end of its log.
      // Read a bounded tail too, without importing the entire conversation.
      const size = (await handle.stat()).size;
      signal?.throwIfAborted();
      if (source.source === "claude_code" && size > read.bytesRead) {
        const tailStart = Math.max(read.bytesRead, size - buffer.length);
        const tailBuffer = Buffer.alloc(buffer.length + 1);
        const tailRead = await handle.read(tailBuffer, 0, tailBuffer.length, tailStart - 1);
        signal?.throwIfAborted();
        let tail = tailBuffer.subarray(0, tailRead.bytesRead).toString("utf8");
        const firstEnd = tail.indexOf("\n");
        tail = firstEnd < 0 ? "" : tail.slice(firstEnd + 1);
        if (!tail.endsWith("\n")) {
          const end = tail.lastIndexOf("\n");
          try { JSON.parse(tail.slice(end + 1)); }
          catch { tail = tail.slice(0, end + 1); }
        }
        text += `\n${tail}`;
      }
    } finally {
      await handle.close();
    }
  } else text = await readSelectedFile(source, path, signal);
  signal?.throwIfAborted();
  const rows =
    source.acquisition === "bundle" || sessionFileJson(source, path)
      ? [object(JSON.parse(text))]
      : source.source === "claude_code"
        ? text.split(/\r?\n/u).filter(Boolean).map((line) => object(JSON.parse(line)))
        : parseBoundedJsonl(text);
  const header =
    rows.find(
      (row) => row.type === "session" || row.type === "session_meta",
    ) ??
    rows[0] ??
    {};
  const payload =
    header.type === "session_meta"
      ? object(header.payload)
      : source.source === "grok_build"
        ? object(header.params)
        : source.source === "opencode"
          ? object(header.info)
          : header;
  const id = source.source === "claude_code"
    ? basename(path || source.root).replace(/\.jsonl(?:\.zst)?$/u, "")
    : typeof payload.id === "string"
      ? payload.id
      : typeof payload.sessionId === "string"
        ? payload.sessionId
        : basename(path).replace(/\.jsonl(?:\.zst)?$/u, "");
  // Claude writes queue/history bookkeeping before its first message. The
  // native session's message metadata owns cwd; encoded project-directory
  // names are ambiguous and must never be decoded into a guessed path.
  const claudeWorker = source.source === "claude_code" && /(?:^|\/)subagents\/agent-[^/]+\.jsonl$/u.test(path)
    ? rows.find(row => row.isSidechain === true && typeof row.agentId === "string" && `agent-${row.agentId}` === id && typeof row.sessionId === "string" && basename(dirname(dirname(path))) === row.sessionId) : undefined;
  const claudeMessage = source.source === "claude_code"
    ? rows.find((row) => row.sessionId === (claudeWorker?.sessionId ?? id) && row.type === "user" && typeof row.cwd === "string" && isAbsolute(row.cwd))
    : undefined;
  let cwd = claudeMessage?.cwd ?? payload.cwd;
  let title = source.source === "claude_code"
    ? claudeConversationTitle(rows, claudeWorker ? String(claudeWorker.sessionId) : id, Boolean(claudeWorker))
    : retainedConversationTitle(payload.title, id);
  if (source.source === "grok_build" && path.endsWith("updates.jsonl")) {
    try {
      const summary = object(JSON.parse(await readSelectedFile(source, join(dirname(path), "summary.json"), signal)));
      const info = object(summary.info);
      if (info.id === id) {
        cwd = info.cwd;
        if (typeof summary.generated_title === "string") title = summary.generated_title.slice(0, 500);
      }
    } catch {
      signal?.throwIfAborted();
      // Missing/unreadable metadata leaves history readable without native resume.
    }
  }
  return {
    nativeSessionId: id,
    ...(claudeWorker ? { parentNativeSessionId: String(claudeWorker.sessionId) } : {}),
    sourceInstanceId: source.instanceId,
    path,
    title,
    cwd: typeof cwd === "string" && isAbsolute(cwd) ? cwd : null,
    updatedAt: modified.mtime.toISOString(),
    storageRevision,
  };
}

async function listFileSessions(
  source: NativeSource,
  input: SessionListInput & { limit: number; signal?: AbortSignal; selectedPaths?: ReadonlySet<string>; codexMetadata?: Map<string, NativeSession> },
) {
  const { limit, signal } = input;
  const paths = await pathsBelow(source, signal),
    candidates: NativeSession[] = [];
  for (const path of paths) {
    signal?.throwIfAborted();
    if (input.selectedPaths && !input.selectedPaths.has(path)) continue;
    if (input.parentNativeSessionId && source.source === "claude_code" && !path.replaceAll("\\", "/").includes(`/${input.parentNativeSessionId}/subagents/`)) continue;
    if (input.cursor && path <= input.cursor) continue;
    try {
      const cache = source.source === "claude_code" ? input.claudeMetadataCache : undefined;
      const codexMetadata = source.source === "codex" && source.acquisition === "files" ? input.codexMetadata : undefined;
      const modified = await (cache || codexMetadata ? lstat : stat)(join(source.root, path));
      signal?.throwIfAborted();
      if ((cache || codexMetadata) && !modified.isFile()) continue;
      if (input.since && modified.mtimeMs < Date.parse(input.since)) continue;
      if (codexMetadata) {
        candidates.push(await inspectCodexFile(source, path, modified, signal, codexMetadata));
        if (candidates.length > limit) break;
        continue;
      }
      const storageRevision = fileRevision(modified);
      const cacheKey = JSON.stringify([source.instanceId, source.root, path]);
      const cached = cache?.get(cacheKey);
      if (cache && cached?.storageRevision === storageRevision) {
        cache.delete(cacheKey);
        cache.set(cacheKey, cached);
        candidates.push(cached);
        if (candidates.length > limit) break;
        continue;
      }
      const candidate = await inspectFileSession(source, path, modified, storageRevision, signal);
      candidates.push(candidate);
      if (cache) {
        cache.delete(cacheKey);
        cache.set(cacheKey, candidate);
        if (cache.size > 1_024) cache.delete(cache.keys().next().value!);
      }
    } catch (error) {
      signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      candidates.push(fileSessionIssue(source, path, error));
    }
    if (candidates.length > limit) break;
  }
  signal?.throwIfAborted();
  return {
    items: candidates.slice(0, limit),
    nextCursor: candidates.length > limit ? candidates[limit - 1]!.path : null,
  };
}
/** Revalidate worker identity after acquisition; parent sessionId is shared by siblings. */
function assertClaudeIdentity(session: NativeSession, rows: Record<string, unknown>[]) {
  const graph = claudeGraph(rows);
  if (graph.sessionId !== (session.parentNativeSessionId ?? session.nativeSessionId)) throw new Error("Native session changed identity.");
  if (session.parentNativeSessionId) {
    const messages = rows.filter(row => row.type === "user" || row.type === "assistant");
    if (messages.some(row => row.isSidechain !== true || `agent-${String(row.agentId)}` !== session.nativeSessionId))
      throw new Error("Native worker changed identity.");
  }
  return graph;
}
export async function inspectSessionBranches(source: NativeSource, session: NativeSession): Promise<NativeBranchInspection> {
  if (source.source !== "claude_code") return { revision: "", branches: [] };
  if (session.issue) throw new Error(session.issue);
  if (session.sourceInstanceId !== source.instanceId) throw new Error("Native session belongs to another selected source.");
  const text = await readSelectedFile(source, session.path);
  const graph = assertClaudeIdentity(session, connectedJsonLines({ path: basename(session.path), text }));
  return { revision: contentHash(text), branches: graph.branches() };
}

export async function readSession(
  source: NativeSource,
  session: NativeSession,
  input: { branchLeafId?: string; expectedBranchRevision?: string; branchAnchor?: NativeBranchAnchor; latestBranch?: boolean } = {},
) {
  if (session.issue) throw new Error(session.issue);
  if (session.sourceInstanceId !== source.instanceId)
    throw new Error("Native session belongs to another selected source.");
  let files;
  if (source.acquisition === "sqlite")
    files = [readDatabaseSession(source, session.nativeSessionId)];
  else if (source.acquisition === "bundle") {
    const directory = session.path.slice(0, -"manifest.json".length);
    files = await Promise.all(
      ["manifest.json", "events.jsonl", "session-branch.json"].map(
        async (path) => ({
          path,
          text: await readSelectedFile(source, `${directory}${path}`),
        }),
      ),
    );
  } else
    files = [
      {
        path: basename(session.path || source.root).replace(/\.zst$/u, ""),
        text: await readSelectedFile(source, session.path),
      },
    ];
  if (input.expectedBranchRevision && !input.branchLeafId) throw new Error("Choose a branch before supplying its revision.");
  if (source.source === "claude_code") {
    const file = files[0]!;
    const graph = assertClaudeIdentity(session, connectedJsonLines(file));
    if (input.latestBranch) {
      if (input.branchLeafId || input.expectedBranchRevision || input.branchAnchor) throw new Error("Choose either the latest conversation or an explicit branch.");
      // Desktop inspection follows the native conversation. Imports keep their
      // existing explicit branch authority and never enable this option.
      files = [{ ...file, text: graph.select(graph.latestLeafId()).chain.map(row => JSON.stringify(row)).join("\n") + "\n" }];
    }
    if (input.branchAnchor) {
      if (input.branchLeafId || input.expectedBranchRevision) throw new Error("Choose either a frozen branch snapshot or a followed branch anchor.");
      const anchor = graph.select(input.branchAnchor.leafId);
      if (anchor.chainHash !== input.branchAnchor.chainHash) throw new Error("The selected branch history changed. Review and select it again before syncing.");
      const descendants = graph.leaves.filter(leaf => graph.select(leaf.uuid as string).chain.some(row => row.uuid === input.branchAnchor!.leafId));
      if (descendants.length !== 1) throw new Error("The selected branch diverged. Pause this connection and choose its branch again.");
      input = { ...input, branchLeafId: descendants[0]!.uuid as string };
    }
    if (input.expectedBranchRevision && contentHash(file.text) !== input.expectedBranchRevision) throw new Error("This conversation changed. Refresh its branches and choose again.");
    if (input.branchLeafId) {
      if (!graph.leaves.some(leaf => leaf.uuid === input.branchLeafId)) throw new Error("The selected Claude branch is no longer a leaf. Refresh and choose again.");
      // Selected-branch consent never uploads sibling transcript rows. The
      // retained native file is unchanged; admission receives only this chain.
      files = [{ ...file, text: graph.select(input.branchLeafId).chain.map(row => JSON.stringify(row)).join("\n") + "\n" }];
    }
  } else if (input.expectedBranchRevision || input.branchAnchor) throw new Error("Branch revision selection is only supported for Claude Code.");
  const preview = previewAgentImport({
    source: source.source,
    files,
    acquisition: {
      machineId: source.machineId,
      sourceInstanceId: source.instanceId,
    },
    ...input,
  });
  if (preview.issues.length && preview.issues.every(issue => issue.code === "no_user_request"))
    throw new NativeSessionNotReadyError();
  if (preview.issues.length)
    throw new Error(preview.issues.map((issue) => issue.message).join("; "));
  if (
    source.acquisition === "sqlite" &&
    preview.sessions.some((item) => item.sessionId !== session.nativeSessionId)
  )
    throw new Error("Native session changed identity.");
  return { files, preview, branchLeafId: input.branchLeafId };
}
