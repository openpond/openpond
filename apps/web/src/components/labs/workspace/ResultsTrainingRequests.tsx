import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { TrainingOperationPageSchema, TrainingOperationStatusSchema, type TrainingOperationStatus } from "openpond-sdk/training";
import { useEffect, useRef, useState } from "react";
import { useAppToast } from "../../../app/AppToastContext";
import { Square } from "../../icons";
import { CatalogSourceIcon, CatalogStatusDot, CatalogText } from "../CatalogIndicators";
import { ProjectChatAttachmentCell } from "../ProjectWorkspaceReference";
import { TrainingStopDialog } from "../TrainingStopDialog";
import { EvaluationTime, evaluationAbsoluteTime } from "./EvaluationPresentation";
import type { WorkspaceApi } from "./workspace-api";
import { catalogAccessDenied } from "./workspace-transport";

const phases = {
  preparing: "Preparing", waiting_capacity: "Waiting for GPU", waiting_platform: "Waiting for platform",
  waiting_funding: "Waiting for funding", needs_review: "Needs review", starting: "Starting",
  running: "Training", stopping: "Stopping", completed: "Completed", cancelled: "Cancelled",
  expired: "Expired", failed: "Failed",
} satisfies Record<TrainingOperationStatus["phase"], string>;

const reasons = {
  preparing_inputs: "Checking saved training inputs",
  compatible_capacity: "Waiting for a GPU that meets the placement and price limits",
  platform_paused: "Training admission is temporarily paused",
  platform_limit: "Waiting for a platform training slot",
  provider_unavailable: "The platform could not complete a training admission check",
  funding_required: "Available credits or spending limits need attention",
  authorization_changed: "Placement authorization needs review",
  runtime_unsupported: "This setup needs a qualified training runtime",
  accepted: "Training request accepted",
  stop_requested: "Stop requested",
  deadline_expired: "The waiting deadline passed",
  finished: "Request finished",
} satisfies Record<TrainingOperationStatus["reason"], string>;

const capacityBlockers = {
  platform_job_limit: "Waiting for a platform training slot",
  workspace_job_limit: "Waiting for a training slot in this workspace",
  gpu_create_limit: "Waiting for another GPU allocation to complete",
  gpu_worker_limit: "Waiting for a platform GPU to become free",
  gpu_create_pacing: "Waiting for the next GPU allocation window",
  gpu_hourly_limit: "Waiting for room within the platform capacity limit",
  provider_capacity_pending: "Waiting for the provider to verify GPU capacity",
} satisfies Record<NonNullable<TrainingOperationStatus["capacityBlocker"]>, string>;

function isPendingTrainingRequest({ jobId, phase }: TrainingOperationStatus) {
  return !jobId && phase !== "completed" && phase !== "cancelled" && phase !== "expired" && phase !== "failed";
}

export function isVisibleTrainingRequest(operation: TrainingOperationStatus) {
  return isPendingTrainingRequest(operation) || (!operation.jobId && operation.phase === "cancelled");
}

type TrainingRequestPage = { teamId: string; items: TrainingOperationStatus[]; nextCursor: string | null };
const trainingRequestsKey = (api: WorkspaceApi) => ["unified-experiments", api.key, "training-requests"] as const;

export function useResultsTrainingRequests(api: WorkspaceApi, enabled: boolean) {
  const queries = useQueryClient();
  const previous = useRef<{ scope: string; pending: Set<string> } | null>(null);
  const requests = useInfiniteQuery({
    queryKey: trainingRequestsKey(api),
    enabled: enabled && Boolean(api.actorId),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }): Promise<TrainingRequestPage> => {
      const page = TrainingOperationPageSchema.parse(await api.request("trainingRequests", {
        limit: 30, ...(pageParam ? { afterId: pageParam } : {}),
      }, signal));
      if (page.teamId !== api.teamId) throw new Error("Training requests returned another workspace.");
      return page;
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 5_000,
    retry: (count, error) => !catalogAccessDenied(error) && count < 1,
    refetchInterval: query => {
      if (!enabled || catalogAccessDenied(query.state.error)) return false;
      return query.state.data?.pages.some(page => page.items.some(isPendingTrainingRequest)) ? 10_000 : 30_000;
    },
  });
  useEffect(() => {
    if (!enabled || !requests.data) return;
    const operations = requests.data.pages.flatMap(page => page.items);
    const prior = previous.current?.scope === api.key ? previous.current.pending : undefined;
    previous.current = { scope: api.key, pending: new Set(operations.filter(isPendingTrainingRequest).map(operation => operation.id)) };
    if (prior && operations.some(operation => operation.jobId && prior.has(operation.id))) {
      api.refreshCatalog("trainingExecutions");
      void queries.invalidateQueries({ queryKey: ["unified-experiments", api.key, "training"] });
    }
  }, [api, enabled, queries, requests.data]);
  return requests;
}

export function ResultsTrainingRequestRow({ operation, api }: { operation: TrainingOperationStatus; api?: WorkspaceApi }) {
  const label = phases[operation.phase];
  const reason = operation.phase === "cancelled" ? "Training request cancelled"
    : operation.reason === "platform_limit" && operation.capacityBlocker
      ? capacityBlockers[operation.capacityBlocker] : reasons[operation.reason];
  const showsRetry = isPendingTrainingRequest(operation) && operation.phase !== "stopping";
  const detail = showsRetry ? `${reason}\n${operation.nextAttemptAt
    ? `Retry at ${evaluationAbsoluteTime(operation.nextAttemptAt)}` : "No automatic retry scheduled"}` : reason;
  const pulsing = showsRetry && operation.phase !== "needs_review" && operation.phase !== "running";
  return <tr>
    <ProjectChatAttachmentCell label={operation.request.name} />
    <td className="results-run-selection" />
    <td className="results-run-name"><div className="catalog-named-cell">
      <CatalogSourceIcon location="hosted" label="Hosted training request" />
      <CatalogText compact label={operation.request.name} />
    </div></td>
    <td className="results-run-score">—</td>
    <td className="results-run-score">—</td>
    <td data-results-status-pulse={pulsing ? "waiting" : undefined}><span className="results-run-status">
      <CatalogStatusDot label={label} text={label} value={operation.phase} tone="warning" detail={detail} />
    </span></td>
    <td className="results-model-name">—</td>
    <td>—</td>
    <td><div className="results-run-started">
      <EvaluationTime value={operation.createdAt} absolute />
      {api?.actorId && operation.canStop && operation.phase !== "stopping" &&
        <StopTrainingRequest operation={operation} api={api} />}
    </div></td>
  </tr>;
}

function StopTrainingRequest({ api, operation }: { api: WorkspaceApi; operation: TrainingOperationStatus }) {
  const [review, setReview] = useState(false);
  const queries = useQueryClient();
  const showToast = useAppToast();
  const stop = useMutation({
    mutationFn: async () => {
      const next = TrainingOperationStatusSchema.parse(await api.request("stopTrainingRequest", {
        id: operation.id, actorId: api.actorId, requestHash: operation.requestHash,
      }));
      if (next.id !== operation.id || next.teamId !== api.teamId || next.requestHash !== operation.requestHash)
        throw new Error("The returned training request differs from the selected run.");
      return next;
    },
    onSuccess: next => {
      queries.setQueryData<InfiniteData<TrainingRequestPage>>(trainingRequestsKey(api), current => current && {
        ...current, pages: current.pages.map(page => ({
          ...page, items: page.items.map(item => item.id === next.id && item.revision <= next.revision ? next : item),
        })),
      });
      setReview(false);
      showToast?.(next.phase === "stopping" ? "Stop requested. Waiting for training cleanup."
        : next.phase === "cancelled" ? "Training request cancelled." : `Training request state: ${phases[next.phase]}.`);
      if (next.jobId) {
        api.refreshCatalog("trainingExecutions");
        void queries.invalidateQueries({ queryKey: ["unified-experiments", api.key, "training"] });
      }
    },
    onSettled: () => void queries.invalidateQueries({ queryKey: trainingRequestsKey(api) }),
  });
  return <>
    {operation.canStop && <button type="button" className="results-run-stop training-stop-trigger" title="Stop training"
      aria-label={`Stop ${operation.request.name}`} onClick={() => { stop.reset(); setReview(true); }}>
      <Square size={12} fill="currentColor" aria-hidden />
    </button>}
    {review && <TrainingStopDialog name={operation.request.name} busy={stop.isPending} error={stop.error}
      disabled={!operation.canStop} onClose={() => setReview(false)} onConfirm={() => stop.mutate()} />}
  </>;
}
