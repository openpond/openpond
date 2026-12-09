import type { ModelProject } from "@openpond/contracts";
import { loadGlobalConfig } from "@openpond/cloud";
import { z } from "zod";
import {
  createModelProjectsClient,
  OpenPondModelProjectApiError,
  type HostedModelProjectSummary,
} from "openpond-sdk/model-projects";

import { hostedApiAuthHeaders } from "../openpond/hosted-api-access.js";
import type { SqliteStore } from "../store/store.js";
import { catalogReadFetch, type DesktopCatalogCache } from "./desktop-catalog-cache.js";

type HostedAccess = {
  apiBaseUrl: string;
  token: string;
  teamId: string;
  actorId?: string;
};

type ProjectCatalogSummary = Omit<HostedModelProjectSummary, "trainingSetup"> & {
  trainingSetup: Pick<HostedModelProjectSummary["trainingSetup"], "baseModel" | "method" | "tasksetRef" | "evaluationTasksetRef"> & {
    recipe: Pick<NonNullable<HostedModelProjectSummary["trainingSetup"]["recipe"]>, "parameterization"> | null;
  };
};

export type HostedModelProjectLocalState =
  | "not_pulled"
  | "up_to_date"
  | "remote_ahead"
  | "local_ahead"
  | "diverged"
  | "local_conflict";

export type HostedModelProjectCatalogItem = {
  project: ProjectCatalogSummary;
  localProjectId: string | null;
  localRevision: number | null;
  localState: HostedModelProjectLocalState;
};

export async function listHostedModelProjectCatalog(
  input: {
    store: SqliteStore;
    resolveAccess: () => Promise<HostedAccess>;
    fetch: typeof fetch;
    cache?: DesktopCatalogCache;
  },
  options: { refresh?: boolean; latest?: boolean; maxAgeMs?: number; profileId?: string; modelIds?: unknown[] } = {},
) {
  const modelIds = [...new Set(z.array(z.string().trim().min(1).max(240)).max(20).parse(options.modelIds ?? []))].sort();
  const access = await (input.cache ? input.cache.resolveAccess() : input.resolveAccess());
  const load = async (signal?: AbortSignal) => {
    const headers = hostedApiAuthHeaders(access.token);
    headers.set("x-openpond-team-id", access.teamId);
    const client = createModelProjectsClient({ baseUrl: access.apiBaseUrl, fetch: catalogReadFetch(input.fetch, signal), headers });
    // Discovery can omit experiment configurations before a checkpoint is saved.
    // Exact model reads still enforce the hosted model's own visibility.
    const projects = modelIds.length ? (await Promise.all(modelIds.map(async id => {
      try {
        const { project } = await client.get(id);
        if (project.id !== id || project.teamId !== access.teamId) throw new Error("The model belongs to another workspace.");
        return project;
      } catch (error) {
        if (error instanceof OpenPondModelProjectApiError && [403, 404].includes(error.status)) return null;
        throw error;
      }
    }))).filter(project => project !== null) : await client.list();
    return projects.map((project): ProjectCatalogSummary => {
      const { baseModel, method, tasksetRef, evaluationTasksetRef, recipe } = project.trainingSetup;
      return { ...project, trainingSetup: { baseModel, method, tasksetRef, evaluationTasksetRef,
        recipe: recipe ? { parameterization: recipe.parameterization } : null } };
    });
  };
  const [result, local] = await Promise.all([
    input.cache && access.actorId
      ? input.cache.read({ kind: "models", access, query: modelIds.length ? { modelIds } : {},
        mode: options.refresh ? "fresh" : options.latest ? "latest" : "snapshot", ttlMs: options.maxAgeMs, load })
      : load().then(value => ({ value, updatedAt: new Date().toISOString(), cached: false, refreshing: false })),
    readLocalProjects(),
  ]);
  await input.cache?.assertAccess(access, !access.actorId);
  const localProjects = local && local.profileId === await activeRequestedProfile() ? local.projects : [];
  const localById = new Map(localProjects.map(project => [project.id, project] as const));
  return {
    teamId: access.teamId,
    projects: result.value.map((project): HostedModelProjectCatalogItem => {
      const local = localById.get(project.portableProjectId) ?? null;
      return {
        project,
        localProjectId: local?.id ?? null,
        localRevision: local?.revision ?? null,
        localState: hostedProjectLocalState(project, local, access.teamId, access.apiBaseUrl),
      };
    }),
    generatedAt: result.updatedAt,
    cached: result.cached,
    refreshing: result.refreshing,
    refreshFailed: "refreshFailed" in result && result.refreshFailed === true,
    snapshotId: "snapshotId" in result ? result.snapshotId : undefined,
  };

  async function activeRequestedProfile() {
    if (!options.profileId) return null;
    const activeProfile = (await loadGlobalConfig()).openpondProfile?.profile ?? "default";
    return options.profileId === activeProfile ? activeProfile : null;
  }

  async function readLocalProjects() {
    const profileId = await activeRequestedProfile();
    return profileId ? { profileId, projects: await input.store.listModelProjects(profileId) } : null;
  }
}

function hostedProjectLocalState(
  hosted: ProjectCatalogSummary,
  local: ModelProject | null,
  teamId: string,
  apiBaseUrl: string,
): HostedModelProjectLocalState {
  if (!local) return "not_pulled";
  if (
    local.hosted?.teamId !== teamId ||
    local.hosted.apiOrigin !== new URL(apiBaseUrl).origin ||
    local.hosted.projectId !== hosted.id ||
    local.hosted.portableProjectId !== hosted.portableProjectId
  ) {
    return "local_conflict";
  }
  const localChanged = local.revision !== local.hosted.syncedSourceRevision;
  const remoteChanged = local.hosted.etag !== hosted.etag;
  if (localChanged && remoteChanged) return "diverged";
  if (localChanged) return "local_ahead";
  if (remoteChanged || local.revision !== hosted.sourceRevision) {
    return "remote_ahead";
  }
  const selectedPackages = [hosted.trainingSetup.tasksetRef, hosted.trainingSetup.evaluationTasksetRef].filter(ref => ref != null);
  if (selectedPackages.some(ref => !local.hosted!.tasksets.some(link => link.releaseId === ref.id && link.releaseRevision === ref.revision && link.releaseHash === ref.contentHash))) return "not_pulled";
  return "up_to_date";
}
