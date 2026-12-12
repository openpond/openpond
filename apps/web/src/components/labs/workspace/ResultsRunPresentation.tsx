import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TrainingResult } from "openpond-sdk/training";
import { CatalogStatusDot } from "../CatalogIndicators";
import type { ExperimentCollectionRecord, TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { readTrainingValidation, resultsTrainingResultQuery, trainingValidationSides } from "./results-training-evidence";
import { useResultEvidenceVisible } from "./use-result-evidence-visible";

function runLabel(run: ExperimentCollectionRecord) {
  if (run.status === "succeeded" || run.status === "completed") return "Complete";
  if (run.kind === "training" && run.execution.job.phase === "budget_exhausted") return "Budget exhausted";
  if (run.status === "running" && run.kind === "evaluation") return "Evaluating";
  if (run.status === "running" && run.kind === "training") {
    const { job, method } = run.execution;
    const { groupsCompleted, groupsTarget } = job.rolloutProgress;
    // SFT reloads the checkpoint for its final evaluation. GRPO can reload
    // between training groups, so only its known final drain is evaluation prep.
    const sftCheckpoint = method === "sft" && job.phase === "reloading";
    const finalDrain = job.phase === "draining" && job.executionMode !== "qualification" &&
      groupsTarget > 0 && groupsCompleted >= groupsTarget;
    if (sftCheckpoint || finalDrain) return "Evaluating";
    if (job.phase === "warming") return "Starting";
    if (job.phase === "validating_checkpoints") return "Validating checkpoint";
    if (job.phase === "artifact_ready") return "Finalizing";
    if (["rollout_phase", "draining", "update_phase", "reloading"].includes(job.phase)) return "Training";
  }
  return run.status.charAt(0).toUpperCase() + run.status.slice(1).replaceAll("_", " ");
}

const waitingRunStatuses = new Set([
  "waiting_platform", "waiting_capacity", "waiting_funding", "waiting", "queued",
  "starting", "admitting", "preparing", "provisioning",
]);

export function ResultsRunStatusCell({ run }: { run: ExperimentCollectionRecord }) {
  const complete = run.status === "succeeded" || run.status === "completed";
  const previouslyComplete = useRef(complete);
  const [completedAt, setCompletedAt] = useState(() => run.completedAt ? Date.parse(run.completedAt) : NaN);
  useEffect(() => {
    if (complete && !previouslyComplete.current) setCompletedAt(Date.now());
    previouslyComplete.current = complete;
  }, [complete]);
  const completionAge = useMemo(() => Math.max(0, Date.now() - completedAt), [completedAt]);
  const highlight = complete && completionAge < 10_000 ? "complete"
    : waitingRunStatuses.has(run.status) || runLabel(run) === "Starting" ? "waiting" : undefined;
  return <td data-results-status-pulse={highlight}
    style={highlight === "complete" ? { animationDelay: `-${completionAge}ms` } : undefined}>
    <ResultsRunStatus run={run} />
  </td>;
}

export function ResultsRunStatus({ run }: { run: ExperimentCollectionRecord }) {
  const label = runLabel(run);
  const tone = label === "Complete" ? "positive" : run.status === "cancelled" ? "warning" : undefined;
  const progress = run.kind === "training" ? `${Math.round(run.execution.job.progress * 100)}% of training` :
    run.kind === "evaluation" ? `${run.completed} of ${run.total} tasks complete` : null;
  return <span className="results-run-status">
    <CatalogStatusDot label={progress ? `${label}, ${progress}` : label} text={label}
      value={run.status === "running" && label === "Starting" ? "starting" : run.status} tone={tone} />
  </span>;
}

function selectValidation(result: TrainingResult) {
  return readTrainingValidation(result.outputs.outputs, result.job.id);
}

export function ResultsTrainingScores({ run, open }: { run: TrainingExperimentCollectionRecord; open: () => void }) {
  const available = run.status === "succeeded";
  const { cell, enabled } = useResultEvidenceVisible(available);
  const validation = useQuery({
    ...resultsTrainingResultQuery(run),
    enabled,
    staleTime: 300_000,
    select: selectValidation,
  });
  const { baseline, candidate, comparable } = trainingValidationSides(validation.data ?? []);
  const base = baseline?.score;
  const score = candidate?.score;
  const change = comparable && score != null && base != null ? score - base : null;
  const gain = change != null && base != null && base > 0 ? formatScoreChange(change / base, "percent") : null;
  return <>
    <td className="results-run-score" title="Held-out baseline score">{base?.toFixed(3) ?? "—"}</td>
    <td className="results-run-score"><span ref={cell}>
      {!available ? "—" : validation.isPending ? (
        <span className="evaluation-score-skeleton" role="status" aria-label="Loading held-out score" />
      ) : validation.isError ? (
        <button type="button" className="training-text-button" onClick={event => {
          event.stopPropagation();
          void validation.refetch();
        }}>Retry score</button>
      ) : score != null ? (
        <button type="button" className="results-score-action" title={change == null ? "Open held-out evaluation" :
          `Open held-out evaluation (${formatScoreChange(change)} score change${gain ? `, ${gain} relative to base` : ""})`}
          onClick={event => { event.stopPropagation(); open(); }}>
          {score.toFixed(3)} {gain && <span className="results-score-change">({gain})</span>}
        </button>
      ) : <span aria-label="No held-out checkpoint score retained">—</span>}
    </span></td>
  </>;
}

const relativeChange = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });
const scoreChange = new Intl.NumberFormat(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3, signDisplay: "exceptZero" });

export function formatScoreChange(value: number, style: "score" | "percent" = "score") {
  return (style === "score" ? scoreChange : relativeChange).format(value);
}
