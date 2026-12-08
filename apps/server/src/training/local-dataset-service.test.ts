import { mkdtemp,rm,mkdir,writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect,test } from "vitest";
import { contentHash,sha256 } from "@openpond/harness";
import { compileTasksetDraftWorkspace } from "openpond-sdk/dataset-workspaces";
import { createTasksetDraftWorkspace,saveTasksetDraftWorkspaceDocument } from "openpond-sdk/taskset-drafts";
import { SqliteStore } from "../store/store.js";
import { createLocalDatasetService } from "./local-dataset-service.js";
import { createLocalDatasetSync } from "./local-dataset-sync.js";
import type { LocalDatasetRecord } from "@openpond/contracts";

// Failure story: a grader's attached ID used to fail inspection, forcing a
// whole-dataset export that leaked unrelated file bytes into the model context.
test("grader inspection resolves attached IDs and bounds fixtures and verifier source", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "openpond-grader-inspection-"));
  const store = new SqliteStore(home);
  try {
    const service = createLocalDatasetService({store,home});
    const source = "export function verify() { return {score:1,passed:true,feedback:'ok',evidenceRefs:[]}; }" + " ".repeat(30_000);
    const file = (path:string,content:string) => ({path,base64:Buffer.from(content).toString("base64"),sizeBytes:Buffer.byteLength(content),contentHash:sha256(Buffer.from(content))});
    const created = await service.request({action:"create",operationId:"inspect-grader",payload:{name:"Evidence",draft:{
      graders:[{id:"facts",version:"1",label:"Facts",kind:"custom_verifier",runtime:"isolated_javascript",module:"graders/facts.js",exportName:"verify",timeoutMs:1000,networkPolicy:"none",weight:1,hardGate:true,rewardEligible:false,privileged:true,metadata:{}}],
      graderFixtures:Array.from({length:30},(_,index)=>({id:`case-${index}`,taskId:"one",label:"positive",output:{text:"answer"},infrastructureError:null,expectedPassed:true,expectedRewardEligible:false,metadata:{graderIds:["facts"]}})),
      tasks:[{schemaVersion:"openpond.taskData.v1",id:"one",clusterKey:"one",split:"validation",input:{prompt:"Answer"},expectedOutput:{text:"answer"},policyVisibleContext:{},privilegedContextRef:null,sourceRefs:[],tags:[],metadata:{}}],
    },files:[file("graders/facts.js",source),file("inputs/unrelated.txt","Unrelated private input bytes")]}}) as {record:LocalDatasetRecord};
    const id=created.record.workspace.draft.id;
    const listed=await service.request({action:"list_graders",id,expectedRevision:1}) as {summaries:import("@openpond/contracts").ChatResourceSummary[]};
    const inspect=(graderId:string,offset=0,limit=20)=>service.request({action:"read_grader",id,expectedRevision:1,payload:{graderId,view:"inspection",offset,limit}});
    const result=await inspect(listed.summaries[0]!.id) as {dataset:{id:string;revision:number};grader:{id:string};fixtures:{total:number;items:unknown[];hasMore:boolean};files:{path:string;content:string;truncated:boolean}[]};
    expect(result.dataset).toMatchObject({id,revision:1});
    expect(result.grader.id).toBe("facts");
    expect(listed.summaries[0]).toMatchObject({location:"local",datasetId:id,datasetRevision:1,contentHash:contentHash(result.grader)});
    expect(result).not.toHaveProperty("record");
    expect(result.fixtures).toMatchObject({total:30,hasMore:true});
    expect(result.fixtures.items).toHaveLength(20);
    expect(result.files.map(file=>file.path)).toEqual(["graders/facts.js"]);
    expect(result.files[0]!.content).toHaveLength(24_000);
    expect(result.files[0]!.truncated).toBe(true);
    expect(JSON.stringify(result)).not.toContain("Unrelated private input bytes");
    expect(await inspect("facts",25,5)).toMatchObject({fixtures:{total:30,hasMore:false}});
    await expect(inspect("other-dataset-grader")).rejects.toThrow("saved grader");
  } finally {await store.close();await rm(home,{recursive:true,force:true});}
});

// Failure story: a local PDF corpus larger than the hosted envelope must retain
// all bytes and revisions, while a selected run excludes unrelated PDF inputs
// and retains the shared workflow resources needed to execute that selection.
// The same corpus must still fail the default hosted compilation boundary.
test("large folder saves stay local and selected runs retain their exact dataset authority",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-large-local-dataset-"));
  const store=new SqliteStore(home);
  try {
    const service=createLocalDatasetService({store,home});
    const first=await service.request({action:"create",operationId:"large-local-create",payload:{name:"Large local corpus"}}) as {record:LocalDatasetRecord};
    const workspace=first.record.workspace;
    const folder=path.join(home,"authored");await mkdir(path.join(folder,"inputs"),{recursive:true});
    const files=[{name:"small.pdf",bytes:Buffer.from("small source")},{name:"large.pdf",bytes:Buffer.alloc(50*1024*1024,65)},
      {name:"shared.py",bytes:Buffer.from("print('shared workflow')")}];
    const inventory=files.map(file=>({asset:{id:file.name,path:`inputs/${file.name}`,contentHash:sha256(file.bytes),sizeBytes:file.bytes.length,mediaType:file.name.endsWith(".py")?"text/x-python":"application/pdf",visibility:"policy"},sourcePath:`inputs/${file.name}`}));
    const tasks=inventory.slice(0,2).map(({asset})=>({schemaVersion:"openpond.taskData.v1",id:asset.id,clusterKey:asset.id,split:"validation",input:{prompt:"Read the attached source."},expectedOutput:{text:"pond"},policyVisibleContext:{},privilegedContextRef:null,sourceRefs:[],tags:[],metadata:{},
      assets:[{id:asset.id,sourceRefId:"source",artifactRef:asset.path,fileName:asset.id,mediaType:asset.mediaType,sha256:asset.contentHash,sizeBytes:asset.sizeBytes,split:"validation",metadata:{portableAsset:asset}}]}));
    await writeFile(path.join(folder,"taskset.json"),JSON.stringify({...workspace.draft,objective:"Read PDF inputs",tasks,
      environment:{...workspace.draft.environment,resources:[{id:"shared-workflow",kind:"file",path:"inputs/shared.py",mediaType:"text/x-python",visibility:"policy_visible",required:true,metadata:{}}]},
      graders:[{id:"exact",version:"1",label:"Exact",kind:"state",weight:1,hardGate:true,rewardEligible:false,privileged:true,config:{fields:["text"]},metadata:{}}],
      metadata:{...workspace.draft.metadata,portableFileInventory:inventory}}));
    for(const file of files)await writeFile(path.join(folder,"inputs",file.name),file.bytes);
    const request={action:"save",id:workspace.draft.id,expectedRevision:1,operationId:"large-local-save",payload:{path:folder}};
    const saved=(await service.request(request) as {record:LocalDatasetRecord}).record;
    expect(saved.workspace.draft.revision).toBe(2);
    expect(saved.workspace.files.find(file=>file.path==="inputs/large.pdf")?.contentHash).toBe(inventory[1]!.asset.contentHash);
    expect((await service.request(request) as {record:LocalDatasetRecord}).record.workspace.contentHash).toBe(saved.workspace.contentHash);
    expect((await service.read(workspace.draft.id,1)).workspace.contentHash).toBe(workspace.contentHash);
    const [listing]=await store.listLocalDatasetListings();
    expect(listing?.workspace).not.toHaveProperty("files");
    expect(listing?.workspace.contentHash).toBe(saved.workspace.contentHash);
    expect(await store.listLocalDatasets(true)).toEqual([]);
    // Metadata CAS keeps the authored revision fixed; cached catalog polls must
    // still reflect its checks and must not expose mutable cached objects.
    listing!.workspace.draft.name="Mutated caller copy";
    expect((await store.listLocalDatasetListings())[0]!.workspace.draft.name).toBe(saved.workspace.draft.name);
    const checked=await store.updateLocalDatasetMetadata(workspace.draft.id,contentHash(saved),record=>({...record,packageHash:"a".repeat(64)}));
    expect((await store.listLocalDatasetListings())[0]!.packageHash).toBe(checked.packageHash);
    expect(()=>compileTasksetDraftWorkspace({workspace:saved.workspace,preparation:null,adapterId:"openpond-desktop-taskset-authoring-v1",now:saved.workspace.draft.updatedAt})).toThrow("task_json_size_exceeded");
    const selected=service.compile(saved,["small.pdf"]);
    expect(selected.taskset.metadata.sourcePackageHash).toBe(saved.workspace.contentHash);
    expect(selected.taskset.tasks.map(task=>task.id)).toEqual(["small.pdf"]);
    expect(selected.files.some(file=>file.asset.id==="large.pdf")).toBe(false);
    expect(selected.files.find(file=>file.asset.id==="small.pdf")?.asset.contentHash).toBe(inventory[0]!.asset.contentHash);
    expect(selected.files.find(file=>file.asset.path==="inputs/shared.py")?.asset.contentHash).toBe(inventory[2]!.asset.contentHash);
    const hydrated=await service.packageDataset(workspace.draft.id,2,["small.pdf"]);
    expect(hydrated.package.contentHash).toBe(selected.contentHash);
    expect(hydrated.record.workspace.files.some(file=>file.path==="inputs/large.pdf")).toBe(false);
    await expect(service.request({...request,operationId:"stale-folder"})).rejects.toThrow(/changed/);
  }finally {await store.close();await rm(home,{recursive:true,force:true});}
},120_000);

// A complete public corpus used to hit one task's 100k-node budget, forcing an
// accidental sampled Dataset despite fitting the declared authoring byte limit.
test("imports and packages a complete multi-thousand-row corpus without sampling its splits", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "openpond-full-local-corpus-"));
  const store = new SqliteStore(home);
  try {
    const service = createLocalDatasetService({ store, home });
    const tasks = Array.from({ length: 8792 }, (_, index) => ({ schemaVersion: "openpond.taskData.v1",
      id: `task-${index}`, clusterKey: `family-${index}`, split: index < 7473 ? "train" : "frozen_eval",
      input: { prompt: `What is ${index} plus one?` }, expectedOutput: { text: String(index + 1) },
      policyVisibleContext: {}, privilegedContextRef: null, sourceRefs: [], tags: [], metadata: { sourceRow: index } }));
    const request = { action: "create", operationId: "complete-corpus", payload: { name: "Complete arithmetic corpus",
      draft: { objective: "Solve each arithmetic problem and return its numeric answer.", tasks, graders: [{ id: "exact", version: "1", label: "Exact", kind: "state", weight: 1,
        hardGate: true, rewardEligible: false, privileged: true, config: { fields: ["text"] }, metadata: {} }] } } };
    const first = (await service.request(request) as { record: LocalDatasetRecord }).record;
    expect(first.workspace.draft.tasks).toHaveLength(8792);
    const packaged = await service.packageDataset(first.workspace.draft.id, 1);
    expect(packaged.package.taskset.tasks.filter(task => task.split === "train")).toHaveLength(7473);
    expect(packaged.package.taskset.tasks.filter(task => task.split === "frozen_eval")).toHaveLength(1319);
    expect((await service.request(request) as { record: LocalDatasetRecord }).record.workspace.contentHash).toBe(first.workspace.contentHash);
    expect((await service.read(first.workspace.draft.id, 1)).workspace.draft.tasks).toHaveLength(8792);
  } finally { await store.close(); await rm(home, { recursive: true, force: true }); }
}, 60_000);

// Failure story: an uncertain write must recover the exact saved revision,
// edits must preserve older bytes, and settling a cloud receipt must not block
// or roll back a simultaneous authored edit. No account is needed locally.
test("independent local drafts retain revisions, operation identity and concurrent sync state",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-chat-dataset-"));
  let store=new SqliteStore(home);
  try {
    let service=createLocalDatasetService({store,home});
    const input={action:"create",operationId:"create-local",payload:{name:"Local examples"}};
    const first=await service.request(input) as {record:LocalDatasetRecord};
    expect(first.record.workspace.draft.modelScope).toBeNull();
    expect((await service.request(input) as {record:LocalDatasetRecord}).record).toEqual(first.record);
    await expect(service.request({...input,payload:{name:"Different intent"}})).rejects.toThrow(/different input/);
    const id=first.record.workspace.draft.id;
    const checked=await service.request({action:"validate",id,expectedRevision:1}) as {record:LocalDatasetRecord};
    expect(checked.record.checks[0]?.status).toBe("failed");
    const sync={apiOrigin:"https://example.test",actorId:"actor",teamId:"team",datasetId:"remote",remoteRevision:1,
      acknowledgedHash:first.record.workspace.contentHash,remoteHash:"a".repeat(64),pendingLocalHash:null,paused:false,status:"synced" as const,error:null,operationId:null,pendingWorkspace:null};
    const latest=await store.readLocalDataset(id);
    await store.updateLocalDatasetMetadata(id,contentHash(latest),r=>({...r,sync}));
    const edit={...checked.record,workspace:saveTasksetDraftWorkspaceDocument({workspace:checked.record.workspace,expectedDraftRevision:1,
      draft:{...checked.record.workspace.draft,objective:"Still incomplete"},now:"2026-10-10T18:00:00.000Z"})};
    const saved=await store.saveLocalDataset({record:edit,expectedRevision:1,operationId:"edit-local",requestHash:contentHash(edit)});
    expect(saved.sync).toEqual(sync);
    expect(saved.checks[0]?.workspaceHash).not.toBe(saved.workspace.contentHash);
    expect((await service.read(id,1)).workspace).toEqual(first.record.workspace);
    await expect(store.saveLocalDataset({record:edit,expectedRevision:1,operationId:"stale-edit",requestHash:contentHash(edit)})).rejects.toThrow(/changed/);
    await store.prepareChatExperimentGroup("group","b".repeat(64),{pins:["exact"]});
    await expect(store.prepareChatExperimentGroup("group","c".repeat(64),{})).rejects.toThrow(/different inputs/);
    const owner=saved.ownerId;await store.close();store=new SqliteStore(home);service=createLocalDatasetService({store,home});
    expect(await store.localResourceOwnerId()).toBe(owner);
    expect((await service.request(input) as {record:LocalDatasetRecord}).record).toEqual(first.record);
    expect(await store.readChatExperimentGroup("group","b".repeat(64))).toEqual({pins:["exact"]});
  } finally {await store.close();await rm(home,{recursive:true,force:true});}
});

// Failure story: testing one grader must not execute or qualify its siblings.
// Checks of another grader can be retained only for the exact authored bytes;
// otherwise an edit could inherit a whole-dataset passed badge from old tests.
test("individual grader checks retain exact sibling scopes and invalidate them after an edit",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-grader-scope-"));const store=new SqliteStore(home);
  try {
    const service=createLocalDatasetService({store,home});
    const graders=["first","second"].map(id=>({id,version:"1",label:id,kind:"state",weight:1,hardGate:true,rewardEligible:false,privileged:true,config:{fields:["text"]},metadata:{}}));
    const fixtures=graders.flatMap(grader=>[true,false].map(good=>({id:`${grader.id}-${good}`,taskId:"one",label:good ? "positive" : "negative",output:{text:good ? "pond" : "wrong"},infrastructureError:null,expectedPassed:good,expectedRewardEligible:false,metadata:{graderIds:[grader.id]}})));
    const created=await service.request({action:"create",operationId:"scoped",payload:{name:"Scoped checks",draft:{objective:"Test each grader independently",graders,graderFixtures:fixtures,tasks:[{schemaVersion:"openpond.taskData.v1",id:"one",clusterKey:"one",split:"validation",input:{prompt:"Reply with pond."},expectedOutput:{text:"pond"},policyVisibleContext:{},privilegedContextRef:null,sourceRefs:[],tags:[],metadata:{}}]}}}) as {record:LocalDatasetRecord};
    const id=created.record.workspace.draft.id;
    const check=async(graderId:string,expectedRevision:number)=>(await service.request({action:"test_grader",id,expectedRevision,payload:{graderId}}) as {record:LocalDatasetRecord}).record.checks.find(check=>check.kind==="graders")!;
    const first=await check("first",1);
    expect(first).toMatchObject({status:"unavailable",checked:2,total:4});
    expect(first.scopes).toEqual(expect.arrayContaining([{graderId:"first",status:"passed",checked:2,total:2},{graderId:"second",status:"unavailable",checked:0,total:2}]));
    expect(await check("first",1)).toMatchObject({status:"unavailable",checked:2,total:4});
    const second=await check("second",1);
    expect(second).toMatchObject({status:"passed",checked:4,total:4});
    expect(second.scopes?.every(scope=>scope.status==="passed")).toBe(true);
    await service.request({action:"save",id,expectedRevision:1,operationId:"edited",payload:{draft:{objective:"Check the new revision"}}});
    const edited=await check("second",2);
    expect(edited).toMatchObject({status:"unavailable",checked:2,total:4});
    expect(edited.scopes).toEqual(expect.arrayContaining([{graderId:"first",status:"unavailable",checked:0,total:2},{graderId:"second",status:"passed",checked:2,total:2}]));

    const third = { ...graders[0], id: "third", label: "Exact answer", kind: "content",
      config: { operator: "final_answer_equals_expected" } };
    const ownFixtures = fixtures.slice(0, 2).map(fixture => ({ ...fixture, id: fixture.id.replace("first", "third") }));
    const payload = { grader: third, fixtures: ownFixtures, fixtureScope: "grader" };
    const preview = { action: "preview_grader", id, expectedRevision: 2, payload };
    const before = await service.read(id);
    expect(await service.request(preview)).toMatchObject({ grader: { graderId: "third", status: "passed", checked: 2, total: 2 } });
    expect(await service.read(id)).toEqual(before);
    await service.request({ ...preview, action: "save_grader", operationId: "save-previewed-grader" });
    const saved = await service.read(id);
    expect(saved.workspace.draft.revision).toBe(3);
    expect(saved.workspace.draft.graders.map(grader => grader.id)).toEqual(["first", "second", "third"]);
    expect(saved.workspace.draft.graderFixtures.slice(0, fixtures.length)).toEqual(before.workspace.draft.graderFixtures);
    expect(saved.workspace.draft.graderFixtures.slice(fixtures.length).map(fixture => fixture.metadata.graderIds)).toEqual([["third"], ["third"]]);
    expect(await service.read(id, 2)).toEqual(before);
    await expect(service.request(preview)).rejects.toThrow("The Dataset changed");
  } finally {await store.close();await rm(home,{recursive:true,force:true});}
});

// Failure story: a cloud server may commit an upload before its reply is lost.
// Restart must recover its receipt and upload a later edit exactly once, rather
// than create duplicate datasets or overwrite the original acknowledged bytes.
test("cloud sync recovers a lost upload reply and coalesces later saved revisions",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"openpond-chat-sync-"));const store=new SqliteStore(home);
  let actorId="actor";
  const access=async()=>({apiBaseUrl:"https://example.test",token:"test-token",actorId,teamId:"team"});
  let remote:Record<string,unknown>|null=null,lost=true,writes=0,publishes=0,begins=0,losePublish=true,loseBegin=true;
  const operations=new Map<string,unknown>();
  const transport:typeof fetch=async(url,init)=>{
    const target=new URL(String(url));
    if(target.pathname.includes("/operations/"))return Response.json(operations.get(decodeURIComponent(target.pathname.split("/").at(-1)!))??null);
    if(target.pathname.endsWith("/validate")) {
      const workspace=remote!.workspace as LocalDatasetRecord["workspace"];
      const value=compileTasksetDraftWorkspace({workspace,preparation:null,adapterId:"openpond-desktop-taskset-authoring-v1",now:workspace.draft.updatedAt});
      return Response.json({teamId:"team",datasetId:workspace.draft.id,revision:workspace.draft.revision,workspaceHash:workspace.contentHash,packageHash:value.contentHash,release:{id:value.taskset.id,revision:value.taskset.revision,contentHash:value.taskset.contentHash}});
    }
    if(target.pathname.endsWith("/publish") || target.pathname.endsWith("/begin-version")) {
      const body=JSON.parse(String(init!.body)) as {operationId:string;expectedRevision:number;packageHash?:string},prior=remote;
      const base=remote!.workspace as LocalDatasetRecord["workspace"];
      const publishing=target.pathname.endsWith("/publish");
      expect(body.expectedRevision).toBe(base.draft.revision);
      const value=compileTasksetDraftWorkspace({workspace:base,preparation:null,adapterId:"openpond-desktop-taskset-authoring-v1",now:base.draft.updatedAt});
      const ref={id:value.taskset.id,revision:value.taskset.revision,contentHash:value.taskset.contentHash};
      const workspace=createTasksetDraftWorkspace({schemaVersion:base.schemaVersion,files:base.files,draft:{...base.draft,revision:base.draft.revision+1,status:publishing ? "published" : "draft",publishedTasksetRef:publishing ? ref : base.draft.publishedTasksetRef}});
      remote={...remote,revision:workspace.draft.revision,workspace,publication:publishing ? {tasksetId:ref.id,release:ref,packageHash:value.contentHash} : remote!.publication};
      operations.set(body.operationId,{operationId:body.operationId,kind:publishing ? "publish" : "begin_version",requestHash:contentHash(body),receipt:remote,base:prior});
      if(publishing){publishes++;if(losePublish){losePublish=false;throw new Error("Publication reply lost");}}
      else{begins++;if(loseBegin){loseBegin=false;throw new Error("Begin version reply lost");}}
      return Response.json(remote);
    }
    if(init?.method==="PUT"){
      writes++;const body=JSON.parse(String(init.body)) as {operationId:string;workspace:LocalDatasetRecord["workspace"]};
      const prior=remote;
      remote={schemaVersion:"openpond.datasetWorkspaceReceipt.v1",teamId:"team",datasetId:body.workspace.draft.id,revision:body.workspace.draft.revision,workspace:body.workspace,publication:null};
      operations.set(body.operationId,{operationId:body.operationId,kind:prior?"save":"create",requestHash:contentHash(body),receipt:remote,base:prior});
      if(lost){lost=false;throw new Error("Reply lost after commit");}
      return Response.json(remote);
    }
    return Response.json(remote);
  };
  let sync=createLocalDatasetSync({store,access,fetch:transport});
  try {
    const service=createLocalDatasetService({store,home});
    const created=await service.request({action:"create",operationId:"source",payload:{name:"Cloud sync examples",draft:{objective:"Check exact answers",tasks:[{schemaVersion:"openpond.taskData.v1",id:"one",clusterKey:"one",split:"validation",input:{prompt:"Reply with pond."},expectedOutput:{text:"pond"},policyVisibleContext:{},privilegedContextRef:null,sourceRefs:[],tags:[],metadata:{}}],graders:[{id:"accuracy",version:"1",label:"Exact answer",kind:"content",weight:1,hardGate:true,rewardEligible:false,privileged:true,config:{operator:"final_answer_equals_expected"},metadata:{}}]}}}) as {record:LocalDatasetRecord};
    const id=created.record.workspace.draft.id;
    const failed=await sync.action("upload",created.record,{});
    expect(failed.sync?.status).toBe("retry");expect(writes).toBe(1);
    await sync.close();sync=createLocalDatasetSync({store,access,fetch:transport});
    const edit=createTasksetDraftWorkspace({schemaVersion:failed.workspace.schemaVersion,files:failed.workspace.files,draft:{...failed.workspace.draft,revision:2,objective:"A newer local edit"}});
    await store.saveLocalDataset({record:{...failed,workspace:edit},expectedRevision:1,operationId:"newer",requestHash:contentHash(edit)});
    const recovered=await sync.action("sync",(await store.readLocalDataset(id))!,{});
    expect(writes).toBe(2);expect(recovered.sync).toMatchObject({status:"synced",remoteRevision:2,acknowledgedHash:edit.contentHash,pendingWorkspace:null});
    expect((remote!.workspace as LocalDatasetRecord["workspace"]).draft.objective).toBe("A newer local edit");
    expect((await store.readLocalDataset(id,1))!.workspace.draft.objective).toBe("Check exact answers");
    await expect(sync.action("publish",recovered,{})).rejects.toThrow(/Publication reply lost/);
    await sync.close();sync=createLocalDatasetSync({store,access,fetch:transport});
    const published=await sync.action("publish",(await store.readLocalDataset(id))!,{});
    expect(publishes).toBe(1);expect(published.sync?.remoteRevision).toBe(3);
    const frozen=remote!.workspace as LocalDatasetRecord["workspace"];
    const newer=await service.request({action:"save",id,expectedRevision:2,operationId:"after-publication",payload:{draft:{objective:"An edit after immutable publication"}}}) as {record:LocalDatasetRecord};
    const interrupted=await sync.action("sync",newer.record,{});expect(interrupted.sync?.beginVersionOperationId).toBeTruthy();
    await sync.close();sync=createLocalDatasetSync({store,access,fetch:transport});
    const settled=await sync.action("sync",(await store.readLocalDataset(id))!,{});
    expect(begins).toBe(1);expect(writes).toBe(3);expect(settled.sync?.remoteRevision).toBe(5);expect(frozen.draft.status).toBe("published");
    expect(frozen.draft.objective).toBe("A newer local edit");
    actorId="changed-account";const fenced=await sync.action("sync",settled,{});expect(fenced.sync?.status).toBe("retry");expect(writes).toBe(3);actorId="actor";
    const diverged=remote!.workspace as LocalDatasetRecord["workspace"];
    const remoteEdit=createTasksetDraftWorkspace({schemaVersion:diverged.schemaVersion,files:diverged.files,draft:{...diverged.draft,revision:diverged.draft.revision+1,objective:"Remote edit"}});remote={...(remote as unknown as Record<string,unknown>),revision:remoteEdit.draft.revision,workspace:remoteEdit};
    const conflict=await sync.action("sync",(await store.readLocalDataset(id))!,{});expect(conflict.sync?.status).toBe("conflict");expect(writes).toBe(3);
    await sync.action("disconnect_sync",conflict,{});expect((await store.readLocalDataset(id))!.sync).toBeNull();
    expect((await store.readLocalDataset(id))!.workspace.draft.objective).toBe("An edit after immutable publication");
  } finally {await sync.close();await store.close();await rm(home,{recursive:true,force:true});}
});
