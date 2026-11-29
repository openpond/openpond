import { createHash, randomUUID } from "node:crypto";
import {
  ChatExperimentContextSchema,
  ChatContextTargetSchema,
  type ChatContextTarget,
  chatResourceWorkspaces,
  ChatTrainingAttachmentSchema,
  chatTrainingAttachmentKey,
  type ChatTrainingAttachment,
  TaskResourceContextsSchema,
  type ChatExperimentContext,
  type ChatExperimentScope,
  type ChatResourceSummary,
  type StoredExperimentDraftReference,
} from "@openpond/contracts";
import { parseEvaluationEnvironmentSeeds, type ManagedBenchmarkDatasetEdits, type ManagedBenchmarkProtocol, type ManagedBenchmarkVersions } from "@openpond/contracts/resource-setup";
import { SessionResourceDraftSchema } from "@openpond/contracts/requests";
import type { ReviewedBenchmarkDataset } from "./hosted-benchmark-dataset.js";
import type { SqliteStore } from "../store/store.js";
import { canonicalJson, parseAndVerifyExperimentDraft, type ExperimentDraft, type ExperimentDraftRecord } from "openpond-sdk/training";

const empty = (): ChatExperimentContext => ({ scopes: [], activeScopeId: null, selectionVersion: 0, selectedAt: null, selectionOperations:{} });
function sameResourcePin(first: ChatResourceSummary | null, second: ChatResourceSummary) {
  return first !== null && first.kind === second.kind && first.id === second.id && first.revision === second.revision
    && (first.location ?? "local") === (second.location ?? "local")
    && first.owner?.teamId === second.owner?.teamId && first.owner?.actorId === second.owner?.actorId
    && JSON.stringify(first.profileRef ?? null) === JSON.stringify(second.profileRef ?? null);
}
export function chatExperimentContext(metadata: Record<string, unknown> | undefined): ChatExperimentContext {
  const parsed = ChatExperimentContextSchema.safeParse(metadata?.chatExperimentContext);
  return parsed.success ? parsed.data : empty();
}

export function chatResourceFocusKey(state: ChatExperimentContext) {
  const scope = chatResourceWorkspaces(state).find(item => item.id === state.activeScopeId);
  return JSON.stringify([state.activeScopeId, scope?.dataset?.id ?? null, scope?.dataset?.revision ?? null,
    scope?.dataset?.owner ?? scope?.dataset?.profileRef ?? null, scope?.selectedRunId ?? null, scope?.selectedTrainingKey ?? null, scope?.weightSpace ?? null]);
}

export function createChatExperimentScopes(store: SqliteStore) {
  async function change(sessionId: string, apply: (state: ChatExperimentContext, metadata: Record<string, unknown>) => void): Promise<ChatExperimentContext> {
    // updateSession serializes this callback with all other session writes.
    // Read state inside the callback so concurrent selections cannot lose scopes.
    const session = await store.updateSession(sessionId, current => {
      if (current.systemKind || ["sandbox", "sandbox_template"].includes(current.workspaceKind ?? "")) throw new Error("This conversation cannot select local resources.");
      const state = chatExperimentContext(current.metadata);
      const metadata = { ...current.metadata };
      apply(state, metadata);
      return { ...current, metadata: { ...metadata, chatExperimentContext: ChatExperimentContextSchema.parse(state) } };
    });
    if (!session) throw new Error("Conversation was not found.");
    return chatExperimentContext(session.metadata);
  }

  function make(state: ChatExperimentContext, operationId: string, now: string): ChatExperimentScope {
    const existing = state.scopes.find(scope => scope.operationId === operationId);
    if (existing) return existing;
    const ordinal = Math.max(0, ...state.scopes.map(scope => scope.ordinal)) + 1;
    const scope: ChatExperimentScope = { id: `experiment-scope-${randomUUID()}`, ordinal, name: `Experiment ${ordinal}`, dataset: null,
      graders: [], selectedGraderId: null, runs: [], selectedRunId: null, turnIds: [], operationId, createdAt: now, updatedAt: now };
    state.scopes.push(scope);
    return scope;
  }

  function browsing(state: ChatExperimentContext, now: string) {
    return state.datasetFocus ??= {
      id: `dataset-focus-${randomUUID()}`, ordinal: null, name: "Datasets",
      dataset: null, graders: [], selectedGraderId: null, runs: [], selectedRunId: null,
      turnIds: [], operationId: "dataset-discovery", createdAt: now, updatedAt: now,
    };
  }

  function promote(state: ChatExperimentContext, source: NonNullable<ChatExperimentContext["datasetFocus"]>, operationId: string, now: string) {
    const scope: ChatExperimentScope = { ...source, ordinal: Math.max(0, ...state.scopes.map(item => item.ordinal)) + 1,
      operationId, updatedAt: now };
    scope.name = `Experiment ${scope.ordinal}`;
    state.scopes.push(scope);
    delete state.datasetFocus;
    return scope;
  }

  async function ensure(sessionId: string): Promise<ChatExperimentContext> {
    return change(sessionId, state => {
      if (state.activeScopeId) return;
      const now = new Date().toISOString();
      const scope = browsing(state, now);
      state.activeScopeId = scope.id;
      state.selectionVersion++;
      state.selectedAt = now;
    });
  }

  async function create(sessionId: string, operationId: string, expectedSelectionVersion?:number, graderId?: string | null, graders?: ChatResourceSummary[]): Promise<ChatExperimentContext> {
    return change(sessionId, state => {
      if(expectedSelectionVersion!==undefined && expectedSelectionVersion!==state.selectionVersion)throw new Error("Resource selection changed. Refresh before creating another experiment.");
      if (state.scopes.some(scope => scope.operationId === operationId)) return;
      const now = new Date().toISOString();
      const source = chatResourceWorkspaces(state).find(item => item.id === state.activeScopeId);
      const availableGraders = graders ?? source?.graders ?? [];
      if (availableGraders.some(grader => grader.datasetId !== source?.dataset?.id || grader.datasetRevision !== source?.dataset?.revision)) throw new Error("Dataset changed while loading graders. Reopen experiment setup.");
      if (graderId && !availableGraders.some(grader => grader.id === graderId)) throw new Error("Grader does not belong to the selected dataset revision.");
      const scope = source?.ordinal === null ? promote(state, source, operationId, now) : make(state, operationId, now);
      if (source) { scope.dataset = source.dataset; scope.evaluationModel = source.evaluationModel; scope.executionLocation = source.executionLocation; scope.graders = availableGraders.map(grader => ({...grader, rows: []})); }
      scope.selectedGraderId = graderId === undefined ? source?.selectedGraderId ?? null : graderId;
      state.activeScopeId = scope.id; state.selectionVersion++; state.selectedAt = now;
    });
  }

  async function createForDataset(sessionId: string, input: {
    dataset: ChatResourceSummary; graders: ChatResourceSummary[]; operationId: string;
    expected?: { version: number; target: ChatContextTarget };
  }): Promise<ChatExperimentContext> {
    return change(sessionId, (state, metadata) => {
      if (input.expected) {
        const target = ChatContextTargetSchema.safeParse(metadata.chatContextSelection);
        if (state.selectionVersion !== input.expected.version || !target.success ||
          JSON.stringify(target.data) !== JSON.stringify(input.expected.target)) throw new Error("The chat context changed before the experiment was prepared.");
      }
      if (state.scopes.some(scope => scope.operationId === input.operationId)) return;
      if (input.dataset.kind !== "dataset" || input.graders.some(grader => grader.datasetId !== input.dataset.id || grader.datasetRevision !== input.dataset.revision)) throw new Error("The graders do not match this dataset revision.");
      const now = new Date().toISOString();
      const source = chatResourceWorkspaces(state).find(scope => scope.id === state.activeScopeId);
      const scope = make(state, input.operationId, now);
      scope.dataset = input.dataset;
      scope.graders = input.graders.map(grader => ({ ...grader, rows: [] }));
      scope.evaluationModel = source?.evaluationModel;
      scope.executionLocation = source?.executionLocation;
      state.activeScopeId = scope.id;
      state.selectionVersion++;
      state.selectedAt = now;
    });
  }

  async function createDraft(sessionId: string, raw: ExperimentDraft, expected?: {
    version: number; target: ChatContextTarget | null; modelSetupOwner?: ChatExperimentScope["modelSetupOwner"];
  }): Promise<ChatExperimentContext> {
    const draft = await parseAndVerifyExperimentDraft(raw);
    const hash = createHash("sha256").update(canonicalJson(draft)).digest("hex");
    return change(sessionId, (state, metadata) => {
      const prior = state.scopes.find(scope => scope.operationId === draft.id);
      if (prior) {
        if (prior.creationHash !== hash || canonicalJson(prior.modelSetupOwner ?? null) !== canonicalJson(expected?.modelSetupOwner ?? null))
          throw new Error("This draft identity was already used for different settings or a different workspace.");
        // Only the explicit Model review action can refocus an existing draft.
        if (!expected?.modelSetupOwner || state.activeScopeId === prior.id && expected.target?.scopeId === prior.id) return;
      }
      const target = ChatContextTargetSchema.nullable().optional().parse(metadata.chatContextSelection);
      if (expected && (state.selectionVersion !== expected.version || canonicalJson(target ?? null) !== canonicalJson(expected.target)))
        throw new Error("The chat context changed before the experiment was prepared.");
      const now = new Date().toISOString();
      const scope = make(state, draft.id, now);
      if (!prior) {
        scope.draft = draft;
        scope.draftRevision = 1;
        scope.creationHash = hash;
        scope.name = draft.name;
        if (expected?.modelSetupOwner) scope.modelSetupOwner = expected.modelSetupOwner;
      }
      state.activeScopeId = scope.id;
      state.selectionVersion++;
      state.selectedAt = now;
      metadata.chatContextSelection = { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" };
      metadata.chatContextSelectionVersion = state.selectionVersion;
      // Force current() to derive fresh focus rather than retaining an older key.
      delete metadata.chatContextFocusKey;
    });
  }

  async function setManagedBenchmarkVersions(sessionId: string, scopeId: string, input: {
    versions: ManagedBenchmarkVersions;
    model: Extract<NonNullable<ExperimentDraft["startingModel"]>, { source: "trained" }>;
    expectedRevision: number;
    name?: string;
    budget?: number;
    seed?: number;
    outputTokens?: number;
    protocol?: ManagedBenchmarkProtocol;
    dataset?: ReviewedBenchmarkDataset | null;
    datasetEdits?: { previous?: ManagedBenchmarkDatasetEdits; applied: ManagedBenchmarkDatasetEdits };
  }): Promise<ChatExperimentContext> {
    return change(sessionId, (state, metadata) => {
      const resource = SessionResourceDraftSchema.safeParse(metadata.resourceDraft).data;
      const scope = state.scopes.find(item => item.id === scopeId);
      if (resource?.kind !== "benchmark" || !scope?.draft || scope.draft.id !== resource.id ||
        scope.storedDraft || scope.draft.operationType !== "evaluate" || resource.benchmarkVersion?.location === "local")
        throw new Error("Open your Benchmark chat to choose saved Model versions.");
      const previous = scope.managedBenchmarkVersions?.candidate ?? resource.benchmarkVersion;
      if (previous?.location === "cloud" && (previous.teamId !== input.versions.candidate.teamId ||
        previous.owner && canonicalJson(previous.owner) !== canonicalJson(input.versions.candidate.owner)))
        throw new Error("Choose the OpenPond account and workspace that owns this Benchmark.");
      const name = input.name ?? scope.draft.name;
      const previousForm = scope.draft.evaluationForm;
      const compatible = previousForm?.executionLocation === "hosted" && previousForm.form.mode === "model" ? previousForm : null;
      const { localRuntime: _localRuntime, temperature, topP, ...previousSettings } = compatible?.form ?? {};
      const protocol = input.protocol;
      const selection = input.dataset === null ? null : input.dataset?.selection ?? compatible?.selection ?? null;
      const releaseChanged = input.dataset === null || Boolean(input.dataset &&
        canonicalJson(input.dataset.release) !== canonicalJson(compatible?.form.release ?? null));
      const authoredSeeds = input.seed !== undefined || protocol?.environmentSeeds !== undefined
        ? parseEvaluationEnvironmentSeeds(protocol?.environmentSeeds?.trim() || String(input.seed ?? 0)) : undefined;
      const seedText = authoredSeeds?.join(", ") ?? compatible?.form.seed ?? "0";
      if ((authoredSeeds || input.dataset) && selection?.mode === "subset" &&
        new Set(selection.ids).size * (authoredSeeds ?? parseEvaluationEnvironmentSeeds(seedText)).length > 10_000)
        throw new Error("One Benchmark can contain at most 10,000 task and seed pairs.");
      const sampling = protocol?.sampling === undefined ? {
        ...(temperature !== undefined ? { temperature } : {}), ...(topP !== undefined ? { topP } : {}),
      } : protocol.sampling ?? {};
      const evaluationForm: ExperimentDraft["evaluationForm"] = {
        executionLocation: "hosted",
        selection,
        source: releaseChanged ? null : compatible?.source ?? null,
        form: {
          mode: "model", sourceId: "", profileChoiceId: "", release: null, modelId: "", outputTokens: 1024,
          prompt: "", targetId: "", graderChoices: {}, budget: null,
          ...previousSettings, name,
          ...(input.dataset === null && { release: null, graderChoices: {} }),
          ...(input.dataset && { release: input.dataset.release }),
          ...(input.dataset?.graders && {
            graderChoices: { ...compatible?.form.graderChoices, [input.dataset.release.contentHash]: input.dataset.graders },
          }),
          ...(input.outputTokens !== undefined ? { outputTokens: input.outputTokens } : {}),
          ...(input.budget !== undefined ? { budget: input.budget } : {}),
          seed: seedText,
          ...sampling,
          ...(protocol?.systemInstructions !== undefined ? { prompt: protocol.systemInstructions } : {}),
        },
      };
      const sameVersion = scope.draft.startingModel?.source === "trained" &&
        scope.draft.startingModel.trainedVersion.contentHash === input.model.trainedVersion.contentHash;
      const prepared = { ...scope.draft, name, startingModel: sameVersion ? scope.draft.startingModel : input.model, evaluationForm };
      const sameDraft = canonicalJson(scope.managedBenchmarkVersions ?? null) === canonicalJson(input.versions) &&
        canonicalJson(scope.draft) === canonicalJson(prepared);
      const currentEdits = canonicalJson(scope.managedBenchmarkDatasetEdits ?? null);
      const sameEdits = !input.datasetEdits || currentEdits === canonicalJson(input.datasetEdits.applied);
      if (sameDraft && sameEdits) return;
      if ((scope.draftRevision ?? 1) !== input.expectedRevision ||
        (!sameEdits && currentEdits !== canonicalJson(input.datasetEdits?.previous ?? null)))
        throw new Error("The Benchmark changed. Reopen it before saving these settings.");
      if (resource.benchmarkVersion?.location === "cloud" && resource.benchmarkVersion.versionHash !== input.versions.candidate.versionHash)
        throw new Error("Keep the Model version this Benchmark was created from.");
      if (input.datasetEdits && !sameEdits) scope.managedBenchmarkDatasetEdits = input.datasetEdits.applied;
      // An acknowledged edit can normalize to the current setup. Keep the
      // draft revision so the associated managed preparation stays recoverable.
      if (sameDraft) return;
      scope.draft = prepared;
      scope.name = name;
      scope.managedBenchmarkVersions = input.versions;
      scope.draftRevision = (scope.draftRevision ?? 1) + 1;
      delete scope.draftSave;
      scope.updatedAt = new Date().toISOString();
    });
  }

  async function saveLocalDraft(sessionId: string, scopeId: string, input: {
    draft: ExperimentDraft;
    operationId: string;
    expectedRevision: number;
  }): Promise<ChatExperimentContext> {
    const draft = await parseAndVerifyExperimentDraft(input.draft);
    const requestHash = createHash("sha256").update(canonicalJson({ draft, expectedRevision: input.expectedRevision })).digest("hex");
    return change(sessionId, state => {
      const scope = state.scopes.find(candidate => candidate.id === scopeId);
      if (!scope?.draft || scope.storedDraft || scope.draft.id !== draft.id ||
        (scope.modelSetupOwner ? draft.operationType !== scope.draft.operationType : draft.operationType !== "evaluate"))
        throw new Error("Reopen this local Benchmark before saving its definition.");
      if (scope.draft.operationType === "evaluate" && scope.draft.startingModel?.source === "trained" &&
        (canonicalJson(draft.startingModel ?? null) !== canonicalJson(scope.draft.startingModel) ||
          draft.evaluationForm?.executionLocation !== "hosted" || draft.evaluationForm.form.mode !== "model"))
        throw new Error("Keep the exact saved Model version and managed runtime when editing this Benchmark.");
      if (draft.benchmarkBaseline)
        throw new Error("Edit the local Benchmark comparison from its Model version picker.");
      if (scope.modelSetupOwner && scope.draft.operationType === "grpo" &&
        (scope.draft.startingModel?.source === "trained" || draft.startingModel?.source === "trained" || draft.trainingForm?.parent) &&
        (scope.draft.startingModel?.source !== "trained" || !draft.trainingForm?.parent ||
          canonicalJson(draft.startingModel ?? null) !== canonicalJson(scope.draft.startingModel)))
        throw new Error("Choose the exact saved checkpoint in the Model prompt to open a new continuation review.");
      if (scope.draftSave?.operationId === input.operationId) {
        if (scope.draftSave.requestHash !== requestHash) throw new Error("This save operation was used for different Benchmark settings.");
        return;
      }
      if ((scope.draftRevision ?? 1) !== input.expectedRevision)
        throw new Error("The Benchmark changed. Reopen it before saving these settings.");
      scope.draft = draft;
      scope.draftRevision = input.expectedRevision + 1;
      scope.draftSave = { operationId: input.operationId, requestHash };
      scope.name = draft.name;
      scope.updatedAt = new Date().toISOString();
    });
  }

  async function linkStoredDraft(sessionId: string, record: ExperimentDraftRecord, reference: StoredExperimentDraftReference,
    expected?: { version: number; target: ChatContextTarget | null; modelSetupOwner?: ChatExperimentScope["modelSetupOwner"] }, scopeId?: string): Promise<ChatExperimentContext> {
    if (record.id !== reference.id || record.teamId !== reference.teamId)
      throw new Error("The stored experiment reference does not match its document.");
    const identity = createHash("sha256").update(canonicalJson(reference)).digest("hex");
    return change(sessionId, (state, metadata) => {
      const target = ChatContextTargetSchema.nullable().optional().parse(metadata.chatContextSelection);
      const checkSelection = () => {
        if (expected && (state.selectionVersion !== expected.version || canonicalJson(target ?? null) !== canonicalJson(expected.target)))
          throw new Error("The chat context changed before the experiment was attached.");
      };
      function focus(scope: ChatExperimentScope, now = new Date().toISOString()) {
        state.activeScopeId = scope.id;
        state.selectionVersion++;
        state.selectedAt = now;
        metadata.chatContextSelection = { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" };
        metadata.chatContextSelectionVersion = state.selectionVersion;
        delete metadata.chatContextFocusKey;
      }
      const prior = scopeId ? state.scopes.find(scope => scope.id === scopeId)
        : state.scopes.find(scope => scope.operationId === `stored-draft:${identity}`);
      if (prior) {
        if (prior.storedDraft ? canonicalJson(prior.storedDraft) !== canonicalJson(reference) : prior.draft?.id !== record.id)
          throw new Error("This stored draft does not belong to the intended experiment scope.");
        if (expected?.modelSetupOwner) {
          if (canonicalJson(prior.modelSetupOwner ?? null) !== canonicalJson(expected.modelSetupOwner))
            throw new Error("This Decision draft belongs to another Model or account.");
          if (state.activeScopeId !== prior.id) {
            checkSelection();
            focus(prior);
          }
        }
        prior.storedDraft = reference;
        delete prior.draft;
        // Keep only display metadata and the canonical pointer. An old retry
        // must not regress the revision/name observed by this chat.
        if (!prior.draftRevision || prior.draftRevision <= record.revision) {
          prior.draftRevision = record.revision;
          prior.name = record.draft.name; prior.updatedAt = record.updatedAt;
        }
        return;
      }
      if (scopeId) throw new Error("The experiment scope is unavailable.");
      checkSelection();
      const scope = make(state, `stored-draft:${identity}`, new Date().toISOString());
      scope.storedDraft = reference; scope.draftRevision = record.revision;
      if (expected?.modelSetupOwner) scope.modelSetupOwner = expected.modelSetupOwner;
      scope.creationHash = identity;
      scope.name = record.draft.name;
      focus(scope, scope.createdAt);
    });
  }

  async function select(sessionId: string, input: { scopeId?: string; name?: string; evaluationModel?: string; executionLocation?: "local" | "cloud"; dataset?: ChatResourceSummary | null;
    graders?: ChatResourceSummary[]; graderId?: string | null; run?: ChatResourceSummary; expectedSelectionVersion?: number;operationId?:string;visualPublicationId?:string }): Promise<ChatExperimentContext> {
    return change(sessionId, state => {
      const hash=createHash("sha256").update(JSON.stringify({scopeId:input.scopeId,name:input.name,evaluationModel:input.evaluationModel,executionLocation:input.executionLocation,visualPublicationId:input.visualPublicationId,dataset:input.dataset ? [input.dataset.id,input.dataset.revision] : input.dataset,graderId:input.graderId,run:input.run?.id})).digest("hex");
      const prior=input.operationId && Object.hasOwn(state.selectionOperations,input.operationId) ? state.selectionOperations[input.operationId] : undefined;
      if(prior) {
        if(prior.hash!==hash)throw new Error("Selection operation was reused for another resource.");
        if(prior.version!==state.selectionVersion)throw new Error("A newer resource selection exists. Reopen the picker before selecting again.");
        return;
      }
      if (input.expectedSelectionVersion !== undefined && input.expectedSelectionVersion !== state.selectionVersion) throw new Error("Resource selection changed. Refresh before selecting again.");
      const now = new Date().toISOString();
      const workspaces = chatResourceWorkspaces(state);
      let scope = workspaces.find(candidate => candidate.id === (input.scopeId ?? state.activeScopeId));
      if (input.scopeId && !scope) throw new Error("Experiment scope does not belong to this conversation.");
      const { run, dataset } = input;
      if (!input.scopeId && run && dataset) {
        // Browsing a retained run should return to its exact input snapshot.
        // Explicit scope selections still allow intentionally separate experiments.
        const matches = (candidate: typeof scope) => candidate && sameResourcePin(candidate.dataset, dataset)
          && candidate.runs.some(saved => sameResourcePin(saved, run));
        scope = (matches(scope) ? scope : workspaces.find(matches)) ?? scope;
      }
      const changingDataset = input.dataset && scope && (scope.dataset?.id !== input.dataset.id
        || scope.dataset?.revision !== input.dataset.revision
        || JSON.stringify(scope.dataset?.owner) !== JSON.stringify(input.dataset.owner)
        || JSON.stringify(scope.dataset?.profileRef) !== JSON.stringify(input.dataset.profileRef));
      // Browsing another dataset must not relabel retained executions. Explicit
      // edits to a named experiment still retain its immutable historical pins.
      if (!input.scopeId && changingDataset && scope && (scope.runs.length || scope.training?.length)) {
        if (scope.ordinal === null) promote(state, scope, `retained-${randomUUID()}`, now);
        scope = undefined;
      }
      if (!scope) scope = input.run ? make(state, `selection-${randomUUID()}`, now) : browsing(state, now);
      if (input.run && scope.ordinal === null) scope = promote(state, scope, `run-${input.run.id}`, now);
      if (input.executionLocation !== undefined) scope.executionLocation = input.executionLocation;
      if (input.evaluationModel !== undefined) scope.evaluationModel = input.evaluationModel;
      if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name || name.length > 500) throw new Error("Provide an experiment name of 1–500 characters.");
        scope.name = name;
      }
      if (input.dataset !== undefined) {
        scope.dataset = input.dataset;
        scope.selectedRunId = null;
        scope.graders = input.graders ?? [];
        scope.selectedGraderId = null;
      }
      if (input.graders !== undefined && input.dataset === undefined) scope.graders = input.graders.map(grader=>({...grader,rows:[]}));
      if (input.graderId !== undefined) {
        if (input.graderId && !scope.graders.some(grader=>grader.id===input.graderId)) throw new Error("Grader does not belong to the selected dataset revision.");
        scope.selectedGraderId = input.graderId;
      }
      if (input.run) {
        const index = scope.runs.findIndex(run => run.id === input.run!.id);
        if (index < 0) scope.runs.push(input.run); else scope.runs[index] = input.run;
        scope.selectedRunId = input.run.id;
        if (input.run.model) scope.evaluationModel = input.run.model;
        scope.executionLocation = input.run.location ?? "local";
      }
      scope.updatedAt = now;
      state.activeScopeId = scope.id; state.selectionVersion++; state.selectedAt = now;
      if(input.operationId)state.selectionOperations=Object.fromEntries([...Object.entries(state.selectionOperations),[input.operationId,{hash,version:state.selectionVersion,...input.visualPublicationId ? {visualPublicationId:input.visualPublicationId} : {},...input.run || input.dataset ? {resource:{...(input.run ?? input.dataset)!,rows:[]}} : {}}]]);
    });
  }

  async function recordLocalAdapterBenchmarkRuns(sessionId: string, scopeId: string, runs: ChatResourceSummary[]): Promise<void> {
    await change(sessionId, state => {
      const scope = state.scopes.find(candidate => candidate.id === scopeId);
      if (!scope?.draft || runs.some(run => run.location !== "local" || run.benchmark?.id !== scope.draft!.id))
        throw new Error("These runs do not belong to the originating local Benchmark.");
      const retained = new Map(scope.runs.map(run => [run.id, run]));
      for (const run of runs) retained.set(run.id, run);
      scope.runs = [...retained.values()].slice(-100);
      scope.updatedAt = new Date().toISOString();
    });
  }

  async function attach(sessionId: string, turnId: string, summary: ChatResourceSummary): Promise<ChatExperimentContext> {
    // Grader fixtures can contain privileged answers. Configuration context
    // retains identifiers and metadata, never grader example outputs.
    if (summary.kind === "grader") summary = { ...summary, rows: [] };
    const turn = await store.getTurn(turnId);
    if (!turn || turn.sessionId !== sessionId) throw new Error("Resource turn does not belong to this conversation.");
    return change(sessionId, state => {
      const now = new Date().toISOString();
      let targetId = typeof turn.metadata.chatExperimentScopeId === "string" ? turn.metadata.chatExperimentScopeId : null;
      const contexts = TaskResourceContextsSchema.safeParse(turn.metadata.chatResourceContexts);
      if (!targetId && contexts.success && contexts.data.length) {
        const matches = contexts.data.filter(context => context.resources.some(resource => {
          const sameOwner = resource.owner?.teamId === summary.owner?.teamId
            && resource.owner?.actorId === summary.owner?.actorId
            && JSON.stringify(resource.profileRef) === JSON.stringify(summary.profileRef);
          return sameOwner && ((resource.kind === summary.kind && resource.id === summary.id && resource.revision === summary.revision)
            || (resource.kind === "dataset" && resource.id === summary.datasetId && resource.revision === summary.datasetRevision));
        }));
        const targets = [...new Set(matches.map(context => context.scopeId))];
        if (targets.length !== 1) throw new Error("Select the intended experiment scope before attaching this resource; the draft has multiple or unmatched targets.");
        targetId = targets[0]!;
      }
      // An explicit operation selection wins even when this turn previously
      // produced a result for another experiment.
      let scope = targetId
        ? chatResourceWorkspaces(state).find(candidate => candidate.id === targetId)
        : chatResourceWorkspaces(state).find(candidate => candidate.turnIds.includes(turnId));
      const late = typeof turn.metadata.chatExperimentSelectionVersion === "number"
        ? turn.metadata.chatExperimentSelectionVersion !== state.selectionVersion
        : state.selectedAt !== null && state.selectedAt > turn.startedAt;
      if (!scope && !targetId && !late) scope = chatResourceWorkspaces(state).find(candidate => candidate.id === state.activeScopeId);
      if (targetId && !scope) throw new Error("Resource scope does not belong to this conversation.");
      if (!scope) scope = browsing(state, now);
      if (summary.kind === "experiment" && scope.ordinal === null) scope = promote(state, scope, `turn-${turnId}`, now);
      if (!scope.turnIds.includes(turnId)) scope.turnIds.push(turnId);
      const sameOwner = scope.dataset?.owner?.teamId === summary.owner?.teamId
        && scope.dataset?.owner?.actorId === summary.owner?.actorId
        && (!scope.dataset?.profileRef || JSON.stringify(scope.dataset.profileRef)===JSON.stringify(summary.profileRef));
      if (summary.kind === "dataset") {
        if ((!late || !scope.dataset || (scope.dataset.id === summary.id && scope.dataset.revision === summary.revision && sameOwner))
          && (!scope.dataset || scope.dataset.id !== summary.id || summary.revision >= scope.dataset.revision)) {
          const changed = scope.dataset?.id !== summary.id || scope.dataset?.revision !== summary.revision || !sameOwner || scope.dataset?.contentHash !== summary.contentHash;
          scope.dataset = summary;
          if (changed) { scope.graders = []; scope.selectedGraderId = null; scope.selectedRunId = null; }
        }
      } else if (summary.kind === "grader") {
        if (scope.dataset && scope.dataset.id === summary.datasetId && scope.dataset.revision === summary.datasetRevision && sameOwner) {
          const index = scope.graders.findIndex(grader => grader.id === summary.id);
          if (index < 0) scope.graders.push(summary);
          else if (summary.revision >= scope.graders[index]!.revision) scope.graders[index] = summary;
        }
      } else {
        const index = scope.runs.findIndex(run => run.id === summary.id);
        if (index < 0) scope.runs.push(summary); else scope.runs[index] = summary;
        // A run can arrive after its dataset was revised in the same turn.
        // Retain it without presenting that newer draft as the run's inputs.
        const matchesInputs = scope.dataset && scope.dataset.id === summary.datasetId
          && scope.dataset.revision === summary.datasetRevision
          && sameOwner;
        if (!late && matchesInputs) { scope.selectedRunId = summary.id; if (summary.model) scope.evaluationModel = summary.model; scope.executionLocation = summary.location ?? "local"; }
      }
      scope.updatedAt = now;
      // Background completion updates the originating scope without selecting it.
      if (!state.activeScopeId && !late) state.activeScopeId = scope.id;
    });
  }
  async function attachModel(sessionId: string, turnId: string, model: NonNullable<ChatExperimentScope["model"]>, name: string): Promise<ChatExperimentContext> {
    const turn = await store.getTurn(turnId);
    if (!turn || turn.sessionId !== sessionId) throw new Error("Model attachment requires its originating conversation.");
    return change(sessionId, (state, metadata) => {
      const late = (typeof metadata.chatContextSelectedAt === "string" && metadata.chatContextSelectedAt > turn.startedAt) || (typeof turn.metadata.chatExperimentSelectionVersion === "number"
        ? turn.metadata.chatExperimentSelectionVersion !== state.selectionVersion
        : state.selectedAt !== null && state.selectedAt > turn.startedAt);
      const sameModel = (scope: ChatExperimentScope) => canonicalJson(scope.model ?? null) === canonicalJson(model);
      let scope = state.scopes.find(sameModel);
      const origin = typeof turn.metadata.chatExperimentScopeId === "string"
        ? state.scopes.find(item => item.id === turn.metadata.chatExperimentScopeId)
        : state.scopes.find(item => item.turnIds.includes(turnId));
      if (!scope && origin && !origin.model) scope = origin;
      const now = new Date().toISOString();
      scope ??= make(state, `model-${createHash("sha256").update(canonicalJson(model)).digest("hex")}`, now);
      scope.model = model;
      scope.name = name;
      scope.updatedAt = now;
      if (!scope.turnIds.includes(turnId)) scope.turnIds.push(turnId);
      if (!late) {
        scope.selectedRunId = null;
        scope.selectedTrainingKey = null;
        state.activeScopeId = scope.id;
        metadata.chatContextSelection = { kind: "model", id: model.id, location: "cloud", teamId: model.teamId, apiOrigin: model.apiOrigin };
        metadata.chatContextSelectionVersion = state.selectionVersion;
        metadata.chatContextFocusKey = chatResourceFocusKey(state);
      }
    });
  }
  async function attachTraining(sessionId: string, turnId: string, input: ChatTrainingAttachment): Promise<ChatExperimentContext> {
    const training = ChatTrainingAttachmentSchema.parse(input);
    const turn = await store.getTurn(turnId);
    if (!turn || turn.sessionId !== sessionId) throw new Error("Resource turn does not belong to this conversation.");
    return change(sessionId, (state, metadata) => {
      const contexts = TaskResourceContextsSchema.safeParse(turn.metadata.chatResourceContexts);
      let targetId = typeof turn.metadata.chatExperimentScopeId === "string" ? turn.metadata.chatExperimentScopeId : null;
      const modelScope = training.location === "cloud" ? state.scopes.find(scope => scope.turnIds.includes(turnId)
        && scope.model?.id === training.job.modelProjectId && scope.model.teamId === training.owner.teamId
        && scope.model.actorId === training.owner.actorId && scope.model.apiOrigin === training.apiOrigin) : null;
      if (modelScope) targetId = modelScope.id;
      if (!targetId && contexts.success && contexts.data.length) {
        const matches = contexts.data.filter(context=>context.training?.some(reference=>
          reference.location === training.location && reference.jobId === training.jobId
          && reference.owner.teamId === training.owner.teamId && reference.owner.actorId === training.owner.actorId
          && (reference.location !== "cloud" || training.location === "cloud" && reference.apiOrigin === training.apiOrigin)));
        const targets = [...new Set((matches.length ? matches : contexts.data).map(context => context.scopeId))];
        if (targets.length !== 1) throw new Error("Select the intended experiment scope before attaching training; the draft has multiple targets.");
        targetId = targets[0]!;
      }
      const late = (typeof metadata.chatContextSelectedAt === "string" && metadata.chatContextSelectedAt > turn.startedAt) || (typeof turn.metadata.chatExperimentSelectionVersion === "number"
        ? turn.metadata.chatExperimentSelectionVersion !== state.selectionVersion
        : state.selectedAt !== null && state.selectedAt > turn.startedAt);
      let scope = targetId ? chatResourceWorkspaces(state).find(candidate => candidate.id === targetId)
        : chatResourceWorkspaces(state).find(candidate => candidate.turnIds.includes(turnId));
      if (targetId && !scope) throw new Error("Resource scope does not belong to this conversation.");
      if (!scope && !late) scope = chatResourceWorkspaces(state).find(candidate => candidate.id === state.activeScopeId);
      const now = new Date().toISOString();
      if (!scope) scope = make(state, `turn-${turnId}`, now);
      if (!scope.turnIds.includes(turnId)) scope.turnIds.push(turnId);
      const records = scope.training ??= [];
      const key = chatTrainingAttachmentKey(training);
      const index = records.findIndex(record => chatTrainingAttachmentKey(record) === key);
      if (index < 0) records.push(training);
      else if (training.updatedAt >= records[index]!.updatedAt) records[index] = training;
      if (!late) scope.selectedTrainingKey = key;
      scope.updatedAt = now;
      if (!state.activeScopeId && !late) state.activeScopeId = scope.id;
    });
  }
  async function attachWeightSpace(sessionId: string, turnId: string, pin: NonNullable<ChatExperimentScope["weightSpace"]>): Promise<ChatExperimentContext> {
    const turn = await store.getTurn(turnId);
    if (!turn || turn.sessionId !== sessionId) throw new Error("The editing session requires its originating conversation.");
    return change(sessionId, state => {
      const now = new Date().toISOString();
      const late = typeof turn.metadata.chatExperimentSelectionVersion === "number"
        ? turn.metadata.chatExperimentSelectionVersion !== state.selectionVersion
        : state.selectedAt !== null && state.selectedAt > turn.startedAt;
      // A session owns a dedicated scope: attaching a second run cannot overwrite
      // an earlier session pin, even when the agent started both in one turn.
      const operationId = `weight-space:${createHash("sha256").update(canonicalJson([pin.apiOrigin,pin.teamId,pin.actorId,pin.id])).digest("hex")}`;
      const scope = make(state, operationId, now);
      scope.weightSpace = pin; scope.name = pin.name; scope.updatedAt = now;
      if (!scope.turnIds.includes(turnId)) scope.turnIds.push(turnId);
      if (!late) { state.activeScopeId = scope.id; state.selectionVersion++; state.selectedAt = now; }
    });
  }
  // GUI Start has no agent turn. Associate its canonical returned Job with the
  // originating draft, preserving newer focus rather than inventing a turn.
  async function associateDraftTraining(sessionId: string, draftId: string, input: ChatTrainingAttachment): Promise<ChatExperimentContext> {
    const training = ChatTrainingAttachmentSchema.parse(input);
    return change(sessionId, state => {
      const scope = state.scopes.find(item => item.draft?.id === draftId || item.storedDraft?.id === draftId);
      if (!scope) throw new Error("The originating experiment draft is not in this conversation.");
      if (scope.storedDraft && (scope.storedDraft.teamId !== training.owner.teamId ||
        training.location !== "cloud" || scope.storedDraft.apiOrigin !== training.apiOrigin))
        throw new Error("The training Job and originating draft belong to different accounts.");
      const records = scope.training ??= [], key = chatTrainingAttachmentKey(training);
      const index = records.findIndex(record => chatTrainingAttachmentKey(record) === key);
      if (index < 0) records.push(training);
      else if (records[index]!.updatedAt <= training.updatedAt) records[index] = training;
      if (state.activeScopeId === scope.id) scope.selectedTrainingKey = key;
      scope.updatedAt = new Date().toISOString();
    });
  }
  return { ensure, create, createForDataset, createDraft, setManagedBenchmarkVersions, saveLocalDraft, recordLocalAdapterBenchmarkRuns, linkStoredDraft, select, attach, attachModel, attachTraining, attachWeightSpace, associateDraftTraining };
}
