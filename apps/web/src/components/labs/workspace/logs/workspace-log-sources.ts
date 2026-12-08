import { RunStageEvidenceSchema, type LocalExperimentRecord } from "@openpond/contracts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { verifyRunDiagnostics } from "openpond-sdk/experiments";
import { TrainingJobLogSchema } from "openpond-sdk/training";
import { z } from "zod";
import { apiFetch, type ClientConnection } from "../../../../api/api-client";
import { connectionQueryScope } from "../../../../lib/query-scope";
import type { WorkspaceApi } from "../workspace-api";
import { catalogAccessDenied } from "../workspace-transport";

export type EvaluationLogSource = {
  kind?: "evaluation";
  api: WorkspaceApi;
  id: string;
  manifestHash: string;
  label?: string;
  executionProjectId?: string | null;
  modelProjectId?: string | null;
  sourceBenchmarkId?: string;
  taskId?: string;
  receiptId?: string;
  taskIdIsUnique?: boolean;
  attempt?: number;
  passId?: string;
  deviceLocal?: boolean;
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
export type AgentLogSource = {
  kind: "agent";
  api: WorkspaceApi;
  id: string;
  label: string;
  projectKey: string;
  projectAgent?: true;
};
export type LogSource = EvaluationLogSource | TrainingLogSource | AgentLogSource;
export type RunLogSource = EvaluationLogSource | TrainingLogSource;

export function isDeviceLocalEvaluation(source: LogSource): source is EvaluationLogSource & { deviceLocal: true } {
  return source.kind !== "training" && source.kind !== "agent" && source.deviceLocal === true;
}

export function localEvaluationLogModel(run: LocalExperimentRecord | undefined) {
  const request = run?.configuration.request;
  const runtime = request?.policy.kind === "hosted_chat" ? request.policy.localRuntime : undefined;
  if (runtime?.providerId !== "local-sft-adapter")
    return { projectId: run?.model.providerId === "local-sft-adapter" ? null : request?.modelProjectId ?? null };
  if (run?.model.providerId !== runtime.providerId || !runtime.configurationHash ||
      run.model.configurationHash !== runtime.configurationHash || run.model.modelId !== runtime.versionId ||
      request?.modelProjectId && request.modelProjectId !== runtime.projectId) return { projectId: null };
  return { projectId: runtime.projectId, adapter: runtime };
}

export const workspaceLogReadPolicy = {
  retry: false,
  staleTime: 15_000,
  refetchOnWindowFocus: false,
};
export const workspaceLogPollInterval = ({ state }: { state: { error: Error | null } }) =>
  catalogAccessDenied(state.error) ? false as const : 15_000;

export function logSourceLabel(source: LogSource) {
  return source.kind === "training" ? "Training" : source.kind === "agent" ? "Agent" : "Evaluation";
}

export function workspaceLogQueryKey(connection: ClientConnection) {
  return ["workspace-log", connectionQueryScope(connection)] as const;
}

export function logSourceKey(source: LogSource) {
  if (source.kind === "agent") return JSON.stringify([source.kind, source.api.key, source.id]);
  return JSON.stringify([source.kind ?? "evaluation", source.api.key,
    connectionQueryScope(source.api.connection), source.id, source.manifestHash, source.executionProjectId,
    source.kind === "training" ? source.modelProjectId : source.deviceLocal ? "device-local" : null]);
}

export function agentLogQueryKey(source: AgentLogSource) {
  return [...workspaceLogQueryKey(source.api.connection), "agent", logSourceKey(source)] as const;
}

export function logViewKey(source: LogSource) {
  return source.kind === "training" || source.kind === "agent" ? logSourceKey(source) :
    JSON.stringify([logSourceKey(source), source.passId, source.taskId, source.receiptId, source.taskIdIsUnique, source.attempt]);
}

export async function readEvaluationDiagnostics(
  { api, id, manifestHash, receiptId }: EvaluationLogSource,
  signal: AbortSignal,
  page: { afterSequence?: number; afterCallId?: string } = {},
) {
  const caseReceiptId = api.location === "local" ? receiptId : undefined;
  const diagnostics = verifyRunDiagnostics(
    await (api.location === "local"
      ? api.local("diagnostics", { id, ...page, includeCaseReceipts: true, ...(caseReceiptId ? { caseReceiptId } : {}) }, signal)
      : api.request("diagnostics", { id, manifestHash, ...page }, signal)),
    { teamId: api.teamId, runId: id, manifestHash, ...page },
  );
  if (diagnostics.location !== api.location) throw new Error("Diagnostics came from another execution location.");
  if (caseReceiptId && diagnostics.events.some(event => event.receiptId !== caseReceiptId))
    throw new Error("Diagnostics returned events outside the selected case.");
  return diagnostics;
}

export function useEvaluationDiagnosticPages(source: EvaluationLogSource, enabled: boolean, refreshing: boolean, revalidate = false) {
  return useInfiniteQuery({
    queryKey: [...workspaceLogQueryKey(source.api.connection), "evaluation", logSourceKey(source),
      ...(source.api.location === "local" && source.receiptId ? ["case-receipt", source.receiptId] : [])],
    enabled,
    ...workspaceLogReadPolicy,
    refetchOnMount: revalidate ? "always" : true,
    refetchInterval: enabled && refreshing ? workspaceLogPollInterval : false,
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

export function useTrainingLogSnapshot(source: TrainingLogSource, enabled: boolean, refreshing: boolean, revalidate = false) {
  return useQuery({
    queryKey: [...workspaceLogQueryKey(source.api.connection), "training", logSourceKey(source)],
    enabled,
    ...workspaceLogReadPolicy,
    refetchOnMount: revalidate ? "always" : true,
    refetchInterval: enabled && refreshing ? workspaceLogPollInterval : false,
    queryFn: ({ signal }) => readTrainingLogs(source, signal),
  });
}

const TrainingHistoryContinuation = z.object({
  after: z.number().int().min(1).max(1_000_001),
  version: z.number().int().nonnegative(),
  anchorHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const TrainingHistoryPage = z.object({
  items: z.array(TrainingJobLogSchema).max(50),
  next: TrainingHistoryContinuation.nullable(),
}).strict();
type TrainingHistoryCursor = z.infer<typeof TrainingHistoryContinuation>;

async function readTrainingLogHistoryPage({ api, id, manifestHash, modelProjectId }: TrainingLogSource,
  cursor: TrainingHistoryCursor | null, signal: AbortSignal) {
  if (!api.actorId) throw new Error("Choose the workspace that owns this training run.");
  const query = new URLSearchParams({ teamId: api.teamId, actorId: api.actorId, manifestHash, modelProjectId });
  if (api.projectId) query.set("projectId", api.projectId);
  if (cursor) {
    query.set("after", String(cursor.after));
    query.set("version", String(cursor.version));
    query.set("anchorHash", cursor.anchorHash);
  }
  const path = `/v1/training/hosted-jobs/${encodeURIComponent(id)}/log-history`;
  const page = TrainingHistoryPage.parse(await apiFetch(api.connection, `${path}?${query}`, { signal }));
  const offset = cursor?.after ?? 0;
  if (page.items.some((item, index) => item.jobId !== id || item.sequence !== offset + index) ||
      page.next && (page.items.length === 0 || page.next.after !== offset + page.items.length ||
        cursor && page.next.version !== cursor.version)) throw new Error("The returned log history does not match the selected run or page.");
  return page;
}

export function useTrainingLogHistory(source: TrainingLogSource, enabled: boolean, view: string) {
  const queryKey = [...workspaceLogQueryKey(source.api.connection), "training-history", logSourceKey(source), view];
  const query = useInfiniteQuery({
    queryKey, enabled,
    ...workspaceLogReadPolicy,
    gcTime: 0,
    initialPageParam: null as TrainingHistoryCursor | null,
    queryFn: ({ pageParam, signal }) => readTrainingLogHistoryPage(source, pageParam, signal),
    getNextPageParam: page => page.next ?? undefined,
  });
  return { query, queryKey };
}
