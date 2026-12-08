import {
  type DesktopTrainingProject,
  type DesktopTrainingProjectFolder,
  type ProjectMembershipResource,
  type LocalProject,
} from "@openpond/contracts";
import { getLocalRecord, putLocalRecord, resolveHostedProjectBinding } from "@openpond/persistence";
import type { TrainingProject } from "openpond-sdk/training-projects";
import { membershipAuthorityChanged, projectCloudError, type ProjectMembershipAccess } from "./project-membership-authority.js";
import { projectId, ProjectMembershipError, type createProjectMembershipStore } from "./project-membership-store.js";
import { projectFolderHealth } from "./project-folder-health.js";

type Store = ReturnType<typeof createProjectMembershipStore>;

function summarize(project: TrainingProject): DesktopTrainingProject {
  const { id, revision, archived, createdAt, updatedAt } = project;
  return { id, name: project.content.name, description: project.content.description,
    revision, archived, createdAt, updatedAt, ownerScope: project.ownerScope ?? "workspace" };
}

async function authorized<T>(access: ProjectMembershipAccess, request: (client: NonNullable<ProjectMembershipAccess["training"]>) => Promise<T>) {
  if (!access.training) throw new ProjectMembershipError(403, "Select the workspace that owns this project.");
  await access.assertCurrent();
  const result = await request(access.training).catch(error => {
    if (access.signal.aborted) throw membershipAuthorityChanged();
    throw projectCloudError(error, "OpenPond could not access the hosted project.");
  });
  await access.assertCurrent();
  return result;
}

export function readTrainingProject(access: ProjectMembershipAccess, projectKey: string, createdAt?: string | null) {
  return authorized(access, async client => {
    const project = await client.get(projectId(projectKey), access.signal);
    if (createdAt && createdAt !== project.createdAt) throw new ProjectMembershipError(409, "The hosted project changed. Reopen it.");
    return project;
  });
}

export async function requireWritableTrainingProject(access: ProjectMembershipAccess, projectKey: string, createdAt?: string | null) {
  const project = await readTrainingProject(access, projectKey, createdAt);
  if (project.archived) throw new ProjectMembershipError(409, "Restore the archived project or choose another project.");
  return project;
}

export async function readTrainingProjectCatalog(access: ProjectMembershipAccess, home: string, store: Store) {
  const [defaults, projects] = await Promise.all([
    authorized(access, client => client.default(access.signal)),
    authorized(access, async client => {
      const projects = new Map<string, TrainingProject>();
      let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const page = await client.list({ cursor, signal: access.signal });
        for (const project of page.projects) projects.set(`training:${project.id}`, project);
        cursor = page.nextCursor ?? undefined;
        if (cursor && seen.has(cursor)) throw new Error("Project list repeated a cursor.");
        if (cursor) seen.add(cursor);
      } while (cursor);
      return projects;
    }),
  ]);
  const { personalProject, sharedProject } = defaults;
  for (const project of [personalProject, sharedProject]) {
    const key = `training:${project.id}`;
    if (!projects.has(key)) projects.set(key, project);
  }
  const { folders, folderIssues } = await attachedFolders(access, home, store, store.localProjects(), projects);
  await access.assertCurrent();
  return { projects: [...projects.values()].map(summarize), personalProjectId: personalProject.id,
    sharedProjectId: sharedProject.id, workspaceKind: access.workspaceKind, folders, folderIssues };
}

type FolderIssue = "missing" | "review" | "conflict" | "unavailable";
type HostedFolderBinding = NonNullable<Awaited<ReturnType<typeof resolveHostedProjectBinding>>>;

async function folderBinding(home: string, local: LocalProject): Promise<{ binding?: HostedFolderBinding; issue?: FolderIssue }> {
  const paths = new Set([local.workspacePath, ...(local.sourceFolders ?? [])]);
  try {
    const bindings = await Promise.all([...paths].map(async root => {
      const health = await projectFolderHealth(root);
      if (health !== "available") return { issue: health };
      return { binding: await resolveHostedProjectBinding(home, root) ?? undefined };
    }));
    const issue = bindings.find(item => item.issue)?.issue;
    if (issue) return { issue };
    const binding = bindings.find(item => item.binding)?.binding;
    if (binding && bindings.some(item => item.binding && (item.binding.projectId !== binding.projectId ||
      item.binding.teamId !== binding.teamId || item.binding.apiOrigin !== binding.apiOrigin))) {
      return { issue: "conflict" as const };
    }
    return { binding };
  } catch { return { issue: "review" as const }; }
}

export async function requireUnboundTrainingFolder(access: ProjectMembershipAccess | null, home: string, store: Store, localProjectKey: string, local: LocalProject) {
  const recorded = access && store.trainingFolders(access.ownerKey).some(folder =>
    folder.localProjectKey === localProjectKey && folder.localProjectCreatedAt === local.createdAt);
  const destination = await folderBinding(home, local);
  if (recorded || destination.binding || destination.issue) {
    throw new ProjectMembershipError(409, "Reopen the folder and verify its project destination before submitting.");
  }
}

function bindingMatchesWorkspace(access: ProjectMembershipAccess, binding: HostedFolderBinding) {
  return binding.apiOrigin === new URL(access.apiBaseUrl).origin && binding.teamId === access.teamId;
}

export async function verifyTrainingFolderDestination(access: ProjectMembershipAccess, home: string, local: LocalProject, projectKey: string) {
  const result = await folderBinding(home, local);
  if (result.issue === "missing") throw new ProjectMembershipError(404, "The registered folder is missing.");
  if (result.issue === "review") throw new ProjectMembershipError(409, "Review this folder's project configuration before attaching it.");
  if (result.issue === "conflict") throw new ProjectMembershipError(409, "The registered source folders name different project destinations.");
  if (result.binding && (!bindingMatchesWorkspace(access, result.binding) || projectKey !== `training:${result.binding.projectId}`)) {
    throw new ProjectMembershipError(409, "This folder's configuration names a different project destination.");
  }
}

export async function attachedFolders(access: ProjectMembershipAccess, home: string, store: Store,
  locals: Map<string, LocalProject>, projects: Map<string, TrainingProject>,
) {
  const recorded = new Map(store.trainingFolders(access.ownerKey).flatMap(link =>
    locals.get(link.localProjectKey)?.createdAt === link.localProjectCreatedAt
      ? [[link.localProjectKey, link] as const] : []));
  const examined = await Promise.all([...locals].map(async ([localProjectKey, local]): Promise<{
    folder?: DesktopTrainingProjectFolder; issue?: FolderIssue; localProjectKey: string; recordedProjectKey?: string; canForget?: boolean;
  }> => {
    const saved = recorded.get(localProjectKey);
    const stale = saved && projects.get(saved.projectKey)?.createdAt !== saved.projectCreatedAt;
    const state = { localProjectKey, ...(saved && (stale ? { canForget: true } : { recordedProjectKey: saved.projectKey })) };
    const result = await folderBinding(home, local);
    if (result.issue) return { ...state, issue: result.issue };
    const binding = result.binding;
    const suggestedKey = binding ? `training:${binding.projectId}` : undefined;
    if (binding && !bindingMatchesWorkspace(access, binding)) return { ...state, issue: "unavailable" };
    if (saved && suggestedKey && saved.projectKey !== suggestedKey) return { ...state, issue: "conflict" };
    if (stale || suggestedKey && !projects.has(suggestedKey)) return { ...state, issue: "unavailable" };
    const projectKey = saved?.projectKey ?? suggestedKey;
    return { localProjectKey, ...(projectKey ? { folder: {
      projectKey, localProjectKey, source: saved ? "desktop" : "manifest",
    } } : {}) };
  }));
  return {
    folders: examined.flatMap(item => item.folder ? [item.folder] : []),
    folderIssues: examined.flatMap(item => item.issue
      ? [{ localProjectKey: item.localProjectKey, recordedProjectKey: item.recordedProjectKey,
        issue: item.issue, canForget: item.canForget }] : []),
  };
}

export async function readAvailableTrainingResources(access: ProjectMembershipAccess, projectKey: string,
  query: { kind: ProjectMembershipResource["kind"]; cursor?: string; search?: string },
) {
  const page = await authorized(access, client => client.resources(projectId(projectKey), {
    ...query, limit: 30, available: true, signal: access.signal,
  }));
  return { nextCursor: page.nextCursor, items: page.items.map(item => ({
    kind: item.kind, location: "hosted", id: item.resourceId, label: item.name.slice(0, 500),
  })) };
}

type BackfillState = { cursor: string | null; complete: boolean; blocked: Record<string, number> };

export async function assignDefaultTrainingResources(access: ProjectMembershipAccess, home: string) {
  const key = `desktop-training-project-backfill-v1:${access.ownerKey}`;
  const saved = getLocalRecord<BackfillState>(home, "client_preferences", key);
  const state = saved?.value ?? { cursor: null, complete: false, blocked: {} };
  if (state.complete) return { complete: true, denied: false, blocked: state.blocked };
  try {
    const result = await authorized(access, client => client.backfill({
      cursor: state.cursor ?? undefined, limit: 25, signal: access.signal,
    }));
    const blocked = new Map(Object.entries(state.blocked));
    for (const entry of result.blocked) blocked.set(entry.code, (blocked.get(entry.code) ?? 0) + 1);
    const next = { cursor: result.nextCursor, complete: result.nextCursor === null, blocked: Object.fromEntries(blocked) };
    putLocalRecord(home, "client_preferences", key, next, saved?.revision ?? null);
    return { complete: next.complete, denied: false, blocked: next.blocked };
  } catch (error) {
    if (error instanceof ProjectMembershipError && error.status === 403) return { complete: true, denied: true, blocked: state.blocked };
    throw error;
  }
}
export function readTrainingMemberships(access: ProjectMembershipAccess, project: TrainingProject,
  kind?: ProjectMembershipResource["kind"],
) {
  const projectKey = `training:${project.id}`;
  return authorized(access, async client => {
    const memberships = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await client.resources(project.id, { kind, cursor, limit: 100, signal: access.signal });
      memberships.push(...page.items.map(item => ({ projectKey, resource: {
        kind: item.kind, location: "hosted" as const, id: item.resourceId, label: item.name,
      }, source: "hosted" as const,
        canUnlink: item.kind !== "benchmark" || project.ownerScope === "personal" || item.ownerScope !== "personal" })));
      cursor = page.nextCursor ?? undefined;
      if (cursor && seen.has(cursor)) throw new Error("Project resources repeated a cursor.");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return memberships;
  });
}

export async function writeTrainingMembership(access: ProjectMembershipAccess, projectKey: string,
  resource: ProjectMembershipResource, action: "link" | "unlink", operationId: string,
) {
  await authorized(access, client => client.changeResource(projectId(projectKey), {
    action, operationId, kind: resource.kind, resourceId: resource.id,
  }, access.signal));
}

export async function saveTrainingProject(access: ProjectMembershipAccess, name: string, id: string,
  operationId: string, input: { ownerScope: DesktopTrainingProject["ownerScope"] } | { expectedRevision: number },
) {
  const saved = await authorized(access, async client => {
    if ("ownerScope" in input) return client.save({
      id, operationId, ownerScope: input.ownerScope, expectedRevision: 0,
      content: { name, description: "", resources: [], targets: [], defaultTargetId: null },
    }, access.signal);
    const project = await client.get(id, access.signal);
    if (project.revision !== input.expectedRevision) {
      throw new ProjectMembershipError(409, "The project changed. Refresh it before renaming.");
    }
    return client.save({ id, operationId, expectedRevision: input.expectedRevision,
      content: { ...project.content, name },
    }, access.signal);
  });
  return summarize(saved);
}

export async function archiveTrainingProject(access: ProjectMembershipAccess, id: string,
  input: { expectedRevision: number; archived: boolean; operationId: string },
) {
  return summarize(await authorized(access, client => client.archive(id, input, access.signal)));
}
