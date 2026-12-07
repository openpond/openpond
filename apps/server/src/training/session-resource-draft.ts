import { createHash } from "node:crypto";
import { z } from "zod";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { ChatContextTargetSchema, type ProjectMembershipOrigin, type ProjectMembershipResource } from "@openpond/contracts";
import {
  CreateSessionResourceDraftRequestSchema,
  SessionResourceDraftSchema,
  type CreateSessionRequest,
} from "@openpond/contracts/requests";
import { ModelProjectTrainingSetupSchema } from "openpond-sdk/model-projects";
import { parseAndVerifySavedModelVersionRead, type ExperimentDraft } from "openpond-sdk/training";
import { ownsHostedBenchmarkVersion, type BenchmarkModelVersion } from "@openpond/contracts/resource-setup";
import type { Session } from "@openpond/contracts/sessions";
import type { SqliteStore } from "../store/store.js";
import type { ReservedSessionCreation } from "../store/session-store.js";
import { chatExperimentContext, createChatExperimentScopes } from "./chat-experiment-scope.js";
import { requireHostedBenchmarkAccess, type HostedBenchmarkAccess } from "./hosted-benchmark-access.js";

const titles = {
  model: "New model",
  benchmark: "New benchmark",
  dataset: "New dataset",
  grader: "New grader",
} as const;

export async function renameResourceDraft(store: SqliteStore, sessionId: string, raw: unknown, access?: HostedBenchmarkAccess) {
  const { name } = z.object({ name: z.string().trim().min(1).max(191) }).strict().parse(raw);
  const session = await store.getSession(sessionId);
  const resource = SessionResourceDraftSchema.safeParse(session?.metadata?.resourceDraft).data;
  if (!session || (resource?.kind !== "model" && resource?.kind !== "benchmark") || session.id !== `resource-draft-${resource.id}`)
    throw new Error("Open the chat that created this Model or Benchmark before naming it.");
  if (resource.kind === "benchmark") {
    const initialScope = chatExperimentContext(session.metadata).scopes.find(item => item.draft?.id === resource.id);
    const managedVersion = initialScope?.managedBenchmarkVersions?.candidate ?? resource.benchmarkVersion;
    if (managedVersion?.location === "cloud") {
      if (!access) throw new Error("Open this Benchmark in its original workspace.");
      await requireHostedBenchmarkAccess(managedVersion, access);
    }
    const updated = await store.updateSession(session.id, current => {
      const state = chatExperimentContext(current.metadata);
      const scope = state.scopes.find(item => item.draft?.id === resource.id);
      if (!scope?.draft || scope.draft.operationType !== "evaluate" || scope.storedDraft)
        throw new Error("Open the original local Benchmark before naming it.");
      if (scope.id !== initialScope?.id || initialScope.managedBenchmarkVersions?.candidate?.versionHash !== scope.managedBenchmarkVersions?.candidate?.versionHash)
        throw new Error("The Benchmark changed. Reopen it before naming it.");
      if (scope.name === name) return current;
      const title = current.title === scope.name || current.title === titles.benchmark ? name : current.title;
      scope.name = name;
      scope.draft = { ...scope.draft, name };
      scope.draftRevision = (scope.draftRevision ?? 1) + 1;
      scope.updatedAt = new Date().toISOString();
      delete scope.draftSave;
      return { ...current, title, metadata: { ...current.metadata, chatExperimentContext: state } };
    });
    if (!updated) throw new Error("The original Benchmark chat is unavailable.");
    return updated;
  }
  const previousName = await store.renameModelProject(resource.id, resource.profileId, name);
  if (session.title === name) return session;
  const updated = await store.updateSession(session.id, current => current.title === previousName || current.title === titles.model
    ? { ...current, title: name } : current);
  if (!updated) throw new Error("The Model was named, but its originating chat is unavailable.");
  return updated;
}

export function createSessionResourceDraft(input: {
  storeDir: string;
  store: SqliteStore;
  createReservedSession: (payload: unknown, reservation: ReservedSessionCreation) => Promise<Session>;
  prepareProjectLink?: (origin: ProjectMembershipOrigin, draftId: string) =>
    Promise<(resource: ProjectMembershipResource) => Promise<void>>;
  readHistorySourceSession?: (id: string) => Promise<Session | null>;
  access?: HostedBenchmarkAccess;
  readHostedVersion?: (source: Extract<BenchmarkModelVersion, { location: "cloud" }>) => Promise<unknown>;
}) {
  const benchmarkScopes = createChatExperimentScopes(input.store);
  return async (raw: unknown) => {
    const request = CreateSessionResourceDraftRequestSchema.parse(raw);
    if (request.projectOrigin && request.projectOrigin.scope.profileId !== request.profileId)
      throw new Error("The draft belongs to a different profile.");
    const link = request.projectOrigin ? await input.prepareProjectLink?.(request.projectOrigin, request.operationId) : undefined;
    const operation = `resource-draft-${request.operationId}`;
    const payloadHash = createHash("sha256").update(JSON.stringify(request)).digest("hex");
    const sessionId = operation;
    const reservation = { sessionId, operationId: operation, payloadHash };
    const sourceSessionId = request.modelSetup?.sourceSessionId;
    if (sourceSessionId) {
      const source = await input.store.getSession(sourceSessionId) ?? await input.readHistorySourceSession?.(sourceSessionId);
      if (!source || source.id === sessionId || source.systemKind || source.subagentRunId)
        throw new Error("The source chat is unavailable for Model setup.");
    }
    const resource = SessionResourceDraftSchema.parse({
      kind: request.kind,
      id: request.operationId,
      profileId: request.profileId,
      benchmarkVersion: request.benchmarkVersion,
      sourceSessionId,
      projectOrigin: request.projectOrigin,
    });
    const current = resource.kind === "benchmark" ? await input.store.getSession(sessionId) : null;
    const initialized = current && chatExperimentContext(current.metadata).scopes.some(scope => scope.draft?.id === resource.id);
    let startingModel: ExperimentDraft["startingModel"];
    const source = resource.benchmarkVersion;
    if (source?.location === "cloud") {
      if (!input.access) throw new Error("Saved Model versions are unavailable.");
      const pin = SessionResourceDraftSchema.safeParse(current?.metadata?.resourceDraft).data?.benchmarkVersion;
      const saved = pin?.location === "cloud" ? pin : undefined;
      const access = await requireHostedBenchmarkAccess(saved ?? source, input.access);
      if (source.teamId !== access.teamId || source.owner && !ownsHostedBenchmarkVersion(source, {
        teamId: access.teamId, ...access.owner,
      })) throw new Error("The active account changed. Reopen the saved Model version.");
      resource.benchmarkVersion = !current ? { ...source, owner: access.owner } : saved;
      if (!initialized || !saved?.owner) {
        if (!input.readHostedVersion) throw new Error("Saved Model versions are unavailable.");
        const { model, version } = await parseAndVerifySavedModelVersionRead(
          await input.readHostedVersion(source), source.teamId, source.modelProjectId, source.versionHash,
        );
        const active = await requireHostedBenchmarkAccess({ ...source, owner: access.owner }, input.access);
        if (active.token !== access.token) throw new Error("The active account changed. Reopen the saved Model version.");
        if (version?.schemaVersion !== "openpond.trainingModelVersion.v1" || version.jobId !== source.jobId)
          throw new Error("Choose an exact saved training version for this Benchmark.");
        startingModel = { source: "trained", label: model.name, baseModel: version.request.baseModel,
          inferenceModelId: null, trainedVersion: version };
      }
    }
    if (!initialized && source?.location === "local") {
      const [lineage, project] = await Promise.all([
        input.store.getModelArtifactLineage(source.versionId), input.store.getModelProject(source.projectId),
      ]);
      if (!project || project.profileId !== request.profileId || !lineage || lineage.modelId !== project.id ||
        lineage.status !== "imported" || lineage.artifactId !== source.artifactId || lineage.bundleHash !== source.bundleHash)
        throw new Error("This exact local Model version is unavailable.");
    }
    const title = titles[resource.kind];
    const ownsFolder = resource.kind === "model" || resource.kind === "benchmark";
    const cwd = ownsFolder
      ? path.join(input.storeDir, "library", resource.kind === "model" ? "models" : "benchmarks", resource.id, "workspace")
      : null;
    const session: CreateSessionRequest = {
      experience: "work",
      provider: request.provider,
      ...(request.modelRef ? { modelRef: request.modelRef } : {}),
      title,
      cwd,
      metadata: {
        resourceDraft: resource,
        ...(resource.kind === "model" ? {
          chatContextSelection: ChatContextTargetSchema.parse({ kind: "model", id: resource.id, location: "local" }),
        } : {}),
      },
    };
    // Reserve the operation before creating a Model or folder. If the process
    // stops during preparation, the same operation finishes the same draft.
    const reserved = await input.createReservedSession(session, reservation);
    if (cwd) await mkdir(cwd, { recursive: true, mode: 0o700 });
    if (resource.kind === "model") {
      await input.store.saveModelProjectConfiguration({
        schemaVersion: "openpond.modelProjectSave.v1",
        operationId: operation,
        expectedRevision: 0,
        project: {
          id: resource.id,
          profileId: resource.profileId,
          name: title,
          objective: request.modelSetup?.objective ?? null,
          defaultBaseModel: null,
          defaultDestinationId: null,
          trainingSetup: ModelProjectTrainingSetupSchema.parse({}),
        },
      });
    }
    if (resource.kind === "model") await link?.({ kind: "model", location: "local", id: resource.id });
    if (resource.kind === "benchmark") {
      if (!initialized) await benchmarkScopes.createDraft(reserved.id, {
        schemaVersion: "openpond.experimentDraft.v1",
        id: resource.id,
        operationType: "evaluate",
        name: title,
        ...(startingModel ? { startingModel } : {}),
      });
      await link?.({ kind: "benchmark", location: "local", id: resource.id });
      return await input.store.getSession(reserved.id) ?? reserved;
    }
    return reserved;
  };
}
