import { Activity, ArrowUpRight } from "lucide-react";
import type { ChatTrainingCard as TrainingCard } from "@openpond/contracts";
import { experimentElapsed, useExperimentClock } from "../labs/workspace/ExperimentIdentity";
import { modelsLocation, navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { CatalogStatusDot } from "../labs/CatalogIndicators";
import "../../styles/chat/training-card.css";

const phaseLabels: Record<string, string> = {
  queued: "Queued", admitting: "Preparing", preparing: "Preparing", provisioning: "Starting GPU",
  provisioning_gpu: "Starting GPU", provisioning_rollouts: "Preparing workers", warming: "Loading model",
  starting: "Starting", waiting_capacity: "Waiting for GPU", waiting_platform: "Waiting for platform",
  waiting_funding: "Waiting for funding", needs_review: "Needs review", running: "Training",
  rollout_phase: "Training", update_phase: "Training", draining: "Training", reloading: "Loading checkpoint",
  validating_checkpoints: "Validating checkpoint", artifact_ready: "Finalizing", stopping: "Stopping",
  cancelling: "Cancelling", reconciling: "Checking run", completed: "Complete", succeeded: "Complete",
  failed: "Failed", cancelled: "Cancelled", expired: "Expired", budget_exhausted: "Budget exhausted",
};

export function trainingCardStatus(card: TrainingCard) {
  if (card.state === "running" && card.progress === 1 && ["draining", "reloading"].includes(card.phase)) return "Evaluating";
  return phaseLabels[card.phase] ?? phaseLabels[card.state] ?? (card.active ? "Training" : card.state);
}

export const trainingCardAnchor = (id: string) => `chat-training:${id}`;

export function ChatTrainingCard({ card }: { card: TrainingCard }) {
  const now = useExperimentClock(card.active);
  const status = trainingCardStatus(card);
  const elapsed = card.active || card.completedAt ? experimentElapsed(card.startedAt, card.completedAt, now) : null;
  const progress = card.progress === null ? null : Math.round(card.progress * 100);
  const openResults = () => {
    if (!card.jobId) return;
    const resourceId = card.kind === "local-job" ? card.jobId : `hosted-run:${card.jobId}`;
    void navigateDesktopRoute({ kind: "models", route: modelsLocation("runs", null, { resourceId }) });
  };
  return <article className="chat-training-row" data-notification-run={trainingCardAnchor(card.id)}>
    <section className="chat-training-card" aria-label={`Training ${card.name}`}>
      <div className="chat-training-card-heading">
        <Activity size={16} aria-hidden="true" />
        <strong title={card.name}>{card.name}</strong>
        {card.jobId && <button type="button" className="chat-training-open-results" onClick={openResults}>
          Results <ArrowUpRight size={13} aria-hidden="true" />
        </button>}
      </div>
      <div className="chat-training-card-meta">
        <span className="results-run-status" aria-live="polite">
          <CatalogStatusDot label={status} text={status} value={card.active ? "running" : card.state}
            tone={status === "Complete" ? "positive" : card.state === "cancelled" ? "warning" : undefined} />
        </span>
        {elapsed && <span aria-label={`Elapsed ${elapsed}`}>{elapsed}</span>}
        {card.progressOverdue && <span role="status">No recent update</span>}
        {card.active && progress !== null && <progress aria-label="Training progress" max={100} value={progress} />}
      </div>
    </section>
  </article>;
}
