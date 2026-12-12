import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { TrainingJobSchema, type TrainingJob } from "openpond-sdk/training";
import { apiFetch } from "../../api/api-client";
import { ErrorToast } from "../common/ErrorToast";
import { Square } from "../icons";
import { useAppToast } from "../../app/AppToastContext";
import { TrainingStopDialog } from "./TrainingStopDialog";
import { useDraftNavigation } from "./useDraftNavigation";
import type { WorkspaceApi } from "./workspace/workspace-api";

export const canStopHostedTraining = (job: TrainingJob | null) => Boolean(job &&
  ["queued", "admitting", "provisioning", "running", "stopping"].includes(job.state));

export function HostedTrainingStop({ api, job, onUpdate, refresh, compactLabel }: {
  api: WorkspaceApi;
  job: TrainingJob | null;
  onUpdate?: (job: TrainingJob) => void;
  refresh?: () => Promise<unknown>;
  compactLabel?: string;
}) {
  const [review, setReview] = useState<{ job: TrainingJob; apiOrigin: string } | null>(null);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const queries = useQueryClient();
  const showToast = useAppToast();
  const scope = job && job.teamId === api.teamId && api.actorId
    ? JSON.stringify([api.key, job.id, job.modelProjectId, job.submissionHash]) : null;
  const current = useRef(scope);
  useLayoutEffect(() => {
    current.current = scope;
    return () => { current.current = null; };
  }, [scope]);
  useDraftNavigation({ name: "Stop training", dirty: false, busy });

  async function open() {
    if (active.current || !scope || !job || !canStopHostedTraining(job)) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const authority = z.object({ teamId: z.string(), apiOrigin: z.url() }).parse(await api.request("workspaceIdentity"));
      if (current.current !== scope || authority.teamId !== api.teamId) return;
      setReview({ job, apiOrigin: authority.apiOrigin });
    } catch (cause) {
      if (current.current === scope) setError(cause);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const reviewValid = Boolean(review && scope && canStopHostedTraining(job) && job?.id === review.job.id &&
    job.submissionHash === review.job.submissionHash && job.version === review.job.version);
  async function stop() {
    if (active.current || !review || !reviewValid || current.current !== scope) return;
    const job = review.job;
    active.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const next = TrainingJobSchema.parse(await apiFetch(api.connection,
        `/v1/training/hosted-jobs/${encodeURIComponent(job.id)}/stop`, {
          method: "POST", body: JSON.stringify({ teamId: api.teamId, projectId: api.projectId,
            actorId: api.actorId, apiOrigin: review.apiOrigin, expectedVersion: job.version,
            modelProjectId: job.modelProjectId, submissionHash: job.submissionHash }),
        }));
      if (next.id !== job.id || next.teamId !== job.teamId || next.modelProjectId !== job.modelProjectId ||
          next.submissionHash !== job.submissionHash || next.version < job.version)
        throw new Error("The returned training job differs from the reviewed execution.");
      if (current.current !== scope) return;
      onUpdate?.(next);
      const status = next.state === "cancelling" ? "Stop requested. Waiting for training cleanup."
        : `Training job state: ${next.state}.`;
      if (compactLabel) showToast?.(status);
      else setNotice(status);
      setReview(null);
    } catch (cause) {
      if (current.current === scope) setError(cause);
    } finally {
      active.current = false;
      setBusy(false);
      if (current.current === scope) {
        api.refreshCatalog("trainingExecutions");
        void queries.invalidateQueries({ queryKey: ["unified-experiments", api.key, "training"] });
        void refresh?.();
      }
    }
  }

  return <>
    {scope && canStopHostedTraining(job) && (compactLabel
      ? <button type="button" className="results-run-stop training-stop-trigger" title="Stop training" aria-label={`Stop ${compactLabel}`}
          onClick={event => { event.stopPropagation(); void open(); }} disabled={busy}><Square size={12} fill="currentColor" aria-hidden /></button>
      : <div className="inspection-actions">
      <button type="button" className="training-button secondary" onClick={() => void open()} disabled={busy}>
        {busy && !review ? "Checking training job…" : "Stop training"}
      </button>
    </div>)}
    {notice && <p role="status">{notice}</p>}
    {!review && <ErrorToast error={error} />}
    {review && <TrainingStopDialog name={compactLabel} busy={busy} error={error} changed={!reviewValid}
      onClose={() => setReview(null)} onConfirm={() => void stop()} />}
  </>;
}
