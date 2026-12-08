import { z } from "zod";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join, parse } from "node:path";
import { RetainedProjectEvaluationSchema, type LocalProject } from "@openpond/contracts";
import { getLocalRecord, putLocalRecord } from "@openpond/persistence";
import { parseAndVerifyTrainingEvaluationTaskPage, TRAINING_API_RESPONSE_MAX_BYTES } from "openpond-sdk/training";
import { ProjectMembershipError } from "./project-membership-store.js";

export const retainedEvaluationArchiveKey = (ownerKey: string, projectKey: string) =>
  `project-retained-evaluations:${ownerKey}:${projectKey}`;

export const RetainedEvaluationArchiveSchema = z.object({
  projectCreatedAt: z.string(),
  localProjectKey: z.string(),
  localProjectCreatedAt: z.string(),
  folderPath: z.string(),
  references: z.record(z.string().regex(/^[a-f0-9]{64}$/), z.string()),
  runs: z.array(RetainedProjectEvaluationSchema),
}).strict();

export type RetainedEvaluationArchive = z.infer<typeof RetainedEvaluationArchiveSchema>;

export function readRetainedEvaluationIndex(home: string, archiveKey: string) {
  const record = getLocalRecord(home, "client_preferences", archiveKey);
  if (!record) return { revision: null, archives: [] };
  const parsed = RetainedEvaluationArchiveSchema.array().or(RetainedEvaluationArchiveSchema).safeParse(record.value);
  if (!parsed.success) throw new ProjectMembershipError(409, "The local evaluation archive is invalid.");
  return { revision: record.revision, archives: Array.isArray(parsed.data) ? parsed.data : [parsed.data] };
}

export function writeRetainedEvaluationIndex(home: string, archiveKey: string, archives: RetainedEvaluationArchive[], revision: number | null) {
  putLocalRecord(home, "client_preferences", archiveKey, archives, revision);
}

export function forgetRetainedEvaluation(home: string, archiveKey: string, projectCreatedAt: string, runId: string) {
  const { revision, archives } = readRetainedEvaluationIndex(home, archiveKey);
  let found = false;
  const remaining = archives.flatMap(archive => {
    if (archive.projectCreatedAt !== projectCreatedAt || !archive.runs.some(run => run.id === runId)) return [archive];
    found = true;
    const runs = archive.runs.filter(run => run.id !== runId);
    const used = new Set(runs.flatMap(run => run.pages.map(page => page.hash)));
    const references = Object.fromEntries(Object.entries(archive.references).filter(([hash]) => used.has(hash)));
    return runs.length ? [{ ...archive, runs, references }] : [];
  });
  if (found) writeRetainedEvaluationIndex(home, archiveKey, remaining, revision);
}

export function readRetainedEvaluationArchives(home: string, archiveKey: string, projectCreatedAt: string,
  attachedLocals: Map<string, LocalProject>,
) {
  return readRetainedEvaluationIndex(home, archiveKey).archives.filter(archive => {
    const folder = attachedLocals.get(archive.localProjectKey);
    return archive.projectCreatedAt === projectCreatedAt && folder?.createdAt === archive.localProjectCreatedAt &&
      (folder.sourceFolders ?? [folder.workspacePath]).includes(archive.folderPath);
  });
}

export async function readRetainedEvaluationFile(root: string, relativePath: string) {
  const segments = relativePath.split("/");
  if (!isAbsolute(root) || !segments.every(segment =>
    segment && !segment.startsWith(".") && !segment.includes("\\") && !segment.includes("\0")) ||
      !relativePath.endsWith(".json")) throw new Error("Invalid retained evaluation path.");
  // Walk the registered root and reference with lstat so an offline or external
  // symlink is rejected before its target is consulted.
  const absolute = join(root, ...segments);
  const { root: filesystemRoot } = parse(absolute);
  let current = filesystemRoot;
  for (const directory of absolute.slice(filesystemRoot.length).split("/").slice(0, -1)) {
    current = join(current, directory);
    if (!(await lstat(current)).isDirectory()) throw new Error("Retained evaluation folder is unavailable.");
  }
  const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > TRAINING_API_RESPONSE_MAX_BYTES) throw new Error("Invalid retained evaluation file.");
    const buffer = Buffer.alloc(stat.size + 1);
    let read = 0;
    while (read < buffer.length) {
      const { bytesRead } = await file.read(buffer, read, buffer.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    if (read !== stat.size) throw new Error("Retained evaluation file changed during read.");
    return { value: JSON.parse(buffer.toString("utf8", 0, read)) as unknown, retainedAt: stat.mtime.toISOString() };
  } finally {
    await file.close();
  }
}

export async function readRetainedEvaluationPage(archive: z.infer<typeof RetainedEvaluationArchiveSchema>,
  run: z.infer<typeof RetainedProjectEvaluationSchema>, page: { hash: string; offset: number },
) {
  try {
    const reference = archive.references[page.hash];
    if (!reference) throw new Error("Missing retained evaluation reference.");
    const source = await readRetainedEvaluationFile(archive.folderPath, reference);
    const value = await parseAndVerifyTrainingEvaluationTaskPage(source.value, {
      jobId: run.jobId, evaluation: { id: run.evaluationId, contentHash: run.evaluationHash }, offset: page.offset,
    });
    if (value.contentHash === page.hash && value.kind === run.kind && value.policyVersion === run.policyVersion &&
        value.taskset.id === run.tasksetId && value.taskset.revision === run.tasksetRevision &&
        value.taskset.contentHash === run.tasksetHash && value.panelSha256 === run.panelHash && value.total === run.total) return value;
  } catch {
    throw new ProjectMembershipError(404, "The retained evaluation page is unavailable.");
  }
  throw new ProjectMembershipError(404, "The retained evaluation page is unavailable.");
}
