import { deferredObject, deferredStrictObject } from "./deferred-object.js";
import { z } from "zod";

export const LOCAL_RUN_RECEIPT_DIRECTORY = ".openpond/local-runs";
export const LOCAL_EXPERIMENT_ARTIFACT_DIRECTORY = ".openpond/local-artifacts";

const localRunText = (limit: number) => z.string().trim().min(1).max(limit);
const localRecordId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/);
const localRunSourcePath = localRunText(1024).refine(value =>
  !value.includes("\\") && !value.includes(":") && !value.includes("\0") &&
  value.split("/").every(segment => segment && segment !== "." && segment !== ".."));

export const LocalRunReceiptSchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.local-run.v1"),
  id: localRecordId,
  name: localRunText(180),
  startedAt: z.iso.datetime().optional(),
  finishedAt: z.iso.datetime(),
  method: localRunText(280),
  model: localRunText(280).optional(),
  harness: localRunText(280).optional(),
  usage: z.object({
    costUsd: z.number().finite().nonnegative().optional(),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
  }).strict().optional(),
  sampleCount: z.number().int().positive().optional(),
  split: localRunText(500),
  metrics: z.array(z.object({ label: localRunText(100), value: z.number().finite(), unit: localRunText(24).optional() }).strict()).min(1).max(24),
  notes: localRunText(1600).optional(),
  sourcePaths: z.array(localRunSourcePath).max(12).default([]),
  sourceChatId: localRunText(200).optional(),
})).refine(run => !run.startedAt || Date.parse(run.startedAt) <= Date.parse(run.finishedAt), {
  path: ["startedAt"], message: "A run must start at or before its finish time.",
});
export type LocalRunReceipt = z.infer<typeof LocalRunReceiptSchema>;
export const LocalRunReceiptListSchema = deferredStrictObject(() => ({
  items: z.array(LocalRunReceiptSchema),
  invalidCount: z.number().int().nonnegative(),
}));

export const LocalExperimentArtifactSchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.local-experiment-artifact.v1"),
  id: localRecordId,
  kind: z.enum(["model", "grader"]),
  name: localRunText(180),
  version: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
  method: localRunText(120),
  description: localRunText(1600),
  sourcePaths: z.array(localRunSourcePath).min(1).max(12),
}));
export type LocalExperimentArtifact = z.infer<typeof LocalExperimentArtifactSchema>;
export const LocalExperimentArtifactListSchema = LocalRunReceiptListSchema.extend({
  items: z.array(LocalExperimentArtifactSchema),
});

export type WorkspaceFileResolution =
  | { status: "resolved"; path: string; kind: "file" | "directory" }
  | { status: "ambiguous" | "missing"; candidates: string[]; truncated: boolean };

export const LOCAL_PATH_WORKSPACE_ID_PREFIX = "local_path:";
const PROJECT_FOLDER_WORKSPACE_ID_PREFIX = "project_folder:";

export function projectFolderWorkspaceId(projectId: string, folder: string): string {
  return `${PROJECT_FOLDER_WORKSPACE_ID_PREFIX}${JSON.stringify([projectId, folder])}`;
}

export function projectFolderFromWorkspaceId(workspaceId: string): { projectId: string; folder: string } | null {
  if (!workspaceId.startsWith(PROJECT_FOLDER_WORKSPACE_ID_PREFIX)) return null;
  try {
    const result: unknown = JSON.parse(workspaceId.slice(PROJECT_FOLDER_WORKSPACE_ID_PREFIX.length));
    if (!Array.isArray(result) || result.length !== 2) return null;
    const [projectId, folder] = result;
    return typeof projectId === "string" && projectId && typeof folder === "string" && folder
      ? { projectId, folder } : null;
  } catch { return null; }
}

export function localPathWorkspaceId(workspacePath: string): string {
  return `${LOCAL_PATH_WORKSPACE_ID_PREFIX}${workspacePath.trim()}`;
}

export function workspacePathFromLocalPathWorkspaceId(workspaceId: string): string | null {
  return workspaceId.startsWith(LOCAL_PATH_WORKSPACE_ID_PREFIX)
    ? workspaceId.slice(LOCAL_PATH_WORKSPACE_ID_PREFIX.length).trim() || null
    : null;
}

export const WorkspaceStateSchema = deferredObject(() => ({
  appId: z.string(),
  source: z.enum(["openpond", "github", "local_git", "local_folder", "unknown"]),
  workspacePath: z.string(),
  repoPath: z.string(),
  initialized: z.boolean(),
  remoteUrl: z.string().nullable(),
  expectedRemoteUrl: z.string().nullable(),
  currentBranch: z.string().nullable(),
  headCommit: z.string().nullable().optional().default(null),
  upstreamBranch: z.string().nullable().optional().default(null),
  ahead: z.number().int().nonnegative().optional().default(0),
  behind: z.number().int().nonnegative().optional().default(0),
  diverged: z.boolean().optional().default(false),
  linkedSourceHeadCommit: z.string().nullable().optional().default(null),
  aheadOfLinkedSource: z.number().int().nonnegative().optional().default(0),
  behindLinkedSource: z.number().int().nonnegative().optional().default(0),
  divergedFromLinkedSource: z.boolean().optional().default(false),
  linkedSourceComparisonError: z.string().nullable().optional().default(null),
  lastFetchAt: z.string().nullable().optional().default(null),
  defaultBranch: z.string().nullable(),
  branches: z.array(z.string()),
  dirty: z.boolean(),
  changedFilesCount: z.number(),
  untrackedFilesCount: z.number(),
  error: z.string().nullable(),
  updatedAt: z.string(),
}));

export type WorkspaceState = z.infer<typeof WorkspaceStateSchema>;

export const WorkspaceDiffFileSchema = deferredObject(() => ({
  path: z.string(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  patch: z.string(),
  content: z.string().nullable().optional().default(null),
  contentType: z.string().optional(),
  contentEncoding: z.enum(["base64"]).optional(),
  readVersion: z.string().nullable().optional(),
  readStamp: z.string().optional(),
}));

export type WorkspaceDiffFile = z.infer<typeof WorkspaceDiffFileSchema>;

export const WorkspaceDiffSummarySchema = deferredObject(() => ({
  appId: z.string(),
  repoPath: z.string(),
  initialized: z.boolean(),
  dirty: z.boolean(),
  filesChanged: z.number(),
  additions: z.number(),
  deletions: z.number(),
  repoFiles: z.array(z.string()).optional().default([]),
  files: z.array(WorkspaceDiffFileSchema),
  error: z.string().nullable(),
  updatedAt: z.string(),
}));

export type WorkspaceDiffSummary = z.infer<typeof WorkspaceDiffSummarySchema>;

export const WorkspaceBranchRequestSchema = deferredObject(() => ({
  branch: z.string().trim().min(1).max(160),
}));

export type WorkspaceBranchRequest = z.infer<typeof WorkspaceBranchRequestSchema>;

export const SaveWorkspaceFileRequestSchema = deferredObject(() => ({
  path: z.string().trim().min(1),
  content: z.string(),
  expectedVersion: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
}));

export type SaveWorkspaceFileRequest = z.infer<typeof SaveWorkspaceFileRequestSchema>;

export const WorkspaceLspPositionSchema = deferredObject(() => ({
  line: z.number().int().nonnegative(),
  character: z.number().int().nonnegative(),
}));

export const WorkspaceLspRangeSchema = z.object({
  start: WorkspaceLspPositionSchema,
  end: WorkspaceLspPositionSchema,
});

export const WorkspaceLspDiagnosticSchema = deferredObject(() => ({
  path: z.string(),
  range: WorkspaceLspRangeSchema,
  severity: z.enum(["error", "warning", "info", "hint"]),
  message: z.string(),
  source: z.string().nullable().optional().default(null),
  code: z.string().nullable().optional().default(null),
}));

export type WorkspaceLspDiagnostic = z.infer<typeof WorkspaceLspDiagnosticSchema>;

export const WorkspaceLspServerStatusSchema = deferredObject(() => ({
  id: z.string(),
  root: z.string(),
  status: z.enum(["connected", "unavailable", "error"]),
  message: z.string().nullable().optional().default(null),
}));

export type WorkspaceLspServerStatus = z.infer<typeof WorkspaceLspServerStatusSchema>;

export const WorkspaceLspTouchRequestSchema = deferredObject(() => ({
  path: z.string().trim().min(1),
  content: z.string().optional(),
  waitForDiagnostics: z.boolean().optional().default(true),
}));

export type WorkspaceLspTouchRequest = z.infer<typeof WorkspaceLspTouchRequestSchema>;

export const WorkspaceLspDiagnosticsResponseSchema = deferredObject(() => ({
  appId: z.string(),
  path: z.string(),
  diagnostics: z.array(WorkspaceLspDiagnosticSchema),
  servers: z.array(WorkspaceLspServerStatusSchema),
  updatedAt: z.string(),
}));

export type WorkspaceLspDiagnosticsResponse = z.infer<typeof WorkspaceLspDiagnosticsResponseSchema>;

export const WorkspaceLspActionRequestSchema = deferredObject(() => ({
  operation: z.enum(["hover", "definition", "references", "documentSymbol"]),
  path: z.string().trim().min(1),
  content: z.string().optional(),
  line: z.number().int().nonnegative().optional(),
  character: z.number().int().nonnegative().optional(),
}));

export type WorkspaceLspActionRequest = z.infer<typeof WorkspaceLspActionRequestSchema>;

export const WorkspaceLspActionResponseSchema = deferredObject(() => ({
  appId: z.string(),
  operation: WorkspaceLspActionRequestSchema.shape.operation,
  path: z.string(),
  results: z.unknown(),
  servers: z.array(WorkspaceLspServerStatusSchema),
  updatedAt: z.string(),
}));

export type WorkspaceLspActionResponse = z.infer<typeof WorkspaceLspActionResponseSchema>;

export const SidebarAppPreferenceSchema = deferredObject(() => ({
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  order: z.number().optional(),
}));

export type SidebarAppPreference = z.infer<typeof SidebarAppPreferenceSchema>;

export const SidebarAppPreferencesSchema = z.record(z.string(), SidebarAppPreferenceSchema);

export type SidebarAppPreferences = z.infer<typeof SidebarAppPreferencesSchema>;


export const SessionFileArtifactSchema = deferredObject(() => ({
  path: z.string().min(1),
  title: z.string().min(1),
  contentType: z.string().min(1),
  sizeBytes: z.number().nonnegative().nullable(),
  sandboxId: z.string().nullable(),
  revision: z.string().optional(),
  updatedAt: z.string().optional(),
}));
export type SessionFileArtifact = z.infer<typeof SessionFileArtifactSchema>;
export const SessionFilesResponseSchema = deferredObject(() => ({ files: z.array(SessionFileArtifactSchema) }));
export type SessionFilesResponse = z.infer<typeof SessionFilesResponseSchema>;
