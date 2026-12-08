import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { RunStageEvidenceSchema } from "@openpond/contracts";
import { TrainingJobSchema, TrainingJobEventSchema, TrainingJobOutputsSchema, type TrainingJob } from "openpond-sdk/training";
import { PostTrainingSummarySchema, postTrainingActive } from "openpond-sdk/post-training";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { useCatalogVisible } from "./workspace/catalog-visibility";

const Detail = z.object({
  job: TrainingJobSchema,
  events: z.array(TrainingJobEventSchema).max(10_000),
  outputs: TrainingJobOutputsSchema,
  evals: PostTrainingSummarySchema.nullable(),
  flow: RunStageEvidenceSchema.nullable(),
  flowError: z.string().nullable(),
}).strict();
export type HostedTrainingRunDetail = z.infer<typeof Detail>;
const terminal = new Set(["completed", "succeeded", "failed", "cancelled", "budget_exhausted"]);

/** Core data and native graph are independent: graph latency cannot hide a run.
 * The cache is scoped to the authenticated connection and workspace. */
export function useHostedTrainingRun(connection: ClientConnection, teamId: string, jobId: string, {
  modelProjectId, executionProjectId, includeLogs = false, includeGraph = true,
}: { modelProjectId?: string; executionProjectId?: string | null; includeLogs?: boolean; includeGraph?: boolean } = {}) {
  const visible = useCatalogVisible();
  const queries = useQueryClient();
  const scope = connectionQueryScope(connection);
  const key = ["hosted-training-run", scope, teamId, jobId, modelProjectId ?? null, executionProjectId ?? null] as const;
  const path = `/v1/training/hosted-jobs/${encodeURIComponent(jobId)}`;
  const params = new URLSearchParams({ teamId });
  if (executionProjectId) params.set("projectId", executionProjectId);
  const summary = useQuery({
    queryKey: [...key, "summary"],
    enabled: visible,
    queryFn: async ({ signal }) => {
      const job = TrainingJobSchema.parse(await apiFetch(connection, `${path}/summary?${params}`, { signal }));
      if (job.id !== jobId || job.teamId !== teamId || modelProjectId && job.modelProjectId !== modelProjectId) throw new Error("Run summary belongs to another workspace.");
      return job;
    },
    staleTime: 30_000, gcTime: 300_000,
    refetchInterval: query => query.state.data && !terminal.has(query.state.data.state) ? 5_000
      : query.state.data?.usage && !query.state.data.usage.complete ? 30_000 : false,
    refetchIntervalInBackground: false,
  });
  const detailAllowed = !executionProjectId || Boolean(summary.data && !summary.error);
  const expectedModelId = modelProjectId ?? summary.data?.modelProjectId;
  const logs = useQuery({
    queryKey: [...key, "logs"],
    queryFn: async ({ signal }) => RunStageEvidenceSchema.shape.logs.parse(await apiFetch(connection, `${path}/logs?${params}`, { signal })),
    enabled: visible && includeLogs && detailAllowed,
    staleTime: 30_000, gcTime: 300_000,
    refetchInterval: includeLogs && summary.data && !terminal.has(summary.data.state) ? 5_000 : false,
    refetchIntervalInBackground: false,
  });
  const core = useQuery({
    queryKey: [...key, "core"],
    enabled: visible && detailAllowed,
    queryFn: async ({ signal }) => {
      const detail = Detail.parse(await apiFetch(connection, `${path}?${params}&graph=false`, { signal }));
      if (detail.job.id !== jobId || detail.job.teamId !== teamId || expectedModelId && detail.job.modelProjectId !== expectedModelId)
        throw new Error("Run does not belong to this Model Project and workspace.");
      return detail;
    },
    staleTime: 30_000,
    gcTime: 300_000,
    refetchInterval: query => query.state.data && (!terminal.has(query.state.data.job.state) || postTrainingActive(query.state.data.evals)) ? 5_000
      : query.state.data?.job.usage && !query.state.data.job.usage.complete ? 30_000 : false,
    refetchIntervalInBackground: false,
  });
  const graph = useQuery({
    queryKey: [...key, "flow"],
    enabled: visible && detailAllowed && includeGraph,
    queryFn: async ({ signal }) => {
      const flow = RunStageEvidenceSchema.parse(await apiFetch(connection, `${path}/flow?${params}`, { signal }));
      if (flow.jobId !== jobId || flow.teamId !== teamId || expectedModelId && flow.modelProjectId !== expectedModelId)
        throw new Error("Run stages do not belong to this Model Project and workspace.");
      return flow;
    },
    staleTime: 30_000,
    gcTime: 300_000,
    refetchInterval: query => query.state.data?.live ? 5_000 : false,
    refetchIntervalInBackground: false,
  });
  const baseDetail = detailAllowed && (!expectedModelId || core.data?.job.modelProjectId === expectedModelId) ? core.data : undefined;
  const flow = detailAllowed && graph.data && (!expectedModelId || graph.data.modelProjectId === expectedModelId) &&
    (!baseDetail || graph.data.modelProjectId === baseDetail.job.modelProjectId) ? graph.data : null;
  const verifiedSummary = executionProjectId && summary.error ? undefined : summary.data;
  const latestSummary = verifiedSummary && (!baseDetail || verifiedSummary.version >= baseDetail.job.version)
    ? verifiedSummary : baseDetail?.job ?? null;
  return {
    detail: baseDetail ? { ...baseDetail, flow } : null,
    flow,
    summary: latestSummary,
    logs: detailAllowed ? logs.data ?? [] : [],
    logsLoading: logs.isPending,
    logsError: logs.error?.message ?? null,
    loading: core.isPending,
    graphLoading: graph.isPending,
    error: !detailAllowed ? summary.error?.message ?? null
      : (!baseDetail && !summary.data ? summary.error?.message : null) ?? core.error?.message ?? graph.error?.message ?? null,
    refresh: () => Promise.all([summary.refetch(), ...(detailAllowed ? [core.refetch(), ...(includeGraph ? [graph.refetch()] : []), ...(includeLogs ? [logs.refetch()] : [])] : [])]),
    setSummary: (job: TrainingJob) => queries.setQueryData([...key, "summary"], job),
    setDetail: (detail: HostedTrainingRunDetail) => queries.setQueryData([...key, "core"], detail),
  };
}
