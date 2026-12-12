import { promises as fs, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { isGeneratedWorkspacePath, listPlainWorkspaceFiles, readPlainWorkspaceDirectory, type PlainWorkspaceEntry } from "./workspace-common.js";

const MAX_ROOTS = 4;
const MAX_WATCHED_DIRECTORIES = 8_192;
const IDLE_MS = 120_000;
const VERIFY_MS = 120_000;
const INCOMPLETE_WATCH_VERIFY_MS = 20_000;

type Directory = {
  entries?: PlainWorkspaceEntry[] | null;
  watcher?: FSWatcher;
  revision: number;
};

class PlainWorkspaceFileIndex {
  private readonly directories = new Map<string, Directory>();
  private watched = 0;
  private revision = 0;
  private closed = false;
  private snapshot?: { files: string[]; revision: number; verifyAfter: number };
  private pending?: Promise<string[]>;

  constructor(private readonly root: string) {}

  async files(refresh: boolean): Promise<string[]> {
    if (refresh && this.pending) await this.pending;
    if (this.closed) return listPlainWorkspaceFiles(this.root, Infinity);
    if (this.pending) return this.pending;
    const verify = refresh || (this.snapshot && this.snapshot.verifyAfter <= Date.now());
    if (verify) this.clearDirectories();
    if (this.snapshot?.revision === this.revision) return this.snapshot.files;
    const revision = this.revision;
    const previousFiles = this.snapshot?.files;
    const verifyAfter = verify ? Infinity : this.snapshot?.verifyAfter ?? Infinity;
    const visited = new Set<string>();
    this.pending = listPlainWorkspaceFiles(this.root, Infinity, directory => {
      visited.add(directory);
      return this.readDirectory(directory);
    }).then(files => {
      for (const directory of this.directories.keys()) if (!visited.has(directory)) this.dropDirectory(directory);
      const complete = this.watched === this.directories.size && this.directories.size > 0;
      const unchanged = previousFiles?.length === files.length && previousFiles.every((file, index) => file === files[index]);
      this.snapshot = {
        files: unchanged ? previousFiles : files,
        revision,
        verifyAfter: Math.min(verifyAfter, Date.now() + (complete ? VERIFY_MS : INCOMPLETE_WATCH_VERIFY_MS)),
      };
      return this.snapshot.files;
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  close(): void {
    this.closed = true;
    this.clearDirectories();
    this.snapshot = undefined;
  }

  private clearDirectories(): void {
    for (const directory of this.directories.keys()) this.dropDirectory(directory);
    this.revision++;
  }

  private dropDirectory(directory: string): void {
    const entry = this.directories.get(directory);
    if (entry?.watcher) {
      entry.watcher.close();
      this.watched--;
    }
    this.directories.delete(directory);
  }

  private invalidate(directory: string, filename: string | null): void {
    const child = filename ? (directory ? `${directory}/${filename}` : filename) : null;
    if (child && isGeneratedWorkspacePath(child)) return;
    const entry = this.directories.get(directory);
    if (!entry) return;
    this.revision++;
    entry.revision++;
    entry.entries = undefined;
    if (child && !this.directories.has(child)) return;
    const moved = child ?? directory;
    for (const known of this.directories.keys()) {
      if (known !== directory && (!moved || known === moved || known.startsWith(`${moved}/`))) this.dropDirectory(known);
    }
  }

  private async readDirectory(directory: string): Promise<Iterable<PlainWorkspaceEntry> | null> {
    if (this.closed) return readPlainWorkspaceDirectory(this.root, directory);
    let entry = this.directories.get(directory);
    if (entry?.entries !== undefined) return entry.entries;
    if (!entry) {
      entry = { revision: 0 };
      this.directories.set(directory, entry);
    }
    if (!entry.watcher && this.watched < MAX_WATCHED_DIRECTORIES) {
      const watchedEntry = entry;
      try {
        const watcher = watch(path.join(this.root, directory), { persistent: false }, (event, filename) => {
          if (event === "rename" && this.directories.get(directory) === watchedEntry) this.invalidate(directory, filename);
        });
        entry.watcher = watcher;
        this.watched++;
        watcher.on("error", () => {
          if (this.directories.get(directory) !== watchedEntry) return;
          this.invalidate(directory, null);
          this.dropDirectory(directory);
        });
      } catch {
        // Its parent can still report structural changes. Verify unwatched paths sooner.
      }
    }
    const revision = entry.revision;
    const result = await readPlainWorkspaceDirectory(this.root, directory);
    const entries = result ? [...result] : null;
    if (entry.revision === revision) entry.entries = entries;
    return entries;
  }
}

export function createPlainWorkspaceFileCache() {
  const roots = new Map<string, { identity: string; index: PlainWorkspaceFileIndex; expiry: NodeJS.Timeout }>();
  let closed = false;
  function evict(root: string) {
    const current = roots.get(root);
    if (!current) return;
    roots.delete(root);
    clearTimeout(current.expiry);
    current.index.close();
  }

  return {
    async files(root: string, refresh = false): Promise<string[]> {
      const info = await fs.stat(root).catch(() => null);
      if (!info?.isDirectory()) {
        evict(root);
        return [];
      }
      if (closed) return listPlainWorkspaceFiles(root, Infinity);
      const identity = `${info.dev}:${info.ino}`;
      let current = roots.get(root);
      if (current && current.identity !== identity) {
        evict(root);
        current = undefined;
      }
      if (current) {
        roots.delete(root);
        current.expiry.refresh();
      } else {
        if (roots.size >= MAX_ROOTS) evict(roots.keys().next().value!);
        current = {
          identity,
          index: new PlainWorkspaceFileIndex(root),
          expiry: setTimeout(() => evict(root), IDLE_MS).unref(),
        };
      }
      roots.set(root, current);
      return current.index.files(refresh);
    },
    close() {
      closed = true;
      for (const root of roots.keys()) evict(root);
    },
  };
}
