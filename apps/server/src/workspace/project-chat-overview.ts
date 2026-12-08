import { authoredDatasetReferenceId, projectWorkspaceReferenceHref, type ProjectMembershipList, type ProjectWorkspaceReference } from "@openpond/contracts";
import { DatasetWorkspaceRequestError, OpenPondDatasetWorkspaceClient } from "openpond-sdk/dataset-workspaces";
import { OpenPondTasksetCatalogClient } from "openpond-sdk/taskset-catalog";
import { decodeTasksetDraftWorkspaceFile } from "openpond-sdk/taskset-drafts";
import { createTrainingClient, type TrainingExecutionSummary } from "openpond-sdk/training";
import type { listAuthoredDatasets } from "./authored-dataset-sources.js";

export type ProjectChatResourceKind = ProjectWorkspaceReference["kind"] | "overview";
export type ProjectChatLookup = { search?: string; datasetTaskCount?: number; includeTrainingSupport?: boolean };
export type ProjectChatModel = {
  id: string;
  location: "local" | "hosted";
  createdAt: string;
  updatedAt: string;
  method?: string | null;
  baseModel?: string | null;
  parameterization?: string | null;
};

export function projectChatResourceLink(name: string, ref: ProjectWorkspaceReference) {
  return `[${name.replace(/[\\[\]\r\n]/g, " ")}](${projectWorkspaceReferenceHref(ref)})`;
}

const limit = 8;
type ProjectChatDeviceTraining = NonNullable<ProjectMembershipList["hostedActivity"]>["deviceTraining"];
type AttachedDatasets = Awaited<ReturnType<typeof listAuthoredDatasets>> | null;
export type HostedProjectChatInputs = {
  deviceTraining: Promise<ProjectChatDeviceTraining>;
  attached: Promise<AttachedDatasets>;
  query: ProjectChatLookup;
};

async function readExactDataset(datasets: OpenPondDatasetWorkspaceClient, catalog: OpenPondTasksetCatalogClient,
  attached: AttachedDatasets, datasetTaskCount: number | undefined, signal: AbortSignal) {
  if (datasetTaskCount === undefined) return null;
  const matches = (attached?.entries ?? []).filter(dataset => dataset.taskCount === datasetTaskCount);
  const ids = [...new Set(matches.map(dataset => dataset.draftId))];
  if (ids.length !== 1) return { attachedMatchCount: ids.length };
  let receipt;
  try {
    receipt = await datasets.get(ids[0]!, signal);
  } catch (error) {
    if (error instanceof DatasetWorkspaceRequestError && error.status === 404) {
      return { attachedMatchCount: 1, foundInWorkspace: false };
    }
    throw error;
  }
  const { draft, files } = receipt.workspace;
  const tasksFile = files.find(file => file.path === "tasks/tasks.jsonl");
  const taskCount = draft.datasetArtifact?.rowCount ?? (tasksFile
    ? new TextDecoder("utf-8", { fatal: true }).decode(decodeTasksetDraftWorkspaceFile(tasksFile)).split("\n").filter(line => line.trim()).length
    : draft.tasks.length);
  const release = receipt.publication?.release ?? draft.publishedTasksetRef;
  const published = release ? await catalog.resolve(release, { signal }).then(summary => ({
    ...release, taskCount: summary.taskCount, name: summary.name,
  })).catch(() => ({ ...release, metadataUnavailable: true })) : null;
  return { attachedMatchCount: 1, exactDatasetId: receipt.datasetId, foundInWorkspace: true,
    name: draft.name, revision: receipt.revision, taskCount, status: draft.status, published };
}

function trainingRunSummary(projectKey: string, { job, name, method, model, dataset }: TrainingExecutionSummary) {
  return {
    id: job.id, name, modelProjectId: job.modelProjectId, method, model, dataset,
    state: job.state, phase: job.phase, updatedAt: job.updatedAt,
    optimizerUpdates: job.rolloutProgress.optimizerUpdatesApplied, accruedSpendUsd: job.accruedSpendUsd,
    markdown: projectChatResourceLink(name, { projectKey, kind: "run", location: "hosted", id: job.id }),
  };
}

/** These are bounded collection reads for a Project already verified by the
 * caller. Keep partial failures separate from successful empty results. */
export async function readHostedProjectChatOverview(
  connection: { baseUrl: string; apiKey: string; teamId: string },
  projectId: string,
  signal: AbortSignal,
  { deviceTraining, attached, query }: HostedProjectChatInputs,
) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const transport: typeof fetch = (url, init) => fetch(url, {
    ...init, redirect: "error", signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
  });
  const options = { ...connection, fetch: transport };
  const datasets = new OpenPondDatasetWorkspaceClient(options);
  const catalog = new OpenPondTasksetCatalogClient(options);
  const training = createTrainingClient({ baseUrl: options.baseUrl, fetch: transport,
    headers: { Authorization: `Bearer ${options.apiKey}`, "X-OpenPond-Team-Id": options.teamId } });
  const projectKey = `training:${projectId}`;
  const deviceRuns = deviceTraining.then(async source => {
    if (!source?.jobs.length || source.projectId === projectId) return null;
    const verified = new Map(source.jobs.map(job => [job.id, job.modelProjectId]));
    const page = await training.listExecutions(options.teamId, { projectId: source.projectId, limit: 50 });
    const items = page.items.filter(({ job }) => verified.get(job.id) === job.modelProjectId);
    return { verifiedRunCount: verified.size, hasMore: Boolean(page.nextCursor) || items.length > limit,
      items: items.slice(0, limit).map(item => trainingRunSummary(projectKey, item)) };
  });
  const [drafts, releases, runs, linked, matchedDataset, support] = await Promise.allSettled([
    datasets.list({ projectId, sort: "updated", limit, signal: deadline }),
    catalog.list({ projectId, sort: "updated", limit }, { signal: deadline }),
    training.listExecutions(options.teamId, { projectId, limit }),
    deviceRuns,
    attached.then(result => readExactDataset(datasets, catalog, result, query.datasetTaskCount, deadline)),
    query.includeTrainingSupport ? training.capabilities().then(result => ({ checkedAt: result.checkedAt,
      supervisedLora: (result.supervisedTraining ?? []).map(({ baseModel, gpuCount, supportedRanks }) => ({ baseModel, gpuCount, supportedRanks })),
    })) : null,
  ]);
  signal.throwIfAborted();
  const linkedTrainingRuns = linked.status === "fulfilled" ? linked.value : { unavailable: true };
  return {
    datasetWorkspaces: drafts.status === "fulfilled" ? {
      hasMore: Boolean(drafts.value.nextCursor),
      items: drafts.value.datasets.map(({ id, name, revision, status, taskCount, updatedAt, publication }) => ({
        id, name, revision, status, taskCount, updatedAt, publishedRelease: publication?.release ?? null,
        markdown: projectChatResourceLink(name, { projectKey, kind: "dataset", location: "hosted", id, revision }),
      })),
    } : { unavailable: true },
    releases: releases.status === "fulfilled" ? {
      hasMore: Boolean(releases.value.nextCursor),
      items: releases.value.items.map(({ id, release, name, taskCount, createdAt }) => ({
        id, release, name, taskCount, createdAt,
        markdown: projectChatResourceLink(name, { projectKey, kind: "dataset", location: "hosted", id, revision: release.revision, contentHash: release.contentHash }),
      })),
    } : { unavailable: true },
    trainingRuns: runs.status === "fulfilled" ? {
      hasMore: Boolean(runs.value.nextCursor),
      items: runs.value.items.map(item => trainingRunSummary(projectKey, item)),
    } : { unavailable: true },
    ...(linkedTrainingRuns ? { linkedTrainingRuns } : {}),
    ...(query.datasetTaskCount === undefined ? {} : { matchedDataset: matchedDataset.status === "fulfilled" ? matchedDataset.value : { unavailable: true } }),
    ...(query.includeTrainingSupport ? { trainingSupport: support.status === "fulfilled" ? support.value : { unavailable: true } } : {}),
  };
}

export function projectChatOverview({ projectKey, catalog, attached, models, hosted, query }: {
  projectKey: string;
  catalog: ProjectMembershipList;
  attached: AttachedDatasets;
  models?: ProjectChatModel[] | null;
  hosted?: Awaited<ReturnType<typeof readHostedProjectChatOverview>>;
  query: ProjectChatLookup;
}) {
  const modelTimes = new Map(models?.map(model => [`${model.location}:${model.id}`, model]));
  const words = query.search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const modelRows = catalog.memberships.flatMap(({ resource }) => {
    if (resource.kind !== "model") return [];
    const name = resource.label || resource.id;
    const metadata = modelTimes.get(`${resource.location}:${resource.id}`);
    const match = words.length ? words.every(word => `${name} ${metadata?.baseModel ?? ""}`.toLowerCase().includes(word)) : false;
    return [{ id: resource.id, name, location: resource.location, updatedAt: metadata?.updatedAt,
      method: metadata?.method, baseModel: metadata?.baseModel, parameterization: metadata?.parameterization, match,
      markdown: projectChatResourceLink(name, { projectKey, kind: "model", id: resource.id, location: resource.location }) }];
  });
  const localDatasets = attached?.entries ?? [];
  const matchesDataset = (dataset: typeof localDatasets[number]) => query.datasetTaskCount !== undefined && dataset.taskCount === query.datasetTaskCount;
  return {
    project: projectKey,
    folderDatasets: {
      incomplete: attached?.incomplete ?? false,
      total: localDatasets.length,
      items: [...localDatasets].sort((a, b) => Number(matchesDataset(b)) - Number(matchesDataset(a)) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit).map(dataset => ({
        name: dataset.name || dataset.draftId, revision: dataset.revision, taskCount: dataset.taskCount, status: dataset.status,
        updatedAt: dataset.updatedAt,
        markdown: projectChatResourceLink(dataset.name || dataset.draftId, { projectKey, kind: "dataset", location: "folder",
          id: authoredDatasetReferenceId(dataset), revision: dataset.revision }),
      })),
    },
    models: { total: modelRows.length, items: modelRows.sort((a, b) => Number(b.match) - Number(a.match) ||
      (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.name.localeCompare(b.name)).slice(0, limit) },
    ...(hosted ? { hosted } : {}),
    retainedEvaluations: [...(catalog.retainedEvaluations ?? [])].sort((a, b) => b.retainedAt.localeCompare(a.retainedAt)).slice(0, limit)
      .map(run => ({ id: run.id, name: run.name, model: run.model, kind: run.kind, meanScore: run.meanScore, retainedAt: run.retainedAt,
        markdown: projectChatResourceLink(run.name, { projectKey, kind: "run", location: "retained", id: run.id }) })),
  };
}
