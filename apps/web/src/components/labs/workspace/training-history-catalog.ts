import { TrainingExecutionPageSchema, type TrainingExecutionListQuery } from "openpond-sdk/training";
import type { WorkspaceTransport } from "./workspace-transport";

export const hostedTrainingFirstPageSize = 15;

export async function readHostedTrainingPage(api: WorkspaceTransport, value: Omit<TrainingExecutionListQuery, "projectId">, signal: AbortSignal) {
  const page = await api.readCatalog("trainingExecutions", value, signal, TrainingExecutionPageSchema.parse);
  if (page.teamId !== api.teamId || page.projectId !== api.projectId) {
    throw new Error("Training history returned another scope.");
  }
  return page;
}
