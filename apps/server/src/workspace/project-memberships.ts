import { createHash, randomUUID } from "node:crypto";
import {
  ProjectMembershipCommandSchema,
  ProjectMembershipResourceSchema,
  ProjectMembershipOriginSchema,
  DesktopProjectFocusSchema,
  type ProjectCheckoutAssociation,
  type ProjectMembershipList,
  type ProjectMembershipOrigin,
  type ProjectMembershipResource,
  type Session,
} from "@openpond/contracts";
import { SessionResourceDraftSchema } from "@openpond/contracts/requests";
import { getLocalRecord, putLocalRecord } from "@openpond/persistence";
import type { SandboxProject } from "@openpond/cloud/sandbox/types";
import {
  createProjectMembershipAuthority,
  membershipAuthorityChanged,
  projectCloudError,
  type ProjectMembershipAccess,
} from "./project-membership-authority.js";
import {
  archiveTrainingProject, assignDefaultTrainingResources, attachedFolders, readAvailableTrainingResources,
  readTrainingMemberships, readTrainingProject, verifyTrainingFolderDestination,
  readTrainingProjectCatalog, requireUnboundTrainingFolder, requireWritableTrainingProject, saveTrainingProject, writeTrainingMembership,
} from "./hosted-training-projects.js";
import { createProjectMembershipStore, projectId, ProjectMembershipError } from "./project-membership-store.js";
import { unavailableProjectFolders } from "./project-folder-health.js";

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
  const authority = createProjectMembershipAuthority(defaultTeam, home);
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
    const trainingKey = projectKey?.startsWith("training:") ? projectKey : null;
    const training = trainingKey ? await readTrainingProject(access, trainingKey) : null;
    const [trainingMemberships, { folders: trainingFolders }] = training && trainingKey ? await Promise.all([
      readTrainingMemberships(access, training),
      attachedFolders(access, home, store, locals, new Map([[trainingKey, training]])),
    ]) : [[], { folders: [] }];
    await access.assertCurrent();

    const checkouts = savedCheckouts.filter(checkout =>
      locals.get(checkout.localProjectKey)?.createdAt === checkout.localProjectCreatedAt &&
      projects.get(checkout.cloudProjectKey)?.createdAt === checkout.cloudProjectCreatedAt).map(publicCheckout);
    const checkout = projectKey ? checkouts.find(item =>
      item.localProjectKey === projectKey || item.cloudProjectKey === projectKey) : undefined;
    const trainingLocalKeys = new Set(trainingFolders.map(folder => folder.localProjectKey));
    const memberships = store.listPrivate(access.ownerKey).filter(link =>
      (projectKey === undefined || link.projectKey === projectKey ||
        link.projectKey === checkout?.localProjectKey || link.projectKey === checkout?.cloudProjectKey ||
        trainingLocalKeys.has(link.projectKey)) &&
      (locals.has(link.projectKey) || projects.has(link.projectKey) || link.projectKey === trainingKey)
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
    return { memberships: [...memberships, ...trainingMemberships], checkouts, uploadedCheckouts, cloudError,
      ...(training && trainingKey ? { hostedActivity: {
        projectKey: trainingKey,
        trainingRunIds: training.content.resources.filter(link => link.kind === "training_run").map(link => link.resourceId),
        deployments: training.content.resources.filter(link => link.kind === "deployment").map(link => ({
          id: link.resourceId, role: link.role, release: link.release,
        })),
      } } : {}),
    };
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

  async function trainingOriginProject(access: ProjectMembershipAccess, origin: ProjectMembershipOrigin) {
    const project = await requireWritableTrainingProject(access, origin.projectKey, origin.projectCreatedAt);
    if (origin.sourceProjectKey) {
      const source = localProject(origin.sourceProjectKey);
      const { folders } = await attachedFolders(access, home, store, new Map([[origin.sourceProjectKey, source]]),
        new Map([[origin.projectKey, project]]));
      if (!folders.some(folder => folder.localProjectKey === origin.sourceProjectKey && folder.projectKey === origin.projectKey)) {
        throw new ProjectMembershipError(409, "Reopen the original folder and verify its project destination before submitting.");
      }
    }
    await access.assertCurrent();
    return project;
  }

  async function verifyOrigin(access: ProjectMembershipAccess, origin: ProjectMembershipOrigin) {
    if (origin.projectKey.startsWith("training:")) await trainingOriginProject(access, origin);
    else if (origin.projectKey.startsWith("cloud:")) await cloudProject(access, origin.projectKey, origin.projectCreatedAt);
    else localProject(origin.projectKey, origin.projectCreatedAt);
    await access.assertCurrent();
  }

  function linkOrigin(access: ProjectMembershipAccess, origin: ProjectMembershipOrigin, draftId: string): ResourceLink {
    return async resource => {
      const active = resource.location === "hosted" ? await authority.authorize(origin.scope) : access;
      if (origin.projectKey.startsWith("training:") && resource.location === "hosted") {
        return mutate(active, async () => {
          await verifyOrigin(active, origin);
          const operationId = createHash("sha256").update(JSON.stringify([draftId, origin.projectKey, resource.kind, resource.id])).digest("hex");
          await writeTrainingMembership(active, origin.projectKey, resource, "link", operationId);
          notify();
        });
      }
      return mutate(active, async () => {
        if (!origin.projectKey.startsWith("training:")) await verifyOrigin(active, origin);
        writePrivate(active, origin.projectKey, resource, "link", { draftId, projectCreatedAt: origin.projectCreatedAt });
      });
    };
  }

  async function prepareLink(origin: ProjectMembershipOrigin, draftId: string) {
    const training = origin.projectKey.startsWith("training:");
    const local = origin.projectKey.startsWith("local:");
    const access = training || local ? await authority.authorizeLocal(origin.scope) : await authority.authorize(origin.scope);
    if (!training) await verifyOrigin(access, origin);
    return linkOrigin(access, origin, draftId);
  }

  async function prepareDraftLink(session: Session | null, kind: ProjectMembershipResource["kind"]) {
    const draft = SessionResourceDraftSchema.safeParse(session?.metadata?.resourceDraft).data;
    if (!session) return null;
    const conversation = !draft && kind === "dataset" ? ProjectMembershipOriginSchema.safeParse(session.metadata?.desktopProjectOrigin).data : undefined;
    if (!conversation && (!draft?.projectOrigin || draft.kind !== kind || session.id !== `resource-draft-${draft.id}`)) return null;
    const origin = conversation ?? draft!.projectOrigin!;
    let link: ResourceLink;
    try {
      link = await prepareLink(origin, draft?.id ?? session.id);
    } catch (error) {
      if (!origin.projectKey.startsWith("training:") && error instanceof ProjectMembershipError && error.status === 404) return null;
      throw error;
    }
    return (resource: ProjectMembershipResource) => {
      if (resource.kind !== kind) {
        throw new ProjectMembershipError(403, "The resource does not match the originating project draft.");
      }
      return link(ProjectMembershipResourceSchema.parse(resource));
    };
  }

  async function resolveHostedOrigin(origin: ProjectMembershipOrigin | null | undefined) {
    if (!origin) return null;
    if (origin.projectKey.startsWith("local:")) {
      const source = localProject(origin.projectKey, origin.projectCreatedAt);
      const access = origin.scope.actorId ? await authority.authorize(origin.scope) : null;
      await requireUnboundTrainingFolder(access, home, store, origin.projectKey, source);
      await access?.assertCurrent();
      return null;
    }
    if (!origin.projectKey.startsWith("training:")) return null;
    const access = await authority.authorize(origin.scope);
    return trainingOriginProject(access, origin);
  }

  return {
    beforeAuthorityChange: authority.beforeAuthorityChange,
    afterAuthorityChange: authority.afterAuthorityChange,

    async request(raw: unknown) {
      const command = ProjectMembershipCommandSchema.parse(raw);
      if (command.action === "local_folder_health") return unavailableProjectFolders(store.localProjects().values());
      if (command.action === "read_project_focus") {
        const access = await authority.retainedLocalAuthority();
        if (!access) return null;
        const retained = getLocalRecord(home, "client_preferences", `desktop-project-focus:${access.ownerKey}`);
        return { scope: access.scope, focus: DesktopProjectFocusSchema.safeParse(retained?.value).data ?? null };
      }
      if (command.action === "save_project_focus") {
        const access = await authority.authorizeLocal(command.scope);
        const destination = command.focus.destination;
        if (destination && JSON.stringify(destination.origin.scope) !== JSON.stringify(command.scope)) throw membershipAuthorityChanged();
        const key = `desktop-project-focus:${access.ownerKey}`;
        const previous = getLocalRecord(home, "client_preferences", key);
        if (JSON.stringify(previous?.value) !== JSON.stringify(command.focus)) putLocalRecord(home, "client_preferences", key, command.focus);
        return { ok: true };
      }
      if (command.action === "link_draft") {
        const link = await prepareDraftLink(await getSession(command.sessionId), command.resource.kind);
        await link?.(command.resource);
        return { ok: true };
      }
      const access = await authority.authorize(command.scope);
      if (command.action === "list") return list(access, command.projectKey);
      if (command.action === "training_catalog") return readTrainingProjectCatalog(access, home, store);
      if (command.action === "training_backfill") return mutate(access, () => assignDefaultTrainingResources(access, home));
      if (command.action === "available_training_resources") {
        const { projectKey, kind, cursor, search } = command;
        return readAvailableTrainingResources(access, projectKey, { kind, cursor, search });
      }
      if (command.action === "create_training_project" || command.action === "rename_training_project") {
        return mutate(access, async () => {
          const project = await saveTrainingProject(access, command.name, command.id, command.operationId, command);
          notify();
          return project;
        });
      }
      if (command.action === "archive_training_project") {
        return mutate(access, async () => {
          const { id, expectedRevision, archived, operationId } = command;
          const project = await archiveTrainingProject(access, id, { expectedRevision, archived, operationId });
          notify();
          return project;
        });
      }
      await mutate(access, async () => {
        if (command.action === "forget_unavailable_training_folder") {
          const local = localProject(command.localProjectKey);
          const recorded = store.trainingFolders(access.ownerKey).find(folder =>
            folder.localProjectKey === command.localProjectKey && folder.localProjectCreatedAt === local.createdAt);
          if (!recorded) return;
          const project = await readTrainingProject(access, recorded.projectKey).catch(error => {
            if (error instanceof ProjectMembershipError && [403, 404].includes(error.status)) return null;
            throw error;
          });
          if (project?.createdAt === recorded.projectCreatedAt) {
            throw new ProjectMembershipError(409, "The project is available again. Open it to detach its folder.");
          }
          await access.assertCurrent();
          if (store.detachTrainingFolder(access.ownerKey, recorded, recorded)) notify();
          return;
        }
        if (command.action === "associate_training_folder" || command.action === "detach_training_folder") {
          const { projectKey, localProjectKey } = command;
          if (command.action === "associate_training_folder") {
            const local = localProject(localProjectKey);
            const project = await requireWritableTrainingProject(access, projectKey);
            await verifyTrainingFolderDestination(access, home, local, projectKey);
            await access.assertCurrent();
            store.associateTrainingFolder(access.ownerKey, { projectKey, localProjectKey,
              projectCreatedAt: project.createdAt, localProjectCreatedAt: local.createdAt });
          } else {
            store.detachTrainingFolder(access.ownerKey, { projectKey, localProjectKey });
          }
          notify();
          return;
        }
        if ("cloudProjectKey" in command) {
          if (command.action === "associate_checkout") await associate(access, command);
          else if (store.detach(access.ownerKey, command)) notify();
          return;
        }
        if (!("resource" in command)) return;
        const { projectKey, resource, action } = command;
        if (projectKey.startsWith("training:")) {
          await requireWritableTrainingProject(access, projectKey);
          if (resource.location === "hosted") {
            await writeTrainingMembership(access, projectKey, resource, action, command.operationId ?? randomUUID());
            notify();
            return;
          }
        }
        if (action === "link" && projectKey.startsWith("cloud:")) {
          await cloudProject(access, projectKey);
          await access.assertCurrent();
        }
        writePrivate(access, projectKey, resource, action);
      });
      return { ok: true };
    },

    prepareLink,

    async hostedDestination(session: Session | null) {
      const origin = SessionResourceDraftSchema.safeParse(session?.metadata?.resourceDraft).data?.projectOrigin ??
        ProjectMembershipOriginSchema.safeParse(session?.metadata?.desktopProjectOrigin).data;
      return resolveHostedOrigin(origin);
    },

    resolveHostedOrigin,
    prepareDraftLink,
  };
}
