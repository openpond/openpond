import { createHostedEvaluationWorkspace } from "./hosted-evaluation-workspace.js";
import type { DesktopCatalogCache } from "./desktop-catalog-cache.js";
import { loadGlobalConfig } from "@openpond/cloud";
import {
  ModelProjectSchema,
  PolicyOptimizationMetricSchema,
  TrainingJobEventSchema,
  TrainingJobSchema,
  type ModelProject,
  type Taskset,
  type TrainingJob,
  type TrainingJobEvent,
} from "@openpond/contracts";
import { TasksetReleaseSchema, type TasksetRelease } from "@openpond/evals";
import {
  createModelProjectsClient,
  OPENPOND_MODEL_PROJECT_MEDIA_TYPE,
  type HostedModelProjectDetail,
} from "openpond-sdk/model-projects";
import { z } from "zod";
import { createTrainingClient } from "openpond-sdk/training";
import { HostedRecoveryImportSchema, resolveHostedModelRecovery } from "./hosted-model-recovery.js";
import { OpenPondTasksetPackageClient, tasksetPackageRewardBinding } from "openpond-sdk/taskset-packages";
import { OpenPondTasksetCatalogClient } from "openpond-sdk/taskset-catalog";
import { prepareImportedTasksetPackage, type PreparedImportedTasksetPackage } from "./taskset-package-import.js";
import { exportLocalModelTasksetPackage } from "./model-taskset-package-export.js";
import { pushModelTasksetPackage } from "./model-taskset-package-hosting.js";
import { learningRef, sameLearningRef } from "@openpond/evals/learning";
import { ModelProjectPullSnapshotSchema, prepareModelProjectPullSnapshot } from "./model-project-pull-snapshot.js";

import type { SqliteStore } from "../store/store.js";
import { hostedApiAuthHeaders } from "../openpond/hosted-api-access.js";
import {
  listHostedModelProjectCatalog,
} from "./hosted-model-project-catalog.js";
import { hostedModelProjectTrainingSetup } from "./model-project-hosted-projection.js";
import { publishModelHarnessSource, type ReleasedTrainingHarnessResolver } from "./model-harness-source-hosting.js";
import { createModelLearningHostingService } from "./model-learning-hosting.js";
import { createModelTasksetRunHostingService } from "./model-taskset-run-hosting.js";
import { importHostedModelArtifacts } from "./hosted-model-artifact-import.js";
import {
  canReplaceFromHosted,
  errorMessage,
  requireProject,
  upsertTasksetSync,
} from "./model-project-hosting-utils.js";

export type {
  HostedModelProjectCatalogItem,
  HostedModelProjectLocalState,
} from "./hosted-model-project-catalog.js";

type HostedAccess = {
  apiBaseUrl: string;
  token: string;
  teamId: string;
  actorId?: string;
};
export type ModelTrainingProjectResolver = (localModelId: string) => Promise<{ id: string; teamId: string } | null>;

const HostedProjectSchema = z.object({
  id: z.string().min(1),
  portableProjectId: z.string().min(1),
  revision: z.number().int().positive(),
  etag: z.string().regex(/^[a-f0-9]{64}$/),
}).passthrough();

const HostedSubmissionSchema = z.object({
  job: z.object({
    recipe: z.object({ method: z.string().min(1) }).passthrough(),
    baseModel: z.object({ modelId: z.string().min(1) }).passthrough(),
    resumeFrom: z.object({ id: z.string().min(1) }).passthrough().nullable().optional(),
  }).passthrough(),
  source: z.object({ taskset: z.object({ id: z.string().min(1), revision: z.number().int().positive(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).passthrough() }).passthrough(),
}).passthrough();

const HostedManagedJobSchema = z.object({
  id: z.string().min(1),
  teamId: z.string().min(1),
  modelProjectId: z.string().min(1),
  portableProjectId: z.string().min(1),
  sourceProjectRevision: z.number().int().positive(),
  publicSubmissionHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  approvalHash: z.string().regex(/^[a-f0-9]{64}$/),
  inputBundleSha256: z.string().regex(/^[a-f0-9]{64}$/),
  state: z.string().min(1),
  targetGroups: z.number().int().nonnegative(),
  completedGroups: z.number().int().nonnegative(),
  optimizerUpdatesApplied: z.number().int().nonnegative(),
  optimizerUpdatesSkipped: z.number().int().nonnegative(),
  currentPolicyVersion: z.number().int().nonnegative(),
  spendCapUsd: z.union([z.string(), z.number()]),
  accruedSpendUsd: z.union([z.string(), z.number()]).nullable(),
  terminalReason: z.string().nullable(),
  canonicalPublishState: z.string().nullable(),
  canonicalAdapterArtifactId: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  completedAt: z.string().datetime({ offset: true }).nullable(),
  publicSubmission: HostedSubmissionSchema.nullable(),
  recoveryImport: HostedRecoveryImportSchema.optional(),
}).passthrough();

const HostedTrainingStepSchema = z.object({
  id: z.string().min(1),
  jobId: z.string().min(1),
  stepIndex: z.number().int().nonnegative(),
  inputPolicyVersion: z.number().int().nonnegative(),
  outputPolicyVersion: z.number().int().nonnegative(),
  state: z.string().min(1),
  metrics: z.record(z.string(), z.unknown()),
  committedAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }),
}).passthrough();

const HostedEvaluationSchema = z.object({
  id: z.string().min(1),
  jobId: z.string().min(1),
  policyVersion: z.number().int().nonnegative(),
  kind: z.string().min(1),
  state: z.string().min(1),
  score: z.union([z.string(), z.number()]).nullable(),
  threshold: z.union([z.string(), z.number()]).nullable(),
  passed: z.boolean().nullable(),
  metrics: z.record(z.string(), z.unknown()),
  completedAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }),
}).passthrough();

const HostedCheckpointSchema = z.object({
  id: z.string().min(1),
  jobId: z.string().min(1),
  policyVersion: z.number().int().nonnegative(),
  state: z.string().min(1),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).passthrough();

const HostedArtifactSchema = z.object({
  id: z.string().min(1),
  jobId: z.string().min(1),
  state: z.string().min(1),
  artifactType: z.string().min(1),
  validationMetrics: z.record(z.string(), z.unknown()).nullable().optional(),
  readyAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }),
}).passthrough();

const HostedManagedJobDetailSchema = z.object({
  job: z.object({
    job: HostedManagedJobSchema,
    trainingSteps: z.array(HostedTrainingStepSchema).default([]),
    evaluations: z.array(HostedEvaluationSchema).default([]),
    checkpoints: z.array(HostedCheckpointSchema).default([]),
    artifacts: z.array(HostedArtifactSchema).default([]),
  }).passthrough(),
});

type HostedManagedJob = z.infer<typeof HostedManagedJobSchema>;
type HostedManagedJobDetail = z.infer<typeof HostedManagedJobDetailSchema>["job"];

class HostedRunDetailUnavailable extends Error {}

export function createModelProjectHostingService(input: {
  store: SqliteStore;
  resolveAccess: () => Promise<HostedAccess>;
  resolveActorId?:()=>Promise<string>;
  resolveReleasedHarness?: ReleasedTrainingHarnessResolver;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  catalogCache?: DesktopCatalogCache;
  resolveTrainingProject?: ModelTrainingProjectResolver;
}) {
  const fetchImpl = input.fetch ?? fetch;
  const loadedJobDetails = new WeakMap<HostedManagedJob, HostedManagedJobDetail>();

  async function listProjects({ profileId, refresh, latest }: { profileId?: string; refresh?: boolean; latest?: boolean } = {}) {
    return listHostedModelProjectCatalog({
      store: input.store,
      resolveAccess: input.resolveAccess,
      fetch: fetchImpl,
      cache: input.catalogCache,
    }, { refresh, latest, resolveLocalProfile: profileId ? async () => {
      const activeProfileId = (await loadGlobalConfig()).openpondProfile?.profile ?? "default";
      return profileId === activeProfileId ? activeProfileId : null;
    } : undefined });
  }

  async function pullProject(inputValue: {
    hostedProjectId: string;
    profileId: string;
    snapshot?: unknown;
    includeHistory?: boolean;
  }): Promise<{
    project: ModelProject;
    hosted: HostedModelProjectDetail;
    importedJobCount: number;
    importedMetricCount: number;
  }> {
    const access = await input.resolveAccess();
    const [hosted, hostedJobs] = await Promise.all([
      hostedClient(access).get(inputValue.hostedProjectId),
      inputValue.includeHistory === false && inputValue.snapshot === undefined
        ? [] : listHostedJobs(access, inputValue.hostedProjectId, false).then(result => result.jobs),
    ]);
    const summary = hosted.project;
    if (summary.id !== inputValue.hostedProjectId || summary.teamId !== access.teamId) throw new Error("The hosted Model identity differs from the selected Model.");
    const snapshot = inputValue.snapshot === undefined ? null : ModelProjectPullSnapshotSchema.parse(inputValue.snapshot);
    if (snapshot && ![summary.trainingSetup.tasksetRef, summary.trainingSetup.evaluationTasksetRef].some(ref => ref && sameLearningRef(ref, learningRef(snapshot.taskset)))) {
      throw new Error("Snapshot is not selected by the authenticated hosted Model.");
    }
    const existing = await input.store.getModelProject(summary.portableProjectId);
    if (snapshot && existing && existing.profileId !== inputValue.profileId) {
      throw new Error(`Existing local Model belongs to Profile ${existing.profileId}; snapshot import cannot move it to ${inputValue.profileId}. Local work was retained.`);
    }
    if (existing && !canReplaceFromHosted(existing, summary, access.teamId, access.apiBaseUrl)) {
      throw new Error(
        `Model Project ${summary.portableProjectId} has local changes or belongs to a different hosted workspace. Pulling would overwrite local work.`,
      );
    }
    const syncedAt = new Date().toISOString();
    const imported: PreparedImportedTasksetPackage[] = [];
    const localReferences = { tasksetRef: summary.trainingSetup.tasksetRef, evaluationTasksetRef: summary.trainingSetup.evaluationTasksetRef };
    const selectedLinks: NonNullable<ModelProject["hosted"]>["tasksets"] = [];
    for (const field of ["tasksetRef", "evaluationTasksetRef"] as const) {
      const selected = summary.trainingSetup[field];
      if (!selected) continue;
      const loaded = selectedLinks.find(link => link.releaseId === selected.id && link.releaseRevision === selected.revision && link.releaseHash === selected.contentHash);
      if (loaded) {
        const prepared = imported.find(item => item.taskset.id === loaded.localTasksetId && item.taskset.contentHash === loaded.localTasksetHash)!;
        localReferences[field] = learningRef(prepared.taskset);
        continue;
      }
      const options = { baseUrl: access.apiBaseUrl, apiKey: access.token, teamId: access.teamId, fetch: fetchImpl };
      const recovered = snapshot && sameLearningRef(selected, learningRef(snapshot.taskset))
        ? prepareModelProjectPullSnapshot(snapshot, selected, existing?.profileId ?? inputValue.profileId) : null;
      const [value, metadata] = recovered ? [recovered.package, {
        // This is the authenticated release identity, not a claimed catalog row.
        id: selected.id, name: recovered.taskset.name, createdAt: recovered.taskset.createdAt,
      }] : await Promise.all([
        new OpenPondTasksetPackageClient(options).get(summary.id, selected),
        new OpenPondTasksetCatalogClient(options).resolve(selected),
      ]);
      const selectedBinding = summary.trainingSetup.rewardBindingRef ?? null;
      const binding = tasksetPackageRewardBinding(value);
      const packageBinding = binding ? learningRef(binding) : null;
      if (field === "tasksetRef" && (Boolean(selectedBinding) !== Boolean(packageBinding) || (selectedBinding && packageBinding && !sameLearningRef(selectedBinding, packageBinding)))) throw new Error("Hosted Model Reward selection differs from its immutable Taskset package.");
      const prepared: PreparedImportedTasksetPackage = recovered ?? prepareImportedTasksetPackage({ package: value,
        profileId: existing?.profileId ?? inputValue.profileId, name: metadata.name, createdAt: metadata.createdAt });
      const priorLink = existing?.hosted?.tasksets.find(link => link.releaseId === selected.id && link.releaseRevision === selected.revision && link.releaseHash === selected.contentHash);
      const previousTaskset = priorLink?.localTasksetHash
        ? await input.store.getTasksetByHash(priorLink.localTasksetId, priorLink.localTasksetHash)
        : await input.store.getTasksetRevision(priorLink?.localTasksetId ?? selected.id, selected.revision);
      if (previousTaskset) {
        if (previousTaskset.profileId !== prepared.taskset.profileId) throw new Error("The downloaded Taskset belongs to another Profile. Local work was retained.");
        if (previousTaskset.metadata.importedPackageHash !== value.contentHash) {
          if (!existing || !existing.trainingSetup[field] || !sameLearningRef(existing.trainingSetup[field]!, learningRef(previousTaskset))) throw new Error("The downloaded Taskset conflicts with an existing local revision. Local work was retained.");
          const captured = await exportLocalModelTasksetPackage({ store: input.store, storeDir: input.store.home, profileId: existing.profileId, modelId: existing.id, tasksetRef: learningRef(previousTaskset) });
          if (captured.contentHash !== value.contentHash) throw new Error("The downloaded package differs from the existing local files. Local work was retained.");
          prepared.reuseExisting = true;
        }
        prepared.taskset = previousTaskset;
      }
      imported.push(prepared);
      localReferences[field] = learningRef(prepared.taskset);
      selectedLinks.push({ localTasksetId: prepared.taskset.id, localTasksetHash: prepared.taskset.contentHash,
        releaseId: selected.id, releaseRevision: selected.revision, releaseHash: selected.contentHash,
        packageHash: value.contentHash, hostedTasksetId: metadata.id, syncedAt });
    }
    const preserveHostedTasksets =
      existing?.hosted?.teamId === access.teamId &&
      existing.hosted.projectId === summary.id;
    const project = ModelProjectSchema.parse({
      schemaVersion: "openpond.modelProject.v2",
      id: summary.portableProjectId,
      profileId: existing?.profileId ?? inputValue.profileId,
      revision: summary.sourceRevision,
      name: summary.name,
      objective: summary.objective,
      defaultBaseModel: summary.defaultBaseModel,
      defaultDestinationId: summary.defaultDestinationId,
      trainingSetup: { ...summary.trainingSetup, ...localReferences },
      hosted: {
        schemaVersion: "openpond.hostedModelProjectLink.v1",
        apiOrigin: new URL(access.apiBaseUrl).origin,
        teamId: access.teamId,
        projectId: summary.id,
        portableProjectId: summary.portableProjectId,
        revision: summary.revision,
        etag: summary.etag,
        syncedSourceRevision: summary.sourceRevision,
        syncedAt,
        tasksets: [
          ...(preserveHostedTasksets ? existing.hosted!.tasksets.filter(entry => !selectedLinks.some(link => entry.releaseHash === link.releaseHash)) : []),
          ...selectedLinks,
        ],
      },
      tasksetSyncs: preserveHostedTasksets ? existing.tasksetSyncs : [],
      createdAt: existing?.createdAt ?? summary.createdAt,
      updatedAt: summary.sourceUpdatedAt,
    });
    const saved = await input.store.saveModelProjectHosting(existing, project, true, imported);
    const importedMetricCount = await importHostedJobs(
      saved,
      hostedJobs,
      access,
    );
    return {
      project: saved,
      hosted,
      importedJobCount: hostedJobs.length,
      importedMetricCount,
    };
  }

  // Opening a remote project populates the ordinary read model without pulling
  // its authoring packages. Existing local configuration is never overwritten.
  async function openProject(inputValue: {
    hostedProjectId: string;
    profileId: string;
    teamId: string;
    apiOrigin: string;
    includeHistory?: boolean;
  }) {
    const access = await input.resolveAccess();
    if (access.teamId !== inputValue.teamId || new URL(access.apiBaseUrl).origin !== new URL(inputValue.apiOrigin).origin) {
      throw new Error("The Model's hosted workspace differs from the active connection.");
    }
    const hosted = await hostedClient(access).get(inputValue.hostedProjectId);
    const summary = hosted.project;
    if (summary.id !== inputValue.hostedProjectId || summary.teamId !== access.teamId) throw new Error("The hosted Model identity differs from the selected Model.");
    const existing = await input.store.getModelProject(summary.portableProjectId);
    if (existing && (existing.profileId !== inputValue.profileId || existing.hosted?.teamId !== access.teamId
      || existing.hosted.apiOrigin !== new URL(access.apiBaseUrl).origin || existing.hosted.projectId !== summary.id)) {
      throw new Error("The Model belongs to a different Profile or hosted workspace. Local work was retained.");
    }
    const project = existing ?? await input.store.saveModelProjectHosting(null, ModelProjectSchema.parse({
      schemaVersion: "openpond.modelProject.v2", id: summary.portableProjectId, profileId: inputValue.profileId,
      revision: summary.sourceRevision, name: summary.name, objective: summary.objective,
      defaultBaseModel: summary.defaultBaseModel, defaultDestinationId: summary.defaultDestinationId,
      trainingSetup: summary.trainingSetup,
      hosted: { schemaVersion: "openpond.hostedModelProjectLink.v1", apiOrigin: new URL(access.apiBaseUrl).origin,
        teamId: access.teamId, projectId: summary.id, portableProjectId: summary.portableProjectId,
        revision: summary.revision, etag: summary.etag, syncedSourceRevision: summary.sourceRevision,
        syncedAt: new Date().toISOString(), tasksets: [] },
      tasksetSyncs: [], createdAt: summary.createdAt, updatedAt: summary.sourceUpdatedAt,
    }), true);
    if (inputValue.includeHistory === false)
      return { project, hosted, importedJobCount: 0, importedMetricCount: 0, unavailableHistoryCount: 0 };
    const { jobs, unavailableHistoryCount } = await listHostedJobs(access, summary.id, true);
    const importedMetricCount = await importHostedJobs(project, jobs, access);
    return { project, hosted, importedJobCount: jobs.length, importedMetricCount, unavailableHistoryCount };
  }

  async function listHostedJobs(
    access: HostedAccess,
    hostedProjectId: string,
    allowUnavailableHistory: boolean,
  ): Promise<{ jobs: HostedManagedJob[]; unavailableHistoryCount: number }> {
    const headers = hostedApiAuthHeaders(access.token);
    headers.set("x-openpond-team-id", access.teamId);
    const client = createTrainingClient({ baseUrl: access.apiBaseUrl, headers, fetch: fetchImpl });
    const jobs: HostedManagedJob[] = [];
    let unavailableHistoryCount = 0;
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    do {
      // The versioned index filters before reading results. The native legacy
      // list ignores this filter and transfers the team's full input bundles.
      const page = await client.listJobs({ modelProjectId: hostedProjectId, limit: 100, ...(cursor ? { cursor } : {}) });
      const changed = await mapWithConcurrency(page.jobs, 4, async summary => {
        if (summary.teamId !== access.teamId || summary.modelProjectId !== hostedProjectId) {
          throw new Error("Hosted run index differs from the selected Model or workspace.");
        }
        const existing = await input.store.getTrainingJob(summary.id);
        const metricsCurrent = existing?.metadata.hostedMetricsImportedForUpdatedAt === summary.updatedAt;
        const artifactsCurrent = summary.state !== "succeeded" || summary.executionMode === "qualification"
          || existing?.metadata.hostedServingArtifactsImportedForUpdatedAt === summary.updatedAt;
        if (metricsCurrent && artifactsCurrent) return null;
        try {
          const detail = await getHostedJobDetail(access, summary);
          loadedJobDetails.set(detail.job, detail);
          return detail.job;
        } catch (error) {
          if (!allowUnavailableHistory || !(error instanceof HostedRunDetailUnavailable)) throw error;
          unavailableHistoryCount++;
          return null;
        }
      });
      jobs.push(...changed.filter((job): job is HostedManagedJob => job !== null));
      cursor = page.nextCursor ?? undefined;
      if (cursor) {
        if (seenCursors.has(cursor)) throw new Error("Hosted run index repeated its pagination cursor.");
        seenCursors.add(cursor);
      }
    } while (cursor);
    return { jobs, unavailableHistoryCount };
  }

  async function importHostedJobs(
    project: ModelProject,
    jobs: HostedManagedJob[],
    access: HostedAccess,
  ): Promise<number> {
    const existingJobs = await Promise.all(
      jobs.map((job) => input.store.getTrainingJob(job.id)),
    );
    const pendingDetails = jobs.flatMap((job, index) => {
      const existing = existingJobs[index];
      const artifactsPending = job.state === "completed" && job.canonicalAdapterArtifactId
        && existing?.metadata.hostedServingArtifactsImportedForUpdatedAt !== job.updatedAt;
      return existing?.metadata.hostedMetricsImportedForUpdatedAt === job.updatedAt && !artifactsPending
        ? []
        : [job];
    });
    const details = await mapWithConcurrency(
      pendingDetails,
      4,
      async (job) => loadedJobDetails.get(job) ?? getHostedJobDetail(access, job),
    );
    const detailByJobId = new Map(
      details.map((detail) => [detail.job.id, detail] as const),
    );
    let importedMetricCount = 0;
    for (const [index, hostedJob] of jobs.entries()) {
      const detail = detailByJobId.get(hostedJob.id) ?? null;
      const existing = existingJobs[index] ?? null;
      if (!detail && existing) continue;
      const events = detail ? hostedTrainingJobEvents(detail) : [];
      importedMetricCount += events.filter(
        (event) => event.type === "metric",
      ).length;
      // Advance the imported-through marker only after all metric snapshots
      // are durable, so an interrupted import remains eligible for retry.
      for (const event of events) {
        await input.store.saveHostedTrainingJobEvent(event);
      }
      const importedJob = await input.store.saveTrainingJob(hostedTrainingJob(
        project,
        hostedJob,
        access,
        detail,
        existing,
      ));
      if (importedJob.status === "succeeded" && hostedJob.canonicalAdapterArtifactId) {
        await importHostedModelArtifacts({ store: input.store, project, job: importedJob,
          submission: hostedSubmission(hostedJob), recovery: hostedJob.recoveryImport, access, fetch: fetchImpl });
      }
    }
    return importedMetricCount;
  }

  async function getHostedJobDetail(
    access: HostedAccess,
    summary: Pick<HostedManagedJob, "id" | "modelProjectId">,
    ancestors = new Set<string>(),
  ): Promise<HostedManagedJobDetail> {
    if (ancestors.has(summary.id) || ancestors.size >= 16) throw new Error("Hosted recovery source chain is cyclic or too deep.");
    const visited = new Set([...ancestors, summary.id]);
    const headers = hostedApiAuthHeaders(access.token);
    headers.set("accept", "application/json");
    headers.set("x-openpond-team-id", access.teamId);
    const url = new URL(
      `/v1/managed-rl/jobs/${encodeURIComponent(summary.id)}`,
      access.apiBaseUrl,
    );
    const response = await fetchImpl(url, { headers });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = `Hosted run ${summary.id} detail request failed (${response.status}).`;
      if (response.status >= 500) throw new HostedRunDetailUnavailable(message);
      throw new Error(message);
    }
    const raw = z.object({ job: z.object({ job: z.object({ id: z.string(), teamId: z.string(),
      modelProjectId: z.string() }).passthrough(), commands: z.array(z.unknown()).default([]),
    }).passthrough() }).parse(payload).job;
    if (raw.job.id !== summary.id || raw.job.teamId !== access.teamId || raw.job.modelProjectId !== summary.modelProjectId) {
      throw new Error(`Hosted run ${summary.id} detail did not match its summary.`);
    }
    const resolved = await resolveHostedModelRecovery({ job: raw.job, commands: raw.commands,
      resolveSource: id => getHostedJobDetail(access, { id, modelProjectId: summary.modelProjectId }, visited) });
    const detail = HostedManagedJobDetailSchema.parse({ job: { ...raw, job: resolved } }).job;
    if (
      detail.job.id !== summary.id ||
      detail.job.teamId !== access.teamId ||
      detail.job.modelProjectId !== summary.modelProjectId
    ) {
      throw new Error(`Hosted run ${summary.id} detail did not match its summary.`);
    }
    return detail;
  }

  function hostedClient(access: HostedAccess) {
    const headers = hostedApiAuthHeaders(access.token);
    headers.set("x-openpond-team-id", access.teamId);
    return createModelProjectsClient({
      baseUrl: access.apiBaseUrl,
      fetch: fetchImpl,
      headers,
    });
  }

  async function syncProject(projectId: string): Promise<ModelProject> {
    const project = await requireProject(input.store, projectId);
    const access = await input.resolveAccess();
    if (project.hosted && (project.hosted.apiOrigin !== new URL(access.apiBaseUrl).origin || project.hosted.teamId !== access.teamId)) throw new Error("Pull this Model from its linked API and workspace before pushing local changes.");
    const trainingProjectId = await trainingDestination(projectId, access);
    await publishModelHarnessSource({ project, storeDir: input.store.home, access, fetch: fetchImpl, resolveReleasedHarness: input.resolveReleasedHarness });
    if (project.trainingSetup.tasksetRef) return pushModelTasksetPackage({ store: input.store, projectId, trainingProjectId, access, fetch: fetchImpl });
    if (project.trainingSetup.evaluationTasksetRef) throw new Error("Select a training Taskset before syncing a Model with a retained evaluation.");
    const syncBody = {
      schemaVersion: "openpond.hostedModelProjectSync.v2" as const,
      portableProjectId: project.id,
      name: project.name,
      objective: project.objective,
      defaultBaseModel: project.defaultBaseModel,
      defaultDestinationId: project.defaultDestinationId,
      trainingSetup: hostedModelProjectTrainingSetup(project.trainingSetup),
      sourceRevision: project.revision,
      sourceUpdatedAt: project.updatedAt,
    };
    const hosted = await requestJson<{ project: unknown }>({
      access,
      trainingProjectId,
      pathname: `/v1/model-projects/${encodeURIComponent(project.id)}`,
      method: "PUT",
      body: {
        ...syncBody,
        expectedEtag: project.hosted?.etag ?? null,
      },
    });
    const hostedProject = HostedProjectSchema.parse(hosted.project);
    const syncedAt = new Date().toISOString();
    const saved = ModelProjectSchema.parse({
      ...project,
      hosted: {
        schemaVersion: "openpond.hostedModelProjectLink.v1",
        apiOrigin: new URL(access.apiBaseUrl).origin,
        teamId: access.teamId,
        projectId: hostedProject.id,
        portableProjectId: hostedProject.portableProjectId,
        revision: hostedProject.revision,
        etag: hostedProject.etag,
        syncedSourceRevision: project.revision,
        syncedAt,
        tasksets: project.hosted?.teamId === access.teamId
          ? project.hosted.tasksets
          : [],
      },
    });
    return input.store.saveModelProjectHosting(project, saved);
  }

  async function trainingDestination(localModelId: string, access: HostedAccess) {
    const project = await input.resolveTrainingProject?.(localModelId);
    if (project && project.teamId !== access.teamId) throw new Error("Select the workspace that owns this Model's project.");
    return project?.id;
  }

  async function publishTaskset(inputValue: {
    projectId: string;
    taskset: Taskset;
    release: TasksetRelease;
  }): Promise<ModelProject> {
    const release = TasksetReleaseSchema.parse(inputValue.release);
    const access = await input.resolveAccess();
    try {
      const project = await requireProject(input.store, inputValue.projectId);
      if (project.hosted && (project.hosted.apiOrigin !== new URL(access.apiBaseUrl).origin || project.hosted.teamId !== access.teamId)) throw new Error("Pull this Model from its linked API and workspace before pushing local changes.");
      const trainingProjectId = await trainingDestination(project.id, access);
      await publishModelHarnessSource({ project, storeDir: input.store.home, access, fetch: fetchImpl, resolveReleasedHarness: input.resolveReleasedHarness });
      return await pushModelTasksetPackage({ store: input.store, projectId: inputValue.projectId, trainingProjectId, access, fetch: fetchImpl,
        attachment: { taskset: inputValue.taskset, release } });
    } catch (caught) {
      await recordTasksetSync({ projectId: inputValue.projectId, taskset: inputValue.taskset, release,
        state: "sync_failed", hostedTasksetId: null, error: errorMessage(caught) });
      throw caught;
    }
  }

  async function requestJson<T>(request: {
    access: HostedAccess;
    pathname: string;
    method: "POST" | "PUT";
    body: unknown;
    trainingProjectId?: string;
  }): Promise<T> {
    const url = `${request.access.apiBaseUrl}${request.pathname}`;
    const headers = hostedApiAuthHeaders(request.access.token);
    const isModelProjectRequest = request.pathname.startsWith("/v1/model-projects/");
    headers.set(
      "accept",
      isModelProjectRequest ? OPENPOND_MODEL_PROJECT_MEDIA_TYPE : "application/json",
    );
    headers.set(
      "content-type",
      isModelProjectRequest ? OPENPOND_MODEL_PROJECT_MEDIA_TYPE : "application/json",
    );
    headers.set("x-openpond-team-id", request.access.teamId);
    if (request.trainingProjectId) headers.set("x-openpond-project-id", request.trainingProjectId);
    const response = await fetchImpl(url, {
      method: request.method,
      headers,
      body: JSON.stringify(request.body),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!response.ok) {
      const endpoint = new URL(url);
      throw new Error(
        `${
          typeof payload.message === "string"
            ? typeof payload.code === "string"
              ? `${payload.message} (${payload.code})`
              : payload.message
            : typeof payload.error === "string"
              ? payload.error
              : typeof payload.code === "string"
                ? payload.code
            : "Hosted Model Project request failed"
        } (${response.status} ${endpoint.origin}${endpoint.pathname}).`,
      );
    }
    return payload as T;
  }

  return { listProjects, openProject, pullProject, publishTaskset, syncProject, tasksetRuns: createModelTasksetRunHostingService(input), evaluationWorkspace: createHostedEvaluationWorkspace(input), learning: createModelLearningHostingService(input) };

  async function recordTasksetSync(value: {
    projectId: string;
    taskset: Taskset;
    release: TasksetRelease;
    state: "syncing" | "sync_failed";
    hostedTasksetId: string | null;
    error: string | null;
  }): Promise<void> {
    const project = await requireProject(input.store, value.projectId);
    const timestamp = new Date().toISOString();
    await input.store.saveModelProjectHosting(project, ModelProjectSchema.parse({
      ...project,
      tasksetSyncs: upsertTasksetSync(project.tasksetSyncs ?? [], {
        localTasksetId: value.taskset.id,
        releaseId: value.release.id,
        releaseRevision: value.release.revision,
        releaseHash: value.release.contentHash,
        state: value.state,
        hostedTasksetId: value.hostedTasksetId,
        lastAttemptAt: timestamp,
        syncedAt: null,
        lastError: value.error,
      }),
    }));
  }
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  map: (value: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < values.length; offset += concurrency) {
    results.push(...await Promise.all(
      values.slice(offset, offset + concurrency).map(map),
    ));
  }
  return results;
}

function hostedSubmission(job: HostedManagedJob) {
  return HostedSubmissionSchema.parse(job.publicSubmission ?? job.recoveryImport?.sourceSubmission);
}

function hostedTrainingJobEvents(
  detail: HostedManagedJobDetail,
): TrainingJobEvent[] {
  const events: TrainingJobEvent[] = [];
  let sequence = 0;
  const append = (
    id: string,
    type: TrainingJobEvent["type"],
    timestamp: string,
    payload: Record<string, unknown>,
  ) => {
    events.push(TrainingJobEventSchema.parse({
      schemaVersion: "openpond.trainingJobEvent.v1",
      id: `hosted:${id}`,
      jobId: detail.job.id,
      sequence: sequence++,
      type,
      timestamp,
      payload,
    }));
  };

  const method = hostedSubmission(detail.job).job.recipe.method;
  const representedMetrics = new Set([
    "learningRate",
    "loss",
    "policyLoss",
    "valueLoss",
    "gradientNorm",
    "rewardMean",
    "meanReward",
    "meanReturn",
    "approxKlPostUpdate",
    "sampledKl",
    "kl",
    "behaviorPolicyKlPreUpdate",
    "entropy",
    "clipFractionPostUpdate",
    "clipFraction",
    "policyClipFraction",
    "behaviorPolicyClipFractionPreUpdate",
    "valueClipFraction",
    "explainedVariance",
    "rolloutLearnerLag",
    "inputTokens",
    "outputTokens",
    "environmentExecutions",
    "trajectoryCount",
    "costUsd",
  ]);
  for (const step of [...detail.trainingSteps].sort(
    (left, right) => left.stepIndex - right.stepIndex,
  )) {
    const timestamp = step.committedAt ?? step.updatedAt;
    const metrics = step.metrics;
    if (method === "grpo" || method === "ppo") {
      const trajectoryCount = nonnegativeIntegerMetric(metrics, ["trajectoryCount"]);
      const policyMetric = PolicyOptimizationMetricSchema.parse({
        schemaVersion: "openpond.policyOptimizationMetric.v1",
        metricKind: "policy_optimization",
        method,
        step: step.outputPolicyVersion || step.stepIndex,
        timestamp,
        learningRate: nonnegativeMetric(metrics, ["learningRate"]),
        policyLoss: finiteMetric(metrics, ["policyLoss", "loss"]),
        valueLoss: finiteMetric(metrics, ["valueLoss"]),
        gradientNorm: nonnegativeMetric(metrics, ["gradientNorm"]),
        meanReward: finiteMetric(metrics, ["meanReward", "rewardMean"]),
        meanReturn: finiteMetric(metrics, ["meanReturn", "rewardMean"]),
        kl: finiteMetric(metrics, ["approxKlPostUpdate", "sampledKl", "kl"]),
        behaviorPolicyKlPreUpdate: nonnegativeMetric(
          metrics,
          ["behaviorPolicyKlPreUpdate"],
        ),
        entropy: finiteMetric(metrics, ["entropy"]),
        policyClipFraction: fractionMetric(
          metrics,
          ["policyClipFraction", "clipFractionPostUpdate", "clipFraction"],
        ),
        behaviorPolicyClipFractionPreUpdate: fractionMetric(
          metrics,
          ["behaviorPolicyClipFractionPreUpdate"],
        ),
        valueClipFraction: fractionMetric(metrics, ["valueClipFraction"]),
        explainedVariance: finiteMetric(metrics, ["explainedVariance"]),
        rolloutLearnerLag: nonnegativeIntegerMetric(metrics, ["rolloutLearnerLag"]),
        inputTokens: nonnegativeIntegerMetric(metrics, ["inputTokens"]) ?? 0,
        outputTokens: nonnegativeIntegerMetric(metrics, ["outputTokens"]) ?? 0,
        environmentExecutions:
          nonnegativeIntegerMetric(metrics, ["environmentExecutions"])
          ?? trajectoryCount
          ?? 0,
        trajectoryCount,
        costUsd: nonnegativeMetric(metrics, ["costUsd"]),
      });
      append(step.id, "metric", timestamp, {
        ...policyMetric,
        metricKind: "policy_optimization",
        hostedTrainingStepId: step.id,
        hostedTrainingStepState: step.state,
        inputPolicyVersion: step.inputPolicyVersion,
        outputPolicyVersion: step.outputPolicyVersion,
      });
    }
    for (const [name, value] of Object.entries(metrics)) {
      if (representedMetrics.has(name) || !isFiniteNumber(value)) continue;
      append(`${step.id}:metric:${name}`, "metric", timestamp, {
        metricKind: "managed_telemetry",
        metricId: `hosted.${toMetricId(name)}`,
        step: step.outputPolicyVersion || step.stepIndex,
        value,
        hostedTrainingStepId: step.id,
      });
    }
  }

  for (const evaluation of detail.evaluations) {
    const timestamp = evaluation.completedAt ?? evaluation.updatedAt;
    const score = numericValue(evaluation.score);
    if (score !== null) {
      append(`${evaluation.id}:score`, "metric", timestamp, {
        metricKind: "managed_telemetry",
        metricId: `evaluation.${toMetricId(evaluation.kind)}.score`,
        step: evaluation.policyVersion,
        value: score,
        evaluationId: evaluation.id,
        evaluationState: evaluation.state,
        threshold: numericValue(evaluation.threshold),
        passed: evaluation.passed,
      });
    }
    for (const [name, value] of Object.entries(evaluation.metrics)) {
      if (!isFiniteNumber(value)) continue;
      append(`${evaluation.id}:metric:${name}`, "metric", timestamp, {
        metricKind: "managed_telemetry",
        metricId: `evaluation.${toMetricId(evaluation.kind)}.${toMetricId(name)}`,
        step: evaluation.policyVersion,
        value,
        evaluationId: evaluation.id,
      });
    }
  }

  for (const artifact of detail.artifacts) {
    const timestamp = artifact.readyAt ?? artifact.updatedAt;
    for (const [name, value] of Object.entries(artifact.validationMetrics ?? {})) {
      if (!isFiniteNumber(value)) continue;
      append(`${artifact.id}:validation:${name}`, "metric", timestamp, {
        metricKind: "managed_telemetry",
        metricId: `validation.${toMetricId(name)}`,
        step: detail.job.currentPolicyVersion,
        value,
        artifactId: artifact.id,
        artifactType: artifact.artifactType,
      });
    }
  }

  for (const checkpoint of detail.checkpoints) {
    append(checkpoint.id, "checkpoint", checkpoint.updatedAt, {
      source: "hosted_model_project_import",
      checkpointId: checkpoint.id,
      policyVersion: checkpoint.policyVersion,
      state: checkpoint.state,
      createdAt: checkpoint.createdAt,
    });
  }
  return events;
}

function hostedTrainingJob(
  project: ModelProject,
  hosted: HostedManagedJob,
  access: HostedAccess,
  detail: HostedManagedJobDetail | null,
  existing: TrainingJob | null,
): TrainingJob {
  const submission = hostedSubmission(hosted);
  const taskset = submission.source.taskset;
  const method = submission.job.recipe.method;
  const status = hostedTrainingJobStatus(hosted.state);
  const spendCapUsd = Number(hosted.spendCapUsd);
  const accruedSpendUsd = hosted.accruedSpendUsd === null ? null : Number(hosted.accruedSpendUsd);
  return TrainingJobSchema.parse({
    schemaVersion: "openpond.trainingJob.v1",
    id: hosted.id,
    planId: `hosted:${project.id}:r${hosted.sourceProjectRevision}`,
    bundleHash: hosted.inputBundleSha256,
    approvalId: hosted.approvalHash,
    destinationId: "openpond_managed",
    status,
    nonProduction: false,
    workerPid: null,
    startedAt: hosted.createdAt,
    completedAt: hosted.completedAt,
    error:
      status === "failed"
        ? hosted.terminalReason?.trim() || "Hosted training run failed."
        : null,
    createdAt: hosted.createdAt,
    updatedAt: hosted.updatedAt,
    metadata: {
      ...existing?.metadata,
      source: "hosted_model_project_import",
      modelProjectId: project.id,
      hostedModelProjectId: hosted.modelProjectId,
      hostedTeamId: access.teamId,
      hostedJobId: hosted.id,
      hostedState: hosted.state,
      sourceProjectRevision: hosted.sourceProjectRevision,
      trainingMethod: method,
      baseModelId: submission.job.baseModel.modelId,
      tasksetId: taskset.id,
      tasksetRevision: taskset.revision,
      tasksetContentHash: taskset.contentHash,
      targetGroups: hosted.targetGroups,
      completedGroups: hosted.completedGroups,
      rolloutProgress: {
        groupsCompleted: hosted.completedGroups,
        groupsTarget: hosted.targetGroups,
        optimizerUpdatesApplied: hosted.optimizerUpdatesApplied,
        optimizerUpdatesSkipped: hosted.optimizerUpdatesSkipped,
      },
      currentPolicyVersion: hosted.currentPolicyVersion,
      spendCapUsd: Number.isFinite(spendCapUsd) ? spendCapUsd : null,
      accruedSpendUsd: accruedSpendUsd !== null && Number.isFinite(accruedSpendUsd)
        ? accruedSpendUsd
        : null,
      canonicalPublishState: hosted.canonicalPublishState,
      canonicalAdapterArtifactId: hosted.canonicalAdapterArtifactId,
      parentHostedArtifactId: submission.job.resumeFrom?.id ?? null,
      hostedContinuation: submission.job.recipe.method === "grpo"
        ? submission.job.recipe.continuation ?? null
        : null,
      ...(hosted.recoveryImport ? { hostedRecovery: {
        sourceJobId: hosted.recoveryImport.sourceJobId, checkpointId: hosted.recoveryImport.checkpointId,
        policyVersion: hosted.recoveryImport.checkpointPolicyVersion, completedGroups: hosted.recoveryImport.completedGroups,
        optimizerStateRestored: hosted.recoveryImport.optimizerStateRestored,
      }, hostedExecutionSubmissionHash: hosted.recoveryImport.executionSubmissionHash } : {}),
      importedAt: new Date().toISOString(),
      ...(detail ? {
        hostedMetricsImportedForUpdatedAt: hosted.updatedAt,
        hostedMetricsImportedAt: new Date().toISOString(),
        hostedTrainingStepCount: detail.trainingSteps.length,
        hostedEvaluationCount: detail.evaluations.length,
        hostedCheckpointCount: detail.checkpoints.length,
        hostedArtifactCount: detail.artifacts.length,
        hostedEvaluations: detail.evaluations.map((evaluation) => ({
          id: evaluation.id,
          kind: evaluation.kind,
          state: evaluation.state,
          policyVersion: evaluation.policyVersion,
          score: numericValue(evaluation.score),
          threshold: numericValue(evaluation.threshold),
          passed: evaluation.passed,
          metrics: evaluation.metrics,
          completedAt: evaluation.completedAt ?? null,
        })),
      } : {}),
    },
  });
}

function finiteMetric(
  metrics: Record<string, unknown>,
  names: string[],
): number | null {
  for (const name of names) {
    const value = metrics[name];
    if (isFiniteNumber(value)) return value;
  }
  return null;
}

function nonnegativeMetric(
  metrics: Record<string, unknown>,
  names: string[],
): number | null {
  const value = finiteMetric(metrics, names);
  return value !== null && value >= 0 ? value : null;
}

function nonnegativeIntegerMetric(
  metrics: Record<string, unknown>,
  names: string[],
): number | null {
  const value = finiteMetric(metrics, names);
  return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
}

function fractionMetric(
  metrics: Record<string, unknown>,
  names: string[],
): number | null {
  const value = finiteMetric(metrics, names);
  return value !== null && value >= 0 && value <= 1 ? value : null;
}

function numericValue(value: string | number | null): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function toMetricId(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function hostedTrainingJobStatus(state: string): TrainingJob["status"] {
  if (state === "completed" || state === "succeeded") return "succeeded";
  if (state === "cancelled") return "cancelled";
  if (state === "failed") return "failed";
  if (state === "cancelling") return "cancelling";
  if (state === "reconciling") return "reconciling";
  if (state === "queued" || state === "pending") return "queued";
  if (state === "starting" || state === "provisioning") return "starting";
  return "running";
}
