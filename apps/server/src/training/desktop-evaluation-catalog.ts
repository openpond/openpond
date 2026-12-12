import { contentHash } from "@openpond/harness/common";
import type { OpenPondDatasetWorkspaceClient } from "openpond-sdk/dataset-workspaces";
import type { OpenPondExperimentsClient } from "openpond-sdk/experiments";
import type { OpenPondGraderInspectionClient } from "openpond-sdk/learning";
import type { OpenPondTasksetCatalogClient } from "openpond-sdk/taskset-catalog";
import type { OpenPondTrainingProjectClient, TrainingProject } from "openpond-sdk/training-projects";
import type { TrainingExecutionPage } from "openpond-sdk/training";
import { DesktopCatalogAccessError, type DesktopCatalogCache, type DesktopCatalogKind, type DesktopCatalogMode } from "./desktop-catalog-cache.js";

const catalogKinds: Partial<Record<string, DesktopCatalogKind>> = {
  datasets: "datasets", catalogDatasets: "releasedDatasets", graderCatalog: "graders",
  experiments: "experiments", trainingExecutions: "trainingExecutions",
};

type CatalogInput = {
  access: { apiBaseUrl: string; token: string; teamId: string; actorId?: string };
  request: { operation: string; projectId: string | null; catalog?: DesktopCatalogMode; value?: unknown };
  cache?: DesktopCatalogCache;
  projects: OpenPondTrainingProjectClient;
  load(project?: Readonly<TrainingProject> | null, signal?: AbortSignal): Promise<unknown>;
};

export async function readDesktopEvaluationCatalog(input: CatalogInput) {
  const { access, request, cache, projects } = input;
  const kind = catalogKinds[request.operation];
  if (!kind || !request.catalog) throw new Error("This operation cannot read a Desktop catalog snapshot.");
  const query = (request.value ?? {}) as Record<string, unknown>;
  const load = async (selected?: Readonly<TrainingProject> | null, signal?: AbortSignal) =>
    project(kind, await input.load(selected, signal));
  // Cursor pages and collection variants with a different project bypass persistence.
  if (!cache || !access.actorId || query.after || query.afterId || query.cursor || query.allProjects ||
      (query.projectId && query.projectId !== request.projectId)) {
    const value = await (cache ? cache.readUncached(access, async () => {
      const projectId = request.projectId;
      const selected = projectId ? await cache.readProject(access, projectId, () => projects.get(projectId)) : null;
      if (selected?.archived) throw new DesktopCatalogAccessError();
      const scope = { kind, projectId, revision: selected && contentHash(selected), query };
      return request.catalog === "fresh" ? load(selected) : cache.sharePage(access, scope, () => load(selected));
    }) : load());
    return { value, updatedAt: new Date().toISOString(), refreshing: false, cached: false };
  }
  const projectId = request.projectId;
  let selectedProject: Readonly<TrainingProject> | null = null;
  return cache.read({ kind, access, projectId, projectRevision: projectId ? async () => {
    selectedProject = await cache.readProject(access, projectId, () => projects.get(projectId));
    if (selectedProject.archived) throw new DesktopCatalogAccessError();
    return contentHash(selectedProject);
  } : undefined,
    query, mode: request.catalog, ttlMs: kind === "trainingExecutions" || kind === "experiments" ? 5_000 : undefined,
    load: signal => load(selectedProject, signal) });
}

function project(kind: DesktopCatalogKind, raw: unknown) {
  if (kind === "datasets") return raw as Awaited<ReturnType<OpenPondDatasetWorkspaceClient["list"]>>;
  if (kind === "releasedDatasets") return raw as Awaited<ReturnType<OpenPondTasksetCatalogClient["list"]>>;
  if (kind === "graders") {
    const page = raw as Awaited<ReturnType<OpenPondGraderInspectionClient["catalog"]>>;
    return { ...page, items: page.items.map(({ reward, ...counts }) => ({ ...counts, reward: {
      id: reward.id, name: reward.name, revision: reward.revision, contentHash: reward.contentHash,
      implementation: { kind: reward.implementation.kind },
    } })) };
  }
  if (kind === "trainingExecutions") {
    const page = raw as TrainingExecutionPage;
    return { ...page, items: page.items.map(item => {
      const { queue: _queue, usage: _usage, recovery: _recovery, terminalReason, ...job } = item.job;
      return { ...item, job: { ...job, terminalReason: terminalReason ? "Training ended with a recorded reason." : null } };
    }) };
  }
  const page = raw as Awaited<ReturnType<OpenPondExperimentsClient["list"]>>;
  return { nextCursor: page.nextCursor, items: page.items.map(run => {
    const { summary, request, configuration } = run;
    const policy = request.policy;
    const policySource = policy.kind === "hosted_harness" ? policy.source : policy.kind === "hosted_chat" ? policy.harness : undefined;
    const harness = policySource && { harnessRelease: policySource.harnessRelease, ...("profileId" in policySource ? {
      profileId: policySource.profileId, sourceRevision: policySource.sourceRevision,
      target: policySource.target?.kind === "workflow" ? { kind: "workflow", workflowId: policySource.target.workflowId } : undefined,
    } : {}) };
    return {
      summary: { ...summary, error: summary.error ? { code: summary.error.code, message: "Run ended with a recorded error." } : null },
      request: { name: request.name, taskset: request.taskset, project: request.project,
        policy: { kind: policy.kind, modelId: "modelId" in policy ? policy.modelId : undefined, harness,
          datasetSplit: policy.kind === "hosted_harness" ? policy.externalDatasetBinding?.split : undefined,
          runtime: "localRuntime" in policy ? policy.localRuntime?.providerId : undefined } },
      configuration: { maximumCostUsd: configuration.maximumCostUsd, sourceExperimentId: configuration.sourceExperimentId, graders: configuration.graders.map(grader => {
        const { mappings: _mappings, ...pin } = grader;
        return pin;
      }) },
    };
  }) };
}

const affected: Partial<Record<string, readonly DesktopCatalogKind[]>> = {
  createDraft: ["datasets"], saveDraft: ["datasets"], saveDraftFile: ["datasets"],
  publishDraft: ["datasets", "releasedDatasets", "graders"], uploadFolder: ["datasets"],
  saveDataset: ["datasets"], beginDatasetVersion: ["datasets"], publishDataset: ["datasets", "releasedDatasets", "graders"],
  attachDatasetGrader: ["datasets", "graders"], marketplacePublish: ["releasedDatasets"],
  marketplaceAdopt: ["releasedDatasets"], marketplaceChangeVisibility: ["releasedDatasets"],
  connectedPublishDataset: ["datasets", "releasedDatasets", "graders"],
  run: ["experiments", "graders"], score: ["experiments", "graders"], cancel: ["experiments"], cancelPass: ["experiments"],
  duplicate: ["experiments"], stopTrainingRequest: ["trainingExecutions"],
};

export function evaluationCatalogInvalidation(operation: string, value: unknown) {
  if (operation === "learningRelay" && value && typeof value === "object" && "endpoint" in value && value.endpoint === "commands")
    return ["graders", "datasets", "releasedDatasets", "experiments"] as const;
  return affected[operation];
}

const trainingMutations: Partial<Record<string, readonly DesktopCatalogKind[]>> = {
  launch: ["trainingExecutions"], start: ["trainingExecutions"], start_prepared: ["trainingExecutions"],
  start_model_improvement: ["trainingExecutions"], start_model_run: ["models", "trainingExecutions"],
  cancel_job: ["trainingExecutions"], cancel_model_run: ["trainingExecutions"],
  pull_hosted_model_project: ["models"], sync_model_project: ["models", "releasedDatasets"],
  publish_model_project_taskset: ["releasedDatasets", "models"], publish_taskset_draft: ["releasedDatasets"],
};

export function trainingCatalogInvalidation(action: string) { return trainingMutations[action]; }
