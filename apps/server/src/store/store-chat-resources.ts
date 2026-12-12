import { randomUUID } from "node:crypto";
import { contentHash } from "@openpond/harness";
import { LocalDatasetRecordSchema, ChatResourceSummarySchema, type LocalDatasetRecord, type ChatResourceSummary } from "@openpond/contracts";
import type { BenchmarkRunPin } from "@openpond/contracts/resource-setup";
import { validateTasksetDraftWorkspace,TasksetDraftWorkspaceFileSchema } from "openpond-sdk/taskset-drafts";
import { SqliteStoreDomain } from "./store-domain.js";
import {localDatasetProjectionPaths,projectLocalDatasetWorkspace} from "../training/local-dataset-projection.js";
import { hydrateLocalDatasetFile, hydrateLocalDatasetMetadata, hydrateLocalDatasetRecord, retainLocalDatasetRecord } from "./store-local-dataset-storage.js";
import { publicSessionPredicate } from "../openpond/project-agent-origin.js";

const LocalDatasetListingSchema=LocalDatasetRecordSchema.omit({workspace:true}).extend({workspace:LocalDatasetRecordSchema.shape.workspace.omit({files:true})});
export type LocalDatasetListing=ReturnType<typeof LocalDatasetListingSchema.parse>;

type LocalDatasetSyncCandidate = {
  id: string;
  apiOrigin: string;
  actorId: string;
  teamId: string;
  status: NonNullable<LocalDatasetRecord["sync"]>["status"];
  error: string | null;
  needsSync: 0 | 1;
};

/** This installation owns local resources independently of account/workspace
 * selection. Hosted destinations retain their own explicit authorization. */
export class SqliteChatResourceStore extends SqliteStoreDomain {
  async readChatTrainingCardMetadata() {
    await this.ready;
    await this.writeQueue;
    return this.database.all<{ id: string; cards: string; projectOrigin: string | null }>(
      `SELECT session_id AS id, cards, projectOrigin FROM (
         SELECT id AS session_id, json_extract(payload, '$.metadata.chatTrainingCards') AS cards,
                CASE WHEN json_type(payload, '$.metadata.desktopProjectOrigin') = 'object'
                     THEN json_extract(payload, '$.metadata.desktopProjectOrigin') END AS projectOrigin
           FROM projection_session_shells
         WHERE json_type(payload, '$.metadata.chatTrainingCards') = 'array'
       ) WHERE ${publicSessionPredicate("session_id")}`,
      [],
    );
  }

  async readChatTrainingWatchMetadata() {
    await this.ready;
    await this.writeQueue;
    return this.database.all<{ id: string; cards: string; watches: string }>(
      `SELECT session_id AS id, cards, watches FROM (
         SELECT id AS session_id, json_extract(payload, '$.metadata.chatTrainingCards') AS cards,
                json_extract(payload, '$.metadata.chatTrainingWatches') AS watches
           FROM projection_session_shells
          WHERE json_type(payload, '$.metadata.chatTrainingCards') = 'array'
            AND EXISTS (SELECT 1 FROM json_each(payload, '$.metadata.chatTrainingWatches')
                         WHERE CASE WHEN type = 'object' THEN COALESCE(json_extract(value, '$.finished'), 0) = 0 END)
       ) WHERE ${publicSessionPredicate("session_id")}`,
      [],
    );
  }

  private datasetListings = new Map<string,{hash:string;value:LocalDatasetListing}>();
  private datasetSyncCandidates = new Map<string, { hash: string; value: LocalDatasetSyncCandidate | null }>();
  async listChatHostedExperiments():Promise<unknown[]> {await this.ready;await this.writeQueue;return this.database.all<{payload:string}>("SELECT payload FROM chat_hosted_experiments ORDER BY id",[]).map(row=>JSON.parse(row.payload) as unknown);}
  async readChatHostedExperiment(id:string):Promise<unknown|null> {
    await this.ready;await this.writeQueue;
    const row=this.database.get<{payload:string}>("SELECT payload FROM chat_hosted_experiments WHERE id=?",[id]);return row ? JSON.parse(row.payload) as unknown : null;
  }
  async listChatHostedBenchmarkPeers(id: string, ownerHash: string, benchmark: BenchmarkRunPin, projectId?: string | null) {
    await this.ready;
    await this.writeQueue;
    return this.database.all<{id:string;versionHash:string}>(`
      SELECT id, json_extract(payload, '$.benchmark.modelVersion.versionHash') AS versionHash
      FROM chat_hosted_experiments
      WHERE id != ? AND owner_hash = ?
        AND json_extract(payload, '$.benchmark.id') = ?
        AND json_extract(payload, '$.benchmark.revision') = ?
        AND json_extract(payload, '$.benchmark.draftHash') = ?
        AND json_extract(payload, '$.benchmark.modelVersion.versionHash') != ?
        AND (? IS NULL OR json_extract(payload, '$.details.request.project.id') = ?)
      ORDER BY json_extract(payload, '$.details.summary.createdAt') DESC, id
    `,[id,ownerHash,benchmark.id,benchmark.revision,benchmark.draftHash,benchmark.modelVersion?.versionHash??null,projectId??null,projectId??null]);
  }
  async findChatBenchmarkPreparation(input:{sessionId:string;revision:number;versionHash:string;
    pin:{actorId:string;teamId:string;apiOrigin:string}}) {
    await this.ready;
    await this.writeQueue;
    const prefix="benchmark-candidate:";
    const row=this.database.get<{operation_id:string;payload:string}>(`
      SELECT operation_id, payload FROM chat_experiment_groups
      WHERE operation_id LIKE 'benchmark-candidate:%'
        AND json_extract(payload, '$.sessionId') = ?
        AND json_extract(payload, '$.benchmark.revision') = ?
        AND json_extract(payload, '$.benchmark.modelVersion.versionHash') = ?
        AND json_extract(payload, '$.pin.actorId') = ?
        AND json_extract(payload, '$.pin.teamId') = ?
        AND json_extract(payload, '$.pin.apiOrigin') = ?
      ORDER BY rowid DESC LIMIT 1
    `,[input.sessionId,input.revision,input.versionHash,input.pin.actorId,input.pin.teamId,input.pin.apiOrigin]);
    return row ? {preparationId:row.operation_id.slice(prefix.length),payload:JSON.parse(row.payload) as unknown} : null;
  }
  async retainChatHostedExperiment(id:string,ownerHash:string,configurationHash:string,payload:unknown):Promise<void> {
    await this.ready;
    const write=this.writeQueue.then(()=>{
      const prior=this.database.get<{owner_hash:string;configuration_hash:string}>("SELECT owner_hash,configuration_hash FROM chat_hosted_experiments WHERE id=?",[id]);
      if(prior && (prior.owner_hash!==ownerHash || prior.configuration_hash!==configurationHash))throw new Error("The retained hosted Experiment changed owner or configuration.");
      this.database.run("INSERT INTO chat_hosted_experiments(id,owner_hash,configuration_hash,payload) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",[id,ownerHash,configurationHash,JSON.stringify(payload)]);
    });this.writeQueue=write.then(()=>{},()=>{});return write;
  }
  async readChatExperimentGroup(operationId:string,requestHash?:string):Promise<unknown|null> {
    await this.ready;await this.writeQueue;
    const row=this.database.get<{request_hash:string;payload:string}>("SELECT request_hash,payload FROM chat_experiment_groups WHERE operation_id=?",[operationId]);
    if(!row)return null;
    if(requestHash && row.request_hash!==requestHash)throw new Error("Experiment operation ID was reused with different inputs.");
    return JSON.parse(row.payload) as unknown;
  }
  async prepareChatExperimentGroup(operationId:string,requestHash:string,payload:unknown):Promise<unknown> {
    await this.ready;
    const write=this.writeQueue.then(()=>{
      this.database.run("INSERT OR IGNORE INTO chat_experiment_groups(operation_id,request_hash,payload) VALUES(?,?,?)",[operationId,requestHash,JSON.stringify(payload)]);
      const row=this.database.get<{request_hash:string;payload:string}>("SELECT request_hash,payload FROM chat_experiment_groups WHERE operation_id=?",[operationId])!;
      if(row.request_hash!==requestHash)throw new Error("Experiment operation ID was reused with different inputs.");
      return JSON.parse(row.payload) as unknown;
    });
    this.writeQueue=write.then(()=>{},()=>{});return write;
  }
  async localResourceOwnerId(): Promise<string> {
    await this.ready;
    const write = this.writeQueue.then(() => {
      this.database.run("INSERT OR IGNORE INTO local_resource_owner(singleton,id) VALUES(1,?)", [`local-owner-${randomUUID()}`]);
      return this.database.get<{id:string}>("SELECT id FROM local_resource_owner WHERE singleton=1", [])!.id;
    });
    this.writeQueue = write.then(() => undefined, () => undefined);
    return write;
  }

  async readLocalDataset(id: string, revision?: number): Promise<LocalDatasetRecord | null> {
    await this.ready; await this.writeQueue;
    const row = this.database.get<{payload:string}>(revision === undefined
      ? "SELECT r.payload FROM local_dataset_workspaces w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.id=?"
      : "SELECT r.payload FROM local_dataset_versions w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.id=? AND w.revision=?",
      revision === undefined ? [id] : [id, revision]);
    return row ? hydrateLocalDatasetRecord(this.database, row.payload) : null;
  }

  async readLocalDatasetByWorkspaceHash(id:string,workspaceHash:string):Promise<LocalDatasetRecord|null> {
    await this.ready; await this.writeQueue;
    const row=this.database.get<{payload:string}>("SELECT r.payload FROM local_dataset_versions w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.id=? AND json_extract(r.payload,'$.workspace.contentHash')=?",[id,workspaceHash]);
    return row ? hydrateLocalDatasetRecord(this.database,row.payload) : null;
  }

  async listLocalDatasets(syncOnly=false): Promise<LocalDatasetRecord[]> {
    if(syncOnly) {
      const linked=(await this.listLocalDatasetListings()).filter(record=>record.sync);
      const records=await Promise.all(linked.map(record=>this.readLocalDataset(record.workspace.draft.id)));
      return records.filter((record):record is LocalDatasetRecord=>record!==null);
    }
    await this.ready; await this.writeQueue;
    return this.database.all<{payload:string}>("SELECT r.payload FROM local_dataset_workspaces w JOIN local_dataset_records r ON r.record_hash=w.record_hash ORDER BY w.updated_at DESC",[])
      .map(row=>hydrateLocalDatasetRecord(this.database,row.payload));
  }

  async listLocalDatasetSyncCandidates(): Promise<LocalDatasetSyncCandidate[]> {
    await this.ready;
    await this.writeQueue;
    const rows = this.database.all<{ id: string; record_hash: string }>(
      "SELECT id, record_hash FROM local_dataset_workspaces ORDER BY updated_at DESC",
    );
    const cache = new Map<string, { hash: string; value: LocalDatasetSyncCandidate | null }>();
    const candidates: LocalDatasetSyncCandidate[] = [];
    for (const { id, record_hash: hash } of rows) {
      const cached = this.datasetSyncCandidates.get(id);
      // Immutable record hashes keep discovery cheap across unrelated SQLite writes.
      const value = cached?.hash === hash ? cached.value : this.database.get<LocalDatasetSyncCandidate>(`
        SELECT ? AS id,
          json_extract(payload, '$.sync.apiOrigin') AS apiOrigin,
          json_extract(payload, '$.sync.actorId') AS actorId,
          json_extract(payload, '$.sync.teamId') AS teamId,
          json_extract(payload, '$.sync.status') AS status,
          json_extract(payload, '$.sync.error') AS error,
          (json_extract(payload, '$.sync.acknowledgedHash') IS NOT json_extract(payload, '$.workspace.contentHash')
            OR json_type(payload, '$.sync.pendingWorkspace') IS 'object'
            OR json_type(payload, '$.sync.publicationIntent') IS 'object'
            OR json_type(payload, '$.sync.beginVersionOperationId') IS 'text') AS needsSync
        FROM local_dataset_records WHERE record_hash = ?
          AND json_type(payload, '$.sync') = 'object'
          AND json_extract(payload, '$.sync.paused') = 0
          AND json_extract(payload, '$.sync.status') != 'conflict'
      `, [id, hash]);
      cache.set(id, { hash, value });
      if (value) candidates.push(value);
    }
    this.datasetSyncCandidates = cache;
    return candidates;
  }

  async listLocalDatasetListings():Promise<LocalDatasetListing[]> {
    // Catalog polling needs authored metadata, never every PDF's base64 bytes.
    await this.ready;await this.writeQueue;
    // Sync metadata can change independently of the authored revision and timestamp.
    const rows=this.database.all<{id:string;record_hash:string}>("SELECT id,record_hash FROM local_dataset_workspaces ORDER BY updated_at DESC",[]);
    const ids=new Set(rows.map(row=>row.id));
    for(const id of this.datasetListings.keys())if(!ids.has(id))this.datasetListings.delete(id);
    return rows.map(row=>{
      const cached=this.datasetListings.get(row.id);
      if(cached?.hash===row.record_hash)return structuredClone(cached.value);
      const payload=this.database.get<{payload:string}>("SELECT json_remove(payload,'$.workspace.files') AS payload FROM local_dataset_records WHERE record_hash=?",[row.record_hash])!.payload;
      const value=LocalDatasetListingSchema.parse(hydrateLocalDatasetMetadata(this.database,payload));
      this.datasetListings.set(row.id,{hash:row.record_hash,value});return structuredClone(value);
    });
  }

  async readLocalDatasetListing(id:string,revision?:number):Promise<LocalDatasetListing|null> {
    await this.ready; await this.writeQueue;
    const table=revision===undefined ? "local_dataset_workspaces" : "local_dataset_versions";
    const row=this.database.get<{payload:string}>(`SELECT json_remove(r.payload,'$.workspace.files') AS payload FROM ${table} w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.id=?${revision===undefined ? "" : " AND w.revision=?"}`,revision===undefined ? [id] : [id,revision]);
    return row ? LocalDatasetListingSchema.parse(hydrateLocalDatasetMetadata(this.database,row.payload)) : null;
  }

  /** Saved versions own the complete source hash. Hydrate just the selected
   * closure so admission never copies unrelated binary strings into JS heaps. */
  async readLocalDatasetProjection(id:string,taskIds:string[],selection:{revision?:number;workspaceHash?:string}) {
    await this.ready;await this.writeQueue;
    const where=selection.workspaceHash ? "w.id=? AND json_extract(r.payload,'$.workspace.contentHash')=?" : selection.revision===undefined ? "w.id=?" : "w.id=? AND w.revision=?";
    const table=selection.workspaceHash || selection.revision!==undefined ? "local_dataset_versions" : "local_dataset_workspaces";
    const params=selection.workspaceHash ? [id,selection.workspaceHash] : selection.revision===undefined ? [id] : [id,selection.revision];
    const from=`${table} w JOIN local_dataset_records r ON r.record_hash=w.record_hash`;
    const row=this.database.get<{payload:string}>(`SELECT json_remove(r.payload,'$.workspace.files') AS payload FROM ${from} WHERE ${where}`,params);
    if(!row)return null;
    const listing=LocalDatasetListingSchema.parse(hydrateLocalDatasetMetadata(this.database,row.payload));
    const {paths,policyPaths}=localDatasetProjectionPaths(listing.workspace.draft,taskIds);
    const publicPaths=[...policyPaths],selectedPaths=[...paths];
    const excluded=publicPaths.length ? `json_extract(file.value,'$.path') NOT IN (${publicPaths.map(()=>"?").join(",")})` : "1";
    const included=selectedPaths.length ? ` OR json_extract(file.value,'$.path') IN (${selectedPaths.map(()=>"?").join(",")})` : "";
    const files=this.database.all<{payload:string}>(`SELECT file.value AS payload FROM ${from},json_each(r.payload,'$.workspace.files') file WHERE ${where} AND (${excluded}${included})`,[...params,...publicPaths,...selectedPaths])
      .map(file=>TasksetDraftWorkspaceFileSchema.parse(hydrateLocalDatasetFile(this.database,JSON.parse(file.payload))));
    const sourceWorkspaceHash=listing.workspace.contentHash;
    const workspace=projectLocalDatasetWorkspace({...listing.workspace,files},taskIds);
    return {record:LocalDatasetRecordSchema.parse({...listing,workspace}),sourceWorkspaceHash};
  }

  async recoverLocalDatasetOperation(operationId: string, requestHash: string): Promise<LocalDatasetRecord | null> {
    await this.ready; await this.writeQueue;
    const row = this.database.get<{request_hash:string;payload:string}>("SELECT w.request_hash,r.payload FROM local_dataset_operations w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.operation_id=?", [operationId]);
    if (!row) return null;
    if (row.request_hash !== requestHash) throw new Error("Dataset operation ID was reused with different input.");
    return hydrateLocalDatasetRecord(this.database,row.payload);
  }

  async saveLocalDataset(input: {record: LocalDatasetRecord; expectedRevision: number; operationId: string; requestHash: string}): Promise<LocalDatasetRecord> {
    const record = LocalDatasetRecordSchema.parse(input.record);
    validateTasksetDraftWorkspace(record.workspace,Number.POSITIVE_INFINITY);
    if (record.workspace.draft.profileId !== record.ownerId || record.workspace.draft.modelScope !== null) throw new Error("Independent local Dataset ownership cannot change.");
    await this.ready;
    const write = this.writeQueue.then(() => {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        const prior = this.database.get<{request_hash:string;payload:string}>("SELECT w.request_hash,r.payload FROM local_dataset_operations w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.operation_id=?", [input.operationId]);
        if (prior) {
          if (prior.request_hash !== input.requestHash) throw new Error("Dataset operation ID was reused with different input.");
          const recovered=hydrateLocalDatasetRecord(this.database,prior.payload);
          this.database.exec("COMMIT");
          return recovered;
        }
        const id = record.workspace.draft.id;
        const row = this.database.get<{revision:number;payload:string}>("SELECT w.revision,r.payload FROM local_dataset_workspaces w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.id=?", [id]);
        if ((row?.revision ?? 0) !== input.expectedRevision) throw new Error("Dataset changed. Reload its saved revision before editing.");
        if (record.workspace.draft.revision !== input.expectedRevision + 1) throw new Error("Dataset revisions must advance once per saved edit.");
        if (row) {
          const current = hydrateLocalDatasetRecord(this.database,row.payload);
          if (current.ownerId !== record.ownerId || current.projectId !== record.projectId || current.workspace.draft.createdAt !== record.workspace.draft.createdAt) throw new Error("Dataset ownership and origin cannot change.");
          // Sync receipts may settle between reading and saving an authored
          // edit. The current server-owned link wins without rejecting the edit
          // or restoring an older receipt or disconnected destination.
          record.sync = current.sync;
        }
        const hash = retainLocalDatasetRecord(this.database,record);
        this.database.run("INSERT INTO local_dataset_workspaces(id,revision,record_hash,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record_hash=excluded.record_hash,updated_at=excluded.updated_at", [id, record.workspace.draft.revision, hash, record.workspace.draft.updatedAt]);
        this.database.run("INSERT INTO local_dataset_versions(id,revision,record_hash) VALUES(?,?,?)", [id, record.workspace.draft.revision, hash]);
        this.database.run("INSERT INTO local_dataset_operations(operation_id,request_hash,record_hash) VALUES(?,?,?)", [input.operationId, input.requestHash, hash]);
        this.database.exec("COMMIT"); this.datasetListings.delete(id); return record;
      } catch (error) { this.database.exec("ROLLBACK"); throw error; }
    });
    this.writeQueue = write.then(() => undefined, () => undefined); return write;
  }

  /** Apply metadata against the current record. Callers with a prior read can require its exact hash. */
  async updateLocalDatasetMetadata(id: string, expectedHash: string | null, update: (current: LocalDatasetRecord) => LocalDatasetRecord | null): Promise<LocalDatasetRecord> {
    await this.ready;
    const write = this.writeQueue.then(() => {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        const row = this.database.get<{record_hash:string;payload:string}>("SELECT r.record_hash,r.payload FROM local_dataset_workspaces w JOIN local_dataset_records r ON r.record_hash=w.record_hash WHERE w.id=?", [id]);
        if (!row) throw new Error("Local Dataset was not found.");
        const current = hydrateLocalDatasetRecord(this.database,row.payload);
        if (expectedHash !== null && contentHash(current) !== expectedHash) throw new Error("Dataset state changed. Retry against its latest saved state.");
        const updated = update(current);
        if (updated === null) {
          this.database.exec("COMMIT");
          return current;
        }
        const next = LocalDatasetRecordSchema.parse(updated);
        if (next.ownerId !== current.ownerId || next.projectId !== current.projectId || next.workspace.contentHash !== current.workspace.contentHash) throw new Error("Metadata updates cannot edit Dataset bytes or ownership.");
        const hash=retainLocalDatasetRecord(this.database,next);
        if (hash === row.record_hash) {
          this.database.exec("COMMIT");
          return next;
        }
        this.database.run("UPDATE local_dataset_workspaces SET record_hash=? WHERE id=?", [hash, id]);
        this.database.run("UPDATE local_dataset_versions SET record_hash=? WHERE id=? AND revision=?", [hash, id, next.workspace.draft.revision]);
        this.database.exec("COMMIT"); this.datasetListings.delete(id); return next;
      } catch (error) { this.database.exec("ROLLBACK"); throw error; }
    });
    this.writeQueue = write.then(() => undefined, () => undefined); return write;
  }

  async linkChatResource(sessionId: string, turnId: string, input: ChatResourceSummary): Promise<void> {
    const value = ChatResourceSummarySchema.parse(input);
    await this.upsertPayload("INSERT INTO chat_resource_links(session_id,turn_id,kind,resource_id,revision,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(session_id,turn_id,kind,resource_id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload WHERE excluded.revision>=chat_resource_links.revision",
      [sessionId, turnId, value.kind, value.id, value.revision, JSON.stringify(value)]);
  }

  async chatResourceLinks(query: {sessionId?:string; kind?:string; id?:string}): Promise<{sessionId:string;turnId:string;summary:ChatResourceSummary}[]> {
    await this.ready; await this.writeQueue;
    const conditions: string[] = [], args: string[] = [];
    if (query.sessionId) { conditions.push("session_id=?"); args.push(query.sessionId); }
    if (query.kind) { conditions.push("kind=?"); args.push(query.kind); }
    if (query.id) { conditions.push("resource_id=?"); args.push(query.id); }
    return this.database.all<{session_id:string;turn_id:string;payload:string}>(`SELECT session_id,turn_id,payload FROM chat_resource_links${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""}`, args)
      .map(row => ({sessionId:row.session_id,turnId:row.turn_id,summary:ChatResourceSummarySchema.parse(JSON.parse(row.payload))}));
  }
}
