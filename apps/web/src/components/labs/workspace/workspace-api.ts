import {EvaluationOperationRecoverySchema,EvaluationOperationRecoveryPageSchema,RecoverableEvaluationActionSchema,type EvaluationOperationRecovery} from "@openpond/contracts";
import type { HumanInboxContext } from "../../human-review/api";
import { apiFetch, type ClientConnection } from "../../../api/api-client";
import { contentHash } from "@openpond/harness/common";
import type { OpenPondExperimentsClient } from "openpond-sdk/experiments";
import type { TasksetCatalogPage } from "openpond-sdk/taskset-catalog";
import type { TrainingProject } from "openpond-sdk/training-projects";
import type { DatasetWorkspaceListSchema } from "openpond-sdk/dataset-workspaces";
import type { z } from "zod";
import { createWorkspaceTransport, type WorkspaceScope } from "./workspace-transport";
export type ExperimentEvidence = Awaited<ReturnType<OpenPondExperimentsClient["result"]>>;
export type Inventory = {
  teamId: string;
  apiOrigin: string;
  projects: { projects: TrainingProject[]; nextCursor: string | null };
  datasets: z.infer<typeof DatasetWorkspaceListSchema>;
  releasedDatasets: TasksetCatalogPage;
  experiments: Awaited<ReturnType<OpenPondExperimentsClient["list"]>>;
};
export type WorkspaceApi = ReturnType<typeof createWorkspaceApi>;
export function createWorkspaceApi(connection: ClientConnection, scope: WorkspaceScope) {
  const transport = createWorkspaceTransport(connection, scope);
  return {
    ...transport,
    localDatasets<T>(action: string, payload: unknown = {}, id?: string, signal?: AbortSignal) {
      return apiFetch<T>(connection, "/v1/local-datasets", {
        method: "POST", body: JSON.stringify({ action, payload, ...(id ? { id } : {}) }), signal,
      });
    },
    humanContext: transport.actorId ? { connection, scope: transport.teamId, actorId: transport.actorId, location: transport.location } satisfies HumanInboxContext : null,
    async pendingOperations(action:string,cursor?:string,signal?:AbortSignal){
      return EvaluationOperationRecoveryPageSchema.parse(await apiFetch(connection,"/v1/training/evaluation-workspace",{method:"POST",body:JSON.stringify({teamId:scope.teamId,projectId:scope.projectId,operation:"pendingOperations",value:{action,...(cursor?{cursor}:{})}}),signal}));
    },
    recoverOperation(raw:EvaluationOperationRecovery){
      const row=EvaluationOperationRecoverySchema.parse(raw);
      return retainedOperation(row.action,row.intentHash,{id:row.id,createdAt:row.createdAt});
    },
    operation(action: string, value: unknown) {
      return prepareOperation(action, value);
    },
    localOperation(action: string, value: unknown) {
      return prepareOperation(`local:${action}`, value);
    },
  };
  async function prepareOperation(action: string, value: unknown) {
    const retainsReview=RecoverableEvaluationActionSchema.safeParse(action).success;
    const intentHash = contentHash(value),
      operationScope = { teamId: scope.teamId, projectId: scope.projectId };
    const prepared = await apiFetch<{ id: string; createdAt: string }>(
      connection,
      "/v1/training/evaluation-workspace",
      {
        method: "POST",
        body: JSON.stringify({
          ...operationScope,
          operation: "prepareOperation",
          value: { action, intentHash,...(retainsReview?{reviewedIntent:value}:{}) },
        }),
      },
    );
    return retainedOperation(action,intentHash,prepared);
  }
  function retainedOperation(action:string,intentHash:string,prepared:{id:string;createdAt:string}){
    const retainsReview=RecoverableEvaluationActionSchema.safeParse(action).success,operationScope={teamId:scope.teamId,projectId:scope.projectId};
    return {
      ...prepared,
      intentHash,
      async retainCommand(command:unknown,phase:"reviewed"|"dispatching"="reviewed"){
        if(!retainsReview)throw new Error("This evaluation operation has no reviewed command catalog.");
        return apiFetch(connection,"/v1/training/evaluation-workspace",{method:"POST",body:JSON.stringify({...operationScope,operation:"retainOperation",value:{action,intentHash,id:prepared.id,command,phase}})});
      },
      async acknowledge(expectedPhase?:"reviewed") {
        await apiFetch(connection, "/v1/training/evaluation-workspace", {
          method: "POST",
          body: JSON.stringify({
            ...operationScope,
            operation: "acknowledgeOperation",
            value: { action, intentHash, id: prepared.id,...(expectedPhase?{expectedPhase}:{}) },
          }),
        });
      },
    };
  }
}

export function workspaceApiForLocation(api: WorkspaceApi, executionLocation: "local" | "hosted") {
  return createWorkspaceApi(api.connection, { teamId: api.teamId, projectId: api.projectId,
    modelProjectId: api.modelProjectId, actorId: api.actorId, accountKey: api.accountKey, executionLocation });
}
