import { deferredStrictObject } from "./deferred-object.js";
import { z } from "zod";
import { contentHash, ImmutableReleaseRefSchema } from "@openpond/harness";
import { TasksetDraftStatusSchema } from "./taskset-drafts.js";

const id = z.string().trim().min(1).max(500);

export const ProjectMembershipProjectKeySchema = z.string().regex(/^(local|cloud|training):[^\s/]+$/).max(509);
const CloudProjectKeySchema = z.string().regex(/^cloud:[^\s/]+$/).max(506);
const LocalProjectKeySchema = z.string().regex(/^local:[^\s/]+$/).max(506);
const TrainingProjectKeySchema = z.string().regex(/^training:[^\s/]+$/).max(248);

export const ProjectMembershipKindSchema = z.enum(["model", "benchmark", "dataset", "grader"]);
export const ProjectMembershipResourceSchema = deferredStrictObject(() => ({
  kind: ProjectMembershipKindSchema,
  location: z.enum(["local", "hosted"]),
  id,
  label: z.string().trim().min(1).max(500).optional(),
}));

export const ProjectMembershipSchema = deferredStrictObject(() => ({
  projectKey: ProjectMembershipProjectKeySchema,
  resource: ProjectMembershipResourceSchema,
  source: z.enum(["hosted", "device"]).optional(),
  canUnlink: z.boolean().optional(),
}));

export const ProjectCheckoutAssociationSchema = z.object({
  cloudProjectKey: CloudProjectKeySchema,
  localProjectKey: LocalProjectKeySchema,
}).strict();

const evidenceHash = z.string().regex(/^[a-f0-9]{64}$/);

export const RetainedProjectEvaluationSchema = deferredStrictObject(() => ({
  id: evidenceHash,
  name: id,
  jobId: id,
  origin: id,
  evaluationId: id,
  evaluationHash: evidenceHash,
  kind: z.enum(["baseline", "candidate"]),
  policyVersion: z.number().int().nonnegative(),
  tasksetId: id,
  tasksetRevision: z.number().int().positive(),
  tasksetHash: evidenceHash,
  panelHash: evidenceHash,
  comparisonPanel: evidenceHash.optional(),
  scoreCohort: z.object({ id: evidenceHash, direction: z.enum(["higher", "lower"]) }).strict().optional(),
  retainedAt: z.string().datetime(),
  model: z.object({ projectId: id, name: id, versionHash: evidenceHash.optional() }).strict().optional(),
  scored: z.number().int().positive(),
  total: z.number().int().positive(),
  meanScore: z.number().min(0).max(1),
  pages: z.array(z.object({ offset: z.number().int().nonnegative(), hash: evidenceHash }).strict()).min(1),
}));

export type RetainedProjectEvaluation = z.infer<typeof RetainedProjectEvaluationSchema>;

export const RetainedEvaluationReviewSchema = deferredStrictObject(() => ({
  reviewHash: evidenceHash,
  runs: z.array(RetainedProjectEvaluationSchema),
  pageCount: z.number().int().nonnegative(),
}));

export const AuthoredDatasetSourceRefSchema = deferredStrictObject(() => ({
  localProjectKey: LocalProjectKeySchema,
  localProjectCreatedAt: id,
  folderPath: z.string().min(1).max(4096),
  relativePath: z.string().max(4096),
  draftId: id,
}));

export const AuthoredDatasetSourcesSchema = deferredStrictObject(() => ({
  entries: z.array(AuthoredDatasetSourceRefSchema.extend({
    name: z.string(), revision: z.number().int().positive(), updatedAt: z.string(),
    taskCount: z.number().int().nonnegative().optional(), status: TasksetDraftStatusSchema.optional(),
    graders: z.array(z.object({ id: z.string(), version: z.string(), label: z.string().optional(),
      kind: z.string(), hash: evidenceHash }).strict()).optional(),
  })),
  incomplete: z.boolean(),
}));

export type AuthoredDatasetSourceRef = z.infer<typeof AuthoredDatasetSourceRefSchema>;

export const ProjectWorkspaceReferenceSchema = deferredStrictObject(() => ({
  projectKey: ProjectMembershipProjectKeySchema,
  kind: z.enum(["dataset", "model", "grader", "benchmark", "run"]),
  location: z.enum(["local", "hosted", "folder", "retained"]),
  id,
  sourceId: id.optional(),
  revision: z.number().int().positive().optional(),
  contentHash: evidenceHash.optional(),
}));
export type ProjectWorkspaceReference = z.infer<typeof ProjectWorkspaceReferenceSchema>;

export function authoredDatasetReferenceId({ localProjectKey, localProjectCreatedAt, folderPath, relativePath, draftId }: AuthoredDatasetSourceRef) {
  return contentHash([localProjectKey, localProjectCreatedAt, folderPath, relativePath, draftId]);
}

const workspaceReferencePrefix = "openpond-workspace://resource/";
export function projectWorkspaceReferenceHref(reference: ProjectWorkspaceReference) {
  return workspaceReferencePrefix + encodeURIComponent(JSON.stringify(ProjectWorkspaceReferenceSchema.parse(reference)))
    .replaceAll("(", "%28").replaceAll(")", "%29");
}

export function parseProjectWorkspaceReference(href: string) {
  if (!href.startsWith(workspaceReferencePrefix) || href.length > 5_000) return null;
  try {
    return ProjectWorkspaceReferenceSchema.safeParse(JSON.parse(decodeURIComponent(href.slice(workspaceReferencePrefix.length)))).data ?? null;
  } catch { return null; }
}

const LinkedDeploymentSchema = z.object({ id, role: id, release: ImmutableReleaseRefSchema.nullable() }).strict();

export const DesktopProjectDeploymentsSchema = deferredStrictObject(() => ({
  projectKey: TrainingProjectKeySchema,
  deployments: z.array(LinkedDeploymentSchema),
}));

export const ProjectMembershipListSchema = deferredStrictObject(() => ({
  memberships: z.array(ProjectMembershipSchema),
  checkouts: z.array(ProjectCheckoutAssociationSchema),
  uploadedCheckouts: z.array(ProjectCheckoutAssociationSchema),
  cloudError: z.string().nullable(),
  retainedEvaluations: z.array(RetainedProjectEvaluationSchema).optional(),
  hostedActivity: z.object({
    projectKey: TrainingProjectKeySchema,
    trainingRunIds: z.array(id),
    deviceTraining: z.object({ projectId: id, jobs: z.array(z.object({ id, modelProjectId: id }).strict()) }).strict().optional(),
    deployments: z.array(LinkedDeploymentSchema),
  }).strict().optional(),
}));

export const ProjectMembershipScopeSchema = deferredStrictObject(() => ({
  profileId: z.string().trim().min(1).max(200),
  profileRepoPath: z.string().max(4096).nullable(),
  actorId: id.nullable(),
  accountHandle: id.nullable(),
  accountBaseUrl: id.nullable(),
  apiBaseUrl: id.nullable(),
  teamId: id.nullable(),
}));

export const DesktopTrainingProjectSchema = deferredStrictObject(() => ({
  id, name: z.string().min(1).max(200), description: z.string().max(10_000),
  ownerScope: z.enum(["personal", "workspace"]), archived: z.boolean(),
  revision: z.number().int().positive(), createdAt: z.string(), updatedAt: z.string(),
}));

export const DesktopTrainingProjectFolderSchema = deferredStrictObject(() => ({
  projectKey: TrainingProjectKeySchema, localProjectKey: LocalProjectKeySchema,
  source: z.enum(["desktop", "manifest"]),
}));

export const DesktopTrainingProjectCatalogSchema = deferredStrictObject(() => ({
  projects: z.array(DesktopTrainingProjectSchema), personalProjectId: id, sharedProjectId: id,
  workspaceKind: z.enum(["personal", "shared"]).nullable().optional(),
  folders: z.array(DesktopTrainingProjectFolderSchema),
  folderIssues: z.array(z.object({ localProjectKey: LocalProjectKeySchema,
    recordedProjectKey: TrainingProjectKeySchema.optional(), canForget: z.boolean().optional(),
    issue: z.enum(["missing", "review", "conflict", "unavailable"]) }).strict()),
}));

export const DesktopUnavailableFolderPathsSchema = z.array(z.string());

export const DesktopProjectAvailableResourcesSchema = deferredStrictObject(() => ({
  items: z.array(ProjectMembershipResourceSchema), nextCursor: z.string().nullable(),
}));

export const DesktopProjectBackfillStatusSchema = deferredStrictObject(() => ({
  complete: z.boolean(), denied: z.boolean(), blocked: z.record(z.string(), z.number().int().nonnegative()),
}));

export const ProjectMembershipOriginSchema = deferredStrictObject(() => ({
  projectKey: ProjectMembershipProjectKeySchema,
  projectCreatedAt: id.nullable(),
  sourceProjectKey: LocalProjectKeySchema.optional(),
  scope: ProjectMembershipScopeSchema,
})).refine(origin => !origin.projectKey.startsWith("local:") || origin.projectCreatedAt !== null,
  "A local project origin requires its creation time.");

export const DesktopProjectFocusSchema = deferredStrictObject(() => ({
  projectKey: ProjectMembershipProjectKeySchema.nullable(),
  destination: z.object({ origin: ProjectMembershipOriginSchema, name: z.string().max(200) }).strict().nullable(),
  destinationExplicit: z.boolean().optional(),
}));

export const DesktopProjectFocusPreferenceSchema = deferredStrictObject(() => ({
  scope: ProjectMembershipScopeSchema,
  focus: DesktopProjectFocusSchema.nullable(),
})).nullable();

const RetainedEvaluationSelectionSchema = deferredStrictObject(() => ({
  scope: ProjectMembershipScopeSchema,
  projectKey: TrainingProjectKeySchema,
  folderPath: z.string().min(1).max(4096),
  sourcePaths: z.array(z.string().min(1).max(4096)).min(1).max(50),
  name: id.optional(),
}));

export const ProjectMembershipCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    scope: ProjectMembershipScopeSchema,
    projectKey: ProjectMembershipProjectKeySchema.nullable().optional(),
  }).strict(),
  z.object({ action: z.literal("link_draft"), sessionId: id, resource: ProjectMembershipResourceSchema }).strict(),
  ProjectMembershipSchema.omit({ source: true, canUnlink: true }).extend({
    action: z.enum(["link", "unlink"]),
    scope: ProjectMembershipScopeSchema,
    operationId: id.optional(),
  }),
  ProjectCheckoutAssociationSchema.extend({
    action: z.enum(["associate_checkout", "detach_checkout"]),
    scope: ProjectMembershipScopeSchema,
  }),
  z.object({ action: z.literal("training_catalog"), scope: ProjectMembershipScopeSchema }).strict(),
  z.object({ action: z.literal("training_deployments"), scope: ProjectMembershipScopeSchema,
    projectKey: TrainingProjectKeySchema }).strict(),
  z.object({ action: z.literal("retained_evaluation_page"), scope: ProjectMembershipScopeSchema,
    projectKey: TrainingProjectKeySchema, runId: evidenceHash, pageHash: evidenceHash }).strict(),
  RetainedEvaluationSelectionSchema.extend({ action: z.literal("review_retained_evaluations") }),
  RetainedEvaluationSelectionSchema.extend({ action: z.literal("attach_retained_evaluations"), reviewHash: evidenceHash }),
  z.object({ action: z.literal("forget_retained_evaluation"), scope: ProjectMembershipScopeSchema,
    projectKey: TrainingProjectKeySchema, runId: evidenceHash }).strict(),
  z.object({ action: z.literal("authored_dataset_sources"), scope: ProjectMembershipScopeSchema,
    projectKey: ProjectMembershipProjectKeySchema }).strict(),
  z.object({ action: z.literal("read_authored_dataset"), scope: ProjectMembershipScopeSchema,
    projectKey: ProjectMembershipProjectKeySchema, source: AuthoredDatasetSourceRefSchema }).strict(),
  z.object({ action: z.literal("local_folder_health") }).strict(),
  z.object({ action: z.literal("read_project_focus") }).strict(),
  z.object({ action: z.literal("save_project_focus"), scope: ProjectMembershipScopeSchema, focus: DesktopProjectFocusSchema }).strict(),
  z.object({ action: z.literal("forget_unavailable_training_folder"), scope: ProjectMembershipScopeSchema,
    localProjectKey: LocalProjectKeySchema }).strict(),
  z.object({ action: z.literal("training_backfill"), scope: ProjectMembershipScopeSchema }).strict(),
  z.object({
    action: z.literal("available_training_resources"), scope: ProjectMembershipScopeSchema,
    projectKey: TrainingProjectKeySchema, kind: ProjectMembershipKindSchema,
    search: z.string().max(300).optional(), cursor: z.string().max(2000).optional(),
  }).strict(),
  z.object({
    action: z.literal("create_training_project"), scope: ProjectMembershipScopeSchema, id,
    name: z.string().trim().min(1).max(200), operationId: id,
    ownerScope: z.enum(["personal", "workspace"]),
  }).strict(),
  z.object({
    action: z.literal("rename_training_project"), scope: ProjectMembershipScopeSchema, id, operationId: id,
    name: z.string().trim().min(1).max(200), expectedRevision: z.number().int().positive(),
  }).strict(),
  z.object({
    action: z.literal("archive_training_project"), scope: ProjectMembershipScopeSchema, id, operationId: id,
    archived: z.boolean(), expectedRevision: z.number().int().positive(),
  }).strict(),
  DesktopTrainingProjectFolderSchema.omit({ source: true }).extend({
    action: z.enum(["associate_training_folder", "detach_training_folder"]), scope: ProjectMembershipScopeSchema,
  }),
]);

export type ProjectMembership = z.infer<typeof ProjectMembershipSchema>;
export type ProjectMembershipList = z.infer<typeof ProjectMembershipListSchema>;
export type ProjectCheckoutAssociation = z.infer<typeof ProjectCheckoutAssociationSchema>;
export type ProjectMembershipResource = z.infer<typeof ProjectMembershipResourceSchema>;
export type ProjectMembershipOrigin = z.infer<typeof ProjectMembershipOriginSchema>;
export type ProjectMembershipScope = z.infer<typeof ProjectMembershipScopeSchema>;
export type DesktopTrainingProject = z.infer<typeof DesktopTrainingProjectSchema>;
export type DesktopTrainingProjectCatalog = z.infer<typeof DesktopTrainingProjectCatalogSchema>;
export type DesktopTrainingProjectFolder = z.infer<typeof DesktopTrainingProjectFolderSchema>;

export function projectResourceIdentity(resource: ProjectMembershipResource): string {
  return JSON.stringify([resource.kind, resource.location, resource.id]);
}
