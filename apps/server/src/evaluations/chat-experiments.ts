import { localDatasetSummary } from "../training/local-dataset-service.js";
import type { ChatExperimentView } from "./chat-cloud-experiments.js";
import { compareExperiments } from "@openpond/evals/experiments";
import { z } from "zod";
import { contentHash } from "@openpond/harness";
import { LocalExperimentRunSchema, type ChatResourceSummary, type LocalExperimentRecord, type LocalExperimentResult } from "@openpond/contracts";
import { BenchmarkRunPinSchema, type BenchmarkRunPin, type ResourceSetupDraft } from "@openpond/contracts/resource-setup";
import { createLocalExperimentService } from "./local-experiment-service.js";
import { createLocalInferenceOwner, type LocalInferenceState } from "./local-experiment-local-inference.js";
import { createClaudeCodeOwner } from "./claude-code-owner.js";
import {createCodexExperimentOwner} from "./codex-experiment-owner.js";
import { createLocalExperimentEnvironment } from "./local-experiment-environment.js";
import type { SqliteStore } from "../store/store.js";
import type { createLocalDatasetService } from "../training/local-dataset-service.js";
import { loadOpenPondHostedModels,streamOpenPondHostedChatTurn } from "@openpond/runtime";
import { prepareLocalExperimentModel } from "./local-experiment-model.js";
import {readCachedTasksetPackage} from "../training/taskset-package-files.js";
import {ClaudeCodeRuntimeSchema,CodexExperimentRuntimeSchema} from "openpond-sdk/experiments";
import { DatasetSplitSchema } from "openpond-sdk/taskset-drafts";
import type { LocalAdapterBenchmarkSetup } from "openpond-sdk/training";
import { createLocalSftBenchmarkInference } from "./local-sft-benchmark-inference.js";

export function chatExperimentSummary(record:LocalExperimentRecord,result?:LocalExperimentResult):ChatResourceSummary {
  const scored = result?.cases.filter(c => c.status==="completed" && c.grade?.gradingStatus==="scored" && c.grade.score !== null) ?? [];
  const qualityFailureCount=result?.cases.filter(c=>c.status==="completed" && c.grade?.gradingStatus==="scored" && c.grade.passed===false).length ?? 0;
  const executionFailureCount=result?.cases.filter(c=>c.status==="failed" || c.status==="unknown").length ?? record.counts.failed+record.counts.unknown;
  const local = record.configuration.request.taskset;
  return {kind:"experiment",location:"local",scoreLabel:"Mean task score",id:record.id,revision:1,name:record.configuration.request.name ?? record.id,state:record.status,
    datasetId:local.id,datasetRevision:local.revision,model:`${record.model.providerId}/${record.model.modelId}`,
    taskCount:record.configuration.request.population.length,evaluatedCount:scored.length,
    failedCount:qualityFailureCount+executionFailureCount,qualityFailureCount,executionFailureCount,ungradedCount:record.configuration.request.population.length-scored.length,
    score:record.status === "completed" && scored.length === record.configuration.request.population.length ? scored.reduce((sum,c) => sum+c.grade!.score!,0)/scored.length : null,
    costUsd:record.model.providerId === "codex" || record.configuration.request.policy.kind==="hosted_chat" && record.configuration.request.policy.localRuntime?.providerId==="claude-code" && record.configuration.request.policy.localRuntime.authentication?.kind==="subscription" ? null : record.usage.costUsd,
    rows:(result?.cases ?? []).slice(0,3).map(c => ({id:c.receiptId,label:c.taskId,detail:c.error ?? c.grade?.failureClass ?? c.status,score:c.grade?.score ?? null}))};
}

export const ChatExperimentRun = z.object({datasetId:z.string().min(1),revision:z.number().int().positive(),operationId:z.string().min(1).max(120),
  maximumCostUsd:z.number().positive().max(10000),taskLimit:z.number().int().min(1).max(100).default(10),seed:z.number().int().min(0).max(2147483647).default(0),
  maxOutputTokens:z.number().int().positive().max(262144).default(1024),
  requestTimeoutMs:z.number().int().min(1000).max(300000).default(120000),
  models:z.array(z.object({providerId:z.enum(["openpond","custom-openai-compatible","claude-code","codex"]),modelId:z.string().min(1),reasoningEffort:z.enum(["low","medium","high","xhigh","max"]).optional()}).strict()).min(1).max(8),
}).strict();
const ChatLocalExperimentRun=ChatExperimentRun.extend({
  maximumCostUsd:ChatExperimentRun.shape.maximumCostUsd.optional(),
  taskLimit:z.number().int().min(1).max(1000).default(10),
  split:DatasetSplitSchema.optional(),
  datasetWorkspaceHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  toolMode:ClaudeCodeRuntimeSchema.shape.toolMode,
  jsonSchema:ClaudeCodeRuntimeSchema.shape.outputSchema,
  models:ChatExperimentRun.shape.models.element.extend({configurationHash:z.string().regex(/^[a-f0-9]{64}$/).optional()}).array().min(1).max(8),
});

export function pinLocalBenchmarkRequest(raw: unknown, setup: ResourceSetupDraft) {
  const input = ChatLocalExperimentRun.parse(raw);
  const dataset = setup.datasetRef;
  const candidate = setup.localCandidate;
  const baseline = setup.comparison ? setup.localBaseline : null;
  if (!dataset || !candidate || setup.comparison && !baseline)
    throw new Error("Select the exact local dataset and model choices before running this Benchmark.");
  if (input.datasetId !== dataset.id || input.revision !== dataset.revision)
    throw new Error("The requested dataset differs from the Benchmark setup.");
  const models = baseline ? [candidate, baseline] : [candidate];
  if (models.length !== input.models.length || input.models.some((model, index) =>
    model.providerId !== "custom-openai-compatible" || models[index]?.modelId !== model.modelId))
    throw new Error("The requested models differ from the qualified local models selected in the Benchmark setup.");
  if (setup.values.budget !== undefined && (input.maximumCostUsd ?? 0) > setup.values.budget)
    throw new Error("The requested run exceeds the Benchmark budget.");
  return {
    ...input,
    datasetWorkspaceHash: dataset.contentHash,
    ...(setup.values.samples === undefined ? {} : { taskLimit: setup.values.samples }),
    ...(setup.values.seed === undefined ? {} : { seed: setup.values.seed }),
    ...(setup.values.split === undefined ? {} : { split: setup.values.split }),
    models: input.models.map((model, index) => ({ ...model, configurationHash: models[index]!.configurationHash })),
  };
}
export function localExperimentView(evidence:LocalExperimentResult):ChatExperimentView {
  return {contentHash:evidence.contentHash,graders:"graders" in evidence.execution ? evidence.execution.graders : null,scope:"packageHash" in evidence.execution ? evidence.execution.packageHash : "",cases:evidence.cases.map(row=>({id:row.receiptId,taskId:row.taskId,seed:row.seed,status:row.status,error:row.error,output:row.output,score:row.grade?.score ?? null}))};
}
const HostedPin=z.object({actorId:z.string().min(1),teamId:z.string().min(1),apiOrigin:z.url()}).strict();
const Group = z.object({packageHash:z.string().regex(/^[a-f0-9]{64}$/),hosted:HostedPin.nullable(),
  configurations:z.array(LocalExperimentRunSchema.shape.configuration).min(1).max(8),benchmark:BenchmarkRunPinSchema.optional()}).strict();

/** Same durable evaluation service and accounting as the workspace path, with
 * an explicit installation scope and locally retained package source. */
export async function createChatExperiments(deps:{store:SqliteStore;home:string;ownerId:string;state:LocalInferenceState;datasets:ReturnType<typeof createLocalDatasetService>;
  codexStatus?:()=>Promise<import("@openpond/contracts").CodexStatus>;
  hosted?:{access:()=>Promise<{apiBaseUrl:string;actorId:string;teamId:string}>;catalog?:typeof loadOpenPondHostedModels;stream?:typeof streamOpenPondHostedChatTurn};
}) {
  const scope = await deps.store.localResourceOwnerId();
  const identity = {actorId:async()=>scope,teamId:async()=>scope};
  const loopback = createLocalInferenceOwner(deps.state);
  const localAdapter = createLocalSftBenchmarkInference(deps.store, deps.home);
  const claude = createClaudeCodeOwner({state:deps.state,store:deps.store,ownerId:deps.ownerId,...identity});
  const codex = createCodexExperimentOwner({state:deps.state,status:deps.codexStatus});
  const prepareNative = (configuration: Parameters<typeof loopback.prepare>[0]) => {
    const policy = configuration.request.policy;
    const provider = policy.kind === "hosted_chat" ? policy.localRuntime?.providerId : undefined;
    if (provider === "local-sft-adapter") return localAdapter.prepare(configuration);
    if (provider === "codex") return codex.prepare(configuration);
    if (provider === "claude-code") return claude.prepare(configuration);
    return loopback.prepare(configuration);
  };
  async function hostedPin() {
    if(!deps.hosted)throw new Error("This installation has no hosted inference provider.");
    const access=await deps.hosted.access();
    return HostedPin.parse({actorId:access.actorId,teamId:access.teamId,apiOrigin:new URL(access.apiBaseUrl).origin});
  }
  async function groupForOperation(operationId:string) {
    const parent=operationId.slice(0,operationId.lastIndexOf(":"));
    const retained=await deps.store.readChatExperimentGroup(parent);
    if(!retained)throw new Error("The retained Experiment group is unavailable.");
    return Group.parse(retained);
  }
  async function requireHosted(group:z.infer<typeof Group>) {
    if(!group.hosted || contentHash(await hostedPin())!==contentHash(group.hosted))throw new Error("Select the account and workspace pinned to this Experiment before inference.");
  }
  async function summary(record:LocalExperimentRecord,evidence?:LocalExperimentResult) {
    const value=await readCachedTasksetPackage(deps.home,record.packageHash);
    const source=z.object({sourceTasksetId:z.string().min(1),sourcePackageHash:z.string().regex(/^[a-f0-9]{64}$/)}).parse(value.taskset.metadata);
    const dataset=await deps.store.readLocalDatasetByWorkspaceHash(source.sourceTasksetId,source.sourcePackageHash);
    if(!dataset || dataset.ownerId!==scope)throw new Error("The Experiment's exact authored Dataset source is unavailable.");
    const retained=evidence ?? await service.result({teamId:scope,id:record.id});
    const operation = record.configuration.operationId;
    const group = Group.safeParse(await deps.store.readChatExperimentGroup(operation.slice(0, operation.lastIndexOf(":"))));
    const benchmark = group.success ? group.data.benchmark : undefined;
    return {...chatExperimentSummary(record,retained),evaluationHash:localDatasetSummary(dataset).evaluationHash,datasetId:dataset.workspace.draft.id,datasetRevision:dataset.workspace.draft.revision,
      ...(benchmark ? { benchmark } : {})};
  }
  async function hostedChoices() {
    try {
      const pin=await hostedPin();
      const catalog=await (deps.hosted?.catalog ?? loadOpenPondHostedModels)();
      if(contentHash(await hostedPin())!==contentHash(pin))throw new Error("Hosted account changed while loading models.");
      const observedAt=new Date().toISOString();
      const models=[];
      for(const model of catalog.models) {
        try {
          const raw=model.raw as {output_limit?:number;context_window?:number};
          const outputLimit=raw.output_limit ?? 0;
          const admission=await prepareLocalExperimentModel({kind:"hosted_chat",modelId:model.id,maxOutputTokens:Math.min(1024,outputLimit),temperature:0,topP:1},async()=>catalog);
          models.push({id:model.id,name:model.displayName,providerId:"openpond" as const,configurationHash:admission.model.configurationHash,outputLimit,
            contextWindow:Number(raw.context_window),pricing:admission.pricing,
            quote:{kind:"worst_case_request_reservation" as const,observedAt,maxOutputTokens:admission.model.maxOutputTokens,
              maximumRequestCostUsd:admission.maximumChargeUsd,predictedSpend:false as const}});
        } catch {/* Only models with qualified pricing and bounds can be run. */}
      }
      return {models,status:catalog.error ?? "Ready"};
    } catch(error) {return {models:[],status:error instanceof Error ? error.message : "Hosted models unavailable."};}
  }
  async function choices() {
    const [local,readiness,hosted,codexReadiness] = await Promise.all([loopback.choices(),claude.readiness(),hostedChoices(),codex.readiness()]);
    return {models:[...local,...codexReadiness.choices,...readiness.choices.map(c => ({...c,providerId:"claude-code" as const,executableHash:readiness.ready ? readiness.executableHash : undefined,capabilityHash:readiness.ready ? readiness.capabilityHash : undefined,version:readiness.ready ? readiness.version : undefined})),...hosted.models],codexStatus:codexReadiness.ready ? "Ready" : codexReadiness.reason,claudeStatus:readiness.ready ? "Ready" : readiness.reason,hostedStatus:hosted.status};
  }
  const service = createLocalExperimentService({store:deps.store,storeDir:deps.home,ownerId:deps.ownerId,managesRuntimeLease:false,...identity,
    catalog:deps.hosted?.catalog,
    stream:deps.hosted?.stream,
    prepareModel:async configuration=>{
      const policy=configuration.request.policy;
      if(policy.kind==="hosted_chat" && policy.localRuntime)return prepareNative(configuration);
      const group=await groupForOperation(configuration.operationId);await requireHosted(group);
      return prepareLocalExperimentModel(policy,deps.hosted?.catalog ?? loadOpenPondHostedModels);
    },
    authorizeTransport:async id=>{
      const record=await deps.store.readLocalExperimentRecord(scope,id);
      const group=await groupForOperation(record.operationId);
      if(group.hosted)await requireHosted(group);
    },
    runtimeEventsForTurn:id=>deps.store.runtimeEventsForTurn(id),environment:createLocalExperimentEnvironment(),
    localInference:{choices:async()=> (await choices()).models,claudeReadiness:claude.readiness,claudeControl:claude.control,
      prepare:prepareNative},
    authorizeProject:async configuration => {
      if (configuration.request.project || configuration.request.modelProjectId || configuration.request.policy.kind !== "hosted_chat") throw new Error("Independent local experiments require a configured model provider and locally pinned inputs.");
    }});
  async function run(raw:unknown, benchmark?: BenchmarkRunPin) {
    const parsed = ChatLocalExperimentRun.parse(raw);
    if(parsed.models.some(model=>!["codex","claude-code"].includes(model.providerId) && model.reasoningEffort!==undefined))throw new Error("Explicit reasoning effort is supported only for native Codex and Claude experiment models.");
    if ((parsed.toolMode !== undefined || parsed.jsonSchema !== undefined) && !parsed.models.some(model => model.providerId === "claude-code"))
      throw new Error("toolMode and jsonSchema require a Claude Code model in this local run.");
    const {record,package:value} = await deps.datasets.packageDataset(parsed.datasetId,parsed.revision);
    if (parsed.datasetWorkspaceHash && parsed.datasetWorkspaceHash !== record.workspace.contentHash)
      throw new Error("The selected Dataset revision no longer matches the Benchmark setup.");
    const needsHostedGrading = record.workspace.draft.graders.some(grader => grader.kind === "model_judge");
    if (benchmark && needsHostedGrading)
      throw new Error("This-device Benchmarks require local graders. Choose a Dataset revision with local graders.");
    const subscriptionOnly=parsed.models.every(model=>model.providerId==="codex") && !needsHostedGrading;
    if(parsed.maximumCostUsd===undefined && !subscriptionOnly)throw new Error("Select a positive total budget for metered model calls or model-judge grading.");
    // The shared durable owner reserves uncertain provider requests. Its
    // internal ceiling is not a subscription price or a measured dollar cost.
    const input={...parsed,maximumCostUsd:parsed.maximumCostUsd ?? 10000};
    if (new Set(input.models.map(m => `${m.providerId}/${m.modelId}/${m.reasoningEffort??"low"}`)).size !== input.models.length) throw new Error("Select each evaluated model and reasoning setting once.");
    const perRunBudget = Math.floor(input.maximumCostUsd*1_000_000/input.models.length)/1_000_000;
    if (perRunBudget < 0.000001) throw new Error("The total budget is too small for the selected models.");
    const requestHash = contentHash({scope,input,...(benchmark ? { benchmark } : {})});
    let retained = await deps.store.readChatExperimentGroup(input.operationId,requestHash);
    if (!retained) {
      const hasHostedModel = input.models.some(model => model.providerId === "openpond");
      const hasLocalModel = input.models.some(model => model.providerId === "custom-openai-compatible");
      const [local, hostedChoicesResult] = await Promise.all([
        hasLocalModel ? loopback.choices() : [],
        hasHostedModel ? hostedChoices() : { models: [] },
      ]);
      const catalog = [...local, ...hostedChoicesResult.models];
      const hosted=hasHostedModel || needsHostedGrading ? await hostedPin() : null;
      const configurations = await Promise.all(input.models.map(async(selected,index) => {
        const model = selected.providerId==="codex" ? await codex.choice(selected.modelId,selected.reasoningEffort===undefined?undefined:CodexExperimentRuntimeSchema.shape.reasoningEffort.parse(selected.reasoningEffort)) : selected.providerId==="claude-code" ? await claude.choice(selected.modelId,selected.reasoningEffort===undefined?undefined:ClaudeCodeRuntimeSchema.shape.reasoningEffort.parse(selected.reasoningEffort)) : catalog.find(m => m.providerId === selected.providerId && m.id === selected.modelId);
        if (!model) throw new Error("The selected evaluated model is unavailable: "+selected.providerId+"/"+selected.modelId+".");
        if (selected.configurationHash && selected.configurationHash !== model.configurationHash)
          throw new Error("The selected model configuration changed. Review the current runtime before running this Benchmark.");
        const operationId = input.operationId+":"+index;
        const tasks = (input.split ? value.taskset.tasks.filter(task => task.split === input.split) : value.taskset.tasks).slice(0, input.taskLimit);
        if (!tasks.length) throw new Error("This saved Dataset has no runnable tasks.");
        const datasetSplit = tasks.every(task => task.split === tasks[0]!.split) ? tasks[0]!.split : undefined;
        const population = tasks.map(task => ({receiptId:"case-"+contentHash([operationId,task.id,input.seed]).slice(0,40),taskId:task.id,seed:String(input.seed),fixtureId:null}));
        const requestBudget = Math.floor(perRunBudget*1_000_000/population.length)/1_000_000;
        if (requestBudget < 0.000001) throw new Error("The total budget cannot cover a positive allocation for every selected task.");
        const datasetSchema = record.workspace.draft.output.mode === "structured_json" ? record.workspace.draft.output.jsonSchema : undefined;
        const common = {configurationHash:model.configurationHash,maximumRequestCostUsd:requestBudget,requestTimeoutMs:input.requestTimeoutMs};
        let localRuntime;
        if (selected.providerId === "claude-code" && "executableHash" in model) {
          // Claude admission accepts only text Datasets without tool or MCP authority.
          const outputSchema = input.jsonSchema ?? datasetSchema;
          localRuntime = {
            providerId: "claude-code", ...common, executableHash: model.executableHash,
            capabilityHash: model.capabilityHash, version: model.version, authentication: model.authentication,
            ...("reasoningEffort" in model && model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}),
            toolMode: input.toolMode ?? "none", ...(outputSchema ? { outputSchema } : {}),
            maximumTurns: outputSchema ? 3 : 1, holdOpen: false,
          };
        } else if (selected.providerId === "codex" && "accountHash" in model) {
          localRuntime = {providerId:"codex",...common,accountHash:model.accountHash,reasoningEffort:model.reasoningEffort,
            ...(datasetSchema ? { outputSchema: datasetSchema } : {})};
        } else {
          localRuntime = {providerId:"custom-openai-compatible",...common};
        }
        return LocalExperimentRunSchema.shape.configuration.parse({operationId,maximumCostUsd:perRunBudget,request:{schemaVersion:"openpond.modelTasksetRunRequest.v1",operationId,teamId:scope,modelProjectId:null,
          name:`${record.workspace.draft.name}, ${selected.modelId}`,taskset:{id:value.taskset.id,revision:value.taskset.revision,contentHash:value.taskset.contentHash},population,
          ...(datasetSplit ? { datasetSplit } : {}),
          policy:{kind:"hosted_chat",modelId:selected.modelId,maxOutputTokens:Math.min(input.maxOutputTokens,model.outputLimit!),temperature:0,topP:1,...selected.providerId==="openpond" ? {} : {localRuntime}}}});
      }));
      retained = await deps.store.prepareChatExperimentGroup(input.operationId,requestHash,{packageHash:value.contentHash,hosted,configurations,
        ...(benchmark ? { benchmark } : {})});
    }
    const group = Group.parse(retained);
    if (group.packageHash !== value.contentHash) throw new Error("The retained group requires its exact saved Dataset package.");
    return submit(group, value, input.maximumCostUsd);
  }

  async function runSavedAdapterBenchmark({ operationId, setup, benchmark, profileId, name }: {
    operationId: string; setup: LocalAdapterBenchmarkSetup; benchmark: BenchmarkRunPin; profileId: string; name: string;
  }) {
    const { record, package: value } = await deps.datasets.packageDataset(setup.dataset.id, setup.dataset.revision);
    if (record.workspace.contentHash !== setup.dataset.contentHash) throw new Error("The Benchmark requires its exact reviewed Dataset revision.");
    if (value.taskset.graders.some(grader => grader.kind === "model_judge"))
      throw new Error("A saved local adapter Benchmark requires Dataset graders that run on this device.");
    const tasks = value.taskset.tasks.filter(task => task.split === setup.split).slice(0, setup.samples);
    if (!tasks.length) throw new Error("The reviewed Dataset split has no runnable tasks.");
    const requestHash = contentHash({ scope, operationId, setup, benchmark, profileId });
    let retained = await deps.store.readChatExperimentGroup(operationId, requestHash);
    if (!retained) {
      const sources = setup.baseline ? [setup.candidate, setup.baseline] : [setup.candidate];
      const configurations = await Promise.all(sources.map(async ({ location: _location, ...pin }, index) => {
        const selected = await localAdapter.resolve({ location: "local", ...pin }, setup.device, profileId);
        const id = `${operationId}:${index}`;
        return LocalExperimentRunSchema.shape.configuration.parse({ operationId: id,
          // The portable envelope has a positive minimum. The verified local
          // transport reserves and settles exactly zero and admits no paid graders.
          maximumCostUsd: 0.000001, request: {
            schemaVersion: "openpond.modelTasksetRunRequest.v1", operationId: id,
            teamId: scope, modelProjectId: null, name: `${name}, Version ${selected.version.version}`.slice(0, 191),
            taskset: { id: value.taskset.id, revision: value.taskset.revision, contentHash: value.taskset.contentHash },
            datasetSplit: setup.split,
            population: tasks.map(task => ({
              receiptId: "case-" + contentHash([id, task.id, setup.seed]).slice(0, 40),
              taskId: task.id, seed: String(setup.seed), fixtureId: null,
            })),
            policy: { kind: "hosted_chat", modelId: pin.versionId, maxOutputTokens: setup.maxOutputTokens, temperature: 0, topP: 1,
              localRuntime: { ...pin, providerId: "local-sft-adapter", configurationHash: selected.configurationHash,
                device: setup.device, requestTimeoutMs: 120_000 } },
          } });
      }));
      for (const configuration of configurations) await localAdapter.prepare({ ...configuration, expectedRevision: 0 });
      retained = await deps.store.prepareChatExperimentGroup(operationId, requestHash, { packageHash: value.contentHash,
        hosted: null, configurations, benchmark });
    }
    const group = Group.parse(retained);
    if (group.packageHash !== value.contentHash) throw new Error("The retained group requires its exact saved Dataset package.");
    return submit(group, value, 0);
  }

  async function submit(group: z.infer<typeof Group>, value: Awaited<ReturnType<typeof deps.datasets.packageDataset>>["package"], maximumCostUsd: number) {
    const runs:LocalExperimentRecord[] = [];
    const errors:{modelId:string;message:string}[]=[];
    // Disjoint allocations bound the whole group, including every run's judges,
    // retries and unresolved reservations. No turn owns the execution lifetime.
    for (const configuration of group.configurations) {
      try {runs.push(await service.run({configuration,package:value}));}
      catch(error){errors.push({modelId:configuration.request.policy.kind === "fixture" ? "fixture" : configuration.request.policy.modelId,message:error instanceof Error ? error.message : "Run admission failed."});}
    }
    if(!runs.length && errors.length)throw new Error(errors.map(error=>error.modelId+": "+error.message).join("\n"));
    return {runs,errors,summaries:await Promise.all(runs.map(async record=>summary(record,
      record.status === "completed" ? await service.result({teamId:scope,id:record.id}) : undefined))),maximumCostUsd};
  }
  async function request(raw:unknown, benchmark?: BenchmarkRunPin) {
    const input = z.object({action:z.enum(["models","local_models","run","list","read","status","cancel","result","compare","case"]),payload:z.record(z.string(),z.unknown()).default({})}).strict().parse(raw);
    if (input.action === "models") return choices();
    if (input.action === "local_models") return { models: await loopback.choices() };
    if (input.action === "run") return run(input.payload,benchmark);
    const result = await service.request({teamId:scope,action:input.action,payload:input.payload});
    if(input.action === "list") {
      const page=result as Awaited<ReturnType<typeof service.list>>;
      return {...page,summaries:await Promise.all(page.items.map(record=>summary(record)))};
    }
    if(input.action === "compare") {const evidence=result as Awaited<ReturnType<typeof service.compare>>;return {...evidence,comparison:compareExperiments(evidence.baseline,evidence.candidate)};}
    if (["read","status","cancel","result"].includes(input.action) && typeof input.payload.id === "string") {
      const record = await service.read({teamId:scope,id:input.payload.id});
      const evidence = await service.result({teamId:scope,id:record.id});
      return {result,summary:await summary(record,evidence),evidence,view:localExperimentView(evidence)};
    }
    return result;
  }
  return {service,request,run,runSavedAdapterBenchmark,scope,summary};
}
