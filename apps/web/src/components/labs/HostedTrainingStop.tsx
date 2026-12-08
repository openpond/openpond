import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { TrainingJobSchema, type TrainingJob } from "openpond-sdk/training";
import { apiFetch } from "../../api/api-client";
import { ErrorToast } from "../common/ErrorToast";
import { AppDialog } from "../dialogs/AppDialog";
import { useDraftNavigation } from "./useDraftNavigation";
import type { WorkspaceApi } from "./workspace/workspace-api";

const canStop = (job: TrainingJob | null) => Boolean(job &&
  ["queued", "admitting", "provisioning", "running", "stopping"].includes(job.state));

export function HostedTrainingStop({ api, job, onUpdate, refresh }: {
  api: WorkspaceApi;
  job: TrainingJob | null;
  onUpdate: (job: TrainingJob) => void;
  refresh: () => Promise<unknown>;
}) {
  const [review, setReview] = useState<{ job: TrainingJob; apiOrigin: string } | null>(null);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const queries = useQueryClient();
  const scope = job && job.teamId === api.teamId && api.actorId
    ? JSON.stringify([api.key, job.id, job.modelProjectId, job.submissionHash]) : null;
  const current = useRef(scope);
  useLayoutEffect(() => {
    current.current = scope;
    return () => { current.current = null; };
  }, [scope]);
  useDraftNavigation({ name: "Stop training", dirty: false, busy });

  async function open() {
    if (active.current || !scope || !job || !canStop(job)) return;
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

  const reviewValid = Boolean(review && scope && canStop(job) && job?.id === review.job.id &&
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
      onUpdate(next);
      setNotice(next.state === "cancelling" ? "Stop requested. Waiting for the training service to finish cleanup."
        : `Training job state: ${next.state}.`);
      setReview(null);
      api.refreshCatalog("trainingExecutions");
      void queries.invalidateQueries({ queryKey: ["unified-experiments", api.key, "training"] });
    } catch (cause) {
      if (current.current === scope) setError(cause);
    } finally {
      active.current = false;
      setBusy(false);
      if (current.current === scope) void refresh();
    }
  }

  return <>
    {scope && canStop(job) && <div className="inspection-actions">
      <button type="button" className="training-button secondary" onClick={() => void open()} disabled={busy}>
        {busy && !review ? "Checking training job…" : "Stop training"}
      </button>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {!review && <ErrorToast error={error} />}
    {review && createPortal(<AppDialog ariaLabel="Stop hosted training" className="labs-rename-dialog"
      backdropClassName="labs-rename-backdrop" onClose={() => setReview(null)} dismissDisabled={busy}>
      <h2>Stop hosted training</h2>
      <p>Request cancellation of this training job. In-flight work may need time to stop and settle.</p>
      <dl className="result-binding-list">
        <dt>Training job</dt><dd><code>{review.job.id}</code></dd>
        <dt>Model project</dt><dd><code>{review.job.modelProjectId}</code></dd>
        <dt>State</dt><dd>{review.job.state}</dd>
        <dt>Job version</dt><dd>{review.job.version}</dd>
        <dt>Submission fingerprint</dt><dd><code>{review.job.submissionHash}</code></dd>
      </dl>
      {!reviewValid && <p role="status">The job changed. Close this review to check its current state.</p>}
      <ErrorToast error={error} />
      <div className="model-build-actions">
        <button data-autofocus type="button" className="training-button secondary" disabled={busy} onClick={() => setReview(null)}>Back</button>
        <button type="button" className="training-button" disabled={busy || !reviewValid} onClick={() => void stop()}>
          {busy ? "Requesting…" : "Confirm stop"}
        </button>
      </div>
    </AppDialog>, document.body)}
  </>;
}
