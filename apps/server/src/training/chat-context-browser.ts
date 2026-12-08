import { readChatWeightSpace } from "./chat-weight-space.js";
import { chatCatalogFetch, catalogFailure } from "./chat-catalog-fetch.js";
import { readChatRetainedResult } from "./chat-retained-result.js";
import { readChatAlphaEditResult } from "./chat-alphaedit-result.js";
import { readChatNeuronTrainingResult } from "./chat-neuron-training-result.js";
import { chatResourceWorkspaces, chatTrainingAttachmentKey, ChatContextTargetSchema, ChatExperimentContextSchema, type ChatContextOption, type ChatContextSelection, type ChatContextTarget, type ChatExperimentScope, type ChatResourceSummary, type StoredExperimentDraftReference } from "@openpond/contracts";
import { createTrainingClient, canonicalJson, decisionSourcePreference, experimentOperationLabel, ExperimentDraftSaveSchema,
  verifySavedDecisionExperimentSource, type ExperimentDraft, type ExperimentDraftRecord } from "openpond-sdk/training";
import { createModelProjectsClient } from "openpond-sdk/model-projects";
import type { SqliteStore } from "../store/store.js";
import { hostedApiAuthHeaders } from "../openpond/hosted-api-access.js";
import { listHostedModelProjectCatalog } from "./hosted-model-project-catalog.js";
import { readChatHostedTrainingAttachment } from "./chat-hosted-training-attachment.js";
import { readChatTrainingAttachment } from "./chat-training-attachment.js";

import { createChatExperimentDraftStorage, storedDraftSelection } from "./chat-experiment-drafts.js";
import { chatSteeringExperiment } from "./chat-steering-experiment.js";
import { chatExperimentContext, chatResourceFocusKey as focusKey } from "./chat-experiment-scope.js";
import { readChatDecisionResult } from "./chat-decision-result.js";
import { SessionResourceDraftSchema } from "@openpond/contracts/requests";
import { createHash } from "node:crypto";
import { ownsHostedBenchmarkVersion } from "@openpond/contracts/resource-setup";
import { authorizeHostedBenchmarkVersion, readManagedBenchmarkVersions } from "./hosted-benchmark-access.js";
import { createHostedTrainingRunDetail } from "./hosted-training-run-detail.js";

type Access = { apiBaseUrl: string; token: string; teamId: string; actorId: string };
type ModelSetupOwner = NonNullable<ChatExperimentScope["modelSetupOwner"]>;
type CatalogResource = Pick<ChatResourceSummary,
  "kind" | "id" | "revision" | "location" | "name" | "state" | "datasetRevision" | "model">;
type CatalogSource = "all" | "local" | "device" | "models" | "drafts";

export function hasModelSetupAccess(owner: Omit<ModelSetupOwner, "modelId">, access: Access | null) {
  return Boolean(access && owner.teamId === access.teamId && owner.actorId === access.actorId &&
    owner.apiOrigin === new URL(access.apiBaseUrl).origin);
}

export function createChatContextBrowser(deps: {
  store: SqliteStore; access: () => Promise<Access>;
  hostedProjectDestination?: (session: Awaited<ReturnType<SqliteStore["getSession"]>>) => Promise<{ id: string; teamId: string } | null>;
  resources: () => Promise<CatalogResource[]>;
  hostedResults?: () => Promise<CatalogResource[]>;
  resource: (target: ChatContextTarget) => Promise<ChatResourceSummary>;
  selectResource: (sessionId: string, target: ChatContextTarget | null, version?: number) => Promise<void>;
  createExperiment: (sessionId: string, dataset: ChatContextTarget, expected?: { version: number; target: ChatContextTarget }) => Promise<void>;
  associateDraftTraining?: (sessionId: string, draftId: string, training: import("@openpond/contracts").ChatTrainingAttachment) => Promise<void>;
  createDraft?: (sessionId: string, draft: ExperimentDraft, expected: { version: number; target: ChatContextTarget | null; modelSetupOwner?: ModelSetupOwner }) => Promise<void>;
  saveLocalDraft?: (sessionId: string, scopeId: string, input: { draft: ExperimentDraft; expectedRevision: number; operationId: string }) => Promise<void>;
  linkStoredDraft?: (sessionId: string, record: ExperimentDraftRecord, reference: StoredExperimentDraftReference, expected?: { version: number; target: ChatContextTarget | null; modelSetupOwner?: ModelSetupOwner }, scopeId?: string) => Promise<void>;
  inspectResource?: (resource: ChatResourceSummary) => Promise<{ dataset?: ChatResourceSummary; graders?: ChatResourceSummary[] }>;

}) {
  const drafts = createChatExperimentDraftStorage(deps.access);
  const syncing = new Set<string>();
  async function projectDestination(session: Awaited<ReturnType<SqliteStore["getSession"]>>, teamId: string) {
    const project = await deps.hostedProjectDestination?.(session);
    if (project && project.teamId !== teamId) throw new Error("Reopen the workspace that owns this draft's project.");
    return project?.id ?? null;
  }
  async function readStartingVersion(access: Access, modelId: string, versionHash: string) {
    const reader = createHostedTrainingRunDetail({ ...access, access, currentIdentity: async () => {
      const current = await deps.access();
      return { ...current, apiOrigin: new URL(current.apiBaseUrl).origin };
    } });
    return (await reader.savedVersion(modelId, versionHash)).version;
  }
  async function catalog(refresh = true, sessionId?: string, draftCursor?: string, source: CatalogSource = "all") {
    const session = sessionId ? await deps.store.getSession(sessionId) : null;
    if (sessionId && (!session || session.systemKind)) throw new Error("Chat is unavailable.");
    const scopes = session ? chatExperimentContext(session.metadata).scopes : [];
    function storedOptions(items: ChatContextSelection[]): ChatContextOption[] {
      return items.map(({ target, label, detail }) => {
        const scope = scopes.find(item => item.storedDraft && canonicalJson(item.storedDraft) === canonicalJson({ id: target.id, teamId: target.teamId, apiOrigin: target.apiOrigin }));
        const selected: ChatContextTarget = scope ? { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" } : target;
        return { target: selected, label, detail };
      });
    }
    if (draftCursor) {
      const stored = await drafts.list(draftCursor);
      return { options: storedOptions(stored.options), warning: null, nextDraftCursor: stored.page.nextCursor };
    }
    const local = source === "all" || source === "local" || source === "device";
    const includeManagedLocal = source === "all" || source === "local" || source === "drafts";
    const [localResources, hostedResults, models, draftSessions] = await Promise.all([
      local ? deps.resources() : [],
      includeManagedLocal ? deps.hostedResults?.() ?? [] : [],
      local ? deps.store.listModelProjects() : [],
      local || includeManagedLocal ? deps.store.sessionShells() : [],
    ]);
    const resources = [...localResources, ...hostedResults];
    const options: ChatContextOption[] = resources.filter(item => item.kind !== "grader").map(item => ({
      target: { kind: item.kind as "dataset" | "experiment", id: item.id, revision: item.revision, location: item.location ?? "local" },
      label: item.name,
      detail: item.kind === "dataset" ? `Dataset, revision ${item.revision}` :
        [item.state, item.datasetRevision ? `Dataset revision ${item.datasetRevision}` : null, item.model, item.id.slice(-8)].filter(Boolean).join(", "),
    }));
    for (const model of models) options.push({
      target: { kind: "model", id: model.id, location: "local" }, label: model.name,
      detail: `Model, ${model.defaultBaseModel?.modelId ?? "Local"}`,
    });
    const cloudDraftScope = includeManagedLocal && (scopes.some(scope => scope.weightSpace) || draftSessions.some(owner =>
      SessionResourceDraftSchema.safeParse(owner.metadata?.resourceDraft).data?.benchmarkVersion?.location === "cloud" ||
      chatExperimentContext(owner.metadata).scopes.some(item => item.managedBenchmarkVersions)))
      ? await deps.access().then(access => ({ ...access, apiOrigin: new URL(access.apiBaseUrl).origin })).catch(() => null)
      : null;
    if (sessionId && (local || includeManagedLocal)) {
      const resource = SessionResourceDraftSchema.safeParse(session?.metadata?.resourceDraft).data;
      for (const scope of scopes.filter(scope => !scope.model && !scope.modelSetupOwner && !scope.storedDraft &&
        (scope.dataset || scope.draft) && (!scope.selectedRunId || resource?.kind === "benchmark" && resource.id === scope.draft?.id))) {
        const version = scope.managedBenchmarkVersions?.candidate ?? (scope.draft?.id === resource?.id ? resource?.benchmarkVersion : undefined);
        if (version?.location === "cloud" ? !ownsHostedBenchmarkVersion(version, cloudDraftScope) : !local) continue;
        options.unshift({
          target: { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" },
          label: scope.name, detail: scope.draft ? `Draft, ${experimentOperationLabel(scope.draft.operationType)}` : `Draft, ${scope.dataset!.name}, revision ${scope.dataset!.revision}`,
        });
      }
    }
    if (local || includeManagedLocal) {
      for (const owner of draftSessions) {
        if (owner.id === sessionId || owner.archived || owner.systemKind) continue;
        const resource = SessionResourceDraftSchema.safeParse(owner.metadata?.resourceDraft);
        if (!resource.success || resource.data.kind !== "benchmark") continue;
        const scope = chatExperimentContext(owner.metadata).scopes.find(item => item.draft?.id === resource.data.id);
        const version = scope?.managedBenchmarkVersions?.candidate ?? resource.data.benchmarkVersion;
        if (version?.location === "cloud" ? !ownsHostedBenchmarkVersion(version, cloudDraftScope) : !local) continue;
        if (scope) options.push({
          target: { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId: owner.id, location: "local" },
          label: scope.name, detail: `Benchmark draft, revision ${scope.draftRevision ?? 1}`,
        });
      }
    }
    if (cloudDraftScope) {
      const access = cloudDraftScope;
      for (const scope of scopes) if (scope.weightSpace && scope.weightSpace.teamId === access.teamId && scope.weightSpace.actorId === access.actorId && scope.weightSpace.apiOrigin === access.apiOrigin)
        options.unshift({target:{kind:"weight_space_session",id:scope.weightSpace.id,location:"cloud",teamId:access.teamId,apiOrigin:scope.weightSpace.apiOrigin},label:scope.name,detail:"Weight-space programming"});
    }
    let warning: string | null = null;
    if (source === "all" || source === "models") try {
      const access = await deps.access();
      const hosted = await listHostedModelProjectCatalog({ store: deps.store, resolveAccess: async () => access, fetch: chatCatalogFetch }, { refresh: false, maxAgeMs: refresh ? 30_000 : undefined });
      const active = await deps.access();
      if (active.actorId !== access.actorId || active.teamId !== access.teamId || active.apiBaseUrl !== access.apiBaseUrl) throw new Error("Account changed while reading models.");
      for (const { project } of hosted.projects) options.push({
        target: { kind: "model", id: project.id, location: "cloud", teamId: access.teamId, apiOrigin: new URL(access.apiBaseUrl).origin },
        label: project.name, detail: `Model, ${project.defaultBaseModel?.modelId ?? "Hosted"}`,
      });
      for (const scope of scopes) if (scope.model && scope.model.teamId === access.teamId && scope.model.actorId === access.actorId && scope.model.apiOrigin === new URL(access.apiBaseUrl).origin
        && !options.some(item => item.target.kind === "model" && item.target.id === scope.model!.id && item.target.location === "cloud"))
        options.push({ target: { kind: "model", id: scope.model.id, location: "cloud", teamId: scope.model.teamId, apiOrigin: scope.model.apiOrigin }, label: scope.name, detail: "Model, Training setup" });
    } catch (cause) { warning = catalogFailure("Hosted models", cause); }
    let nextDraftCursor: string | null = null;
    if (source === "all" || source === "drafts") try {
      const stored = await drafts.list(draftCursor);
      nextDraftCursor = stored.page.nextCursor;
      options.unshift(...storedOptions(stored.options));
    } catch (cause) { warning = [warning, catalogFailure("Saved benchmarks", cause)].filter(Boolean).join(" "); }
    return { options, warning, nextDraftCursor };
  }
  async function modelProject(target: ChatContextTarget) {
    if (target.kind !== "model") throw new Error("Select a model before inspecting its inputs.");
    const project = target.location === "local" ? await deps.store.getModelProject(target.id) : await (async () => {
      const access = await deps.access();
      if (target.teamId !== access.teamId || target.apiOrigin !== new URL(access.apiBaseUrl).origin) throw new Error("Model belongs to another account.");
      // A prepared Model can be omitted from the saved-model catalog until its
      // first checkpoint is saved. Resolve selected inputs directly; catalog
      // cache contents are neither existence nor current-configuration authority.
      const headers = hostedApiAuthHeaders(access.token); headers.set("x-openpond-team-id", access.teamId);
      const { project } = await createModelProjectsClient({ baseUrl: access.apiBaseUrl, headers, fetch: chatCatalogFetch }).get(target.id);
      const current = await deps.access();
      if (current.actorId !== access.actorId || current.teamId !== access.teamId || current.apiBaseUrl !== access.apiBaseUrl || ![project.id,project.portableProjectId].includes(target.id) || project.teamId !== access.teamId)
        throw new Error("Account changed while reading the selected Model.");
      return project;
    })();
    if (!project) throw new Error("Model is unavailable.");
    return project;
  }
  async function modelDetails(target: ChatContextTarget) {
    const project = await modelProject(target);
    const dataset = async (ref: { id: string; revision: number } | null | undefined) => {
      if (!ref) return null;
      const record = await deps.store.readLocalDatasetListing(ref.id, ref.revision);
      return { id: ref.id, revision: ref.revision, name: record?.workspace.draft.name || ref.id };
    };
    const [trainingDataset, evaluationDataset] = await Promise.all([dataset(project.trainingSetup.tasksetRef), dataset(project.trainingSetup.evaluationTasksetRef)]);
    return { id: project.id, portableProjectId: "portableProjectId" in project ? project.portableProjectId : project.id,
      name: project.name, baseModel: project.defaultBaseModel?.modelId ?? null,
      trainingDataset, evaluationDataset };
  }
  async function inputs(raw: unknown) {
    const target = ChatContextTargetSchema.parse(raw);
    const project = await modelProject(target);
    const sources = [];
    for (const [role, ref] of [["training", project.trainingSetup.tasksetRef], ["evaluation", project.trainingSetup.evaluationTasksetRef]] as const) {
      if (!ref) continue;
      if (target.location === "cloud") { sources.push({ role, name: ref.id, release: ref }); continue; }
      const local = await deps.store.readLocalDatasetListing(ref.id, ref.revision);
      if (local) sources.push({ role, name: local.workspace.draft.name || ref.id,
        dataset: await deps.resource({ kind: "dataset", id: ref.id, revision: ref.revision, location: "local" }) });
      else {
        const taskset = await deps.store.getTasksetRevision(ref.id, ref.revision, ref.contentHash);
        if (!taskset || taskset.id !== ref.id || taskset.revision !== ref.revision || taskset.contentHash !== ref.contentHash || !("profileId" in project) || taskset.profileId !== project.profileId)
          throw new Error("The exact local model dataset is unavailable. Open the model dataset to recover its saved revision.");
        sources.push({ role, name: taskset.name, taskset: { id: taskset.id, profileId: taskset.profileId, name: taskset.name,
          revision: taskset.revision, contentHash: taskset.contentHash, tasks: taskset.tasks, graders: taskset.graders } });
      }
    }
    return { sources };
  }
  async function resolve(raw: unknown): Promise<ChatContextSelection> {
    const target = ChatContextTargetSchema.parse(raw);
    if (["training_result", "managed_modification_result", "engram_result"].includes(target.kind)) return readChatRetainedResult(target, deps.access);
    if (target.kind === "alphaedit_result") return readChatAlphaEditResult(target, deps.access);
    if (target.kind === "neuron_training_result") return readChatNeuronTrainingResult(target, deps.access);
    if (target.kind === "weight_space_session") return readChatWeightSpace(target, deps.access);
    if (target.kind === "decision_result") return readChatDecisionResult(target, deps.access);
    if (target.storedDraft) {
      const reference = { id: target.id, teamId: target.teamId!, apiOrigin: target.apiOrigin! };
      return storedDraftSelection(await drafts.read(reference), reference);
    }
    if (target.draft) return { target, draft: target.draft, label: target.draft.name, detail: "Experiment draft" };
    if (target.scopeId) {
      if (target.kind !== "experiment" || target.id !== target.scopeId || !target.sessionId || target.location !== "local") throw new Error("Invalid experiment draft.");
      const session = await deps.store.getSession(target.sessionId);
      if (!session || session.systemKind || ["sandbox", "sandbox_template"].includes(session.workspaceKind ?? "")) throw new Error("Chat is unavailable.");
      const scope = chatExperimentContext(session.metadata).scopes.find(scope => scope.id === target.scopeId);
      if (!scope || !scope.dataset && !scope.draft && !scope.storedDraft) throw new Error("Experiment draft is unavailable.");
      if (scope.modelSetupOwner) {
        if (!hasModelSetupAccess(scope.modelSetupOwner, await deps.access().catch(() => null)))
          throw new Error("Choose the workspace that owns this Model training review.");
        if (scope.draft) return { target, draft: scope.draft, draftRevision: scope.draftRevision ?? 1, localDraft: true,
          label: scope.name, detail: "Model training review" };
      }
      if (scope.storedDraft) {
        const selection = storedDraftSelection(await drafts.read(scope.storedDraft), scope.storedDraft);
        return { ...selection, target };
      }
      const library = SessionResourceDraftSchema.safeParse(session.metadata?.resourceDraft);
      const localDraft = library.success && library.data.kind === "benchmark" && library.data.id === scope.draft?.id;
      const pinnedVersion = localDraft ? scope.managedBenchmarkVersions?.candidate ?? library.data.benchmarkVersion : undefined;
      const benchmarkVersion = pinnedVersion?.location === "cloud" ? await authorizeHostedBenchmarkVersion(pinnedVersion, deps.access) : pinnedVersion;
      const draftState = scope.draft ? { draft: scope.draft, draftRevision: scope.draftRevision ?? 1,
        ...(localDraft ? { localDraft: true as const, ...(benchmarkVersion ? { benchmarkVersion } : {}), ...(scope.managedBenchmarkVersions ? { managedBenchmarkVersions: scope.managedBenchmarkVersions } : {}) } : {}) } : {};
      if (!scope.dataset) return { target, ...draftState, label: scope.name, detail: "Benchmark draft" };
      const resource = await deps.resource({ kind: "dataset", id: scope.dataset.id, revision: scope.dataset.revision, location: scope.dataset.location ?? "local" });
      if (resource.kind !== "dataset" || resource.id !== scope.dataset.id || resource.revision !== scope.dataset.revision ||
        (resource.location ?? "local") !== (scope.dataset.location ?? "local") ||
        JSON.stringify(resource.owner ?? null) !== JSON.stringify(scope.dataset.owner ?? null) ||
        JSON.stringify(resource.profileRef ?? null) !== JSON.stringify(scope.dataset.profileRef ?? null)) throw new Error("The draft’s exact dataset pin is unavailable.");
      return { target, ...draftState, label: scope.name, detail: `Draft, ${resource.name}`, resource, ...await deps.inspectResource?.(resource) };
    }
    if (target.kind === "training") {
      const access = await deps.access();
      const training = target.location === "cloud"
        ? await readChatHostedTrainingAttachment(access, { jobId: target.id, teamId: target.teamId ?? "", apiOrigin: target.apiOrigin ?? "" })
        : await readChatTrainingAttachment(deps.store, { jobId: target.id }, access);
      const model = await modelDetails(training.location === "cloud"
        ? { kind: "model", id: training.job.modelProjectId, location: "cloud", teamId: training.owner.teamId, apiOrigin: training.apiOrigin }
        : { kind: "model", id: training.modelId, location: "local" });
      return { target, label: model.name, detail: training.location === "cloud" ? training.job.state : training.executionState, training, model };
    }
    if (target.kind === "model") {
      const model = await modelDetails(target);
      return { target, label: model.name, detail: `Model, ${model.baseModel ?? "Configured model"}`, model };
    }
    const resource = await deps.resource(target);
    if (resource.kind !== target.kind || resource.id !== target.id || (target.revision !== undefined && resource.revision !== target.revision)
      || (resource.location ?? "local") !== target.location) throw new Error("The selected resource revision is unavailable.");
    return { target: { ...target, revision: resource.revision }, label: resource.name, detail: resource.state, resource, ...await deps.inspectResource?.(resource) };
  }

  async function runs(raw: unknown, cursor?: string) {
    const selected = await resolve(raw);
    if (!selected.model) throw new Error("Select a model to browse training runs.");
    const access = selected.target.location === "cloud" ? await deps.access() : await deps.access().catch(() => null);
    if (!access) return { nextCursor: null, runs: [] };
    const localModel = selected.target.location === "local" ? await deps.store.getModelProject(selected.target.id) : null;
    const link = localModel?.hosted;
    const hostedId = selected.target.location === "cloud" ? selected.target.id
      : link?.teamId === access.teamId && link.apiOrigin === new URL(access.apiBaseUrl).origin ? link.projectId : null;
    if (hostedId) {
      const headers = hostedApiAuthHeaders(access.token); headers.set("x-openpond-team-id", access.teamId);
      const client = createTrainingClient({ baseUrl: access.apiBaseUrl, headers, fetch: chatCatalogFetch });
      const page = await client.listJobs({ modelProjectId: hostedId, limit: 100, ...(cursor ? { cursor } : {}) });
      const active = await deps.access();
      if (active.actorId !== access.actorId || active.teamId !== access.teamId || active.apiBaseUrl !== access.apiBaseUrl) throw new Error("Account changed while reading training history.");
      if (page.jobs.some(job => job.teamId !== access.teamId || job.modelProjectId !== hostedId)) throw new Error("Training history returned another model or workspace.");
      return { nextCursor: page.nextCursor, runs: page.jobs.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(job => ({ target: { kind: "training" as const, id: job.id, location: "cloud" as const, teamId: access.teamId, apiOrigin: new URL(access.apiBaseUrl).origin },
        label: `${job.createdAt.slice(0, 16).replace("T", " ")} UTC, ${job.state === "succeeded" ? "Completed" : job.state}`, detail: `${job.accruedSpendUsd === null ? "Cost unavailable" : `$${job.accruedSpendUsd.toFixed(4)}`}, ${job.id}` })) };
    }
    const options: ChatContextOption[] = [];
    for (const job of (await deps.store.listTrainingJobs()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
      const runId = job.metadata.modelRunId;
      const run = typeof runId === "string" ? await deps.store.getModelRun(runId) : null;
      if (run?.modelId !== selected.target.id) continue;
      try {
        const training = await readChatTrainingAttachment(deps.store, { jobId: job.id }, access);
        if (training.location !== "local" || training.modelId !== selected.target.id) continue;
        options.push({ target: { kind: "training", id: job.id, location: "local" }, label: `${job.createdAt.slice(0, 16)}, ${job.status}`, detail: job.id });
      } catch { /* Only canonical executions owned by this account are selectable. */ }
    }
    return { runs: options, nextCursor: null };
  }
  async function select(raw: unknown, sessionId?: string, newExperiment = false, sourceDraftId?: string, modelTrainingReview = false,
    modelReviewOwner?: Omit<ModelSetupOwner, "modelId">) {
    let selection = raw === null ? null : await resolve(raw);
    if (modelTrainingReview && (!sessionId || !selection?.target.draft || newExperiment || sourceDraftId))
      throw new Error("Open Model training review from its originating chat.");
    if (modelReviewOwner && !modelTrainingReview)
      throw new Error("Open the hosted review from its originating Model chat.");
    if (sourceDraftId) {
      if (!sessionId || !selection?.training || !deps.associateDraftTraining || newExperiment)
        throw new Error("A returned training Job requires its originating chat draft.");
      const session = await deps.store.getSession(sessionId);
      const scope = chatExperimentContext(session?.metadata).scopes.find(item => item.draft?.id === sourceDraftId || item.storedDraft?.id === sourceDraftId);
      if (!scope) throw new Error("The originating experiment draft is not in this conversation.");
      if (scope.storedDraft) await drafts.read(scope.storedDraft);
      const active = await deps.access(), training = selection.training;
      if (scope.modelSetupOwner && !hasModelSetupAccess(scope.modelSetupOwner, active))
        throw new Error("The training review belongs to another workspace.");
      if (training.owner.actorId !== active.actorId || training.owner.teamId !== active.teamId ||
        training.location === "cloud" && training.apiOrigin !== new URL(active.apiBaseUrl).origin)
        throw new Error("The active account changed before the training Job was associated.");
      await deps.associateDraftTraining(sessionId, sourceDraftId, selection.training);
      return current(sessionId);
    }
    if (newExperiment && selection?.target.kind === "model") {
      const draft = await chatSteeringExperiment(selection.target, deps.access);
      selection = { target: {kind:"experiment",id:draft.id,location:"local",draft}, draft, label:draft.name, detail:"Saved Model experiment draft" };
    }
    if (newExperiment && !selection?.draft && selection?.resource?.kind !== "dataset") throw new Error("Choose an experiment draft or dataset.");
    if (sessionId) {
      const session = await deps.store.getSession(sessionId);
      if (!session || session.systemKind || ["sandbox", "sandbox_template"].includes(session.workspaceKind ?? "")) throw new Error("This chat cannot select local resources.");
      if (selection?.storedDraft && selection.target.storedDraft) {
        if (!deps.linkStoredDraft) throw new Error("Stored experiment authoring is unavailable.");
        const state = chatExperimentContext(session.metadata);
        const reference = { id: selection.storedDraft.id, teamId: selection.target.teamId!, apiOrigin: selection.target.apiOrigin! };
        await deps.linkStoredDraft(sessionId, selection.storedDraft, reference, { version: state.selectionVersion,
          target: ChatContextTargetSchema.nullable().optional().parse(session.metadata?.chatContextSelection) ?? null });
        if (!newExperiment) {
          const linked = chatExperimentContext((await deps.store.getSession(sessionId))?.metadata);
          const scope = linked.scopes.find(item => item.storedDraft && canonicalJson(item.storedDraft) === canonicalJson(reference));
          if (scope && linked.activeScopeId !== scope.id) await deps.selectResource(sessionId, { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" });
        }
        return current(sessionId);
      }
      if (selection?.target.draft) {
        const draft = selection.target.draft;
        const state = chatExperimentContext(session.metadata);
        const expected = { version: state.selectionVersion,
          target: ChatContextTargetSchema.nullable().optional().parse(session.metadata?.chatContextSelection) ?? null };
        let modelSetupOwner: ModelSetupOwner | undefined;
        if (modelTrainingReview) {
          const owner = SessionResourceDraftSchema.safeParse(session.metadata?.resourceDraft);
          if (!owner.success || owner.data.kind !== "model" || !await deps.store.getModelProject(owner.data.id))
            throw new Error("Open this review from an installation-owned Model chat.");
          const access = await deps.access();
          if (modelReviewOwner && !hasModelSetupAccess(modelReviewOwner, access))
            throw new Error("Choose the account and workspace that owns this Model review.");
          const starting = draft.startingModel;
          if (draft.operationType === "decision_model") {
            if (!deps.linkStoredDraft || !modelReviewOwner || draft.decisionForm?.mode !== "train")
              throw new Error("Choose the supported Decision base and workspace before saving review.");
            if (starting?.source === "decision") {
              const saved = await readStartingVersion(access, starting.decision.modelProjectId, starting.decision.versionHash);
              const verified = await verifySavedDecisionExperimentSource(starting.decision, saved, {
                teamId: access.teamId, ownerUserId: access.actorId,
              });
              if (canonicalJson(starting.baseModel) !== canonicalJson(verified.baseModel))
                throw new Error("Keep the saved Decision adapter and its exact original base.");
            } else if (starting || draft.decisionForm.parentArtifact ||
              canonicalJson(draft.decisionForm.baseModel) !== canonicalJson(decisionSourcePreference())) {
              throw new Error("Choose the supported Decision base and workspace before saving review.");
            }
            const projectId = await projectDestination(session, modelReviewOwner.teamId);
            const operationId = `model-decision-${createHash("sha256").update(canonicalJson([
              sessionId, modelReviewOwner, draft, ...(projectId ? [projectId] : []),
            ])).digest("hex")}`;
            const { receipt, reference } = await drafts.save({ schemaVersion: "openpond.experimentDraftSave.v1",
              teamId: modelReviewOwner.teamId, projectId, operationId, expectedRevision: 0, draft }, modelReviewOwner);
            await deps.linkStoredDraft(sessionId, receipt.record, reference, {
              ...expected, modelSetupOwner: { ...modelReviewOwner, modelId: owner.data.id },
            });
            const linked = chatExperimentContext((await deps.store.getSession(sessionId))?.metadata);
            const scope = linked.scopes.find(item => item.storedDraft?.id === draft.id &&
              canonicalJson(item.storedDraft) === canonicalJson(reference));
            if (!scope || linked.activeScopeId !== scope.id)
              throw new Error("The Decision draft was saved. Select it in Context to reopen the review.");
            return current(sessionId);
          }
          if (!draft.trainingForm || !["sft", "grpo"].includes(draft.operationType))
            throw new Error("Choose a supported managed training method.");
          const { baseModel, recipe, parent } = draft.trainingForm;
          if (baseModel?.source !== "managed" || !baseModel.revision || !baseModel.tokenizerRevision ||
            !baseModel.chatTemplateHash || recipe.method !== draft.operationType || recipe.parameterization !== "lora")
            throw new Error("Choose an exact managed base Model and its matching LoRA recipe.");
          if (starting?.source === "trained" || parent) {
            if (draft.operationType !== "grpo" || starting?.source !== "trained" || !parent || !modelReviewOwner)
              throw new Error("Continuation requires an exact saved GRPO checkpoint in its original workspace.");
            const pin = starting.trainedVersion;
            const saved = await readStartingVersion(access, pin.modelProjectId, pin.contentHash);
            if (saved?.schemaVersion !== "openpond.trainingModelVersion.v1" || saved.request.recipe.method !== "grpo" ||
              canonicalJson(saved) !== canonicalJson(pin))
              throw new Error("Choose the exact saved GRPO checkpoint before opening continuation review.");
          } else if (starting && starting.source !== "managed") {
            throw new Error("Choose an exact managed base Model to open this review.");
          }
          modelSetupOwner = { modelId: owner.data.id, actorId: access.actorId, teamId: access.teamId,
            apiOrigin: new URL(access.apiBaseUrl).origin };
        }
        if (!deps.createDraft) throw new Error("Experiment draft authoring is unavailable.");
        await deps.createDraft(sessionId, draft, { ...expected, modelSetupOwner });
        return current(sessionId);
      }
      if (newExperiment && selection) await deps.createExperiment(sessionId, selection.target);
      else if (selection?.target.scopeId) {
        const isExternal = selection.target.sessionId !== sessionId;
        if (isExternal && !selection.localDraft) throw new Error("This draft belongs to another chat.");
        await deps.selectResource(sessionId, isExternal ? null : selection.target);
      } else if (selection?.resource || !selection) await deps.selectResource(sessionId, selection?.target ?? null);
      const focused = await deps.store.getSession(sessionId);
      const state = chatExperimentContext(focused?.metadata);
      if (newExperiment && state.activeScopeId) selection = await resolve({ kind: "experiment", id: state.activeScopeId, scopeId: state.activeScopeId, sessionId, location: "local" });
      const version = state.selectionVersion;
      await deps.store.updateSession(sessionId, current => ({ ...current, metadata: { ...current.metadata,
        chatContextSelection: selection?.target ?? null, chatContextSelectionVersion: version, chatContextFocusKey: focusKey(state), chatContextSelectedAt: new Date().toISOString() } }));
    }
    return selection;
  }
  async function current(sessionId: string) {
    const session = await deps.store.getSession(sessionId);
    if (!session || session.systemKind || ["sandbox", "sandbox_template"].includes(session.workspaceKind ?? "")) throw new Error("Chat is unavailable.");
    const state = chatExperimentContext(session.metadata);
    const scope = chatResourceWorkspaces(state).find(item => item.id === state.activeScopeId);
    if (scope?.modelSetupOwner && !hasModelSetupAccess(scope.modelSetupOwner, await deps.access().catch(() => null)))
      return resolve({ kind: "model", id: scope.modelSetupOwner.modelId, location: "local" });
    const saved = ChatContextTargetSchema.nullable().optional().parse(session.metadata?.chatContextSelection);
    const version = session.metadata?.chatContextSelectionVersion;
    const run = scope?.runs.find(item => item.id === scope.selectedRunId);
    const training = scope?.training?.find(item => chatTrainingAttachmentKey(item) === scope.selectedTrainingKey);
    const resource = run ?? scope?.dataset;
    const focused: ChatContextTarget | null = scope?.weightSpace ? {kind:"weight_space_session",id:scope.weightSpace.id,location:"cloud",teamId:scope.weightSpace.teamId,apiOrigin:scope.weightSpace.apiOrigin} : training ? {
      kind: "training", id: training.jobId, location: training.location,
      ...(training.location === "cloud" ? { teamId: training.owner.teamId, apiOrigin: training.apiOrigin } : {}),
    } : !run && scope?.model ? { kind: "model", id: scope.model.id, location: "cloud", teamId: scope.model.teamId, apiOrigin: scope.model.apiOrigin }
      : !run && scope?.ordinal && (scope.dataset || scope.draft || scope.storedDraft) ? { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" }
      : resource ? { kind: resource.kind as "dataset" | "experiment", id: resource.id, revision: resource.revision, location: resource.location ?? "local" } : null;
    const sameFocus = session.metadata?.chatContextFocusKey === undefined || session.metadata.chatContextFocusKey === focusKey(state);
    if (saved?.scopeId && saved.sessionId !== sessionId) {
      if (!sameFocus || version !== undefined && version !== state.selectionVersion) return focused ? resolve(focused) : null;
      const external = await resolve(saved);
      if (!external.localDraft) throw new Error("This Benchmark belongs to another chat.");
      return external;
    }
    // A draft staged before the first message is materialized in the newly
    // created chat, only while its exact staged target still owns selection.
    if (saved?.storedDraft) {
      if (scope || version !== undefined) return focused ? resolve(focused) : null;
      if (!deps.linkStoredDraft) throw new Error("Stored experiment authoring is unavailable.");
      const selected = await resolve(saved);
      const reference = { id: saved.id, teamId: saved.teamId!, apiOrigin: saved.apiOrigin! };
      await deps.linkStoredDraft(sessionId, selected.storedDraft!, reference, { version: state.selectionVersion, target: saved });
      return current(sessionId);
    }
    if (saved?.draft) {
      if (scope || version !== undefined) return focused ? resolve(focused) : null;
      if (!deps.createDraft) throw new Error("Experiment draft authoring is unavailable.");
      await deps.createDraft(sessionId, saved.draft, { version: state.selectionVersion, target: saved });
      const fresh = await deps.store.getSession(sessionId);
      if (canonicalJson(fresh?.metadata?.chatContextSelection ?? null) === canonicalJson(saved))
        throw new Error("The experiment draft could not be attached to this chat.");
      return current(sessionId);
    }
    if (version === state.selectionVersion && sameFocus) return saved ? resolve(saved) : null;
    if (version === undefined && saved && ["model", "training", "weight_space_session", "training_result", "managed_modification_result", "engram_result", "decision_result", "alphaedit_result", "neuron_training_result"].includes(saved.kind)) {
      await deps.store.updateSession(sessionId, current => {
        const target = ChatContextTargetSchema.safeParse(current.metadata?.chatContextSelection);
        if (current.metadata?.chatContextSelectionVersion !== undefined || !target.success ||
          JSON.stringify(target.data) !== JSON.stringify(saved) ||
          chatExperimentContext(current.metadata).selectionVersion !== state.selectionVersion) return current;
        return { ...current, metadata: { ...current.metadata, chatContextSelectionVersion: state.selectionVersion, chatContextFocusKey: focusKey(state) } };
      });
      return resolve(saved);
    }
    if (focused) return resolve(focused);
    if (saved?.kind === "dataset" && !scope) {
      await deps.createExperiment(sessionId, saved, { version: state.selectionVersion, target: saved });
      const created = chatExperimentContext((await deps.store.getSession(sessionId))?.metadata);
      if (!created.activeScopeId) throw new Error("The experiment draft was not created.");
      return resolve({ kind: "experiment", id: created.activeScopeId, scopeId: created.activeScopeId, sessionId, location: "local" });
    }
    if (saved?.kind === "experiment" && !scope) await deps.selectResource(sessionId, saved, state.selectionVersion);
    return saved ? resolve(saved) : null;
  }
  async function updateDraft(sessionId: string | undefined, rawTarget: unknown, rawInput: unknown) {
    const target = ChatContextTargetSchema.parse(rawTarget), input = ExperimentDraftSaveSchema.parse(rawInput);
    if (target.scopeId && target.sessionId !== sessionId) throw new Error("This experiment scope belongs to another chat.");
    const selected = await resolve(target);
    if (!selected.draft || selected.draft.id !== input.draft.id)
      throw new Error("Reopen the intended experiment before saving settings.");
    if (selected.localDraft && sessionId && target.scopeId && deps.saveLocalDraft) {
      await deps.saveLocalDraft(sessionId, target.scopeId, input);
      const saved = await resolve(target);
      return { saved, currentSaved: saved, selection: await current(sessionId) };
    }
    if (!selected.storedDraft && input.expectedRevision !== 0)
      throw new Error("An unsaved experiment requires revision zero.");
    const projectId = sessionId && input.expectedRevision === 0
      ? await projectDestination(await deps.store.getSession(sessionId), input.teamId) : null;
    if (projectId && input.projectId && projectId !== input.projectId)
      throw new Error("The draft was created for a different project.");
    const { receipt, reference } = await drafts.save(projectId ? { ...input, projectId } : input);
    if (sessionId && target.scopeId) {
      if (!deps.linkStoredDraft) throw new Error("Stored experiment attachment is unavailable.");
      await deps.linkStoredDraft(sessionId, receipt.record, reference, undefined, target.scopeId);
    }
    const saved = storedDraftSelection(receipt.record, reference);
    if (target.scopeId) saved.target = target;
    // Preserve the exact receipt separately from current focus/state. An old
    // operation retry cannot report a newer draft as the input it saved.
    const currentSaved = await resolve(saved.target);
    return { saved, currentSaved, selection: sessionId ? await current(sessionId) : currentSaved };
  }
  async function syncLocalDraft(sessionId: string, scopeId: string, expectedRevision: number) {
    const key = `${sessionId}:${scopeId}`;
    if (syncing.has(key)) throw new Error("This Benchmark is already syncing.");
    syncing.add(key);
    try {
      return await syncBenchmark(sessionId, scopeId, expectedRevision);
    } finally {
      syncing.delete(key);
    }
  }
  async function syncBenchmark(sessionId: string, scopeId: string, expectedRevision: number) {
    const target = { kind: "experiment", location: "local", id: scopeId, scopeId, sessionId } as const;
    const selection = await resolve(target);
    const session = await deps.store.getSession(sessionId);
    const scope = chatExperimentContext(session?.metadata).scopes.find(item => item.id === scopeId);
    if (!selection.localDraft || scope?.draft?.operationType !== "evaluate" || scope.draftRevision !== expectedRevision)
      throw new Error("The local Benchmark changed. Reopen it before syncing.");
    const { benchmarkBaseline: _portableBaseline, ...draft } = scope.draft;
    const access = await deps.access();
    const apiOrigin = new URL(access.apiBaseUrl).origin;
    const linked = scope.syncedDraft;
    if (linked && (linked.actorId !== access.actorId || linked.teamId !== access.teamId || linked.apiOrigin !== apiOrigin))
      throw new Error("Select the workspace linked to this Benchmark before syncing.");
    const projectId = await projectDestination(session, access.teamId);
    const baseline = scope.managedBenchmarkVersions?.baseline;
    if (linked?.sourceRevision === expectedRevision && linked.baselineVersionHash === baseline?.versionHash) return linked;
    if (baseline && scope.managedBenchmarkVersions) {
      const verified = await readManagedBenchmarkVersions(scope.managedBenchmarkVersions, deps.access);
      if (draft.startingModel?.source !== "trained" || draft.evaluationForm?.executionLocation !== "hosted" ||
        canonicalJson(draft.startingModel.trainedVersion) !== canonicalJson(verified.candidate.version) ||
        verified.baseline?.pin.versionHash !== baseline.versionHash)
        throw new Error("Reopen the exact candidate and baseline before syncing this Benchmark.");
    }
    const benchmarkBaseline = baseline ? { modelProjectId: baseline.modelProjectId, jobId: baseline.jobId, versionHash: baseline.versionHash } : undefined;
    const operationId = `sync-benchmark-${createHash("sha256").update(canonicalJson([
      apiOrigin, access.teamId, access.actorId, draft.id, expectedRevision, linked?.hostedRevision ?? 0,
      ...(benchmarkBaseline ? [benchmarkBaseline] : []),
      ...(projectId ? [projectId] : []),
    ])).digest("hex")}`;
    const { receipt, reference } = await drafts.save({
      schemaVersion: "openpond.experimentDraftSave.v1",
      teamId: access.teamId,
      projectId,
      operationId,
      expectedRevision: linked?.hostedRevision ?? 0,
      draft: benchmarkBaseline ? { ...draft, benchmarkBaseline } : draft,
    }, { actorId: access.actorId, teamId: access.teamId, apiOrigin });
    if (reference.apiOrigin !== apiOrigin || receipt.record.ownerUserId !== access.actorId)
      throw new Error("The active workspace changed while syncing the Benchmark.");
    const synced = { ...reference, actorId: access.actorId, sourceRevision: expectedRevision, hostedRevision: receipt.record.revision,
      ...(benchmarkBaseline ? { baselineVersionHash: benchmarkBaseline.versionHash } : {}) };
    await deps.store.updateSession(sessionId, session => {
      const metadata = { ...session.metadata };
      const state = chatExperimentContext(metadata);
      const current = state.scopes.find(item => item.id === scopeId && item.draft?.id === draft.id);
      if (!current) throw new Error("The local Benchmark is unavailable.");
      if (!current.syncedDraft || current.syncedDraft.hostedRevision < synced.hostedRevision) current.syncedDraft = synced;
      return { ...session, metadata: { ...metadata, chatExperimentContext: ChatExperimentContextSchema.parse(state) } };
    });
    return synced;
  }
  return { catalog, resolve, inputs, runs, select, current, updateDraft, syncLocalDraft };
}
