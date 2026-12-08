import { z } from "zod";
import { getLocalRecord } from "@openpond/persistence";
import type { LocalProject, RetainedProjectEvaluation } from "@openpond/contracts";
import type { TrainingProject } from "openpond-sdk/training-projects";
import { readTrainingMemberships, readTrainingProject } from "./hosted-training-projects.js";
import type { ProjectMembershipAccess } from "./project-membership-authority.js";
import { ProjectMembershipError } from "./project-membership-store.js";

const id = z.string().min(1).max(500);
const job = z.object({ id, modelProjectId: id }).strict();
export const DeviceResearchLinksSchema = z.object({
  projectCreatedAt: id, localProjectKey: id, localProjectCreatedAt: id,
  sourceProjectId: id, sourceCreatedAt: id, modelIds: z.array(id), jobs: z.array(job),
  retained: z.array(z.object({ pageHash: z.string().regex(/^[a-f0-9]{64}$/), jobId: id, modelProjectId: id }).strict()),
}).strict();

export function deviceResearchLinksKey(ownerKey: string, projectKey: string) {
  return `project-device-research:${ownerKey}:${projectKey}`;
}

export async function readDeviceResearchLinks(input: {
  home: string; access: ProjectMembershipAccess; project: TrainingProject;
  attachedLocals: Map<string, LocalProject>;
}) {
  const { home, access, project, attachedLocals } = input;
  const projectKey = `training:${project.id}`;
  const record = getLocalRecord(home, "client_preferences", deviceResearchLinksKey(access.ownerKey, projectKey));
  if (!record) return null;
  const links = DeviceResearchLinksSchema.safeParse(record.value).data;
  if (!links || links.projectCreatedAt !== project.createdAt ||
    attachedLocals.get(links.localProjectKey)?.createdAt !== links.localProjectCreatedAt) return null;
  const source = await readTrainingProject(access, `training:${links.sourceProjectId}`, links.sourceCreatedAt).catch(error => {
    if (error instanceof ProjectMembershipError && [403, 404, 409].includes(error.status)) return null;
    throw error;
  });
  if (!source || source.ownerScope !== "personal") return null;
  const authorizedModels = await readTrainingMemberships(access, source, "model").catch(error => {
    if (error instanceof ProjectMembershipError && [403, 404].includes(error.status)) return [];
    throw error;
  });
  const selected = new Set(links.modelIds);
  const models = new Map(authorizedModels.filter(link => selected.has(link.resource.id))
    .map(link => [link.resource.id, link.resource]));
  const trained = new Set(source.content.resources.filter(link => link.kind === "training_run").map(link => link.resourceId));
  const jobs = links.jobs.filter(link => trained.has(link.id) && models.has(link.modelProjectId));
  const jobModels = new Map(jobs.map(link => [link.id, link.modelProjectId]));
  const retained = new Map(links.retained.filter(link => jobModels.get(link.jobId) === link.modelProjectId)
    .map(link => [link.pageHash, link]));
  return {
    memberships: [...models.values()].map(resource => ({
      projectKey, resource, source: "device" as const, canUnlink: false,
    })),
    activity: { projectId: source.id, jobs },
    retainedModel(run: RetainedProjectEvaluation) {
      const candidate = retained.get(run.pages[0]?.hash ?? "");
      if (!candidate || candidate.jobId !== run.jobId ||
        !run.pages.every(page => retained.get(page.hash)?.modelProjectId === candidate.modelProjectId)) return undefined;
      const resource = models.get(candidate.modelProjectId);
      return resource?.label ? { projectId: resource.id, name: resource.label } : undefined;
    },
  };
}
