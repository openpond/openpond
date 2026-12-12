import { useQueries } from "@tanstack/react-query";
import type { TrainingJob } from "openpond-sdk/training";
import type { LocalRunReceipt } from "@openpond/contracts/workspaces";
import { CatalogText } from "../CatalogIndicators";
import type { ExperimentCollectionRecord, EvaluationExperimentCollectionRecord } from "./experiment-collection-record";
import { feedbackSummaryQuery, useFeedbackSummary } from "./ExperimentFeedbackCell";
import { useResultEvidenceVisible } from "./use-result-evidence-visible";
import type { BenchmarkHistory } from "./RetainedBenchmarkCatalog";

type Cost = { amount: number; label: string; detail: string };
const rounded = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const exact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 10 });

export function cost(amount?: number | null, detail?: string): Cost | null {
  if (amount == null) return null;
  return { amount, label: rounded.format(amount), detail: detail ?? `${exact.format(amount)} reported cost` };
}

export function trainingSpend(job: TrainingJob) {
  const usage = job.usage;
  if (usage) return cost(Number(usage.chargedUsd),
    `$${usage.chargedUsd} charged${usage.complete ? "" : ` so far, $${usage.outstandingUsd} pending`}`);
  return cost(job.accruedSpendUsd, `$${job.accruedSpendUsd} accrued. Final charges are unavailable.`);
}

export function localSpend(amount?: number | null, reported?: number | null) {
  if (amount != null || reported == null) return cost(amount);
  return cost(reported, `Claude Code reported ${exact.format(reported)} in usage. Subscription billing is separate.`);
}

export function CostValue({ value }: { value: Cost | null }) {
  return value ? <CatalogText label={value.detail} shortLabel={value.label} /> : <>—</>;
}

export function RunCost({ row, receipt }: { row?: ExperimentCollectionRecord; receipt?: LocalRunReceipt }) {
  if (row?.kind === "training") return <CostValue value={trainingSpend(row.execution.job)} />;
  if (row?.kind !== "evaluation") return <CostValue value={cost(receipt?.usage?.costUsd)} />;
  if (row.raw.location === "hosted") return <HostedRunCost row={row} />;
  const run = row.raw.value;
  return <CostValue value={localSpend(run.completedAt ? run.usage.costUsd : null, run.catalogUsage?.reportedCostUsd)} />;
}

function HostedRunCost({ row }: { row: EvaluationExperimentCollectionRecord }) {
  const { cell, enabled } = useResultEvidenceVisible(row.resultAvailable);
  const summary = useFeedbackSummary(row, enabled);
  return <span ref={cell}><CostValue value={cost(summary.data?.costUsd)} /></span>;
}

export function sumCosts(values: (Cost | null)[], description: string) {
  const known = values.filter(value => value !== null);
  if (!known.length) return null;
  const amount = known.reduce((sum, value) => sum + value.amount, 0);
  return cost(amount, `${exact.format(amount)} across ${known.length} of ${values.length} runs. ${description}`);
}

// Observe only evidence requested by visible rows. Rendering a total should
// never download every hosted run's case outputs.
export function BenchmarkSpend({ rows, history, more }: {
  rows: ExperimentCollectionRecord[]; history: BenchmarkHistory; more: boolean;
}) {
  const hosted = rows.flatMap(row => row.kind === "evaluation" && row.raw.location === "hosted" ? [row] : []);
  const summaries = useQueries({ queries: hosted.map(row => feedbackSummaryQuery(row.api, row.id, row.manifestHash, false)) });
  const costs = [
    ...rows.flatMap(row => {
      if (row.kind !== "evaluation" || row.raw.location !== "local") return [];
      const run = row.raw.value;
      return [localSpend(run.completedAt ? run.usage.costUsd : null, run.catalogUsage?.reportedCostUsd)];
    }),
    ...summaries.map(summary => cost(summary.data?.costUsd)),
    ...history.rows.flatMap(row => row.kind === "local-receipt" ? [cost(row.receipt.run.usage?.costUsd)] : []),
  ];
  return <CostSummary title="Benchmark cost" costs={costs} more={more}
    description="Includes reported usage for subscriptions. Billing may differ. Only runs with recorded costs are included." />;
}

export function CostSummary({ title, costs, description, more, load }: {
  title: string; costs: (Cost | null)[]; description: string; more: boolean; load?: () => void;
}) {
  if (!costs.length && !more) return null;
  const total = sumCosts(costs, description);
  return <div className="catalog-cost-summary" role="group" aria-label={title}>
    <strong>{title}</strong>
    <CostValue value={total} />
    <span>{costs.filter(Boolean).length} of {costs.length} {more ? "loaded " : ""}runs with cost data</span>
    {more && load && <button type="button" className="training-text-button" onClick={load}>Load more training runs</button>}
  </div>;
}
