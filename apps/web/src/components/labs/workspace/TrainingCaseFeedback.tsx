import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { RunGraderFeedback } from "@openpond/contracts";
import type { TrainingEvaluationTaskResult } from "openpond-sdk/training";
import { ErrorToast } from "../../common/ErrorToast";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { EvidenceValue } from "./ResultInspection";
import { parseStructuredOutput } from "./ResultTaskEvidence";
import type { TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { readResultsTrainingFeedback, resultsTrainingApi, type TrainingValidation } from "./results-training-evidence";
import { useCatalogVisible } from "./catalog-visibility";

const QuoteMetrics = z.object({
  computedTotalCents: z.number().int().nonnegative(),
  totalSignedErrorCents: z.number().int(),
  version: z.union([z.string(), z.number()]),
});
const Currency = z.object({ currency: z.string().regex(/^[A-Z]{3}$/) });

function monetaryEvidence(task: TrainingEvaluationTaskResult | undefined, feedback: RunGraderFeedback | undefined) {
  if (!task || !feedback) return null;
  const currency = Currency.safeParse(parseStructuredOutput(task.output));
  if (!currency.success) return null;
  for (const grader of feedback.graders) {
    if (grader.role !== "evaluation") continue;
    for (const entry of grader.feedback) {
      const metrics = QuoteMetrics.safeParse(parseStructuredOutput(entry));
      if (!metrics.success) continue;
      const { computedTotalCents: actual, totalSignedErrorCents: error, version } = metrics.data;
      // The recorded signed error is actual minus reference. Only show a
      // reference if both receipts independently resolve to the same total.
      return { actual, error, reference: actual - error, version, graderId: grader.graderId, currency: currency.data.currency };
    }
  }
  return null;
}

function MonetaryComparison({ baseline, candidate }: { baseline: ReturnType<typeof monetaryEvidence>; candidate: ReturnType<typeof monetaryEvidence> }) {
  if (!baseline || !candidate || baseline.reference < 0 || baseline.reference !== candidate.reference ||
    baseline.graderId !== candidate.graderId || baseline.version !== candidate.version || baseline.currency !== candidate.currency) return null;
  const formatter = new Intl.NumberFormat(undefined, { style: "currency", currency: baseline.currency });
  const money = (cents: number) => formatter.format(cents / 100);
  return <div className="training-table-wrap">
    <table className="training-data-table results-training-task-table" aria-label="Graded amount comparison">
      <TechnicalTableHead><tr><th scope="col">Reference total</th><th scope="col">Base total</th><th scope="col">Eval total</th><th scope="col">Absolute error</th></tr></TechnicalTableHead>
      <tbody><tr><td>{money(baseline.reference)}</td><td>{money(baseline.actual)}</td><td>{money(candidate.actual)}</td>
        <td>{money(Math.abs(baseline.error))} → {money(Math.abs(candidate.error))}</td></tr></tbody>
    </table>
  </div>;
}

function FeedbackDetails({ name, evidence }: { name: string; evidence?: RunGraderFeedback }) {
  const graders = evidence?.graders.filter(item => item.role === "evaluation");
  if (!graders?.length) return null;
  return <details><summary>{name} grader feedback</summary>
    {graders.map(grader => <section key={grader.graderId} className="result-evidence-block">
      <strong>{grader.graderId}</strong>
      <p>{[grader.normalizedScore?.toFixed(3), grader.passed == null ? null : grader.passed ? "Passed" : "Failed", grader.message].filter(Boolean).join(", ") || grader.status}</p>
      {grader.feedback.map((entry, index) => <EvidenceValue key={index} value={parseStructuredOutput(entry)} />)}
    </section>)}
  </details>;
}

function useCaseFeedback(run: TrainingExperimentCollectionRecord, evaluation?: TrainingValidation, task?: TrainingEvaluationTaskResult) {
  const visible = useCatalogVisible();
  return useQuery({
    queryKey: ["results-training-feedback", resultsTrainingApi(run).key, run.id, run.execution.job.submissionHash,
      evaluation?.id, evaluation?.contentHash, task?.taskId, task?.resultSha256],
    enabled: visible && Boolean(evaluation && task), retry: false, staleTime: 300_000,
    queryFn: ({ signal }) => {
      if (!evaluation || !task) throw new Error("Select a task with retained evidence.");
      return readResultsTrainingFeedback(run, evaluation, task.taskId, signal);
    },
  });
}

export function TrainingCaseFeedback({ run, baseline, candidate, baselineTask, candidateTask, comparable }: {
  run: TrainingExperimentCollectionRecord;
  baseline?: TrainingValidation;
  candidate?: TrainingValidation;
  baselineTask?: TrainingEvaluationTaskResult;
  candidateTask?: TrainingEvaluationTaskResult;
  comparable: boolean;
}) {
  const base = useCaseFeedback(run, baseline, baselineTask);
  const evaluation = useCaseFeedback(run, candidate, candidateTask);
  const baseEvidence = base.error ? undefined : base.data;
  const evalEvidence = evaluation.error ? undefined : evaluation.data;
  return <>
    <ErrorToast error={base.error ?? evaluation.error} prefix="Evaluation grader feedback">
      <button type="button" onClick={() => {
        if (base.error) void base.refetch();
        if (evaluation.error) void evaluation.refetch();
      }}>Retry feedback</button>
    </ErrorToast>
    {comparable && <MonetaryComparison baseline={monetaryEvidence(baselineTask, baseEvidence)} candidate={monetaryEvidence(candidateTask, evalEvidence)} />}
    <FeedbackDetails name="Baseline" evidence={baseEvidence} />
    <FeedbackDetails name="Checkpoint" evidence={evalEvidence} />
  </>;
}
