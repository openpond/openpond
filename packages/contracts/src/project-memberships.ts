import { z } from "zod";

const id = z.string().trim().min(1).max(500);

export const ProjectMembershipProjectKeySchema = z.string().regex(/^(local|cloud):[^\s/]+$/).max(506);
const CloudProjectKeySchema = z.string().regex(/^cloud:[^\s/]+$/).max(506);
const LocalProjectKeySchema = z.string().regex(/^local:[^\s/]+$/).max(506);

export const ProjectMembershipKindSchema = z.enum(["model", "benchmark", "dataset", "grader"]);
export const ProjectMembershipResourceSchema = z.object({
  kind: ProjectMembershipKindSchema,
  location: z.enum(["local", "hosted"]),
  id,
  label: z.string().trim().min(1).max(500).optional(),
}).strict();

export const ProjectMembershipSchema = z.object({
  projectKey: ProjectMembershipProjectKeySchema,
  resource: ProjectMembershipResourceSchema,
}).strict();

export const ProjectCheckoutAssociationSchema = z.object({
  cloudProjectKey: CloudProjectKeySchema,
  localProjectKey: LocalProjectKeySchema,
}).strict();

export const ProjectMembershipListSchema = z.object({
  memberships: z.array(ProjectMembershipSchema),
  checkouts: z.array(ProjectCheckoutAssociationSchema),
  uploadedCheckouts: z.array(ProjectCheckoutAssociationSchema),
  cloudError: z.string().nullable(),
}).strict();

export const ProjectMembershipScopeSchema = z.object({
  profileId: z.string().trim().min(1).max(200),
  profileRepoPath: z.string().max(4096).nullable(),
  actorId: id.nullable(),
  accountHandle: id.nullable(),
  accountBaseUrl: id.nullable(),
  apiBaseUrl: id.nullable(),
  teamId: id.nullable(),
}).strict();

export const ProjectMembershipOriginSchema = z.object({
  projectKey: ProjectMembershipProjectKeySchema,
  projectCreatedAt: id.nullable(),
  scope: ProjectMembershipScopeSchema,
}).strict().refine(origin => !origin.projectKey.startsWith("local:") || origin.projectCreatedAt !== null,
  "A local project origin requires its creation time.");

export const ProjectMembershipCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    scope: ProjectMembershipScopeSchema,
    projectKey: ProjectMembershipProjectKeySchema.nullable().optional(),
  }).strict(),
  z.object({ action: z.literal("link_draft"), sessionId: id, resource: ProjectMembershipResourceSchema }).strict(),
  ProjectMembershipSchema.extend({
    action: z.enum(["link", "unlink"]),
    scope: ProjectMembershipScopeSchema,
  }),
  ProjectCheckoutAssociationSchema.extend({
    action: z.enum(["associate_checkout", "detach_checkout"]),
    scope: ProjectMembershipScopeSchema,
  }),
]);

export type ProjectMembership = z.infer<typeof ProjectMembershipSchema>;
export type ProjectMembershipList = z.infer<typeof ProjectMembershipListSchema>;
export type ProjectCheckoutAssociation = z.infer<typeof ProjectCheckoutAssociationSchema>;
export type ProjectMembershipResource = z.infer<typeof ProjectMembershipResourceSchema>;
export type ProjectMembershipOrigin = z.infer<typeof ProjectMembershipOriginSchema>;
export type ProjectMembershipScope = z.infer<typeof ProjectMembershipScopeSchema>;

export function projectResourceIdentity(resource: ProjectMembershipResource): string {
  return JSON.stringify([resource.kind, resource.location, resource.id]);
}
