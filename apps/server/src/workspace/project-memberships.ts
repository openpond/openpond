import { createHash, randomUUID } from "node:crypto";
import {
  ProjectMembershipCommandSchema,
  ProjectMembershipResourceSchema,
  ProjectMembershipOriginSchema,
  DesktopProjectFocusSchema,
  authoredDatasetReferenceId,
  type ProjectWorkspaceReference,
  type ProjectCheckoutAssociation,
  type ProjectMembershipList,
  type LocalProject,
  type ProjectMembershipOrigin,
  type ProjectMembershipResource,
  type Session,
} from "@openpond/contracts";
import { readSessionProjectOrigin, SessionResourceDraftSchema } from "@openpond/contracts/requests";
import { getLocalRecord, putLocalRecord } from "@openpond/persistence";
import type { SandboxProject } from "@openpond/cloud/sandbox/types";
import type { TrainingProject } from "openpond-sdk/training-projects";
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
import { forgetRetainedEvaluation, readRetainedEvaluationArchives, readRetainedEvaluationPage, retainedEvaluationArchiveKey } from "./retained-project-evaluations.js";
import { prepareRetainedProjectEvaluations } from "./index-retained-project-evaluations.js";
import { listAuthoredDatasets, readAuthoredDataset } from "./authored-dataset-sources.js";
import { projectChatOverview, type ProjectChatLookup, type ProjectChatModel, type ProjectChatResourceKind } from "./project-chat-overview.js";
import { readDeviceResearchLinks } from "./device-research-links.js";
import type { RuntimeEvent } from "@openpond/contracts/runtime";
import type { SqliteStore } from "../store/store.js";
import type { HostedModelProjectCatalogItem } from "../training/hosted-model-project-catalog.js";
import { event } from "../utils.js";

export { ProjectMembershipError } from "./project-membership-store.js";

type ResourceLink = (resource: ProjectMembershipResource) => Promise<void>;

function isCurrentCloudProject(project: SandboxProject | undefined, teamId: string) {
  return project?.teamId === teamId && project.status !== "archived" && !project.archivedAt;
}

function publicCheckout({ cloudProjectKey, localProjectKey }: ProjectCheckoutAssociation): ProjectCheckoutAssociation {
  return { cloudProjectKey, localProjectKey };
}

function linkedDeployments(project: TrainingProject) {
  return project.content.resources.filter(link => link.kind === "deployment").map(link => ({
    id: link.resourceId, role: link.role, release: link.release,
  }));
}

export function createDesktopProjectMemberships({ home, defaultTeam, store, readHostedModels, appendEvent, warn }: {
  home: string;
  defaultTeam(): Promise<string | null | undefined>;
  store: Pick<SqliteStore, "getSession" | "listModelProjects">;
  readHostedModels(): Promise<{ teamId: string; projects: HostedModelProjectCatalogItem[] }>;
  appendEvent(runtimeEvent: RuntimeEvent): Promise<unknown>;
  warn(message: string): void;
}) {
  return createProjectMemberships({
    home, defaultTeam, getSession: id => store.getSession(id),
    readChatModels: async scope => {
      const [local, hosted] = await Promise.all([
        store.listModelProjects(scope.profileId),
        scope.teamId ? readHostedModels().catch(() => null) : null,
      ]);
      return [
        ...local.map(({ id, createdAt, updatedAt, trainingSetup }) => ({ id, createdAt, updatedAt, location: "local" as const,
          method: trainingSetup.method, baseModel: trainingSetup.baseModel?.modelId, parameterization: trainingSetup.recipe?.parameterization })),
        ...(hosted && hosted.teamId === scope.teamId ? hosted.projects : [])
          .map(({ project: { id, createdAt, updatedAt, trainingSetup } }) => ({ id, createdAt, updatedAt, location: "hosted" as const,
            method: trainingSetup.method, baseModel: trainingSetup.baseModel?.modelId, parameterization: trainingSetup.recipe?.parameterization })),
      ];
    },
    notify: () => {
      void appendEvent(event({ name: "diagnostic", source: "server", action: "desktop.project-memberships.changed", status: "completed" }))
        .catch(() => warn("Project membership notification failed"));
    },
  });
}

export function createProjectMemberships({
  home, defaultTeam, getSession, notify: publishChange, readChatModels,
}: {
  home: string;
  defaultTeam(): Promise<string | null | undefined>;
  getSession(id: string): Promise<Session | null>;
  notify(): void;
  readChatModels?(scope: ProjectMembershipOrigin["scope"]): Promise<ProjectChatModel[]>;
}) {
  const authority = createProjectMembershipAuthority(defaultTeam, home);
  const store = createProjectMembershipStore(home);
  const mutations = new Map<string, Promise<unknown>>();

  // Every caller still authorizes its own scope. Never reuse a completed
  // response, or attach a post-write read to a request from before the write.
  const reads = new Map<string, { signal: AbortSignal; response: Promise<unknown> }>();
  function notify() {
    reads.clear();
    publishChange();
  }

  async function shareRead<T>(access: ProjectMembershipAccess, key: string, load: () => Promise<T>): Promise<T> {
    const current = reads.get(key);
    if (current && current.signal === access.signal) {
      const result = await current.response;
      await access.assertCurrent();
      return result as T;
    }
    const response = load().finally(() => {
      if (reads.get(key)?.response === response) reads.delete(key);
    });
    reads.set(key, { signal: access.signal, response });
    return response;
  }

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

  async function authoredDatasetLocals(access: ProjectMembershipAccess, projectKey: string, verifiedTraining?: TrainingProject): Promise<Map<string, LocalProject>> {
    if (projectKey.startsWith("local:")) return new Map([[projectKey, localProject(projectKey)]]);
    const locals = store.localProjects();
    if (projectKey.startsWith("training:")) {
      const project = verifiedTraining ?? await readTrainingProject(access, projectKey);
      if (project.archived) throw new ProjectMembershipError(404, "The hosted project is unavailable.");
      const { folders } = await attachedFolders(access, home, store, locals, new Map([[projectKey, project]]));
      return new Map(folders.flatMap(folder => {
        const local = locals.get(folder.localProjectKey);
        return local ? [[folder.localProjectKey, local]] : [];
      }));
    }
    const project = await cloudProject(access, projectKey);
    const checkout = store.listCheckouts(access.ownerKey).find(checkout =>
      checkout.cloudProjectKey === projectKey && checkout.cloudProjectCreatedAt === project.createdAt &&
      locals.get(checkout.localProjectKey)?.createdAt === checkout.localProjectCreatedAt);
    return checkout ? new Map([[checkout.localProjectKey, locals.get(checkout.localProjectKey)!]]) : new Map();
  }

  async function list(access: ProjectMembershipAccess, projectKey?: string | null, verifiedTraining?: TrainingProject): Promise<ProjectMembershipList> {
    const locals = store.localProjects();
    const savedCheckouts = store.listCheckouts(access.ownerKey);
    const needsCloudProjects = projectKey === undefined || projectKey?.startsWith("cloud:") ||
      savedCheckouts.length > 0 || (projectKey && locals.get(projectKey)?.linkedSandboxProject?.lastUploadTransport);
    let cloudError: string | null = null;
    const projectsRead = needsCloudProjects ? cloudProjects(access).catch(error => {
      if (!(error instanceof ProjectMembershipError) || error.status !== 503) throw error;
      cloudError = error.message;
      return new Map<string, SandboxProject>();
    }) : new Map<string, SandboxProject>();
    const trainingKey = projectKey?.startsWith("training:") ? projectKey : null;
    const trainingRead = verifiedTraining ? Promise.resolve(verifiedTraining) : trainingKey ? readTrainingProject(access, trainingKey) : Promise.resolve(null);
    const membershipsRead = trainingRead.then(project => project ? readTrainingMemberships(access, project) : []);
    const researchRead = trainingRead.then(async project => {
      if (!project || !trainingKey) return { attachedLocals: new Map<string, LocalProject>(), deviceResearch: null };
      const { folders } = await attachedFolders(access, home, store, locals, new Map([[trainingKey, project]]));
      const attachedLocals = new Map(folders.flatMap(({ localProjectKey }) => {
        const local = locals.get(localProjectKey);
        return local ? [[localProjectKey, local] as const] : [];
      }));
      const deviceResearch = await readDeviceResearchLinks({ home, access, project, attachedLocals });
      return { attachedLocals, deviceResearch };
    });
    const [projects, training, trainingMemberships, { attachedLocals, deviceResearch }] = await Promise.all([
      projectsRead, trainingRead, membershipsRead, researchRead,
    ]);
    await access.assertCurrent();
    const checkouts = savedCheckouts.filter(checkout =>
      locals.get(checkout.localProjectKey)?.createdAt === checkout.localProjectCreatedAt &&
      projects.get(checkout.cloudProjectKey)?.createdAt === checkout.cloudProjectCreatedAt).map(publicCheckout);
    const checkout = projectKey ? checkouts.find(item =>
      item.localProjectKey === projectKey || item.cloudProjectKey === projectKey) : undefined;
    const retainedRuns = training && !training.archived && trainingKey
      ? readRetainedEvaluationArchives(home, retainedEvaluationArchiveKey(access.ownerKey, trainingKey), training.createdAt, attachedLocals)
        .flatMap(archive => archive.runs) : [];
    const destinationModels = new Set(trainingMemberships.filter(link => link.resource.kind === "model").map(link => link.resource.id));
    const modelLinks = [...trainingMemberships, ...(deviceResearch?.memberships ?? [])
      .filter(link => !destinationModels.has(link.resource.id))];
    const linkedModels = new Set(modelLinks.filter(link => link.resource.kind === "model").map(link => link.resource.id));
    const retainedEvaluations = [...new Map(retainedRuns.map(run => [run.id, run])).values()].map(({ model, ...run }) => {
      const exact = model && linkedModels.has(model.projectId) ? model : deviceResearch?.retainedModel(run);
      return exact ? { ...run, model: exact } : run;
    });
    const memberships = store.listPrivate(access.ownerKey).filter(link =>
      (projectKey === undefined || link.projectKey === projectKey ||
        link.projectKey === checkout?.localProjectKey || link.projectKey === checkout?.cloudProjectKey ||
        attachedLocals.has(link.projectKey)) &&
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
    return { memberships: [...memberships, ...modelLinks], checkouts, uploadedCheckouts, cloudError,
      ...(retainedEvaluations.length ? { retainedEvaluations } : {}),
      ...(training && trainingKey ? { hostedActivity: {
        projectKey: trainingKey,
        trainingRunIds: training.content.resources.filter(link => link.kind === "training_run").map(link => link.resourceId),
        ...(deviceResearch ? { deviceTraining: deviceResearch.activity } : {}),
        deployments: linkedDeployments(training),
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
      if (command.action === "list" || command.action === "training_catalog") {
        const key = JSON.stringify([access.ownerKey, command]);
        return command.action === "list"
          ? shareRead(access, key, () => list(access, command.projectKey))
          : shareRead(access, key, () => readTrainingProjectCatalog(access, home, store));
      }
      if (command.action === "authored_dataset_sources" || command.action === "read_authored_dataset") {
        const locals = await authoredDatasetLocals(access, command.projectKey);
        const result = command.action === "authored_dataset_sources"
          ? await listAuthoredDatasets(locals, access.signal)
          : await readAuthoredDataset(locals, command.source, access.signal);
        await access.assertCurrent();
        return result;
      }
      if (command.action === "training_deployments") {
        const project = await readTrainingProject(access, command.projectKey);
        if (project.archived) throw new ProjectMembershipError(404, "The hosted project is unavailable.");
        return { projectKey: command.projectKey, deployments: linkedDeployments(project) };
      }
      if (command.action === "review_retained_evaluations" || command.action === "attach_retained_evaluations") {
        const { projectKey, folderPath } = command;
        const project = await readTrainingProject(access, projectKey);
        const locals = store.localProjects();
        const candidates = new Map([...locals].filter(([, folder]) =>
          (folder.sourceFolders ?? [folder.workspacePath]).includes(folderPath)));
        const { folders } = await attachedFolders(access, home, store, candidates, new Map([[projectKey, project]]));
        const localProjectKey = folders.find(folder => folder.projectKey === projectKey)?.localProjectKey;
        if (!localProjectKey) throw new ProjectMembershipError(404, "Choose a source folder attached to this project.");
        const sources = [...new Set(command.sourcePaths)].map(path => ({
          path, name: command.name ?? (path.split("/").at(-1)?.replace(/\.json$/, "").slice(0, 500) || "Retained evaluation"),
          origin: candidates.get(localProjectKey)!.name.slice(0, 500),
        }));
        const prepared = await prepareRetainedProjectEvaluations({ home, access, projectKey, localProjectKey, folderPath, sources });
        if (command.action === "review_retained_evaluations") return prepared.review;
        return mutate(access, async () => {
          const result = await prepared.save(command.reviewHash);
          notify();
          return result;
        });
      }
      if (command.action === "forget_retained_evaluation") {
        return mutate(access, async () => {
          const project = await readTrainingProject(access, command.projectKey);
          await access.assertCurrent();
          forgetRetainedEvaluation(home, retainedEvaluationArchiveKey(access.ownerKey, command.projectKey),
            project.createdAt, command.runId);
          notify();
          return { ok: true };
        });
      }
      if (command.action === "retained_evaluation_page") {
        const { projectKey, runId, pageHash } = command;
        const archiveKey = retainedEvaluationArchiveKey(access.ownerKey, projectKey);
        const project = await readTrainingProject(access, projectKey);
        if (project.archived) throw new ProjectMembershipError(404, "The hosted project is unavailable.");
        const locals = store.localProjects();
        const { folders } = await attachedFolders(access, home, store, locals, new Map([[projectKey, project]]));
        const attachedKeys = new Set(folders.map(folder => folder.localProjectKey));
        const archive = readRetainedEvaluationArchives(home, archiveKey, project.createdAt,
          new Map([...locals].filter(([key]) => attachedKeys.has(key)))).find(item =>
          item.runs.some(run => run.id === runId && run.pages.some(page => page.hash === pageHash)));
        const run = archive?.runs.find(item => item.id === runId);
        const page = run?.pages.find(item => item.hash === pageHash);
        if (!archive || !run || !page) throw new ProjectMembershipError(404, "The retained evaluation is unavailable in this project.");
        const evidence = await readRetainedEvaluationPage(archive, run, page);
        await access.assertCurrent();
        return evidence;
      }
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

    async localAgentProject(projectKey: string, refresh: boolean) {
      const local = await authority.retainedLocalAuthority();
      if (!local?.scope.actorId || !projectKey.startsWith("local:")) throw membershipAuthorityChanged();
      const access = refresh ? await authority.authorize(local.scope) : local;
      const project = localProject(projectKey);
      if (project.hiddenFromDefaultSidebar) throw new ProjectMembershipError(404, "The local project is unavailable.");
      await access.assertCurrent();
      return { project, ownerKey: access.ownerKey, actorId: local.scope.actorId, signal: access.signal };
    },

    async hostedDestination(session: Session | null) {
      return resolveHostedOrigin(readSessionProjectOrigin(session));
    },

    async chatWorkspaceResources(session: Session, kind: ProjectChatResourceKind, signal: AbortSignal, query: ProjectChatLookup = {}) {
      const origin = readSessionProjectOrigin(session);
      if (!origin) throw new ProjectMembershipError(403, "Open a chat in a Project to look up its resources.");
      const { projectKey } = origin;
      const access = await authority.authorize(origin.scope);
      let verifiedTraining: TrainingProject | undefined;
      if (projectKey.startsWith("training:")) verifiedTraining = await trainingOriginProject(access, origin);
      else if (projectKey.startsWith("local:")) localProject(projectKey, origin.projectCreatedAt);
      else await cloudProject(access, projectKey, origin.projectCreatedAt);
      const readSignal = AbortSignal.any([signal, access.signal]);
      const overview = kind === "overview";
      const catalogRead = list(access, projectKey, verifiedTraining);
      const attachedRead = overview || kind === "dataset" || kind === "grader" ? authoredDatasetLocals(access, projectKey, verifiedTraining)
        .then(locals => listAuthoredDatasets(locals, readSignal)) : Promise.resolve(null);
      const [catalog, attached, models, hosted] = await Promise.all([
        catalogRead,
        attachedRead,
        overview || kind === "model" ? readChatModels?.(origin.scope) : null,
        overview && verifiedTraining ? access.readChatOverview?.(verifiedTraining.id, readSignal, {
          deviceTraining: catalogRead.then(result => result.hostedActivity?.deviceTraining), attached: attachedRead, query,
        }) : undefined,
      ]);
      readSignal.throwIfAborted();
      await access.assertCurrent();
      if (kind === "overview") return { overview: projectChatOverview({ projectKey, catalog, attached, models, hosted, query }) };
      const modelTimes = new Map(models?.map(model => [`${model.location}:${model.id}`, model]));
      const rows: { name: string; ref: ProjectWorkspaceReference; createdAt?: string; updatedAt?: string; taskCount?: number; status?: string; score?: number }[] = [];
      if (kind === "dataset") {
        for (const dataset of attached?.entries ?? []) {
          rows.push({ name: dataset.name || dataset.draftId, updatedAt: dataset.updatedAt, taskCount: dataset.taskCount,
            status: dataset.status, ref: { projectKey, kind, location: "folder", id: authoredDatasetReferenceId(dataset), revision: dataset.revision } });
        }
      } else if (kind === "grader") {
        for (const dataset of attached?.entries ?? []) for (const grader of dataset.graders ?? []) {
          rows.push({ name: grader.label || grader.id, ref: { projectKey, kind, location: "folder", id: grader.hash } });
        }
      } else if (kind === "run") {
        for (const run of catalog.retainedEvaluations ?? []) rows.push({ name: run.name, updatedAt: run.retainedAt, score: run.meanScore,
          ref: { projectKey, kind, location: "retained", id: run.id } });
        for (const id of catalog.hostedActivity?.trainingRunIds ?? []) rows.push({ name: id,
          ref: { projectKey, kind, location: "hosted", id } });
      }
      for (const { resource } of catalog.memberships) {
        if (resource.kind !== kind) continue;
        const times = modelTimes.get(`${resource.location}:${resource.id}`);
        rows.push({ name: resource.label || resource.id, ref: { projectKey, kind, location: resource.location, id: resource.id },
          createdAt: times?.createdAt, updatedAt: times?.updatedAt });
      }
      return [...new Map(rows.map(row => [JSON.stringify(row.ref), row])).values()]
        .sort((a, b) => kind === "model"
          ? (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || a.name.localeCompare(b.name)
          : (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.name.localeCompare(b.name));
    },

    resolveHostedOrigin,
    prepareDraftLink,
  };
}
