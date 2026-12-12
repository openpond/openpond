import { readChatWeightSpace } from "./chat-weight-space.js";
import { createChatNextStepService } from "./chat-next-step.js";
import { createChatContextBrowser, hasModelSetupAccess } from "./chat-context-browser.js";
import { planManagedBenchmarkDataset, readManagedBenchmarkDataset } from "./hosted-benchmark-dataset.js";
import { authorizeHostedBenchmarkVersion, readManagedBenchmarkSampling, readManagedBenchmarkVersions } from "./hosted-benchmark-access.js";
import { readChatHostedTrainingAttachment } from "./chat-hosted-training-attachment.js";
import { readChatTrainingAttachment } from "./chat-training-attachment.js";
import { createChatTrainingCards } from "./chat-training-cards.js";
import { createChatTrainingWatcher } from "./chat-training-watcher.js";
import { TrainingWatchOwnerSchema } from "./chat-training-watch-state.js";
import type { createChatProfileExperiments } from "../evaluations/chat-profile-experiments.js";
import { createChatTeamExperiments } from "../evaluations/chat-team-experiments.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { contentHash } from "@openpond/harness";
import { ActivationExperimentAccountSchema, chatResourceWorkspaces, chatTrainingAttachmentKey, ChatContextTargetSchema, ChatResourceSummarySchema, type RuntimeEvent, type ChatResourceSummary, type ProjectMembershipOrigin, type ProjectMembershipResource, type Session } from "@openpond/contracts";
import { ManagedBenchmarkReviewSchema, ManagedBenchmarkVersionsSchema, ResourceSetupDraftSchema, type BenchmarkRunPin } from "@openpond/contracts/resource-setup";
import { readSessionProjectOrigin, SessionResourceDraftSchema } from "@openpond/contracts/requests";
import type { SqliteStore } from "../store/store.js";
import type { LocalInferenceState } from "../evaluations/local-experiment-local-inference.js";
import type { ChatResourceAction } from "../openpond/chat-resource-action.js";
import {createChatDatasetSourceAction} from "./chat-dataset-sources.js";
import { createLocalDatasetService, localDatasetSummary } from "./local-dataset-service.js";
import { createLocalDatasetSync } from "./local-dataset-sync.js";
import {createChatCloudExperiments,type ChatExperimentView} from "../evaluations/chat-cloud-experiments.js";
import { createChatExperiments, pinLocalBenchmarkRequest } from "../evaluations/chat-experiments.js";
import { deviceExperimentReads } from "../evaluations/device-experiment-reads.js";
import type { createDatasetImportService } from "./dataset-imports/import-service.js";
import type { HtmlVisualService } from "../visuals/visual-service.js";
import { chatExperimentReport } from "../evaluations/chat-experiment-report.js";
import { chatExperimentContext, createChatExperimentScopes } from "./chat-experiment-scope.js";
import { localGraderSummaries } from "./local-grader-resources.js";
import { event } from "../utils.js";
import { listManagedSavedModelVersions } from "./managed-saved-model-discovery.js";
import { OpenPondDatasetWorkspaceClient } from "openpond-sdk/dataset-workspaces";
import { TasksetCatalogReleaseRefSchema } from "openpond-sdk/taskset-catalog";
import type { TrainingProject } from "openpond-sdk/training-projects";
import type { DesktopCatalogCache } from "./desktop-catalog-cache.js";

export async function createChatResourceRuntime(deps:{store:SqliteStore;home:string;ownerId:string;state:LocalInferenceState;
  codexStatus?:()=>Promise<import("@openpond/contracts").CodexStatus>;
  access:Parameters<typeof createLocalDatasetSync>[0]["access"];append:(event:RuntimeEvent)=>Promise<void>;
  imports:ReturnType<typeof createDatasetImportService>;
  visuals:HtmlVisualService;
  improve?:(request:unknown)=>Promise<unknown>;
  teamExperiments:Parameters<typeof createChatTeamExperiments>[0]["service"];
  prepareProjectDraftLink?: (session: Session | null, kind: ProjectMembershipResource["kind"]) =>
    Promise<((resource: ProjectMembershipResource) => Promise<void>) | null>;
  prepareProjectLink?: (origin: ProjectMembershipOrigin, operationId: string) =>
    Promise<(resource: ProjectMembershipResource) => Promise<void>>;
  captureProjectCatalogInvalidation?: DesktopCatalogCache["captureInvalidation"];
  hostedProjectDestination?: (session: Session | null) => Promise<TrainingProject | null>;
  resolveHostedOrigin?: (origin: ProjectMembershipOrigin) => Promise<TrainingProject | null>;
  resolveInvocation:(token:string)=>Promise<{sessionId:string;turnId:string}>;
}) {
  let profile:ReturnType<typeof createChatProfileExperiments>|null=null;
  const scopes = createChatExperimentScopes(deps.store);
  const trainingCards = createChatTrainingCards(deps);
  const sync = createLocalDatasetSync({store:deps.store,access:deps.access,resolveHostedOrigin:deps.resolveHostedOrigin});
  const datasets = createLocalDatasetService({store:deps.store,home:deps.home,syncAction:sync.action,onSaved:sync.onSaved,
    sourceAction:createChatDatasetSourceAction({store:deps.store,imports:deps.imports,create:(input, origin)=>datasets.request(input, undefined, origin)})});
  let experiments:Awaited<ReturnType<typeof createChatExperiments>>;
  try { experiments = await createChatExperiments({store:deps.store,home:deps.home,ownerId:deps.ownerId,state:deps.state,datasets,codexStatus:deps.codexStatus,hosted:{access:deps.access}}); } catch(error) {await sync.close();throw error;}
  const team = createChatTeamExperiments({service:deps.teamExperiments,
    resolveInvocation:deps.resolveInvocation,attach:async(context,resources)=>{for(const summary of resources)await emit(context.sessionId,context.turnId,summary);}});
  const cloud=createChatCloudExperiments({store:deps.store,datasets,access:deps.access});
  const browser = createChatContextBrowser({ store: deps.store, access: deps.access,
    hostedProjectDestination: deps.hostedProjectDestination,
    resources: async () => {
      const [page, listings] = await Promise.all([
        experiments.service.list({ teamId: experiments.scope }),
        deps.store.listLocalDatasetListings(),
      ]);
      return [
        ...listings.map(localDatasetSummary),
        // The authored Dataset and result are verified when the run is opened.
        ...page.items.map(record => ({
          kind: "experiment" as const, location: "local" as const, id: record.id, revision: 1,
          name: record.configuration.request.name ?? record.id, state: record.status,
          model: `${record.model.providerId}/${record.model.modelId}`,
        })),
      ];
    },
    hostedResults: cloud.list,
    resource: async target => target.kind === "dataset"
      ? localDatasetSummary(await datasets.readListing(target.id, target.revision))
      : (await dispatch("experiment", { action: "status", payload: { id: target.id } }) as { summary: ChatResourceSummary }).summary,
    selectResource: async (sessionId, target, version) => {
      if (target?.scopeId) { await request("dataset", { action: "select_scope", payload: { sessionId, scopeId: target.scopeId, expectedSelectionVersion: version } }); return; }
      await request("dataset", { action: "set_focus", payload: { sessionId, kind: target?.kind ?? "dataset", id: target?.id ?? null, revision: target?.revision, expectedSelectionVersion: version } }); },
    createExperiment: async (sessionId, dataset, expected) => {
      const record = await datasets.readListing(dataset.id, dataset.revision);
      await scopes.createForDataset(sessionId, { dataset: localDatasetSummary(record), graders: localGraderSummaries(record), operationId: `experiment-${randomUUID()}`, expected });
    },
    associateDraftTraining: async (sessionId, draftId, training) => { await scopes.associateDraftTraining(sessionId, draftId, training); },
    createDraft: async (sessionId, draft, expected) => { await scopes.createDraft(sessionId, draft, expected); },
    saveLocalDraft: async (sessionId, scopeId, input) => { await scopes.saveLocalDraft(sessionId, scopeId, input); },
    linkStoredDraft: async (sessionId, record, reference, expected, scopeId) => { await scopes.linkStoredDraft(sessionId, record, reference, expected, scopeId); },
    inspectResource: async resource => {
      if (resource.owner || resource.profileRef) {
        const result = resource.kind === "experiment" ? await dispatch("experiment", { action: "result", payload: { id: resource.id } }) as { inputs?: ChatResourceSummary[] } : null;
        return { dataset: result?.inputs?.find(item => item.kind === "dataset"), graders: result?.inputs?.filter(item => item.kind === "grader") ?? [] };
      }
      const id = resource.kind === "dataset" ? resource.id : resource.datasetId;
      const revision = resource.kind === "dataset" ? resource.revision : resource.datasetRevision;
      if (!id || !revision) return {};
      const record = await datasets.readListing(id, revision);
      return { dataset: localDatasetSummary(record), graders: localGraderSummaries(record).map(item => ({ ...item, rows: [] })) };
    },
  });
  const nextSteps = createChatNextStepService({ store: deps.store, current: browser.current });
  async function dispatch(kind:"dataset"|"experiment",input:unknown,signal?:AbortSignal,originTurnId?:string,origin?:ProjectMembershipOrigin):Promise<unknown> {
    if(kind==="dataset")return datasets.request(input,signal,origin);
    const envelope=z.object({action:z.string(),payload:z.record(z.string(),z.unknown()).default({})}).strict().parse(input);
    if(envelope.action==="benchmark_pin")return cloud.benchmarkPin(z.string().min(1).parse(envelope.payload.id));
    if(envelope.action==="benchmark_peers"){
      const {id,projectId}=z.object({id:z.string().min(1),projectId:z.string().trim().min(1).max(200).nullish()}).parse(envelope.payload);
      return {peers:await cloud.benchmarkPeers(id,projectId)};
    }
    if(envelope.action==="benchmark_compare")return cloud.compare(envelope.payload,true);
    let benchmark: BenchmarkRunPin | undefined;
    if (originTurnId && (envelope.action === "run" || envelope.action === "run_cloud")) {
      const turn = await deps.store.getTurn(originTurnId);
      let setup = ResourceSetupDraftSchema.safeParse(turn?.metadata.resourceSetup);
      if (setup.success && setup.data.kind === "benchmark")
        throw new Error("Review the Benchmark setup and ask the user before starting a run.");
      const owner = turn ? await deps.store.getSession(turn.sessionId) : null;
      const resource = SessionResourceDraftSchema.safeParse(owner?.metadata?.resourceDraft);
      const draft = resource.success && resource.data.kind === "benchmark"
        ? chatExperimentContext(owner?.metadata).scopes.find(scope => scope.draft?.id === resource.data.id) : undefined;
      if ((resource.success && resource.data.benchmarkVersion) || draft?.managedBenchmarkVersions)
        throw new Error("Run this exact Model version from its Benchmark review.");
      if (turn && !setup.success) {
        if (draft) {
          const recent = await deps.store.turnsForSession(turn.sessionId);
          const currentIndex = recent.findIndex(candidate => candidate.id === originTurnId);
          for (const previous of currentIndex < 0 ? [] : recent.slice(currentIndex + 1)) {
            const found = ResourceSetupDraftSchema.safeParse(previous.metadata.resourceSetup);
            if (found.success) { setup = found; break; }
          }
        }
      }
      if (setup.success && setup.data.kind === "benchmark" && (setup.data.candidateRef || setup.data.benchmarkModelVersion || setup.data.managedBenchmarkVersions))
        throw new Error("Run this exact Model version from its Benchmark review.");
      if (setup.success && setup.data.kind === "benchmark" && setup.data.values.destination === "This device") {
        if (envelope.action !== "run") throw new Error("This Benchmark setup selects a local device.");
        const configured = setup.data.benchmarkDefinition;
        if (configured && (configured.id !== draft?.draft?.id || configured.revision !== draft?.draftRevision))
          throw new Error("The Benchmark definition changed. Review the current settings before running it.");
        envelope.payload = pinLocalBenchmarkRequest(envelope.payload, setup.data);
        if (draft?.draft) benchmark = {
          id: draft.draft.id, revision: draft.draftRevision ?? 1,
          draftHash: contentHash(draft.draft), setupHash: contentHash(setup.data),
        };
      }
    }
    if (typeof envelope.payload.id === "string" && profile) {
      const linked=(await deps.store.chatResourceLinks({kind:"experiment",id:envelope.payload.id})).find(link=>link.summary.profileRef)?.summary;
      if(linked?.profileRef && ["read","status","result"].includes(envelope.action))return profile.inspect(linked.id,linked.profileRef);
    }
    if (typeof envelope.payload.id === "string" && team) {
      const linked = (await deps.store.chatResourceLinks({kind:"experiment",id:envelope.payload.id})).find(link=>link.summary.owner)?.summary;
      if (linked?.owner && ["read","status","result","cancel"].includes(envelope.action)) {
        const current = await team.inspect(linked.owner,linked.id);
        if (envelope.action !== "cancel") return current;
        await deps.teamExperiments!.request({teamId:linked.owner.teamId,action:"cancel",payload:{id:linked.id}});
        return team.inspect(linked.owner,linked.id);
      }
    }
    if(envelope.action==="run_cloud") {
      const project = origin ? await deps.resolveHostedOrigin?.(origin) : null;
      if (origin && !project) throw new Error("Reopen the original project before starting this Experiment.");
      return cloud.run(envelope.payload, project);
    }
    if(envelope.action==="list") {const local=await experiments.request(envelope) as {items:unknown[];summaries:ChatResourceSummary[]};return {...local,summaries:[...local.summaries,...await cloud.list()]};}
    if(envelope.action==="compare") {
      const a=typeof envelope.payload.baselineId==="string" && await deps.store.readChatHostedExperiment(envelope.payload.baselineId),b=typeof envelope.payload.candidateId==="string" && await deps.store.readChatHostedExperiment(envelope.payload.candidateId);
      if(Boolean(a)!==Boolean(b))throw new Error("Local and cloud execution have different owners. Publish a descriptive HTML chart to inspect both instead of a matched comparison.");
      if(a && b)return cloud.compare(envelope.payload);
    }
    if(typeof envelope.payload.id==="string" && await deps.store.readChatHostedExperiment(envelope.payload.id))return cloud.request(envelope.action,envelope.payload);
    return experiments.request(envelope, benchmark);
  }
  async function wait(id:string){if(await deps.store.readChatHostedExperiment(id))return cloud.wait(id);await experiments.service.wait(id);return dispatch("experiment",{action:"result",payload:{id}});}
  async function emit(sessionId:string,turnId:string,summary:ChatResourceSummary, showCard = true) {
    if(summary.profileRef) {
      if(!profile)throw new Error("Profile experiment association is unavailable.");
      await profile.authorize(summary.profileRef);
    }
    if(summary.owner) {
      const access=await deps.access();
      if(access.teamId!==summary.owner.teamId || access.actorId!==summary.owner.actorId)throw new Error("Resource owner changed before chat attachment.");
    }
    await deps.store.linkChatResource(sessionId,turnId,summary);
    // Pending authoring messages can have provisional IDs. Only saved resources
    // become configuration inputs; failed scaffolds must not create fake drafts.
    if (summary.kind !== "dataset" || summary.owner || summary.profileRef || await deps.store.readLocalDatasetListing(summary.id,summary.revision)) {
      if (summary.kind !== "dataset" && !summary.owner && !summary.profileRef && summary.datasetId) {
        const dataset = await deps.store.readLocalDatasetListing(summary.datasetId,summary.datasetRevision);
        if (dataset) await scopes.attach(sessionId,turnId,localDatasetSummary(dataset));
      }
      await scopes.attach(sessionId,turnId,summary);
    }
    // Team inputs are immutable pins, not installation-local authoring cards.
    if ((summary.owner || summary.profileRef) && summary.kind !== "experiment") return;
    await deps.append({id:randomUUID(),name:"workspace_action_result",source:"server",sessionId,turnId,timestamp:new Date().toISOString(),action:"chat_resource",status:"completed",data:{chatResource:summary,chatResourcePresentation:showCard ? "card" : "context"}});
  }
  function attachedSummaries(action:unknown, object:Record<string,unknown>):ChatResourceSummary[] {
    if (["list","models","schema","profile_catalog"].includes(String(action))) return [];
    return [object.summary,...Array.isArray(object.summaries) ? object.summaries : []]
      .map(value=>ChatResourceSummarySchema.safeParse(value)).filter(value=>value.success).map(value=>value.data);
  }
  async function prepareCreatedResourceLink(
    kind: "dataset" | "experiment",
    action: unknown,
    payload: unknown,
    session: Session | null,
  ) {
    if (!session || !deps.prepareProjectDraftLink) return null;
    const resourceKind = kind === "experiment" && ["run", "run_cloud", "local_adapter_benchmark", "context_bind_benchmark"].includes(String(action)) ? "benchmark"
      : kind === "dataset" && ["create", "import", "import_source"].includes(String(action)) ? "dataset"
        : kind === "dataset" && action === "save_grader" ? "grader" : null;
    if (!resourceKind) return null;
    const trainingProject = capturedProjectOrigin(session);
    if (trainingProject && resourceKind === "benchmark" && ["run_cloud", "context_bind_benchmark"].includes(String(action))) return null;
    const link = await deps.prepareProjectDraftLink(session, resourceKind);
    if (!link) return null;
    const graderId = resourceKind === "grader" ? z.object({ grader: z.object({ id: z.string() }) }).parse(payload).grader.id : null;
    return async (result: unknown) => {
      if (!result || typeof result !== "object") return;
      const wanted = resourceKind === "benchmark" ? "experiment" : resourceKind;
      for (const summary of attachedSummaries(action, result as Record<string, unknown>)) {
        if (summary.kind !== wanted || graderId && summary.graderId !== graderId) continue;
        await link({ kind: resourceKind, location: summary.location === "cloud" ? "hosted" : "local", id: summary.id, label: summary.name.trim().slice(0, 500) || undefined });
      }
    };
  }
  function capturedProjectOrigin(session: Session | null) {
    const origin = readSessionProjectOrigin(session);
    return origin?.projectKey.startsWith("training:") ? origin : undefined;
  }
  async function charts(context:{sessionId:string;turnId:string},raw:unknown) {
    const input=z.object({ids:z.array(z.string().min(1)).min(1).max(8),operationId:z.string().min(1).max(200)}).strict().parse(raw);
    if(new Set(input.ids).size!==input.ids.length)throw new Error("Select each retained Experiment once.");
    const session=await deps.store.getSession(context.sessionId);
    if(!session || session.systemKind || session.workspaceKind==="sandbox")throw new Error("The chart conversation is unavailable.");
    const runs=await Promise.all(input.ids.map(async id=>{
      const result=await dispatch("experiment",{action:"result",payload:{id}}) as {summary:ChatResourceSummary;view:ChatExperimentView};
      return {view:result.view,summary:result.summary};
    }));
    const execution={session,turnId:context.turnId,callId:"experiment-chart-"+input.operationId,signal:new AbortController().signal};
    const preview=await deps.visuals.preview(execution,{html:chatExperimentReport(runs)});
    return {visual:await deps.visuals.render(execution,{previewId:preview.previewId,title:"Experiment results"})};
  }
  async function publishResourceSession(sessionId?: string) {
    if (!sessionId) return;
    const session = await deps.store.getSession(sessionId);
    if (session) await deps.append(event({ sessionId, name: "session.updated", source: "server", data: { session } }));
  }
  async function benchmarkOrigin(sessionId: string) {
    const session = await deps.store.getSession(sessionId);
    const resource = SessionResourceDraftSchema.safeParse(session?.metadata?.resourceDraft).data;
    const scope = resource?.kind === "benchmark"
      ? chatExperimentContext(session?.metadata).scopes.find(item => item.draft?.id === resource.id) : undefined;
    const version = scope?.managedBenchmarkVersions?.candidate ?? resource?.benchmarkVersion;
    if (!scope || version?.location !== "cloud")
      throw new Error("Open the originating Benchmark for this saved Model version.");
    const { teamId, owner } = await authorizeHostedBenchmarkVersion(version, deps.access);
    return { scope, owner: { teamId, ...owner } };
  }
  async function request(kind:"dataset"|"experiment",raw:unknown) {
    const envelope = z.object({context:z.object({sessionId:z.string().min(1),turnId:z.string().min(1)}).optional(),invocationToken:z.string().optional(),projectDraftSessionId:z.string().min(1).max(256).optional()}).passthrough().parse(raw);
    const {context:requestedContext,invocationToken,projectDraftSessionId,...input} = envelope;
    const context = invocationToken ? await deps.resolveInvocation!(invocationToken) : requestedContext;
    if (kind === "experiment" && input.action === "local_adapter_benchmark") {
      if (context) throw new Error("Open the desktop Benchmark review to use this local adapter.");
      const command = z.object({ operation: z.string(), sessionId: z.string() }).parse(input.payload);
      const link = command.operation === "start"
        ? await prepareCreatedResourceLink(kind, input.action, input.payload, await deps.store.getSession(command.sessionId))
        : null;
      const result = await (await import("../evaluations/chat-local-adapter-benchmark.js")).handleLocalAdapterBenchmark({
        store: deps.store, home: deps.home, scopes, experiments, onReviewed: publishResourceSession,
      }, input.payload);
      await link?.(result);
      return result;
    }
    if (kind === "dataset" && input.action === "next_step") return nextSteps.request(input.payload, context);
    if (kind === "dataset" && input.action === "context_sync_draft") {
      const query = z.object({ sessionId: z.string().min(1), scopeId: z.string().min(1),
        expectedRevision: z.number().int().positive() }).strict().parse(input.payload);
      if (context && context.sessionId !== query.sessionId) throw new Error("The Benchmark belongs to another conversation.");
      return browser.syncLocalDraft(query.sessionId, query.scopeId, query.expectedRevision);
    }
    if (kind === "dataset" && input.action === "context_recover_benchmark") {
      if (context) throw new Error("Open the Benchmark editor to recover the prepared version.");
      const query = z.object({ sessionId:z.string().min(1),revision:z.number().int().positive(),
        versionHash:z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.payload);
      const { owner } = await benchmarkOrigin(query.sessionId);
      return cloud.recoverBenchmark({ ...query, owner });
    }
    if (kind === "dataset" && input.action === "context_bind_benchmark") {
      if (context) throw new Error("Bind the reviewed candidate from the Benchmark editor.");
      const query = z.object({ sessionId: z.string().min(1), preparationId: z.string().min(1).max(200),
        revision: z.number().int().positive(), versionHash:z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().parse(input.payload);
      const { scope, owner } = await benchmarkOrigin(query.sessionId);
      const exactRevision = scope.draftRevision === query.revision;
      const session = await deps.store.getSession(query.sessionId);
      const link = await prepareCreatedResourceLink("experiment", input.action, input.payload, session);
      const project = await deps.hostedProjectDestination?.(session);
      const result = await cloud.bindBenchmark({ ...query, owner, draft: exactRevision ? scope.draft : undefined,
        versions: exactRevision ? scope.managedBenchmarkVersions : undefined, projectId: project?.id });
      await link?.(result);
      return result;
    }
    if (kind === "dataset" && input.action === "context_benchmark_sampling") {
      if (context) throw new Error("Check sampling support from the Benchmark prompt.");
      const versions = ManagedBenchmarkVersionsSchema.parse(input.payload);
      const verified = await readManagedBenchmarkVersions(versions, deps.access);
      return { supported: await readManagedBenchmarkSampling(verified, deps.access) };
    }
    if (kind === "dataset" && input.action === "context_prepare_benchmark") {
      if (context) throw new Error("Choose saved Model versions from the Benchmark prompt.");
      const query = ManagedBenchmarkReviewSchema.extend({
        sessionId: z.string().min(1), target: ChatContextTargetSchema,
      }).parse(input.payload);
      if (query.target.sessionId !== query.sessionId || !query.target.scopeId)
        throw new Error("The Benchmark belongs to another conversation.");
      const [selected, session] = await Promise.all([browser.resolve(query.target), deps.store.getSession(query.sessionId)]);
      if (!selected.localDraft || selected.draft?.operationType !== "evaluate" || selected.benchmarkVersion?.location === "local")
        throw new Error("Open the originating Benchmark to choose saved Model versions.");
      const scope = chatExperimentContext(session?.metadata).scopes.find(item => item.id === query.target.scopeId);
      if (!scope?.draft || (scope.draftRevision ?? 1) !== selected.draftRevision)
        throw new Error("The Benchmark changed. Reopen it before saving these settings.");
      const versions = await readManagedBenchmarkVersions(query.versions, deps.access);
      const { candidate, baseline } = versions;
      const sampling = query.protocol?.sampling;
      if (sampling && (sampling.temperature === null || sampling.topP === null))
        throw new Error("Set both Temperature and Top P before opening review.");
      const retained = selected.draft.evaluationForm;
      const retainedOverride = sampling === undefined && retained?.executionLocation === "hosted" && retained.form.mode === "model" &&
        ((retained.form.temperature ?? 0) !== 0 || (retained.form.topP ?? 1) !== 1);
      if ((sampling || retainedOverride) && !await readManagedBenchmarkSampling(versions, deps.access))
        throw new Error("Clear sampling overrides or choose saved Model versions that support them.");
      const previousDatasetEdits = scope.managedBenchmarkDatasetEdits;
      const changes = planManagedBenchmarkDataset(query, {
        release: retained?.executionLocation === "hosted" && retained.form.mode === "model" ? retained.form.release : null,
        saved: Boolean(scope.draftSave), edits: previousDatasetEdits,
      });
      const dataset = changes ? await readManagedBenchmarkDataset(query, deps.access, changes) : undefined;
      await scopes.setManagedBenchmarkVersions(query.sessionId, query.target.scopeId, {
        expectedRevision: query.expectedRevision, name: query.name, budget: query.budget, seed: query.seed,
        dataset, outputTokens: query.outputTokens, protocol: query.protocol,
        ...(changes && query.datasetEdits ? { datasetEdits: {
          previous: previousDatasetEdits, applied: { ...previousDatasetEdits, ...query.datasetEdits },
        } } : {}),
        versions: ManagedBenchmarkVersionsSchema.parse({ candidate: candidate.pin, ...(baseline ? { baseline: baseline.pin } : {}) }),
        model: { source: "trained", label: candidate.model.name, baseModel: candidate.version.request.baseModel,
          inferenceModelId: null, trainedVersion: candidate.version },
      });
      await publishResourceSession(query.sessionId);
      return { selection: await browser.resolve(query.target) };
    }
    if (kind === "dataset" && input.action === "context_decision_sources") {
      const owner = ActivationExperimentAccountSchema.parse(input.payload);
      const access = await deps.access();
      if (!hasModelSetupAccess(owner, access)) throw new Error("Choose the workspace that owns the saved Decision Models.");
      const versions = await listManagedSavedModelVersions(deps.store, access);
      if (!hasModelSetupAccess(owner, await deps.access())) throw new Error("The active Model workspace changed.");
      return { owner, sources: versions.flatMap(({ project, version }) =>
        version.schemaVersion === "openpond.decisionModelVersion.v1" && version.ownerUserId === owner.actorId
          ? [{ modelProjectId: project.id, versionHash: version.contentHash, label: project.name }] : []) };
    }
    if (kind === "dataset" && ["context_catalog", "context_resolve", "context_inputs", "context_runs", "context_select", "context_selection", "context_save_draft"].includes(String(input.action))) {
      const query = z.object({ sessionId: z.string().min(1).optional(), target: z.unknown().optional(), newExperiment: z.boolean().optional(), sourceDraftId: z.string().min(1).max(240).optional(), modelTrainingReview: z.boolean().optional(),
        modelReviewOwner: z.object({ actorId: z.string().min(1).max(240), teamId: z.string().min(1).max(240), apiOrigin: z.url().max(2000) }).strict().optional(),
        update: z.unknown().optional(), draftCursor: z.string().min(1).max(2000).optional(), source: z.enum(["all", "local", "device", "models", "drafts"]).optional(), cursor: z.string().min(1).max(2000).optional() }).strict().parse(input.payload ?? {});
      if (input.action === "context_save_draft") {
        const saved = await browser.updateDraft(query.sessionId, query.target, query.update);
        await publishResourceSession(query.sessionId);
        return saved;
      }
      if (input.action === "context_catalog") return browser.catalog(true, query.sessionId, query.draftCursor, query.source);
      if (input.action === "context_runs") return browser.runs(query.target, query.cursor);
      if (input.action === "context_inputs") return browser.inputs(query.target);
      if (input.action === "context_resolve") return { selection: await browser.resolve(query.target) };
      if (input.action === "context_select") {
        const selection = await browser.select(query.target ?? null, query.sessionId, query.newExperiment, query.sourceDraftId, query.modelTrainingReview, query.modelReviewOwner);
        await publishResourceSession(query.sessionId);
        return { selection };
      }
      return { selection: query.sessionId ? await browser.current(query.sessionId) : null };
    }
    if (kind === "experiment" && input.action === "attach_weight_space") {
      if (!context) throw new Error("An editing-session attachment requires its originating chat invocation.");
      const ref = z.object({id:z.string().min(1),teamId:z.string().min(1),apiOrigin:z.url()}).strict().parse(input.payload);
      const selected = await readChatWeightSpace({kind:"weight_space_session",location:"cloud",...ref},deps.access);
      await scopes.attachWeightSpace(context.sessionId,context.turnId,{...ref,actorId:selected.weightSpace.ownerUserId,name:selected.weightSpace.name});
      return {weightSpace:selected.weightSpace};
    }
    if (kind === "experiment" && (input.action === "link_hosted_project_resource" || input.action === "hosted_project_destination")) {
      if (!invocationToken || !context) throw new Error("Project operations require the originating chat invocation.");
      const session = await deps.store.getSession(context.sessionId);
      const origin = readSessionProjectOrigin(session);
      const destination = input.action === "hosted_project_destination";
      if (!origin?.projectKey.startsWith("training:")) return destination ? { projectId: null } : { linked: false };
      const id = z.string().min(1).max(240);
      const { apiOrigin, teamId, projectResource } = z.object({ apiOrigin: z.url(), teamId: id,
        projectResource: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("model"), id }).strict(),
          z.object({ kind: z.literal("dataset"), id, release: TasksetCatalogReleaseRefSchema }).strict(),
        ]).optional(),
      }).strict().parse(input.payload);
      const access = await deps.access();
      if (teamId !== access.teamId || apiOrigin !== new URL(access.apiBaseUrl).origin || origin.scope.actorId !== access.actorId || origin.scope.teamId !== teamId)
        throw new Error("Resource belongs to another Project account or workspace.");
      if (destination) {
        const project = await deps.hostedProjectDestination?.(session);
        if (!project || project.teamId !== teamId) throw new Error("The Project destination is unavailable.");
        return { projectId: project.id };
      }
      if (!projectResource || !deps.prepareProjectLink) throw new Error("A hosted resource is required for Project linking.");
      let label: string;
      if (projectResource.kind === "dataset") {
        const client = new OpenPondDatasetWorkspaceClient({ baseUrl: apiOrigin, apiKey: access.token, teamId });
        const published = await client.get(projectResource.id, AbortSignal.timeout(10_000));
        const release = published.publication?.release;
        if (release?.id !== projectResource.release.id || release.revision !== projectResource.release.revision ||
          release.contentHash !== projectResource.release.contentHash) throw new Error("The published Dataset revision changed before Project linking.");
        label = published.workspace.draft.name;
      } else {
        const { model } = await browser.resolve({ kind: "model", id: projectResource.id, location: "cloud", teamId, apiOrigin });
        if (!model) throw new Error("The hosted Model is unavailable.");
        label = model.name;
      }
      const operation = projectResource.kind === "dataset" ? projectResource.release.contentHash : context.turnId;
      const link = await deps.prepareProjectLink(origin, operation);
      const invalidate = deps.captureProjectCatalogInvalidation?.(projectResource.kind === "dataset" ? ["datasets", "releasedDatasets"] : ["models", "trainingExecutions"]);
      await link({ kind: projectResource.kind, location: "hosted", id: projectResource.id, label });
      await invalidate?.().catch(() => undefined);
      return { linked: true };
    }
    if (kind === "experiment" && input.action === "attach_model") {
      if (!context) throw new Error("Model attachment requires its originating chat invocation.");
      const ref = z.object({modelProjectId:z.string().min(1),teamId:z.string().min(1),apiOrigin:z.url()}).strict().parse(input.payload);
      const access = await deps.access();
      if (ref.teamId !== access.teamId || ref.apiOrigin !== new URL(access.apiBaseUrl).origin) throw new Error("Model belongs to another account.");
      const selected = await browser.resolve({kind:"model",id:ref.modelProjectId,location:"cloud",teamId:ref.teamId,apiOrigin:ref.apiOrigin});
      const current = await deps.access();
      if (current.actorId !== access.actorId || current.teamId !== access.teamId || current.apiBaseUrl !== access.apiBaseUrl || !selected.model)
        throw new Error("Account changed before the Model was attached.");
      await scopes.attachModel(context.sessionId,context.turnId,{id:selected.model.id,teamId:access.teamId,actorId:access.actorId,apiOrigin:ref.apiOrigin},selected.model.name);
      await deps.append({id:randomUUID(),name:"workspace_action_result",source:"server",sessionId:context.sessionId,turnId:context.turnId,timestamp:new Date().toISOString(),action:"chat_resource",status:"completed",data:{modelAttachment:ref}});
      return {model:selected.model};
    }
    if (kind === "experiment" && input.action === "training_cards") {
      if (context) throw new Error("Training cards are read by the Desktop workspace.");
      return trainingCards.read(input.payload);
    }
    if (kind === "experiment" && input.action === "stop_training_card") {
      if (context) throw new Error("Confirm this stop in the Desktop workspace.");
      const invalidate = deps.captureProjectCatalogInvalidation?.(["trainingExecutions"]);
      const stopped = await trainingCards.stop(input.payload);
      await invalidate?.().catch(() => undefined);
      return stopped;
    }
    if (kind === "experiment" && input.action === "attach_training_operation") {
      if (!context) throw new Error("Training attachment requires the originating chat invocation.");
      return trainingCards.attachOperation(context, input.payload);
    }
    if (kind === "experiment" && ["attach_training", "read_training"].includes(String(input.action))) {
      const ref = z.object({jobId:z.string().min(1).optional(),modelRunId:z.string().min(1).optional(),location:z.enum(["local","cloud"]).default("local"),apiOrigin:z.url().optional(),teamId:z.string().min(1).optional(),chatSummary:z.boolean().optional()}).strict()
        .refine(value=>Boolean(value.jobId || value.modelRunId),"Provide a training job or Model Run ID.").parse(input.payload);
      if (input.action === "attach_training" && !context) throw new Error("Training attachment requires the originating chat invocation.");
      const access = await deps.access();
      if (ref.location === "cloud" && (!ref.jobId || !ref.apiOrigin || !ref.teamId)) throw new Error("Hosted training requires its job, API origin and workspace.");
      const training = ref.location === "cloud"
        ? await readChatHostedTrainingAttachment(access,{jobId:ref.jobId!,apiOrigin:ref.apiOrigin!,teamId:ref.teamId!})
        : await readChatTrainingAttachment(deps.store,ref,{teamId:access.teamId,actorId:access.actorId});
      if (context && input.action === "attach_training") {
        const state = await scopes.attachTraining(context.sessionId, context.turnId, training);
        const scope = chatResourceWorkspaces(state).find(scope => scope.training?.some(item =>
          chatTrainingAttachmentKey(item) === chatTrainingAttachmentKey(training)));
        await trainingCards.attachJob(access, context, training, scope?.name || "Training run", ref.chatSummary);
      }
      return {training};
    }
    if(kind==="dataset" && input.action==="resource_index") {
      const links=await deps.store.chatResourceLinks({});
      const unique=new Map<string,ChatResourceSummary>();
      const access=links.some(link=>link.summary.owner) ? await deps.access() : null;
      const visible=links.filter(link=>!link.summary.owner || link.summary.owner.teamId===access?.teamId && link.summary.owner.actorId===access?.actorId);
      // Sidebar badges need only the authorized session IDs. Avoid loading
      // every local dataset and constructing its full summary on each poll.
      if (input.view === "sessions") {
        return { links: [...new Set(visible.map(link => link.sessionId))].map(sessionId => ({ sessionId })) };
      }
      for(const link of visible)unique.set(link.summary.kind+":"+link.summary.id,link.summary);
      for(const record of await deps.store.listLocalDatasetListings())unique.set("dataset:"+record.workspace.draft.id,localDatasetSummary(record));
      return {resources:[...unique.values()],links:visible.map(link=>({sessionId:link.sessionId,key:link.summary.kind+":"+link.summary.id}))};
    }
    if (kind === "dataset" && ["context","set_destination","set_model","set_focus","create_scope","select_scope","rename_scope"].includes(String(input.action))) {
      const query = z.object({sessionId:z.string().min(1),kind:z.enum(["dataset","experiment","grader"]).optional(),id:z.string().nullable().optional(),revision:z.number().int().positive().optional(),operationId:z.string().min(1).max(240).optional(),focusOnly:z.boolean().optional(),scopeId:z.string().min(1).optional(),graderId:z.string().min(1).nullable().optional(),name:z.string().optional(),evaluationModel:z.string().min(1).max(500).optional(),executionLocation:z.enum(["local","cloud"]).optional(),expectedSelectionVersion:z.number().int().nonnegative().optional(),visualPublicationId:z.string().optional()}).strict().parse(context ? {...input.payload as object,sessionId:context.sessionId} : input.payload);
      const session = await deps.store.getSession(query.sessionId);
      if (!session || session.systemKind || session.workspaceKind === "sandbox") throw new Error("This conversation cannot use installation-local resource focus.");
      if(query.visualPublicationId)await deps.visuals.read(session.id,query.visualPublicationId);
      const datasetChoices = input.action === "context" && !query.focusOnly ? (await deps.store.listLocalDatasetListings()).map(localDatasetSummary) : [];
      const experimentChoices:ChatResourceSummary[] = [];
      if (input.action === "context" && !query.focusOnly || query.kind === "experiment") {
      const page = await experiments.service.list({teamId:experiments.scope}) as {items:import("@openpond/contracts").LocalExperimentRecord[]};
      const localChoices = await Promise.all(page.items.map(record=>experiments.summary(record)));
      const linkedTeam = team ? (await deps.store.chatResourceLinks({sessionId:session.id,kind:"experiment"})).filter(link=>link.summary.owner) : [];
      const ownedChoices:ChatResourceSummary[]=[];
      for(const link of new Map(linkedTeam.map(link=>[link.summary.id,link])).values()) {
        try {const current=await team!.inspect(link.summary.owner!,link.summary.id);
          if(!ownedChoices.some(summary=>summary.id===current.summary.id))ownedChoices.push(current.summary);
        } catch {/* Records from a previous account are not choices in the active account. */}
      }
      const linkedProfiles=(await deps.store.chatResourceLinks({sessionId:session.id,kind:"experiment"})).filter(link=>link.summary.profileRef);
      const profileChoices:ChatResourceSummary[]=[];
      if(profile)for(const link of new Map(linkedProfiles.map(link=>[link.summary.id,link])).values()) {
        try {profileChoices.push((await profile.inspect(link.summary.id,link.summary.profileRef)).summary);}catch {/* The selected Profile owns these choices. */}
      }
      experimentChoices.push(...localChoices,...ownedChoices,...profileChoices,...await cloud.list());
      }
      let scopeContext = chatExperimentContext(session.metadata);
      const resourceDraft = SessionResourceDraftSchema.safeParse(session.metadata?.resourceDraft).data;
      const draftScope = resourceDraft?.kind === "benchmark" ? scopeContext.scopes.find(scope => scope.draft?.id === resourceDraft.id) : undefined;
      const version = draftScope?.managedBenchmarkVersions?.candidate ?? resourceDraft?.benchmarkVersion;
      if (version?.location === "cloud") {
        if (draftScope && (input.action === "context" || query.scopeId === draftScope.id || scopeContext.activeScopeId === draftScope.id)) {
          const visible = await authorizeHostedBenchmarkVersion(version, deps.access).then(() => true).catch(() => false);
          if (!visible) {
            if (input.action !== "context") throw new Error("Choose the OpenPond account and workspace that owns this Benchmark.");
            scopeContext.scopes = scopeContext.scopes.filter(scope => scope.id !== draftScope.id);
            if (scopeContext.activeScopeId === draftScope.id) scopeContext.activeScopeId = null;
          }
        }
      }
      if (input.action === "context" && scopeContext.scopes.some(scope => scope.modelSetupOwner)) {
        const access = await deps.access().catch(() => null);
        scopeContext.scopes = scopeContext.scopes.filter(scope =>
          !scope.modelSetupOwner || hasModelSetupAccess(scope.modelSetupOwner, access));
        if (!chatResourceWorkspaces(scopeContext).some(scope => scope.id === scopeContext.activeScopeId))
          scopeContext.activeScopeId = null;
      }
      // Rehydrate saved training references from their owner and hide records
      // admitted by a different account. Persisted scope snapshots are not
      // authorization and are not a live status source.
      async function refreshTraining(state:typeof scopeContext) {
        if (!chatResourceWorkspaces(state).some(scope=>scope.training?.length)) return;
        const access = await deps.access().catch(()=>null);
        for (const scope of chatResourceWorkspaces(state)) {
          const visible = [];
          for (const reference of scope.training ?? []) {
            if (!access || reference.owner.teamId !== access.teamId || reference.owner.actorId !== access.actorId) continue;
            if (reference.location === "cloud" && new URL(reference.apiOrigin).origin !== new URL(access.apiBaseUrl).origin) continue;
            try { visible.push(reference.location === "cloud"
              ? await readChatHostedTrainingAttachment(access,{jobId:reference.jobId,apiOrigin:reference.apiOrigin,...reference.owner})
              : await readChatTrainingAttachment(deps.store,{jobId:reference.jobId},{teamId:access.teamId,actorId:access.actorId})); }
            catch (error) {
              // A hosted outage must not look like a successful empty result.
              // The client retains the previous focus and displays the error.
              if (reference.location === "cloud") throw error;
            }
          }
          scope.training = visible;
          if (!visible.some(reference=>chatTrainingAttachmentKey(reference)===scope.selectedTrainingKey)) scope.selectedTrainingKey = null;
        }
      }
      await refreshTraining(scopeContext);
      const sourceTurn=context ? await deps.store.getTurn(context.turnId) : null;
      if(context && input.action!=="context") {
        const version=sourceTurn?.metadata.chatExperimentSelectionVersion;
        if(typeof version==="number")query.expectedSelectionVersion=version;
        else if(sourceTurn && scopeContext.selectedAt && scopeContext.selectedAt>sourceTurn.startedAt)throw new Error("Resource focus changed after this turn began. Continue from the current selection.");
        else query.expectedSelectionVersion=scopeContext.selectionVersion;
      }
      const focusFor = (state:typeof scopeContext) => {
        const scope = chatResourceWorkspaces(state).find(candidate=>candidate.id===state.activeScopeId);
        return {dataset:scope?.dataset ?? null,experiment:scope?.runs.find(run=>run.id===scope.selectedRunId) ?? null};
      };
      let focus = focusFor(scopeContext);
      async function verifyOwner(dataset:ChatResourceSummary) {
        if(dataset.profileRef) {
          if(!profile)throw new Error("Profile experiment association is unavailable.");
          await profile.authorize(dataset.profileRef);
        }
        if(!dataset.owner)return;
        const access=await deps.access();
        if(access.teamId!==dataset.owner.teamId || access.actorId!==dataset.owner.actorId)throw new Error("Select the account and workspace that own this dataset pin.");
      }
      async function gradersFor(dataset:ChatResourceSummary|null) {
        if(!dataset)return [];
        if(dataset.profileRef || dataset.owner) {
          await verifyOwner(dataset);
          if(focus.experiment?.profileRef && profile)return (await profile.inspect(focus.experiment.id,focus.experiment.profileRef)).inputs.filter(resource=>resource.kind==="grader");
          if(focus.experiment?.owner && team)return (await team.inspect(focus.experiment.owner,focus.experiment.id)).inputs.filter(resource=>resource.kind==="grader");
          return chatResourceWorkspaces(scopeContext).find(scope=>scope.id===scopeContext.activeScopeId)?.graders.filter(grader=>grader.datasetId===dataset.id && grader.datasetRevision===dataset.revision) ?? [];
        }
        return localGraderSummaries(await datasets.readListing(dataset.id,dataset.revision)).map(grader=>({...grader,rows:[]}));
      }
      async function selectedFocus(state:typeof scopeContext) {
        await refreshTraining(state);
        if(context)await deps.store.updateTurn(context.turnId,current=>({...current,metadata:{...current.metadata,
          chatExperimentScopeId:state.activeScopeId,chatExperimentSelectionVersion:state.selectionVersion}}));
        return {...focusFor(state),scopeContext:state};
      }
      if (input.action === "set_destination") {
        if (!query.executionLocation) throw new Error("Choose Local or Hosted execution.");
        if (query.executionLocation === "cloud" && (focus.dataset?.owner || focus.dataset?.profileRef)) throw new Error("Hosted execution for this resource owner is not available in these controls.");
        scopeContext = await scopes.select(session.id,{executionLocation:query.executionLocation,expectedSelectionVersion:query.expectedSelectionVersion});
        return selectedFocus(scopeContext);
      }
      if (input.action === "set_model") {
        const catalog = await experiments.request({action:"models"}) as {models:{providerId:string;id:string}[]};
        if (!query.evaluationModel || !catalog.models.some(model=>`${model.providerId}/${model.id}`===query.evaluationModel)) throw new Error("The selected evaluation model is unavailable. Refresh the model choices.");
        scopeContext = await scopes.select(session.id,{evaluationModel:query.evaluationModel,expectedSelectionVersion:query.expectedSelectionVersion});
        return selectedFocus(scopeContext);
      }
      if (input.action === "create_scope") {
        if (!query.operationId) throw new Error("Creating an experiment scope requires a stable operationId.");
        scopeContext = await scopes.create(session.id,query.operationId,query.expectedSelectionVersion,query.graderId,await gradersFor(focus.dataset));
        return selectedFocus(scopeContext);
      }
      if (input.action === "select_scope" || input.action === "rename_scope") {
        if (!query.scopeId) throw new Error("Select an experiment scope.");
        scopeContext = await scopes.select(session.id,{scopeId:query.scopeId,...input.action === "rename_scope" ? {name:z.string().trim().min(1).max(500).parse(query.name)} : {},expectedSelectionVersion:query.expectedSelectionVersion});
        if (input.action === "rename_scope") await publishResourceSession(session.id);
        return selectedFocus(scopeContext);
      }
      if (input.action === "context") {
        if(focus.experiment?.profileRef && profile)focus={...focus,experiment:(await profile.inspect(focus.experiment.id,focus.experiment.profileRef)).summary};
        if(focus.experiment?.owner && team)focus={...focus,experiment:(await team.inspect(focus.experiment.owner,focus.experiment.id)).summary};
        if(focus.experiment?.location==="local" && !focus.experiment.owner && !focus.experiment.profileRef) {
          const record=await deps.store.readLocalExperimentRecord(experiments.scope,focus.experiment.id);
          focus={...focus,experiment:record ? await experiments.summary(record) : null};
        }
        if(focus.dataset?.owner || focus.dataset?.profileRef)await verifyOwner(focus.dataset);
        if(focus.dataset && !focus.dataset.owner && !focus.dataset.profileRef) {const pinned=await deps.store.readLocalDatasetListing(focus.dataset.id,focus.dataset.revision);focus={...focus,dataset:pinned ? localDatasetSummary(pinned) : null};}
        const graders = await gradersFor(focus.dataset);
        if (query.focusOnly) {
          const selected = await browser.current(session.id);
          return {focus:{...focus,scopeContext},selection:selected ? {
            target:selected.target,label:selected.label,detail:selected.detail,...selected.model ? {model:selected.model} : {},
          } : null,graders};
        }
        return {focus:{...focus,scopeContext},datasets:datasetChoices,experiments:experimentChoices,graders};
      }
      if (!query.kind) throw new Error("Select the resource focus kind.");
      if (query.kind === "grader") {
        scopeContext = await scopes.select(session.id,{scopeId:query.scopeId,graders:await gradersFor(focus.dataset),graderId:query.id ?? null,expectedSelectionVersion:query.expectedSelectionVersion});
        return selectedFocus(scopeContext);
      }
      if (query.kind === "dataset") {
        const sameOwnerPin = (focus.dataset?.owner || focus.dataset?.profileRef) && query.id === focus.dataset.id && query.revision === focus.dataset.revision;
        const dataset = sameOwnerPin ? focus.dataset : query.id ? localDatasetSummary(await datasets.readListing(query.id,query.revision)) : null;
        if(dataset?.owner || dataset?.profileRef)await verifyOwner(dataset);
        if (query.id && !dataset) throw new Error("Local Dataset was not found.");
        focus = {dataset:dataset ?? null,experiment:dataset && focus.experiment && focus.experiment.datasetId === dataset.id && focus.experiment.datasetRevision === dataset.revision ? focus.experiment : null};
      } else {
        const experiment = query.id ? experimentChoices.find(e=>e.id === query.id) : null;
        if (query.id && !experiment) throw new Error("Local Experiment was not found.");
        const associated=experiment?.profileRef && profile ? (await profile.inspect(experiment.id,experiment.profileRef)).inputs.find(resource=>resource.kind==="dataset") : experiment?.owner && team ? (await team.inspect(experiment.owner,experiment.id)).inputs.find(resource=>resource.kind==="dataset") : null;
        const pinned = !experiment?.owner && !experiment?.profileRef && experiment?.datasetId ? await deps.store.readLocalDatasetListing(experiment.datasetId,experiment.datasetRevision) : null;
        focus = {experiment:experiment ?? null,dataset:associated ?? (pinned ? localDatasetSummary(pinned) : null)};
      }
      const graders = await gradersFor(focus.dataset);
      scopeContext = await scopes.select(session.id,{scopeId:query.scopeId,dataset:focus.dataset,graders,...focus.experiment ? {run:focus.experiment} : {},expectedSelectionVersion:query.expectedSelectionVersion,operationId:query.operationId,visualPublicationId:query.visualPublicationId});
      return selectedFocus(scopeContext);
    }
    if (context) {
      const [session,turn] = await Promise.all([deps.store.getSession(context.sessionId),deps.store.getTurn(context.turnId)]);
      if (!session || session.systemKind || session.workspaceKind === "sandbox" || turn?.sessionId !== session.id) throw new Error("Resource action belongs to an unavailable conversation response.");
    }
    if(kind==="experiment" && input.action==="improve") {
      if(!deps.improve)throw new Error("The qualified Improve owner is unavailable.");
      return deps.improve(input.payload);
    }
    if(kind==="experiment" && input.action==="charts") {
      if(!context)throw new Error("HTML charts require a conversation response; retained results remain available through result.");
      return charts(context,input.payload);
    }
    const sourceSessionId = context?.sessionId ?? projectDraftSessionId;
    const sourceSession = sourceSessionId ? await deps.store.getSession(sourceSessionId) : null;
    const link = await prepareCreatedResourceLink(kind, input.action, input.payload, sourceSession);
    const result = await dispatch(kind,input,undefined,context?.turnId,capturedProjectOrigin(sourceSession));
    await link?.(result);
    // Discovery opens dataset browsing without allocating an experiment or selecting a record.
    if (context && input.action === "list") {
      const before = chatExperimentContext((await deps.store.getSession(context.sessionId))?.metadata);
      const state = await scopes.ensure(context.sessionId);
      await deps.store.updateTurn(context.turnId, turn => {
        const opened = !before.activeScopeId && state.selectionVersion === before.selectionVersion + 1;
        const unchanged = state.selectionVersion === before.selectionVersion && (!state.selectedAt || state.selectedAt <= turn.startedAt);
        if (turn.metadata.chatExperimentScopeId || (!opened && !unchanged)) return turn;
        return {...turn, metadata:{...turn.metadata, chatExperimentScopeId:state.activeScopeId, chatExperimentSelectionVersion:state.selectionVersion}};
      });
      await deps.append({id:randomUUID(),name:"workspace_action_result",source:"server",sessionId:context.sessionId,
        turnId:context.turnId,timestamp:new Date().toISOString(),action:"chat_resource",status:"completed",data:{discovery:true}});
    }
    if (context && result && typeof result === "object") {
      const object = result as Record<string,unknown>;
      const summaries = attachedSummaries(input.action,object);
      for (const summary of summaries) await emit(context.sessionId,context.turnId,summary, !["read","read_grader","list_graders"].includes(String(input.action)));
      if (kind === "experiment" && typeof input.action === "string" && ["run","run_cloud"].includes(input.action)) for (const summary of summaries) void wait(summary.id).then(async result=> {
        const updated = result as {summary:ChatResourceSummary};
        await emit(context.sessionId,context.turnId,{...updated.summary,datasetId:summary.datasetId,datasetRevision:summary.datasetRevision});
      }).catch(()=>{});
    }
    return result;
  }
  const execute:ChatResourceAction = async(context,kind,payload)=> {
    const action = payload.action;
    if (kind === "dataset" && action === "next_step") return nextSteps.request(payload.payload, {sessionId:context.session.id,turnId:context.turnId});
    if(kind==="experiment" && action==="improve") {
      if(!deps.improve)throw new Error("The qualified Improve owner is unavailable.");
      return deps.improve(payload.payload);
    }
    if(kind==="experiment" && action==="charts")return charts({sessionId:context.session.id,turnId:context.turnId},payload.payload);
    let authorOperationId:string | undefined;
    if (kind === "dataset" && ["create","import","import_source"].includes(String(action))) {
      const ownerId = await deps.store.localResourceOwnerId();
      const details = payload.payload as Record<string,unknown> | undefined;
      const operationId = action === "import_source" && typeof details?.operationId === "string" ? details.operationId : typeof payload.operationId === "string" ? payload.operationId : context.callId;
      authorOperationId=operationId;
      payload = action === "import_source" ? {...payload,payload:{...details,operationId}} : {...payload,operationId};
      const scaffold:ChatResourceSummary = {kind:"dataset",id:`dataset-${contentHash([ownerId,operationId]).slice(0,40)}`,revision:1,name:typeof details?.name === "string" ? details.name : "New dataset",state:action === "create" ? "Creating" : "Importing",taskCount:0,graderCount:0,rows:[]};
      await emit(context.session.id,context.turnId,scaffold);
    }
    const link = await prepareCreatedResourceLink(kind, action, payload.payload, context.session);
    let result:unknown;
    try { result = await dispatch(kind,payload,context.signal,context.turnId,capturedProjectOrigin(context.session)); }
    catch (error) {
      if (kind === "dataset" && authorOperationId) {
        const ownerId = await deps.store.localResourceOwnerId();
        const id = `dataset-${contentHash([ownerId,authorOperationId]).slice(0,40)}`;
        const saved = await deps.store.readLocalDataset(id);
        await emit(context.session.id,context.turnId,saved ? localDatasetSummary(saved) : {kind:"dataset",id,revision:1,name:"New dataset",state:context.signal.aborted ? "Cancelled" : "Failed",taskCount:0,graderCount:0,rows:[]});
      }
      throw error;
    }
    await link?.(result);
    const object = result && typeof result === "object" ? result as Record<string,unknown> : {};
    const summaries = attachedSummaries(action,object);
    for (const summary of summaries) await emit(context.session.id,context.turnId,summary, !["read","read_grader","list_graders"].includes(String(action)));
    if (kind === "experiment" && typeof action === "string" && ["run","run_cloud"].includes(action)) {
      for (const summary of summaries) void wait(summary.id).then(async result=> {
        const updated = result as {summary:ChatResourceSummary};
        await emit(context.session.id,context.turnId,{...updated.summary,datasetId:summary.datasetId,datasetRevision:summary.datasetRevision});
      }).catch(() => {});
    }
    return result;
  };
  return {datasets,experiments,request,execute,
    createTrainingWatcher: (enqueue: Parameters<typeof createChatTrainingWatcher>[0]["enqueue"], warn: (message: string) => void) =>
      createChatTrainingWatcher({ store: deps.store, access: deps.access, cards: trainingCards, enqueue, warn }),
    assertTrainingWatch: async (raw: unknown) => {
      const { owner, apiOrigin } = TrainingWatchOwnerSchema.parse(raw);
      const access = await deps.access();
      if (access.actorId !== owner.actorId || access.teamId !== owner.teamId || new URL(access.apiBaseUrl).origin !== apiOrigin) {
        throw new Error("The original training account or workspace is no longer active.");
      }
    },
    setProfileOwner:(owner:ReturnType<typeof createChatProfileExperiments>)=>{if(profile)throw new Error("Profile owner is already registered.");profile=owner;},
    associate:async(context:{sessionId:string;turnId:string},resources:ChatResourceSummary[])=>{for(const summary of resources)await emit(context.sessionId,context.turnId,summary);},
    teamRequest:deviceExperimentReads(experiments,team.request),close:async()=>{cloud.close();await sync.close();await experiments.service.close();}};
}
