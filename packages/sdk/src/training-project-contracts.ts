import { ProfileEvaluationRunSourceSchema } from "@openpond/evals";
import { StandaloneHarnessExperimentSourceSchema } from "@openpond/evals/experiments";
import { z } from "zod";
import { ImmutableReleaseRefSchema, contentHash } from "@openpond/harness";

const Id = z.string().trim().min(1).max(240);
const Revision = z.number().int().positive();
export const TrainingResourceKindSchema = z.enum(["dataset", "evaluator", "model", "training_configuration", "training_run", "harness", "environment", "experiment", "learning_policy", "deployment"]);
export const TrainingResourceLinkSchema = z.object({
  kind: TrainingResourceKindSchema, resourceId: Id, release: ImmutableReleaseRefSchema.nullable(),
  role: z.enum(["training", "validation", "holdout", "target", "reward", "evaluation", "serving", "source"]),
}).strict();
export const TrainingTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("model"), providerId: Id, modelId: Id, artifact: ImmutableReleaseRefSchema.nullable(),
    messages: z.array(z.object({ role: z.enum(["system", "user", "assistant"]), content: z.string().max(100_000) }).strict()).max(100) }).strict(),
  z.object({ kind: z.literal("harness"), profileRepositoryId: Id, source: ProfileEvaluationRunSourceSchema }).strict(),
  z.object({ kind: z.literal("agent"), source: StandaloneHarnessExperimentSourceSchema }).strict(),
  z.object({ kind: z.literal("suite"), profileRepositoryId: Id, suiteId: Id, sources: z.array(ProfileEvaluationRunSourceSchema).min(1).max(1_000) }).strict().superRefine((value, ctx) => {
    const first = value.sources[0]!;
    const identities = new Set<string>();
    for (const [index, source] of value.sources.entries()) {
      if (identities.has(source.definitionId)) ctx.addIssue({ code: "custom", path: ["sources", index], message: "Suite definitions must be unique." });
      identities.add(source.definitionId);
      if (source.profileId !== first.profileId || source.sourceRevision !== first.sourceRevision || source.catalogHash !== first.catalogHash || contentHash(source.harnessRelease) !== contentHash(first.harnessRelease))
        ctx.addIssue({ code: "custom", path: ["sources", index], message: "Suite checks must belong to the same pinned Profile source and Harness release." });
    }
  }),
]);
export const TrainingProjectContentSchema = z.object({
  name: z.string().trim().min(1).max(200), description: z.string().max(10_000),
  targets: z.array(z.object({ id: Id, name: z.string().trim().min(1).max(200), target: TrainingTargetSchema }).strict()).max(100),
  defaultTargetId: Id.nullable(), resources: z.array(TrainingResourceLinkSchema).max(1_000),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.targets.map(t => t.id)).size !== value.targets.length) ctx.addIssue({ code: "custom", path: ["targets"], message: "Target identities must be unique." });
  if (value.defaultTargetId && !value.targets.some(t => t.id === value.defaultTargetId)) ctx.addIssue({ code: "custom", path: ["defaultTargetId"], message: "Default target must belong to this Project." });
  if (new Set(value.resources.map(r => contentHash(r))).size !== value.resources.length) ctx.addIssue({ code: "custom", path: ["resources"], message: "Resource links must be unique." });
});
export const TrainingProjectSchema = z.object({
  schemaVersion: z.literal("openpond.trainingProject.v1"), id: Id, teamId: Id, creatorUserId: Id,
  ownerScope: z.enum(["workspace", "personal"]).optional(),
  revision: Revision, content: TrainingProjectContentSchema, archived: z.boolean(),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
}).strict();
export const TrainingProjectWriteSchema = z.object({
  operationId: Id, id: Id, expectedRevision: z.number().int().nonnegative(), content: TrainingProjectContentSchema,
  ownerScope: z.enum(["workspace", "personal"]).optional(),
}).strict();
export const TrainingProjectArchiveSchema = z.object({ operationId: Id, expectedRevision: Revision, archived: z.boolean() }).strict();
export const TrainingProjectListSchema = z.object({ teamId: Id, projects: z.array(TrainingProjectSchema).max(100), nextCursor: Id.nullable() }).strict();
export const TrainingOperationReadinessSchema = z.object({
  operation: z.enum(["evaluate", "train", "enable_learning", "accept_candidate", "serve"]),
  support: z.enum(["supported", "unsupported"]), state: z.enum(["ready", "needs_setup", "blocked"]),
  reasons: z.array(z.object({ code: Id, message: z.string().min(1).max(2_000), field: z.string().nullable(),
    action: z.enum(["choose_target", "choose_data", "choose_evaluator", "configure_runtime", "request_access", "configure_budget", "wait", "review_evidence"]).nullable() }).strict()).max(100),
}).strict().superRefine((value, ctx) => {
  if (value.state === "ready" && (value.support !== "supported" || value.reasons.length)) ctx.addIssue({ code: "custom", message: "Ready operations must be supported with no blockers." });
  if (value.state !== "ready" && !value.reasons.length) ctx.addIssue({ code: "custom", message: "Unavailable operations must explain the next step." });
});
export type TrainingProject = z.infer<typeof TrainingProjectSchema>;
export type TrainingProjectContent = z.infer<typeof TrainingProjectContentSchema>;
export type TrainingProjectWrite = z.infer<typeof TrainingProjectWriteSchema>;
export type TrainingResourceLink = z.infer<typeof TrainingResourceLinkSchema>;
export type TrainingTarget = z.infer<typeof TrainingTargetSchema>;

/** Editable resources in a Project. Execution inputs retain their own pinned references. */
export const ProjectResourceKindSchema = z.enum(["model", "benchmark", "dataset", "grader"]);
export type ProjectResourceKind = z.infer<typeof ProjectResourceKindSchema>;
export const ProjectResourcePageSchema = z.object({
  items: z.array(z.object({
    kind: ProjectResourceKindSchema, resourceId: Id, name: z.string(),
    ownerScope: z.enum(["personal", "workspace"]), revision: Revision, status: z.string().optional(),
  })),
  nextCursor: z.string().min(1).nullable(),
  total: z.number().int().nonnegative(),
});
const ProjectLinkChangeSchema = z.object({
  action: z.enum(["link", "unlink"]), operationId: Id, kind: ProjectResourceKindSchema, resourceId: Id,
}).strict();
export const ProjectResourceChangeSchema = z.discriminatedUnion("action", [
  ProjectLinkChangeSchema,
  ProjectLinkChangeSchema.extend({ action: z.literal("share"), kind: z.literal("model") }),
]);
export type ProjectResourceChange = z.infer<typeof ProjectResourceChangeSchema>;
export const TrainingProjectDefaultsSchema = z.object({
  personalProject: TrainingProjectSchema, sharedProject: TrainingProjectSchema,
});

export const ProjectAssignmentPageSchema = z.object({
  added: z.number().int().nonnegative(),
  blocked: z.array(z.object({ kind: ProjectResourceKindSchema, resourceId: Id, code: z.string() })),
  nextCursor: z.string().min(1).nullable(),
});
