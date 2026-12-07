import {
  ProjectMembershipCommandSchema,
  ProjectMembershipResourceSchema,
  type ProjectCheckoutAssociation,
  type ProjectMembershipList,
  type ProjectMembershipOrigin,
  type ProjectMembershipResource,
  type Session,
} from "@openpond/contracts";
import { SessionResourceDraftSchema } from "@openpond/contracts/requests";
import type { SandboxProject } from "@openpond/cloud/sandbox/types";
import {
  createProjectMembershipAuthority,
  membershipAuthorityChanged,
  projectCloudError,
  type ProjectMembershipAccess,
} from "./project-membership-authority.js";
import { createProjectMembershipStore, projectId, ProjectMembershipError } from "./project-membership-store.js";

export { ProjectMembershipError } from "./project-membership-store.js";

type ResourceLink = (resource: ProjectMembershipResource) => Promise<void>;

function isCurrentCloudProject(project: SandboxProject | undefined, teamId: string) {
  return project?.teamId === teamId && project.status !== "archived" && !project.archivedAt;
}

function publicCheckout({ cloudProjectKey, localProjectKey }: ProjectCheckoutAssociation): ProjectCheckoutAssociation {
  return { cloudProjectKey, localProjectKey };
}

export function createProjectMemberships({
  home, defaultTeam, getSession, notify,
}: {
  home: string;
  defaultTeam(): Promise<string | null | undefined>;
  getSession(id: string): Promise<Session | null>;
  notify(): void;
}) {
  const authority = createProjectMembershipAuthority(defaultTeam);
  const store = createProjectMembershipStore(home);
  const mutations = new Map<string, Promise<unknown>>();

  function mutate<T>(access: ProjectMembershipAccess, action: () => Promise<T>): Promise<T> {
    const previous = mutations.get(access.ownerKey) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(async () => {
      await access.assertCurrent();
      return action();
    }).finally(() => {
      if (mutations.get(access.ownerKey) === operation) mutations.delete(access.ownerKey);
    });
    mutations.set(access.ownerKey, operation);
    return operation;
  }

  function localProject(projectKey: string, createdAt?: string | null) {
    const project = store.localProject(projectKey);
    if (!project || createdAt && project.createdAt !== createdAt) {
      throw new ProjectMembershipError(404, "The local project is unavailable.");
    }
    return project;
  }

  async function cloudProject(access: ProjectMembershipAccess, key: string, createdAt?: string | null) {
    const { cloud, signal } = access;
    if (!cloud) throw new ProjectMembershipError(403, "Select the workspace that owns this project.");
    const id = projectId(key);
    const project = await cloud.client.projects.get(id, { teamId: cloud.teamId }).catch(error => {
      if (signal.aborted) throw membershipAuthorityChanged();
      throw projectCloudError(error, "The OpenPond project is unavailable in this workspace.");
    });
    if (project?.id !== id || !isCurrentCloudProject(project, cloud.teamId) || createdAt && project.createdAt !== createdAt) {
      throw new ProjectMembershipError(404, "The OpenPond project is unavailable in this workspace.");
    }
    return project;
  }

  async function cloudProjects(access: ProjectMembershipAccess) {
    const { cloud, signal } = access;
    if (!cloud) return new Map<string, SandboxProject>();
    const projects = await cloud.client.projects.list({ teamId: cloud.teamId }).catch(error => {
      if (signal.aborted) throw membershipAuthorityChanged();
      throw projectCloudError(error, "OpenPond could not load the cloud projects.");
    });
    if (!Array.isArray(projects)) throw new ProjectMembershipError(503, "OpenPond could not load the cloud projects.");
    return new Map(projects.filter(project => isCurrentCloudProject(project, cloud.teamId))
      .map(project => [`cloud:${project.id}`, project]));
  }

  async function list(access: ProjectMembershipAccess, projectKey?: string | null): Promise<ProjectMembershipList> {
    const locals = store.localProjects();
    const savedCheckouts = store.listCheckouts(access.ownerKey);
    const needsCloudProjects = projectKey === undefined || projectKey?.startsWith("cloud:") ||
      savedCheckouts.length > 0 || (projectKey && locals.get(projectKey)?.linkedSandboxProject?.lastUploadTransport);
    let cloudError: string | null = null;
    const projects = needsCloudProjects ? await cloudProjects(access).catch(error => {
      if (!(error instanceof ProjectMembershipError) || error.status !== 503) throw error;
      cloudError = error.message;
      return new Map<string, SandboxProject>();
    }) : new Map<string, SandboxProject>();
    await access.assertCurrent();

    const checkouts = savedCheckouts.filter(checkout =>
      locals.get(checkout.localProjectKey)?.createdAt === checkout.localProjectCreatedAt &&
      projects.get(checkout.cloudProjectKey)?.createdAt === checkout.cloudProjectCreatedAt).map(publicCheckout);
    const checkout = projectKey ? checkouts.find(item =>
      item.localProjectKey === projectKey || item.cloudProjectKey === projectKey) : undefined;
    const memberships = store.listPrivate(access.ownerKey).filter(link =>
      (projectKey === undefined || link.projectKey === projectKey ||
        link.projectKey === checkout?.localProjectKey || link.projectKey === checkout?.cloudProjectKey) &&
      (locals.has(link.projectKey) || projects.has(link.projectKey))
    );
    const connectedLocals = new Set(checkouts.map(checkout => checkout.localProjectKey));
    const connectedClouds = new Set(checkouts.map(checkout => checkout.cloudProjectKey));
    const uploadedCheckouts = [...locals].flatMap(([localProjectKey, project]) => {
      const upload = project.linkedSandboxProject;
      const cloudProjectKey = `cloud:${upload?.projectId}`;
      const cloud = projects.get(cloudProjectKey);
      return upload?.lastUploadTransport && upload.syncedAt && cloud?.teamId === upload.teamId &&
        !connectedLocals.has(localProjectKey) && !connectedClouds.has(cloudProjectKey)
        ? [{ cloudProjectKey, localProjectKey }] : [];
    });
    return { memberships, checkouts, uploadedCheckouts, cloudError };
  }

  async function associate(access: ProjectMembershipAccess, checkout: ProjectCheckoutAssociation) {
    const project = localProject(checkout.localProjectKey);
    const projects = await cloudProjects(access);
    const cloud = await cloudProject(access, checkout.cloudProjectKey);
    if (projects.get(checkout.cloudProjectKey)?.createdAt !== cloud.createdAt) {
      throw new ProjectMembershipError(409, "The cloud project changed. Refresh Projects and try again.");
    }
    await access.assertCurrent();
    const stale: string[] = [];
    for (const existing of store.listCheckouts(access.ownerKey)) {
      if (existing.cloudProjectKey !== checkout.cloudProjectKey && existing.localProjectKey !== checkout.localProjectKey) continue;
      if (projects.get(existing.cloudProjectKey)?.createdAt !== existing.cloudProjectCreatedAt ||
        store.localProject(existing.localProjectKey)?.createdAt !== existing.localProjectCreatedAt) {
        stale.push(existing.checkoutId);
        continue;
      }
      if (existing.cloudProjectKey === checkout.cloudProjectKey && existing.localProjectKey === checkout.localProjectKey) return;
      throw new ProjectMembershipError(409, "Detach the current checkout before associating a different project.");
    }
    if (store.associate(access.ownerKey, {
      ...publicCheckout(checkout), localProjectCreatedAt: project.createdAt, cloudProjectCreatedAt: cloud.createdAt,
    }, stale)) notify();
  }

  function writePrivate(access: ProjectMembershipAccess, projectKey: string, resource: ProjectMembershipResource, action: "link" | "unlink", operation?: { draftId: string; projectCreatedAt: string | null }) {
    if (resource.location === "hosted" && !access.cloud) {
      throw new ProjectMembershipError(403, "Select a workspace to link hosted resources.");
    }
    if (store.writePrivate(access.ownerKey, projectKey, resource, action, operation)) notify();
  }

  async function verifyOrigin(access: ProjectMembershipAccess, origin: ProjectMembershipOrigin) {
    if (origin.projectKey.startsWith("cloud:")) await cloudProject(access, origin.projectKey, origin.projectCreatedAt);
    else localProject(origin.projectKey, origin.projectCreatedAt);
    await access.assertCurrent();
  }

  function linkOrigin(access: ProjectMembershipAccess, origin: ProjectMembershipOrigin, draftId: string): ResourceLink {
    return resource => mutate(access, async () => {
      if (origin.projectKey.startsWith("cloud:")) await verifyOrigin(access, origin);
      writePrivate(access, origin.projectKey, resource, "link", { draftId, projectCreatedAt: origin.projectCreatedAt });
    });
  }

  async function prepareDraftLink(session: Session | null, kind: ProjectMembershipResource["kind"]) {
    const draft = SessionResourceDraftSchema.safeParse(session?.metadata?.resourceDraft).data;
    if (!draft?.projectOrigin || draft.kind !== kind || session?.id !== `resource-draft-${draft.id}`) return null;
    const origin = draft.projectOrigin;
    const access = await authority.authorize(origin.scope);
    try {
      await verifyOrigin(access, origin);
    } catch (error) {
      if (error instanceof ProjectMembershipError && error.status === 404) return null;
      throw error;
    }
    const link = linkOrigin(access, origin, draft.id);
    return (resource: ProjectMembershipResource) => {
      if (resource.kind !== draft.kind) {
        throw new ProjectMembershipError(403, "The resource does not match the originating project draft.");
      }
      return link(ProjectMembershipResourceSchema.parse(resource));
    };
  }

  return {
    beforeAuthorityChange: authority.beforeAuthorityChange,
    afterAuthorityChange: authority.afterAuthorityChange,

    async request(raw: unknown) {
      const command = ProjectMembershipCommandSchema.parse(raw);
      if (command.action === "link_draft") {
        const link = await prepareDraftLink(await getSession(command.sessionId), command.resource.kind);
        await link?.(command.resource);
        return { ok: true };
      }
      const access = await authority.authorize(command.scope);
      if (command.action === "list") return list(access, command.projectKey);
      await mutate(access, async () => {
        if ("localProjectKey" in command) {
          if (command.action === "associate_checkout") await associate(access, command);
          else if (store.detach(access.ownerKey, command)) notify();
          return;
        }
        const { projectKey, resource, action } = command;
        if (action === "link" && projectKey.startsWith("cloud:")) {
          await cloudProject(access, projectKey);
          await access.assertCurrent();
        }
        writePrivate(access, projectKey, resource, action);
      });
      return { ok: true };
    },

    async prepareLink(origin: ProjectMembershipOrigin, draftId: string) {
      const access = await authority.authorize(origin.scope);
      await verifyOrigin(access, origin);
      return linkOrigin(access, origin, draftId);
    },

    prepareDraftLink,
  };
}
