import { ManagedModificationPriceSchema } from "openpond-sdk/training";
import { ActivationExperimentControlIntentSchema } from "@openpond/contracts";
import { canonicalSha256, TrainingExperimentSetupRequestSchema, trainingExperimentConfigurationIdentity } from "openpond-sdk/training";
import { closeCoordinatedEvaluations } from "./coordinated-qualification-runtime.js";
import { createHostedEvaluationWorkspace } from "../training/hosted-evaluation-workspace.js";
import { ExperimentEvaluationScheduleInputSchema,OpenPondExperimentEvaluationScheduleClient,sealExperimentEvaluationSchedule,verifyExperimentEvaluationSchedule } from "openpond-sdk/experiment-evaluation-schedules";
import { createExperimentEvaluationScheduleService } from "./experiment-evaluation-schedule-service.js";
import { createExperimentEvaluationScheduleStore } from "./experiment-evaluation-schedule-store.js";
import { createLocalScheduledExperimentRuntime } from "./experiment-evaluation-schedule-runtime.js";
import { createExperimentEvaluationSchedulePayload } from "./experiment-evaluation-schedule-payload.js";
import { mkdir,mkdtemp,rm,writeFile,readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect,test,vi } from "vitest";
import { contentHash,sha256 } from "@openpond/harness";
import { createEnvironmentRelease,createVerifierSetRelease,bindTasksetExecutionReleases } from "@openpond/evals";
import { TasksetReleaseSchema } from "@openpond/evals/tasksets";
import { createTasksetPackage } from "openpond-sdk/taskset-packages";
import type { loadOpenPondHostedModels,streamOpenPondHostedChatTurn } from "@openpond/runtime";
import { SqliteStore } from "../store/store.js";
import { createLocalExperimentService } from "./local-experiment-service.js";
import { createHttpRequestHandler,type HttpRouteDeps } from "../api/http-routes.js";
import { LocalExperimentExecutionSchema } from "./local-experiment-contract.js";
import { localExperimentAdmissions } from "./local-experiment-admission.js";
import { TrainingExperimentRecoveryIntentSchema, TrainingExperimentControlIntentSchema, LocalExperimentRecordSchema,LocalExperimentPublicExecutionSchema,LocalExperimentComparisonSchema } from "@openpond/contracts";
import { compareExperiments, createExperimentManifest, createExperimentResult } from "@openpond/evals/experiments";

const catalog:typeof loadOpenPondHostedModels=async()=>({error:null,models:[{id:"local-qualified-model",displayName:"Local model",ownedBy:"test",streaming:true,
  raw:{id:"local-qualified-model",object:"model",created:0,owned_by:"test",context_window:1000,output_limit:64,
    capabilities:{samplingParameters:true},metadata:{billing:{pricing:{version:"1",source:"owner",effectiveAt:"2026-09-30T00:00:00.000Z",
      inputUsdPerMillionTokens:1,cachedInputUsdPerMillionTokens:1,outputUsdPerMillionTokens:1}}}}}]});

function source(capabilities=[{id:"private-verifier",required:true,scopes:["accuracy"],portability:"portable" as const}],modelJudge=false) {
  const environment=createEnvironmentRelease({schemaVersion:"openpond.environmentRelease.v1",id:"local-text",revision:1,
    contract:{protocolVersion:"openpond.environment.v1",kind:"text",entrypoint:"text",stateful:false,deterministicSeeds:true,
      lifecycle:["create","reset","step","collect","destroy"],networkPolicy:"none",defaultTimeoutMs:10000},
    actionSchemaRef:null,observationSchemaRef:null,stateSchemaRef:null,artifactCollection:{maxArtifacts:1,maxTotalBytes:1024},adapterConformanceHashes:{},metadata:{}});
  const rubric="PRIVATE_RUBRIC_CANARY / Assess exact correctness.",rubricAsset={id:"accuracy-rubric",path:"private/rubric.txt",contentHash:sha256(rubric),sizeBytes:new TextEncoder().encode(rubric).byteLength,mediaType:"text/plain",visibility:"verifier" as const};
  const verifierSet=createVerifierSetRelease({schemaVersion:"openpond.verifierSetRelease.v1",id:"local-verifiers",revision:1,
    graders:[modelJudge?{id:"accuracy",version:"1",kind:"model_judge",weight:1,hardGate:true,rewardEligible:false,privileged:true,
      rubricRef:rubricAsset,calibrationStatus:"passed",model:{providerId:"openpond",modelId:"local-qualified-model",revision:null},temperature:0}
      :{id:"accuracy",version:"1",kind:"content",weight:1,hardGate:true,rewardEligible:false,privileged:true,config:{operator:"final_answer_equals_expected"}}],
    isolation:{processBoundary:"isolated_process",networkPolicy:"none",defaultTimeoutMs:1000},calibrationReceiptRefs:[],metadata:{}});
  const body={schemaVersion:"openpond.tasksetRelease.v2",id:"local-data",revision:1,
    policy:{policyVisibleFields:["input","policyVisibleContext"],privilegedFields:["expectedOutput"],hiddenGraderRefs:["accuracy"],connectedAppScopes:[]},
    environment:environment.contract,tools:[],capabilities,graders:verifierSet.graders,
    tasks:[{id:"task-a",clusterKey:"family",split:"test",input:{prompt:"Reply with pond."},expectedOutput:{text:"pond",privateMarker:"GOLD_ONLY_DO_NOT_SEND"},
      policyVisibleContext:{public:true},privilegedContextRef:null,artifactRefs:[],tags:[]}],metadata:{ordinaryAuthoring:{instructions:"Answer the task."}}};
  const taskset=bindTasksetExecutionReleases({taskset:TasksetReleaseSchema.parse({...body,contentHash:contentHash(body)}),environment,verifierSet});
  return createTasksetPackage({schemaVersion:"openpond.tasksetPackage.v1",taskset,environment,verifierSet,files:modelJudge?[{asset:rubricAsset,base64:Buffer.from(rubric).toString("base64")}]:[]});
}
function savedInput(maximumCostUsd=0.01) {
  const value=source();
  return {package:value,configuration:{operationId:"run-local",maximumCostUsd,
    request:{schemaVersion:"openpond.modelTasksetRunRequest.v1",operationId:"run-local",teamId:"owned-workspace",modelProjectId:null,name:"Local durable evaluation",
      taskset:{id:value.taskset.id,revision:value.taskset.revision,contentHash:value.taskset.contentHash},
      policy:{kind:"hosted_chat",modelId:"local-qualified-model",maxOutputTokens:64,temperature:0,topP:1},
      population:[{receiptId:"receipt-a",taskId:"task-a",seed:"0",fixtureId:null}]}}};
}

// Failure story: independently scoped chat and workspace services share one
// server lease. A second claim prevents startup, while sibling recovery or
// release can interrupt another service's live run or admit a competing server.
test("scoped services share the server lease without recovering or releasing each other's runs",async()=> {
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-shared-lease-"));
  const store=new SqliteStore(home);
  let dispatched:()=>void=()=>{},finish:()=>void=()=>{};
  const entered=new Promise<void>(resolve=>{dispatched=resolve;});
  const release=new Promise<void>(resolve=>{finish=resolve;});
  const stream:typeof streamOpenPondHostedChatTurn=async function*(){
    dispatched();await release;
    yield {type:"text_delta",text:"pond",raw:{}};
    yield {type:"usage",usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2},raw:{}};
    yield {type:"finish",finishReason:"stop",raw:{}};
  };
  const common={store,catalog,stream,actorId:async()=>"local-proof-actor",teamId:async()=>"owned-workspace"};
  const primary=createLocalExperimentService({...common,ownerId:"shared-server"});
  const sibling=createLocalExperimentService({...common,ownerId:"shared-server",managesRuntimeLease:false});
  const competing=createLocalExperimentService({...common,ownerId:"another-server"});
  let run:Awaited<ReturnType<typeof primary.run>>;
  try {
    await primary.recover();
    // A blocked event loop must not permanently disable its owner or allow a
    // second live process to take over just because the heartbeat deadline passed.
    const delayedClock=vi.spyOn(Date,"now").mockReturnValue(Date.now()+60_000);
    try {
      await expect(competing.recover()).rejects.toMatchObject({code:"local_runtime_already_owned"});
      run=await primary.run(savedInput());await entered;
      await store.renewLocalExperimentOwner("shared-server");
      await expect(store.renewLocalExperimentOwner("another-server")).rejects.toMatchObject({code:"local_runtime_lease_lost"});
    } finally {delayedClock.mockRestore();}
    await sibling.recover();
    expect((await primary.status({teamId:"owned-workspace",id:run.id})).status).toBe("running");
    await sibling.close();
    await store.renewLocalExperimentOwner("shared-server");
    await expect(competing.recover()).rejects.toMatchObject({code:"local_runtime_already_owned"});
    finish();await primary.wait(run.id);
    expect((await primary.status({teamId:"owned-workspace",id:run.id})).status).toBe("completed");
    await primary.close();await competing.recover();
    await expect(store.renewLocalExperimentOwner("shared-server")).rejects.toMatchObject({code:"local_runtime_lease_lost"});
  } finally {
    finish();await sibling.close();await primary.close();await competing.close();
    await store.close();await rm(home,{recursive:true,force:true});
  }
});

// Failure story: one reviewed configuration must atomically own one run across
// lost replies/restart. Duplication creates a new run without editing evidence;
// private grading, scope fences and the CLI must not resurrect a parent API.
// Required private grading must remain executable without admitting unknown
// target capabilities or exposing privileged inputs to the provider.
test("flat local HTTP/SQLite/CLI admission recovers one run and keeps duplicate evidence independent",async()=> {
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-flat-local-"));let store=new SqliteStore(home),dispatches=0,actorId="local-proof-actor";
  let block=false,notify:()=>void=()=>{};const entered=new Promise<void>(resolve=>{notify=resolve;});const wire:unknown[]=[];
  const stream:typeof streamOpenPondHostedChatTurn=async function*(request) {
    dispatches++;wire.push(request.messages);
    if(block){notify();await new Promise<void>((_,reject)=>{if(request.signal?.aborted)reject(request.signal.reason);else request.signal?.addEventListener("abort",()=>reject(request.signal?.reason),{once:true});});}
    yield {type:"text_delta",text:"pond",raw:{}};yield {type:"usage",usage:{prompt_tokens:10,completion_tokens:1,total_tokens:11},raw:{}};yield {type:"finish",finishReason:"stop",raw:{}};
  };
  let packageReads=0;
  let service=createLocalExperimentService({store,actorId:async()=>actorId,catalog,stream,ownerId:"owner-one",teamId:async()=>"owned-workspace",resolvePackage:async()=>{packageReads++;return source();}});
  const server=createServer(createHttpRequestHandler({host:"127.0.0.1",getActualPort:()=> (server.address() as AddressInfo).port,token:"local-proof-capability",version:"proof",
    logger:{info(){},warn(){},error(){}},localExperimentPayload:(payload:unknown)=>service.request(payload),trainingPayload:async()=>{throw new Error("Hosted job dispatch forbidden");}} as unknown as HttpRouteDeps));
  server.listen(0,"127.0.0.1");await once(server,"listening");const url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/local-experiments`;
  async function command(action:string,payload:unknown){const response=await fetch(url,{method:"POST",headers:{authorization:"Bearer local-proof-capability","content-type":"application/json"},body:JSON.stringify({teamId:"owned-workspace",action,payload})});expect(response.status).toBe(200);return response.json() as Promise<unknown>;}
  const changed=(input:ReturnType<typeof savedInput>,operationId:string,name=input.configuration.request.name)=>({...input,configuration:{...input.configuration,operationId,request:{...input.configuration.request,operationId,name}}});
  const cli=async(args:string[])=>JSON.parse((await promisify(execFile)(process.execPath,["--import","tsx",path.resolve("apps/cli/src/cli/main.ts"),"experiments",...args,"--local","--team","owned-workspace","--server-url",new URL(url).origin],{env:{...process.env,OPENPOND_HOME:home},timeout:30000,maxBuffer:1048576})).stdout) as unknown;
  try {
    await service.recover();const input=savedInput();
    const native=changed(input,"unsupported-native");await expect(service.run({...native,configuration:{...native.configuration,request:{...native.configuration.request,policy:{...native.configuration.request.policy,harness:{harnessRelease:{id:"native-source",contentHash:"a".repeat(64)},agentSnapshot:{id:"native-agent",contentHash:"b".repeat(64)},sourcePackageHash:"c".repeat(64)}}}}})).rejects.toMatchObject({code:"local_harness_not_qualified"});
    expect(dispatches).toBe(0);
    const unsupported=source([{id:"unqualified-target-tool",required:true,scopes:[],portability:"portable"}]);
    await expect(service.run({package:unsupported,configuration:{...input.configuration,operationId:"unknown-capability",request:{...input.configuration.request,operationId:"unknown-capability",taskset:{id:unsupported.taskset.id,revision:unsupported.taskset.revision,contentHash:unsupported.taskset.contentHash}}}})).rejects.toMatchObject({code:"local_capability_not_qualified"});
    const foreignScope=source([{id:"private-verifier",required:true,scopes:["foreign-grader"],portability:"portable"}]);
    await expect(service.run({package:foreignScope,configuration:{...input.configuration,operationId:"foreign-grader-scope",request:{...input.configuration.request,operationId:"foreign-grader-scope",taskset:{id:foreignScope.taskset.id,revision:foreignScope.taskset.revision,contentHash:foreignScope.taskset.contentHash}}}})).rejects.toMatchObject({code:"local_capability_not_qualified"});
    expect((await service.list({teamId:"owned-workspace"})).items).toEqual([]);expect(dispatches).toBe(0);
    const release={configuration:input.configuration,expectedPackageHash:input.package.contentHash};
    const [first,replay]=(await Promise.all([command("runFromRelease",release),command("runFromRelease",release)])).map(value=>LocalExperimentRecordSchema.parse(value));
    expect(first.id).toBe(replay.id);expect(first).not.toHaveProperty("definition");await service.wait(first.id);expect(dispatches).toBe(1);
    const original=await service.result({teamId:"owned-workspace",id:first.id});
    expect(original.execution).toMatchObject({location:"local",status:"completed",cleanupComplete:true,usage:{costUsd:0.000011,heldUsd:0,uncertainRequests:0}});
    expect(original.cases[0]).toMatchObject({output:"pond",grade:{score:1,passed:true}});expect(JSON.stringify(wire)).not.toContain("GOLD_ONLY_DO_NOT_SEND");expect(JSON.stringify(original)).not.toContain("GOLD_ONLY_DO_NOT_SEND");
    const scalar=await command("feedbackSummary",{id:first.id}) as {experimentId:string;graders:unknown[]};expect(scalar).toMatchObject({experimentId:first.id,graders:[{id:"accuracy",status:"available",mean:1,count:1,total:1}]});expect(JSON.stringify(scalar)).not.toContain("GOLD_ONLY_DO_NOT_SEND");expect(scalar).not.toHaveProperty("cases");
    const trace=await service.inspectCase({teamId:"owned-workspace",id:first.id,receiptId:"receipt-a",limit:2});expect(trace.trace.items.map(item=>item.type)).toEqual(["model.dispatch","model.text_delta"]);
    const more=await service.inspectCase({teamId:"owned-workspace",id:first.id,receiptId:"receipt-a",afterSequence:trace.trace.nextCursor!,limit:2});expect(more.trace.items[0]!.sequence).toBeGreaterThan(trace.trace.items[1]!.sequence);
    await mkdir(path.join(home,"secrets"),{recursive:true});await writeFile(path.join(home,"secrets","server-token"),"local-proof-capability",{mode:0o600});const inputFile=path.join(home,"run.json");await writeFile(inputFile,JSON.stringify(release));
    expect(await cli(["run","--input-file",inputFile])).toMatchObject({id:first.id,status:"completed"});expect(dispatches).toBe(1);
    expect(await cli(["list"])).toMatchObject({items:[{id:first.id,configuration:{request:{name:"Local durable evaluation"}}}]});
    expect(await cli(["read",first.id,"--content-hash",first.configurationHash])).toMatchObject({id:first.id,configurationHash:first.configurationHash});
    await expect(service.read({teamId:"owned-workspace",id:first.id,configurationHash:"f".repeat(64)})).rejects.toMatchObject({code:"local_configuration_pin_conflict"});
    for(const action of ["save","saveRelease","start","history","executions"])await expect(service.request({teamId:"owned-workspace",action,payload:{}})).rejects.toThrow();
    await expect(service.request({teamId:"owned-workspace",projectId:"other-project",action:"read",payload:{id:first.id}})).rejects.toMatchObject({code:"local_project_resource_denied"});
    expect(await service.list({teamId:"owned-workspace",projectId:"other-project"})).toMatchObject({items:[]});
    expect(await service.list({teamId:"owned-workspace",datasetHash:"f".repeat(64)})).toMatchObject({items:[]});
    actorId="foreign-actor";expect((await service.list({teamId:"owned-workspace"})).items).toEqual([]);
    for(const action of ["read","status","result","cancel","case","feedbackSummary"])await expect(service.request({teamId:"owned-workspace",action,payload:{id:first.id,...(action==="case"?{receiptId:"receipt-a"}:{})}})).rejects.toMatchObject({code:"local_resource_denied"});
    const foreign=changed(input,"foreign-copy");await expect(service.run({...foreign,configuration:{...foreign.configuration,sourceExperimentId:first.id}})).rejects.toMatchObject({code:"local_resource_denied"});actorId="local-proof-actor";
    const readRecord=store.readLocalExperimentRecord.bind(store);store.readLocalExperimentRecord=async(team,id)=>{const record=await readRecord(team,id);actorId="changed-during-read";return record;};
    await expect(service.request({teamId:"owned-workspace",action:"read",payload:{id:first.id}})).rejects.toMatchObject({code:"local_resource_denied"});store.readLocalExperimentRecord=readRecord;actorId="local-proof-actor";
    await expect(service.result({teamId:"foreign-workspace",id:first.id})).rejects.toMatchObject({code:"local_workspace_denied"});
    const pin=first.graders[0]!;const scored=LocalExperimentPublicExecutionSchema.parse(await command("scoreRetained",{operationId:"score-local",execution:{id:first.id,executionHash:first.executionHash},graders:[{id:pin.id,version:pin.version,contentHash:pin.contentHash,mappings:[]}],maximumCostUsd:0.01}));await service.wait(scored.id);
    expect((await service.result({teamId:"owned-workspace",id:scored.id})).cases[0]?.grade?.score).toBe(1);expect(dispatches).toBe(1);expect(await service.result({teamId:"owned-workspace",id:first.id})).toEqual(original);
    const evidence=LocalExperimentComparisonSchema.parse(await command("compare",{baselineId:first.id,candidateId:scored.id}));expect(evidence.baseline.execution).not.toHaveProperty("definition");expect(evidence.baseline.manifest.lineage?.definition).toBeNull();const comparison=compareExperiments(evidence.baseline,evidence.candidate);expect(comparison).toMatchObject({comparable:true,reasons:[],metrics:[{eligibleCount:1,excludedCount:0,baseline:1,candidate:1,delta:0}]});expect(evidence.baseline.result.cases[0]?.usage).toMatchObject({inputTokens:10,outputTokens:1,totalTokens:11,costUsd:0.000011});expect((await cli(["compare",first.id,scored.id]) as {comparison:unknown}).comparison).toEqual(comparison);
    const {contentHash:_manifestHash,...changedManifest}=evidence.candidate.manifest;const incompatibleManifest=createExperimentManifest({...changedManifest,execution:{...changedManifest.execution!,packageHash:"f".repeat(64)}});const {contentHash:_resultHash,...changedResult}=evidence.candidate.result;const incompatibleResult=createExperimentResult({...changedResult,manifest:{id:incompatibleManifest.id,contentHash:incompatibleManifest.contentHash}},incompatibleManifest);expect(compareExperiments(evidence.baseline,{manifest:incompatibleManifest,result:incompatibleResult})).toMatchObject({comparable:false,reasons:["different_execution_contract"]});
    const copied=changed(input,"duplicate-edited","Edited copy");const duplicate=await service.run({...copied,configuration:{...copied.configuration,sourceExperimentId:first.id}});await service.wait(duplicate.id);expect(duplicate.id).not.toBe(first.id);expect((await service.read({teamId:"owned-workspace",id:first.id})).configuration.request.name).toBe("Local durable evaluation");expect(await service.result({teamId:"owned-workspace",id:first.id})).toEqual(original);expect(dispatches).toBe(2);expect((await service.list({teamId:"owned-workspace",search:"Edited copy",status:"completed",limit:1})).items.map(item=>item.id)).toEqual([duplicate.id]);
    await service.close();await store.close();store=new SqliteStore(home);service=createLocalExperimentService({store,actorId:async()=>actorId,catalog,stream,ownerId:"owner-two",teamId:async()=>"owned-workspace"});await service.recover();const reads=packageReads;expect((await service.runFromRelease(release)).id).toBe(first.id);expect(packageReads).toBe(reads);expect(dispatches).toBe(2);expect(await service.result({teamId:"owned-workspace",id:first.id})).toEqual(original);
    await expect(service.runFromRelease({...release,configuration:{...release.configuration,request:{...release.configuration.request,name:"Substituted same operation"}}})).rejects.toMatchObject({code:"local_operation_conflict"});
    block=true;const cancellable=await service.run(changed(input,"cancel-active-target"));await entered;expect((await service.list({teamId:"owned-workspace",status:"running",limit:1})).items.map(item=>item.id)).toEqual([cancellable.id]);await service.cancel({teamId:"owned-workspace",id:cancellable.id});await service.wait(cancellable.id);expect(await service.status({teamId:"owned-workspace",id:cancellable.id})).toMatchObject({status:"cancelled",cleanupComplete:true,counts:{pending:0,running:0,cancelled:1},usage:{costUsd:null,uncertainRequests:1}});expect(dispatches).toBe(3);
    const database = new DatabaseSync(path.join(home, "state", "state.sqlite"));
    try {
      database.prepare("UPDATE local_experiment_configurations SET package_payload=? WHERE team_id=? AND execution_id=?")
        .run(JSON.stringify(unsupported), "owned-workspace", first.id);
    } finally { database.close(); }
    const listed = await command("list", { search: "Local durable evaluation", status: "completed" });
    expect(listed).toMatchObject({ items: [{ id: first.id, configurationHash: first.configurationHash }] });
    await expect(service.result({ teamId: "owned-workspace", id: first.id }))
      .rejects.toMatchObject({ code: "local_package_pin_conflict" });
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));await service.close();await store.close();await rm(home,{recursive:true,force:true});}
});

// Failure story: missing final provider usage cannot release a reservation or
// permit recovery to replay the target; a too-small ceiling dispatches nothing.
test("local ceiling rejects before dispatch and missing usage retains an uncertain charge across restart",async()=> {
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-local-charge-"));let store=new SqliteStore(home),dispatches=0;
  const stream:typeof streamOpenPondHostedChatTurn=async function*(){dispatches++;yield {type:"text_delta",text:"pond",raw:{}};yield {type:"finish",finishReason:"stop",raw:{}};};
  let service=createLocalExperimentService({store,actorId:async()=>"local-proof-actor",catalog,stream,ownerId:"charge-owner-one",teamId:async()=>"owned-workspace"});
  try {
    await service.recover();
    await expect(service.run(savedInput(0.0001))).rejects.toMatchObject({code:"experiment_budget_exhausted"});
    expect(dispatches).toBe(0);
    expect((await service.list({teamId:"owned-workspace"})).items).toHaveLength(0);
    const input=savedInput(0.0015);input.configuration.operationId="uncertain-run";input.configuration.request.operationId="uncertain-run";
    const execution=await service.run(input);await service.wait(execution.id);
    const retained=await service.status({teamId:"owned-workspace",id:execution.id});
    expect(retained.usage).toMatchObject({knownCostUsd:0,costUsd:null,heldUsd:0.001064,uncertainRequests:1});
    expect((await service.result({teamId:"owned-workspace",id:execution.id})).cases[0]?.output).toBe("pond");
    const competing=createLocalExperimentService({store,actorId:async()=>"local-proof-actor",catalog,stream,ownerId:"competing-owner",teamId:async()=>"owned-workspace"});
    await expect(competing.recover()).rejects.toMatchObject({code:"local_runtime_already_owned"});
    const internal=(await store.readLocalExecution("owned-workspace",execution.id)).execution;const definition=(await store.readLocalExperiment("owned-workspace",internal.definition.id,internal.definition.revision)).definition;
    const crashStart={definition:internal.definition,operationId:"crashed-start"},crashId=`local-run-${contentHash(["owned-workspace",crashStart.operationId]).slice(0,48)}`;
    const admissions=localExperimentAdmissions(definition,input.package,crashId);
    const crashExecution=LocalExperimentExecutionSchema.parse({...internal,id:crashId,operationId:crashStart.operationId,
      status:"queued",completedAt:null,cleanupComplete:false,error:null,usage:{costUsd:0,knownCostUsd:0,heldUsd:0,uncertainRequests:0},executionHash:contentHash({id:crashId,admissions}),counts:{pending:1,running:0,completed:0,failed:0,cancelled:0,unknown:0}});
    await store.startLocalExperiment({operationId:crashStart.operationId,intentHash:contentHash({ownerActorId:"local-proof-actor",input:crashStart}),ownerId:"charge-owner-one",execution:crashExecution,admissions});
    await store.admitLocalCase("owned-workspace",crashId,admissions[0]!.receiptId,"charge-owner-one");
    await store.reserveLocalCharge({teamId:"owned-workspace",id:crashId,caseId:admissions[0]!.receiptId,requestId:"uncertain-dispatch",ownerId:"charge-owner-one",maximumUsd:0.001064});
    await store.markLocalChargeDispatched("owned-workspace",crashId,"uncertain-dispatch","charge-owner-one");
    await service.close();await store.close();store=new SqliteStore(home);
    service=createLocalExperimentService({store,actorId:async()=>"local-proof-actor",catalog,stream,ownerId:"charge-owner-two",teamId:async()=>"owned-workspace"});
    const recovered=await service.recover();expect(recovered).toContainEqual(expect.objectContaining({id:crashId,status:"interrupted",cleanupComplete:false,
      counts:expect.objectContaining({unknown:1}),usage:expect.objectContaining({heldUsd:0.001064,uncertainRequests:1})}));
    const historical=await service.read({teamId:"owned-workspace",id:crashId});expect(historical.status).toBe("interrupted");expect(historical.retainedConfigurationHash).toBe(definition.contentHash);expect((await store.readLocalExperiment("owned-workspace",definition.id,definition.revision)).definition).toEqual(definition);
    expect(await service.run(input)).toEqual(retained);expect(dispatches).toBe(1);
  } finally {await service.close();await store.close();await rm(home,{recursive:true,force:true});}
});

// Failure story: an invalid provider receipt must stop further dispatch without
// discarding measured spend or turning an immutable known receipt into unknown.
test("local over-bound provider usage is retained and fences subsequent dispatch",async()=> {
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-local-over-bound-"));
  const store=new SqliteStore(home);let dispatches=0;
  const stream:typeof streamOpenPondHostedChatTurn=async function*(){
    dispatches++;yield {type:"text_delta",text:"pond",raw:{}};
    yield {type:"usage",usage:{prompt_tokens:2000,completion_tokens:1,total_tokens:2001},raw:{}};
    yield {type:"finish",finishReason:"stop",raw:{}};
  };
  const service=createLocalExperimentService({store,actorId:async()=>"local-proof-actor",catalog,stream,ownerId:"bound-owner",teamId:async()=>"owned-workspace"});
  try {
    await service.recover();const execution=await service.run(savedInput());
    await service.wait(execution.id);expect(dispatches).toBe(1);
    expect(await service.status({teamId:"owned-workspace",id:execution.id})).toMatchObject({status:"failed",cleanupComplete:true,
      usage:{knownCostUsd:0.002001,costUsd:0.002001,heldUsd:0,uncertainRequests:0}});
    await expect(store.reserveLocalCharge({teamId:"owned-workspace",id:execution.id,caseId:"receipt-a",requestId:"new-request",ownerId:"bound-owner",maximumUsd:0.001064}))
      .rejects.toMatchObject({code:"local_charge_outside_bound"});
    expect(dispatches).toBe(1);
  } finally {await service.close();await store.close();await rm(home,{recursive:true,force:true});}
});


// A native owner can reject after an uncertain interruption. Pending/running
// counters reaching zero alone must not manufacture a cleanup acknowledgement.
test("unconfirmed native cleanup remains failed in the durable local receipt",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-local-uncertain-cleanup-")),store=new SqliteStore(home);
  const service=createLocalExperimentService({store,catalog,ownerId:"uncertain-owner",actorId:async()=>"actor",teamId:async()=>"owned-workspace",
    nativeHarness:{qualified:true,resolve:async()=>{},execute:async()=>{throw new Error("Native cleanup remains unconfirmed.");}}});
  try{
    await service.recover();const input=savedInput();
    const execution=await service.run({...input,configuration:{...input.configuration,request:{...input.configuration.request,
      policy:{...input.configuration.request.policy,harness:{harnessRelease:{id:"source",contentHash:"a".repeat(64)},agentSnapshot:{id:"agent",contentHash:"b".repeat(64)},sourcePackageHash:"c".repeat(64)}}}}});
    await service.wait(execution.id);const result=await service.result({teamId:"owned-workspace",id:execution.id});
    expect(result.execution).toMatchObject({status:"failed",cleanupComplete:false});
    expect(result.cases[0]?.error).toContain("cleanup remains unconfirmed");
  }finally{await service.close();await store.close();await rm(home,{recursive:true,force:true});}
});

// Failure story: recurring opt-in must retain one real Run per occurrence despite
// lost responses/restart, while owner cancellation at admission/provider fences
// spends nothing. Caller-chosen schedule IDs must never overwrite another owner.
test("scheduled canonical SDK/HTTP/SQLite lifecycle recovers and refuses cancelled provider admission",async()=> {
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-schedule-boundary-")),store=new SqliteStore(home);
  let actorId="local-proof-actor",dispatches=0,judgeMode=false,holdCatalog=false,notifyCatalog:()=>void=()=>{},releaseCatalog:()=>void=()=>{},loseReply=false;
  let catalogEntered=Promise.resolve(),blockProvider=false,notifyProvider:()=>void=()=>{};
  const providerEntered=new Promise<void>(resolve=>{notifyProvider=resolve;});
  const controlledCatalog:typeof loadOpenPondHostedModels=async()=> {
    if(holdCatalog){notifyCatalog();await new Promise<void>(resolve=>{releaseCatalog=resolve;});}
    return catalog();
  };
  const stream:typeof streamOpenPondHostedChatTurn=async function*(request){dispatches++;if(blockProvider){notifyProvider();await new Promise<void>((_,reject)=>{if(request.signal?.aborted)reject(request.signal.reason);else request.signal?.addEventListener("abort",()=>reject(request.signal?.reason),{once:true});});}yield{type:"text_delta",text:"pond",raw:{}};yield{type:"usage",usage:{prompt_tokens:10,completion_tokens:1,total_tokens:11},raw:{}};yield{type:"finish",finishReason:"stop",raw:{}};};
  const experiments=createLocalExperimentService({store,actorId:async()=>actorId,teamId:async()=>"owned-workspace",ownerId:"schedule-owner",catalog:controlledCatalog,stream,resolvePackage:async()=>source(undefined,judgeMode)});
  const runtime=createLocalScheduledExperimentRuntime(experiments),identity=async()=>({actorId,teamId:"owned-workspace"});
  const makeScheduler=()=>createExperimentEvaluationScheduleService({storeDir:home,identity,authorize:configuration=>experiments.authorize({configuration}),runtime:{...runtime,dispatch:async(...args)=>{const id=await runtime.dispatch(...args);if(loseReply){loseReply=false;await experiments.wait(id);throw new Error("Lost actual admission response");}return id;}}});
  let scheduler=makeScheduler();
  const workspace=createHostedEvaluationWorkspace({store,resolveActorId:async()=>actorId,resolveAccess:async()=>({apiBaseUrl:"https://api.example.test",token:"fixture-native-credential",teamId:"owned-workspace"})});
  const payload=(raw:unknown)=>createExperimentEvaluationSchedulePayload({service:scheduler,identity,authorizeProject:async()=>{}})(raw);
  const server=createServer(createHttpRequestHandler({host:"127.0.0.1",getActualPort:()=>(server.address() as AddressInfo).port,token:"schedule-proof-capability",version:"proof",logger:{info(){},warn(){},error(){}},experimentEvaluationSchedulePayload:payload,trainingPayload:async(action:string,value:unknown)=>{if(action!=="evaluation_workspace")throw new Error("Unrelated training compute forbidden");return workspace.request(value);}} as unknown as HttpRouteDeps));
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const client=()=>new OpenPondExperimentEvaluationScheduleClient({baseUrl:`http://127.0.0.1:${(server.address() as AddressInfo).port}`,apiKey:"schedule-proof-capability",actorId,teamId:"owned-workspace",projectId:null});
  const input=(operationId:string,id?:string)=>ExperimentEvaluationScheduleInputSchema.parse({operationId,teamId:"owned-workspace",projectId:null,...(id?{id}:{}),expectedRevision:0,configuration:savedInput().configuration,cadence:{kind:"interval" as const,seconds:60},enabled:true,maximumTotalSpendUsd:0.03,maximumAttempts:2});
  const read=async(id:string)=>verifyExperimentEvaluationSchedule(await client().command({operation:"read",id}));
  const due=(id:string)=>{const records=createExperimentEvaluationScheduleStore(home),claim=records.claim(id,actorId,"owned-workspace");if(!claim)throw new Error("No actual schedule owner lease");const{contentHash:_hash,...body}=claim.value;records.advance(sealExperimentEvaluationSchedule({...body,revision:body.revision+1,nextRunAt:new Date(Date.now()-1000).toISOString(),updatedAt:new Date().toISOString()}),claim.token);records.release(id,claim.token);records.close();};
  try {
    await experiments.recover();await experiments.authorize({configuration:savedInput().configuration});
    const journal=async(operation:string,value:unknown)=>{const response=await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/training/evaluation-workspace`,{method:"POST",headers:{authorization:"Bearer schedule-proof-capability","content-type":"application/json"},body:JSON.stringify({teamId:"owned-workspace",projectId:null,operation,value})});const result=await response.json();if(!response.ok)throw new Error(JSON.stringify(result));return result as unknown;};
    // Failure story: a priced modification Start must retain its actual rate
    // and optional cap across HTTP/SQLite reopen. A changed approval must never
    // replace the original uncertain command. This does not dispatch compute.
    const profileHash="b".repeat(64), planHash="d".repeat(64), reviewedAt=new Date().toISOString();
    const computePrice=ManagedModificationPriceSchema.parse({schemaVersion:"openpond.modificationPrice.v1",
      appliedPrice:{schemaVersion:"openpond.computeAppliedPrice.v1",version:"journal-fixture-rate",
        service:"model_modification",profileHash,currency:"USD",unit:"resource_hour",hourlyUsd:"3.600000"},
      billingBoundary:"active_allocation_until_verified_cleanup",startupBillable:true,
      postCompletionIdleBillable:false,minimumBillableSeconds:0,warmReuseSeconds:300});
    const modificationIntent=ActivationExperimentControlIntentSchema.parse({
      account:{actorId,teamId:"owned-workspace",apiOrigin:"https://api.example.test"},
      draftId:null,preparationOperationId:null,
      execution:{id:"journal-priced-modification",teamId:"owned-workspace",ownerUserId:actorId,projectId:null,
        name:"Reviewed modification",method:"inspect_activations",phase:"prepared",revision:1,
        sourceContentHash:"c".repeat(64),plan:{contentHash:planHash,inputHash:"e".repeat(64),runtimeHash:profileHash,
          maximumSpendUsd:null,computePrice,createdAt:reviewedAt,expiresAt:new Date(Date.now()+60_000).toISOString()},updatedAt:reviewedAt},
      request:{teamId:"owned-workspace",id:"journal-priced-modification",expectedRevision:1,planHash,action:"start",
        approvedMaximumSpendUsd:null,approvedPriceHash:await canonicalSha256(computePrice)}});
    const modificationAction="training:start-modification", modificationHash=contentHash(modificationIntent);
    for(const approvedPriceHash of [undefined,"0".repeat(64)]) {
      const changed={...modificationIntent,request:{...modificationIntent.request,approvedPriceHash}};
      await expect(journal("prepareOperation",{action:modificationAction,intentHash:contentHash(changed),reviewedIntent:changed})).rejects.toThrow();
    }
    const modificationOperation=await journal("prepareOperation",{action:modificationAction,intentHash:modificationHash,reviewedIntent:modificationIntent}) as {id:string};
    const modificationCommand={...modificationIntent.request,operationId:modificationOperation.id};
    await journal("retainOperation",{action:modificationAction,intentHash:modificationHash,id:modificationOperation.id,command:modificationCommand,phase:"dispatching"});
    const reopenedModification=new SqliteStore(home);
    try {
      const scopeHash=contentHash({actorId,apiOrigin:"https://api.example.test",teamId:"owned-workspace",projectId:null});
      expect(await reopenedModification.pendingEvaluationOperations({scopeHash,action:modificationAction})).toMatchObject({items:[{
        id:modificationOperation.id,reviewedIntent:modificationIntent,command:modificationCommand,phase:"dispatching",recoveryReady:true}]});
    } finally { await reopenedModification.close(); }
    await expect(journal("retainOperation",{action:modificationAction,intentHash:modificationHash,id:modificationOperation.id,
      command:{...modificationCommand,approvedPriceHash:"0".repeat(64)},phase:"dispatching"})).rejects.toThrow();
    await journal("acknowledgeOperation",{action:modificationAction,intentHash:modificationHash,id:modificationOperation.id});
    expect(await journal("pendingOperations",{action:modificationAction})).toMatchObject({items:[]});
    // Training recovery must keep the exact prepared request and signed Start
    // approval after device reopen. An edited/foreign command must not replace
    // an uncertain paid submission. This exercises the actual HTTP/SQLite owner.
    const trainingFixture=JSON.parse(await readFile(new URL("../../../../packages/sdk/fixtures/training/v2/policy-optimize.valid.json",import.meta.url),"utf8"));
    const trainingForm={baseModel:trainingFixture.job.baseModel,recipe:trainingFixture.job.recipe,
      batch:trainingFixture.source.taskset,evaluation:trainingFixture.source.taskset,validationSplit:"validation",name:"Retained training review",budget:"2",
      gpuSelection:{mode:"automatic",objective:"balanced",gpuCount:1}};
    const trainingIntent=TrainingExperimentRecoveryIntentSchema.parse({draftId:"retained-training-draft",form:trainingForm,
      request:{schemaVersion:"openpond.trainingExperimentSetupRequest.v1",teamId:"owned-workspace",projectId:null,
        baseModel:trainingForm.baseModel,batch:trainingForm.batch,name:trainingForm.name,maximumSpendUsd:2,gpuSelection:trainingForm.gpuSelection,
        settings:{method:"grpo",recipe:{...trainingForm.recipe,dataset:{...trainingForm.recipe.dataset,validationSplit:"validation"}},evaluationTasksetRef:trainingForm.evaluation}}});
    const trainingAction="training:prepare-draft",trainingHash=contentHash(trainingIntent);
    const changedCapIntent={...trainingIntent,form:{...trainingForm,customerCapUsd:"1"},
      request:{...trainingIntent.request,usageFunding:{schemaVersion:"openpond.trainingUsageFundingRequest.v1",billingMode:"actual_usage",customerCapUsd:"2.000000"}}};
    // A journaled review must not replace the user's cap before a lost-reply retry.
    await expect(journal("prepareOperation",{action:trainingAction,intentHash:contentHash(changedCapIntent),reviewedIntent:changedCapIntent})).rejects.toThrow();
    const foreignTrainingIntent={...trainingIntent,request:{...trainingIntent.request,teamId:"foreign-workspace"}};
    await expect(journal("prepareOperation",{action:trainingAction,intentHash:contentHash(foreignTrainingIntent),reviewedIntent:foreignTrainingIntent})).rejects.toThrow("another workspace");
    const trainingOperation=await journal("prepareOperation",{action:trainingAction,intentHash:trainingHash,reviewedIntent:trainingIntent}) as {id:string};
    const trainingRequest=TrainingExperimentSetupRequestSchema.parse({...trainingIntent.request,operationId:trainingOperation.id});
    await journal("retainOperation",{action:trainingAction,intentHash:trainingHash,id:trainingOperation.id,command:trainingRequest,phase:"dispatching"});
    const {schemaVersion:_trainingSchema,baseModel:_trainingBase,settings:_trainingSettings,...trainingRun}=trainingRequest;
    const preparedSource={...trainingFixture.source,modelProject:{...trainingFixture.source.modelProject,portableProjectId:await trainingExperimentConfigurationIdentity(trainingRequest,actorId)}};
    const preparedRequest={...trainingRun,schemaVersion:"openpond.trainingPreparationRequest.v1",configuration:{id:preparedSource.modelProject.id,expectedRevision:preparedSource.modelProject.revision,expectedEtag:preparedSource.modelProject.contentHash}};
    const planContent={schemaVersion:"openpond.trainingPreparationPlan.v1",id:"journal-preparation",creatorUserId:actorId,
      request:preparedRequest,requestHash:await canonicalSha256(preparedRequest),source:preparedSource,submissionHash:"c".repeat(64),createdAt:new Date().toISOString()};
    const plan={...planContent,contentHash:await canonicalSha256(planContent)};
    const estimateFixture=JSON.parse(await readFile(new URL("../../../../packages/sdk/fixtures/python-foundation/training-estimate-http-workflow.json",import.meta.url),"utf8"));
    const controlIntent=TrainingExperimentControlIntentSchema.parse({draftId:trainingIntent.draftId,method:"grpo",preparationOperationId:trainingOperation.id,
      receipt:{schemaVersion:"openpond.trainingPreparationReceipt.v1",plan,revision:1,state:"prepared",jobId:null},
      command:{action:"start",id:plan.id,control:{teamId:"owned-workspace",planHash:plan.contentHash,expectedRevision:1,estimateReview:estimateFixture.response.review}}});
    const controlAction="training:control-preparation",controlHash=contentHash(controlIntent);
    const controlOperation=await journal("prepareOperation",{action:controlAction,intentHash:controlHash,reviewedIntent:controlIntent}) as {id:string};
    await journal("retainOperation",{action:controlAction,intentHash:controlHash,id:controlOperation.id,command:controlIntent.command,phase:"dispatching"});
    const reopenedTraining=new SqliteStore(home);
    try {
      const scopeHash=contentHash({actorId,apiOrigin:"https://api.example.test",teamId:"owned-workspace",projectId:null});
      expect(await reopenedTraining.pendingEvaluationOperations({scopeHash,action:trainingAction})).toMatchObject({items:[{id:trainingOperation.id,command:trainingRequest,reviewedIntent:trainingIntent}]});
      expect(await reopenedTraining.pendingEvaluationOperations({scopeHash,action:controlAction})).toMatchObject({items:[{id:controlOperation.id,command:controlIntent.command,reviewedIntent:controlIntent,phase:"dispatching"}]});
    }finally{await reopenedTraining.close();}
    // Run the renderer's actual client in its own process. Server compilation
    // must not absorb the renderer source tree or change its module resolution.
    const recoveryScript=`
      import { createWorkspaceApi } from './apps/web/src/components/labs/workspace/workspace-api.ts';
      import { loadTrainingExperimentRecovery } from './apps/web/src/components/labs/workspace/useTrainingExperimentRecovery.ts';
      const input=JSON.parse(process.argv[1]);
      const api=createWorkspaceApi(input.connection,input.scope);
      const recovered=await loadTrainingExperimentRecovery(api,input.intent.draftId,'grpo');
      const unrelated=await loadTrainingExperimentRecovery(api,'another-draft','grpo');
      const operation=await api.operation(input.action,input.intent);
      console.log(JSON.stringify({recovered,unrelated,operationId:operation.id}));
    `;
    const recoveredTraining=JSON.parse((await promisify(execFile)(process.execPath,
      ['--import','tsx','--input-type','module','-e',recoveryScript,JSON.stringify({
        connection:{serverUrl:`http://127.0.0.1:${(server.address() as AddressInfo).port}`,token:'schedule-proof-capability',platform:'linux'},
        scope:{teamId:'owned-workspace',projectId:null,actorId,accountKey:'native-training-recovery'},intent:trainingIntent,action:trainingAction,
      })],{timeout:30000,maxBuffer:1048576})).stdout);
    expect(recoveredTraining.recovered.review?.request).toEqual(trainingRequest);
    expect(recoveredTraining.recovered.control?.command).toEqual(controlIntent.command);
    expect(recoveredTraining.unrelated).toEqual({review:null,control:null});
    expect(recoveredTraining.operationId).toBe(trainingOperation.id);
    await expect(journal("retainOperation",{action:trainingAction,intentHash:trainingHash,id:trainingOperation.id,command:{...trainingRequest,maximumSpendUsd:3},phase:"dispatching"})).rejects.toThrow();
    await expect(journal("retainOperation",{action:controlAction,intentHash:controlHash,id:controlOperation.id,command:{...controlIntent.command,control:{...controlIntent.command.control,estimateReview:{...controlIntent.command.control.estimateReview,token:"substituted-review"}}},phase:"dispatching"})).rejects.toThrow();
    actorId="another-actor";expect(await journal("pendingOperations",{action:trainingAction})).toMatchObject({items:[]});expect(await journal("pendingOperations",{action:controlAction})).toMatchObject({items:[]});actorId="local-proof-actor";
    await expect(journal("acknowledgeOperation",{action:controlAction,intentHash:controlHash,id:controlOperation.id,expectedPhase:"reviewed"})).rejects.toThrow("crossed dispatch");
    await journal("acknowledgeOperation",{action:controlAction,intentHash:controlHash,id:controlOperation.id});
    await journal("acknowledgeOperation",{action:trainingAction,intentHash:trainingHash,id:trainingOperation.id});
    // A Model save must survive device reopen with its exact name/checkpoint,
    // and cannot be recovered or changed through a different actor's journal.
    const saveFixture=JSON.parse(await readFile(new URL("../../../../packages/sdk/fixtures/python-foundation/training-model-save-http-workflow.json",import.meta.url),"utf8"));
    const {operationId:_saveOperation,...saveBody}={...saveFixture.command.request,teamId:"owned-workspace"};
    const saveAction="training-result-save",saveIntent={...saveBody,jobId:saveFixture.command.jobId},saveHash=contentHash(saveIntent);
    const saveOperation=await journal("prepareOperation",{action:saveAction,intentHash:saveHash,reviewedIntent:saveIntent}) as {id:string};
    const saveCommand={jobId:saveIntent.jobId,request:{...saveBody,operationId:saveOperation.id}};
    await journal("retainOperation",{action:saveAction,intentHash:saveHash,id:saveOperation.id,command:saveCommand,phase:"dispatching"});
    const reopenedJournal=new SqliteStore(home);
    try { expect(await reopenedJournal.pendingEvaluationOperations({scopeHash:contentHash({actorId,apiOrigin:"https://api.example.test",teamId:"owned-workspace",projectId:null}),action:saveAction})).toMatchObject({items:[{id:saveOperation.id,reviewedIntent:saveIntent,command:saveCommand,recoveryReady:true}]}); }
    finally { await reopenedJournal.close(); }
    await expect(journal("retainOperation",{action:saveAction,intentHash:saveHash,id:saveOperation.id,command:{...saveCommand,request:{...saveCommand.request,artifact:{...saveCommand.request.artifact,contentHash:"e".repeat(64)}}},phase:"dispatching"})).rejects.toThrow();
    actorId="another-actor";expect(await journal("pendingOperations",{action:saveAction})).toMatchObject({items:[]});actorId="local-proof-actor";
    await journal("acknowledgeOperation",{action:saveAction,intentHash:saveHash,id:saveOperation.id});
    // Serving recovery must retain action/version/revision across real HTTP and
    // SQLite reopen, so a lost activation cannot become a fresh paid command.
    const servingFixture=JSON.parse(await readFile(new URL("../../../../packages/sdk/fixtures/python-foundation/training-model-serving-control-http-workflow.json",import.meta.url),"utf8"));
    // Retain a historical ten-minute approval exactly; the host rejects new
    // activations outside the current five-minute policy after operation replay.
    const {operationId:_servingOperation,...servingBody}={...servingFixture.request,teamId:"owned-workspace",idleTimeoutSeconds:600};
    const servingAction="training-model-serving-control",servingIntent={...servingBody,modelProjectId:servingFixture.modelProjectId},servingHash=contentHash(servingIntent);
    const servingOperation=await journal("prepareOperation",{action:servingAction,intentHash:servingHash,reviewedIntent:servingIntent}) as {id:string};
    const servingCommand={modelProjectId:servingFixture.modelProjectId,request:{...servingBody,operationId:servingOperation.id}};
    await journal("retainOperation",{action:servingAction,intentHash:servingHash,id:servingOperation.id,command:servingCommand,phase:"dispatching"});
    const reopenedServing=new SqliteStore(home);
    try { expect(await reopenedServing.pendingEvaluationOperations({scopeHash:contentHash({actorId,apiOrigin:"https://api.example.test",teamId:"owned-workspace",projectId:null}),action:servingAction})).toMatchObject({items:[{id:servingOperation.id,reviewedIntent:servingIntent,command:servingCommand,recoveryReady:true}]}); }
    finally { await reopenedServing.close(); }
    await expect(journal("retainOperation",{action:servingAction,intentHash:servingHash,id:servingOperation.id,command:{...servingCommand,request:{...servingCommand.request,action:"stop"}},phase:"dispatching"})).rejects.toThrow();
    actorId="another-actor";expect(await journal("pendingOperations",{action:servingAction})).toMatchObject({items:[]});actorId="local-proof-actor";
    await journal("acknowledgeOperation",{action:servingAction,intentHash:servingHash,id:servingOperation.id});
    const {operationId:_unused,...reviewedIntent}=input("journal-original"),intentHash=contentHash(reviewedIntent),action="experiment-evaluation-schedule";
    const operation=await journal("prepareOperation",{action,intentHash,reviewedIntent}) as {id:string};
    const frozenCommand={operation:"publish",request:{...reviewedIntent,operationId:operation.id}};
    await journal("retainOperation",{action,intentHash,id:operation.id,command:frozenCommand,phase:"reviewed"});
    const peer=new SqliteStore(home),scopeHash=contentHash({actorId,apiOrigin:"https://api.example.test",teamId:"owned-workspace",projectId:null});
    try{expect(await peer.pendingEvaluationOperations({scopeHash,action})).toMatchObject({items:[{id:operation.id,reviewedIntent,command:frozenCommand,phase:"reviewed",recoveryReady:true}]});}finally{await peer.close();}
    await expect(journal("retainOperation",{action,intentHash,id:operation.id,command:{...frozenCommand,request:{...frozenCommand.request,maximumAttempts:3}},phase:"reviewed"})).rejects.toThrow();
    actorId="another-actor";expect(await journal("pendingOperations",{action})).toMatchObject({items:[]});actorId="local-proof-actor";
    await journal("retainOperation",{action,intentHash,id:operation.id,command:frozenCommand,phase:"dispatching"});
    await expect(journal("acknowledgeOperation",{action,intentHash,id:operation.id,expectedPhase:"reviewed"})).rejects.toThrow("crossed dispatch");
    const changedIntent={...reviewedIntent,maximumAttempts:3};await expect(journal("prepareOperation",{action,intentHash:contentHash(changedIntent),reviewedIntent:changedIntent})).rejects.toThrow("original uncertain");
    verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:frozenCommand.request}));
    await journal("acknowledgeOperation",{action,intentHash,id:operation.id});expect(await journal("pendingOperations",{action})).toMatchObject({items:[]});
    // A lost acknowledgement reply must preserve the original immutable
    // command even after another window prepares the same reviewed intent.
    const replacement=await journal("prepareOperation",{action,intentHash,reviewedIntent}) as {id:string};expect(replacement.id).not.toBe(operation.id);
    await journal("retainOperation",{action,intentHash,id:operation.id,command:frozenCommand,phase:"dispatching"});
    await journal("acknowledgeOperation",{action,intentHash,id:operation.id});
    await expect(journal("retainOperation",{action,intentHash,id:operation.id,command:{...frozenCommand,request:{...frozenCommand.request,maximumAttempts:3}},phase:"dispatching"})).rejects.toThrow();
    const discardedCommand={...frozenCommand,request:{...frozenCommand.request,operationId:replacement.id}};
    await journal("retainOperation",{action,intentHash,id:replacement.id,command:discardedCommand,phase:"reviewed"});
    await journal("acknowledgeOperation",{action,intentHash,id:replacement.id,expectedPhase:"reviewed"});
    await expect(journal("retainOperation",{action,intentHash,id:replacement.id,command:discardedCommand,phase:"dispatching"})).rejects.toThrow();
    expect(dispatches).toBe(0);expect((await experiments.list({teamId:"owned-workspace"})).items).toEqual([]);
    const original=verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:input("publish-lost")}));
    expect(dispatches).toBe(0);due(original.id);await scheduler.runDue();loseReply=true;await scheduler.runDue();
    let value=await read(original.id);expect(value.fires[0]?.state).toBe("uncertain");
    const actual=(await experiments.list({teamId:"owned-workspace"})).items[0]!;await experiments.wait(actual.id);
    expect(dispatches).toBe(1);await scheduler.stop();await scheduler.close();scheduler=makeScheduler();await scheduler.runDue();
    value=await read(original.id);expect(value.fires[0]).toMatchObject({executionId:actual.id,state:"completed",cleanupComplete:true,actualSpendUsd:0.000011});expect(dispatches).toBe(1);
    const recurrence=verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:input("publish-recurring")}));
    for(let occurrence=0;occurrence<2;occurrence++) {
      due(recurrence.id);await scheduler.runDue();await scheduler.runDue();
      const current=await read(recurrence.id),id=current.fires.at(-1)!.executionId!;await experiments.wait(id);await scheduler.runDue();
    }
    expect((await read(recurrence.id)).fires.map(item=>item.state)).toEqual(["completed","completed"]);expect(dispatches).toBe(3);
    due(recurrence.id);await scheduler.runDue();expect(await read(recurrence.id)).toMatchObject({state:"blocked"});expect(dispatches).toBe(3);
    actorId="another-actor";await expect(client().command({operation:"publish",request:{...input("foreign-overwrite",recurrence.id),enabled:false}})).rejects.toThrow("another owner");actorId="local-proof-actor";expect((await read(recurrence.id)).actorId).toBe(actorId);
    // Hold the real canonical qualifier after occurrence intent is retained.
    const paused=verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:input("publish-cancel-qualification")}));due(paused.id);await scheduler.runDue();
    holdCatalog=true;catalogEntered=new Promise<void>(resolve=>{notifyCatalog=resolve;});const ticking=scheduler.runDue();await catalogEntered;
    value=await read(paused.id);await client().command({operation:"control",request:{operationId:"cancel-before-insert",teamId:"owned-workspace",id:paused.id,expectedRevision:value.revision,action:"cancel_active"}});
    holdCatalog=false;releaseCatalog();await ticking;
    expect((await read(paused.id)).fires[0]).toMatchObject({state:"cancelled",executionId:null,actualSpendUsd:0,cleanupComplete:true});expect(dispatches).toBe(3);
    // Cancellation after the optimistic dispatched event must still release the
    // exact unused reservation if the trusted provider fence was never crossed.
    const late=verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:input("publish-cancel-provider")}));due(late.id);await scheduler.runDue();
    const append=store.appendLocalExperimentEvent.bind(store);let cancelled=false;
    store.appendLocalExperimentEvent=async(event)=> {
      await append(event);
      if(event.type==="model.dispatch"&&!cancelled){cancelled=true;const pending=await read(late.id);await client().command({operation:"control",request:{operationId:"cancel-before-transport",teamId:"owned-workspace",id:late.id,expectedRevision:pending.revision,action:"cancel_active"}});}
    };
    await scheduler.runDue();const lateOperation=(await read(late.id)).fires[0]!.operationId,lateRun=(await experiments.list({teamId:"owned-workspace"})).items.find(item=>item.operationId===lateOperation)!;
    await experiments.wait(lateRun.id);store.appendLocalExperimentEvent=append;await scheduler.runDue();
    expect(await experiments.read({teamId:"owned-workspace",id:lateRun.id})).toMatchObject({cleanupComplete:true,usage:{costUsd:0,heldUsd:0,uncertainRequests:0}});expect(dispatches).toBe(3);
    judgeMode=true;const judgedPackage=source(undefined,true),judgedIntent=input("publish-cancel-private-judge");
    judgedIntent.configuration.request.taskset={id:judgedPackage.taskset.id,revision:judgedPackage.taskset.revision,contentHash:judgedPackage.taskset.contentHash};
    const judged=verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:judgedIntent}));due(judged.id);await scheduler.runDue();
    const transactJudge=store.localJudgeBudgetTransaction.bind(store);let judgeCancelled=false;
    store.localJudgeBudgetTransaction=async(...args)=> {
      const result=await transactJudge(...args);
      if(args[0].intent==="dispatch"&&!judgeCancelled){judgeCancelled=true;const pending=await read(judged.id);await client().command({operation:"control",request:{operationId:"cancel-before-private-judge",teamId:"owned-workspace",id:judged.id,expectedRevision:pending.revision,action:"cancel_active"}});}
      return result;
    };
    await scheduler.runDue();const judgedOperation=(await read(judged.id)).fires[0]!.operationId,judgedRun=(await experiments.list({teamId:"owned-workspace"})).items.find(item=>item.operationId===judgedOperation)!;
    await experiments.wait(judgedRun.id);store.localJudgeBudgetTransaction=transactJudge;await scheduler.runDue();
    expect(judgeCancelled).toBe(true);expect(await experiments.read({teamId:"owned-workspace",id:judgedRun.id})).toMatchObject({cleanupComplete:true,usage:{costUsd:0.000011,heldUsd:0,uncertainRequests:0}});expect(dispatches).toBe(4);
    // Failure story: shared shutdown must keep the actual schedule guard DB
    // alive while an in-flight canonical provider abort records its uncertainty.
    judgeMode=false;blockProvider=true;
    const stopping=verifyExperimentEvaluationSchedule(await client().command({operation:"publish",request:input("publish-shutdown-active")}));
    due(stopping.id);await scheduler.runDue();await scheduler.runDue();await providerEntered;
    const stoppingFire=(await read(stopping.id)).fires[0]!;expect(dispatches).toBe(5);
    await closeCoordinatedEvaluations({schedules:scheduler,localExperiments:experiments,benchmarks:{close:async()=>{}},improvements:{close:async()=>{}},drainWork:async()=>{},advancedBoundary:{close:async()=>{}}});
    expect(await experiments.read({teamId:"owned-workspace",id:stoppingFire.executionId!})).toMatchObject({cleanupComplete:true,usage:{costUsd:null,uncertainRequests:1}});
    // Reopening the actual persistent owners recovers the original retained Run.
    blockProvider=false;await experiments.recover();scheduler=makeScheduler();await scheduler.runDue();
    expect((await read(stopping.id)).fires[0]).toMatchObject({executionId:stoppingFire.executionId,state:"uncertain",cleanupComplete:true,actualSpendUsd:null});expect(dispatches).toBe(5);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));await scheduler.stop();await experiments.close();await scheduler.close();await store.close();await rm(home,{recursive:true,force:true});}
});
