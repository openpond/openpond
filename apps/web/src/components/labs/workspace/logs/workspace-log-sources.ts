import { RunStageEvidenceSchema } from "@openpond/contracts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { verifyRunDiagnostics } from "openpond-sdk/experiments";
import { apiFetch, type ClientConnection } from "../../../../api/api-client";
import { connectionQueryScope } from "../../../../lib/query-scope";
import type { WorkspaceApi } from "../workspace-api";

export type EvaluationLogSource = {
  kind?: "evaluation";
  api: WorkspaceApi;
  id: string;
  manifestHash: string;
  label?: string;
  executionProjectId?: string | null;
  taskId?: string;
  attempt?: number;
  passId?: string;
};
export type TrainingLogSource = {
  kind: "training";
  api: WorkspaceApi;
  id: string;
  manifestHash: string;
  modelProjectId: string;
  label?: string;
  executionProjectId?: string | null;
};
export type LogSource = EvaluationLogSource | TrainingLogSource;

export const workspaceLogReadPolicy = {
  retry: false,
  staleTime: 15_000,
  refetchOnWindowFocus: false,
};

export function workspaceLogQueryKey(connection: ClientConnection) {
  return ["workspace-log", connectionQueryScope(connection)] as const;
}

export function logSourceKey(source: LogSource) {
  return JSON.stringify([source.kind ?? "evaluation", source.api.key,
    connectionQueryScope(source.api.connection), source.id, source.manifestHash, source.executionProjectId,
    source.kind === "training" ? source.modelProjectId : null]);
}

export function logViewKey(source: LogSource) {
  return source.kind === "training" ? logSourceKey(source) :
    JSON.stringify([logSourceKey(source), source.passId, source.taskId, source.attempt]);
}

export async function readEvaluationDiagnostics(
  { api, id, manifestHash }: EvaluationLogSource,
  signal: AbortSignal,
  page: { afterSequence?: number; afterCallId?: string } = {},
) {
  const diagnostics = verifyRunDiagnostics(
    await (api.location === "local"
      ? api.local("diagnostics", { id, ...page }, signal)
      : api.request("diagnostics", { id, manifestHash, ...page }, signal)),
    { teamId: api.teamId, runId: id, manifestHash, ...page },
  );
  if (diagnostics.location !== api.location) throw new Error("Diagnostics came from another execution location.");
  return diagnostics;
}

export function useEvaluationDiagnosticPages(source: EvaluationLogSource, enabled: boolean, refreshing: boolean) {
  return useInfiniteQuery({
    queryKey: [...workspaceLogQueryKey(source.api.connection), "evaluation", logSourceKey(source)],
    enabled,
    ...workspaceLogReadPolicy,
    refetchInterval: enabled && refreshing ? 15_000 : false,
    initialPageParam: {} as { afterSequence?: number; afterCallId?: string },
    queryFn: ({ pageParam, signal }) => readEvaluationDiagnostics(source, signal, pageParam),
    getNextPageParam: (page, pages) =>
      pages.length >= 20 || (page.nextEventCursor === null && page.nextCallCursor === null)
        ? undefined
        : {
            afterSequence: page.nextEventCursor ?? pages.flatMap((item) => item.events).at(-1)?.sequence,
            afterCallId: page.nextCallCursor ?? pages.flatMap((item) => item.calls).at(-1)?.id,
          },
  });
}

export async function readTrainingLogs({ api, id, manifestHash, modelProjectId }: TrainingLogSource, signal: AbortSignal) {
  const query = new URLSearchParams({ teamId: api.teamId, manifestHash, modelProjectId });
  if (api.projectId) query.set("projectId", api.projectId);
  const path = `/v1/training/hosted-jobs/${encodeURIComponent(id)}/logs`;
  return RunStageEvidenceSchema.shape.logs.parse(await apiFetch(api.connection, `${path}?${query}`, { signal }));
}

export function useTrainingLogSnapshot(source: TrainingLogSource, enabled: boolean, refreshing: boolean) {
  return useQuery({
    queryKey: [...workspaceLogQueryKey(source.api.connection), "training", logSourceKey(source)],
    enabled,
    ...workspaceLogReadPolicy,
    refetchInterval: enabled && refreshing ? 15_000 : false,
    queryFn: ({ signal }) => readTrainingLogs(source, signal),
  });
}
