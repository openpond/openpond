import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { AuthoredDatasetSourceRef, LocalProject } from "@openpond/contracts";
import { TasksetDraftSchema } from "@openpond/contracts/taskset-drafts";
import { contentHash } from "@openpond/harness";
import { readTasksetDraftPackage } from "@openpond/taskset-sdk";
import { ProjectMembershipError } from "./project-membership-store.js";

const manifest = "taskset.json";
const tasksDocument = "tasks/tasks.jsonl";
const gradersDocument = "graders/graders.json";
const documents = [manifest, tasksDocument, gradersDocument, "fixtures/grader-fixtures.json",
  "metrics/policy.json", "environment/contract.json", "comparisons/policy.json"];
const maxDocumentBytes = 16 * 1024 * 1024;
const ignoredDirectories = new Set(["node_modules", "__pycache__", "dist", "build", "coverage", "vendor"]);
const folderPaths = (local: LocalProject) => local.sourceFolders ?? [local.workspacePath];

function directory(root: string, relativePath: string) {
  const segments = relativePath ? relativePath.split("/") : [];
  if (!isAbsolute(root) || segments.some(segment => !segment || segment === "." || segment === ".." ||
    segment.includes("\\") || segment.includes("\0"))) {
    throw new ProjectMembershipError(400, "Invalid authored Dataset source path.");
  }
  return join(root, ...segments);
}

async function requireSourceDirectory(root: string, relativePath: string) {
  const path = directory(root, relativePath);
  let current = root;
  const segments = relativePath ? relativePath.split("/") : [];
  for (const segment of ["", ...segments]) {
    if (segment) current = join(current, segment);
    if (!(await lstat(current)).isDirectory()) throw new ProjectMembershipError(404, "The source folder is unavailable.");
  }
  return path;
}

async function readDocument(root: string, file: string): Promise<Uint8Array | undefined> {
  const split = file.lastIndexOf("/");
  try {
    const parent = await requireSourceDirectory(root, split < 0 ? "" : file.slice(0, split));
    const filePath = join(parent, file.slice(split + 1));
    if (!(await lstat(filePath)).isFile()) throw new Error("The authored document is not a regular file.");
    const fd = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await fd.stat();
      if (!stat.isFile() || stat.size > maxDocumentBytes) throw new Error("The authored document exceeds the preview size limit.");
      const bytes = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const result = await fd.read(bytes, offset, bytes.length - offset, offset);
        if (result.bytesRead === 0) throw new Error("The authored document changed while being read.");
        offset += result.bytesRead;
      }
      const after = await fd.stat();
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) {
        throw new Error("The authored document changed while being read.");
      }
      return bytes;
    } finally {
      await fd.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
    throw error;
  }
}

export async function listAuthoredDatasets(locals: ReadonlyMap<string, LocalProject>, signal: AbortSignal) {
  const seenFolders = new Set<string>();
  const queue = [...locals].flatMap(([localProjectKey, local]) =>
    folderPaths(local).map(folderPath => ({ localProjectKey, localProjectCreatedAt: local.createdAt, folderPath,
      relativePath: "" })));
  const entries = [];
  let incomplete = false;
  // Traverse a bounded number of directories on a requested read. Reopening
  // and a manual refresh can pick up newly authored folders without imports.
  for (let i = 0; i < queue.length && i < 5_000; i++) {
    signal.throwIfAborted();
    const source = queue[i]!;
    const resolved = directory(source.folderPath, source.relativePath);
    if (seenFolders.has(resolved)) continue;
    seenFolders.add(resolved);
    try {
      const path = await requireSourceDirectory(source.folderPath, source.relativePath);
      const files = await readdir(path, { withFileTypes: true });
      if (files.some(file => file.isFile() && file.name === manifest)) {
        const bytes = await readDocument(path, manifest);
        const draft = bytes && TasksetDraftSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes))).data;
        if (draft) {
          let taskCount: number | undefined = draft.datasetArtifact?.rowCount ?? draft.tasks.length;
          let graders: typeof draft.graders | undefined = draft.graders;
          if (!draft.datasetArtifact && files.some(file => file.name === "tasks")) {
            signal.throwIfAborted();
            try {
              const tasks = await readDocument(path, tasksDocument);
              if (tasks) taskCount = new TextDecoder("utf-8", { fatal: true }).decode(tasks)
                .split("\n").filter(line => line.trim()).length;
            } catch {
              taskCount = undefined;
              incomplete = true;
            }
          }
          if (files.some(file => file.name === "graders")) {
            signal.throwIfAborted();
            try {
              const document = await readDocument(path, gradersDocument);
              if (document) graders = TasksetDraftSchema.shape.graders.parse(
                JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(document)));
            } catch {
              graders = undefined;
              incomplete = true;
            }
          }
          entries.push({ ...source, draftId: draft.id, name: draft.name, revision: draft.revision,
            updatedAt: draft.updatedAt, status: draft.status, ...(taskCount === undefined ? {} : { taskCount }),
            ...(graders && { graders: graders.map(grader => ({ id: grader.id, version: grader.version,
              label: grader.label, kind: grader.kind, hash: contentHash(grader) })) }) });
        }
        continue;
      }
      for (const file of files) {
        if (!file.isDirectory() || file.name.startsWith(".") || ignoredDirectories.has(file.name)) continue;
        if (queue.length >= 5_000) { incomplete = true; break; }
        queue.push({ ...source, relativePath: source.relativePath ? source.relativePath + "/" + file.name : file.name });
      }
    } catch {
      incomplete = true;
    }
  }
  signal.throwIfAborted();
  return { entries: entries.sort((a, b) => a.name.localeCompare(b.name) || a.relativePath.localeCompare(b.relativePath)), incomplete };
}

export async function readAuthoredDataset(locals: ReadonlyMap<string, LocalProject>, source: AuthoredDatasetSourceRef,
  signal: AbortSignal,
) {
  const local = locals.get(source.localProjectKey);
  if (!local || local.createdAt !== source.localProjectCreatedAt || !folderPaths(local).includes(source.folderPath)) {
    throw new ProjectMembershipError(404, "The Dataset source is no longer attached to this Project.");
  }
  try {
    const path = await requireSourceDirectory(source.folderPath, source.relativePath);
    const docs = new Map<string, Uint8Array>();
    for (const name of documents) {
      signal.throwIfAborted();
      const data = await readDocument(path, name);
      if (data) docs.set(name, data);
    }
    signal.throwIfAborted();
    const draft = await readTasksetDraftPackage(join(path, manifest), docs);
    if (draft.id !== source.draftId) throw new ProjectMembershipError(409, "The source now contains a different Dataset. Refresh the list.");
    // Only the draft and its authored documents are read. Assets stay on disk.
    return { draft, sourceHash: contentHash(draft) };
  } catch (error) {
    if (signal.aborted || error instanceof ProjectMembershipError) throw error;
    throw new ProjectMembershipError(422, "The authored Dataset files are missing or invalid.");
  }
}
