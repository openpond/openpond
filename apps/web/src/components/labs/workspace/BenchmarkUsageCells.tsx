import { useFeedbackSummary } from "./ExperimentFeedbackCell";
import type { Ref } from "react";
import { CollectionDetailCell } from "../../common/CollectionRowDetails";
import { CatalogText } from "../CatalogIndicators";
import type { ExperimentCollectionRecord, EvaluationExperimentCollectionRecord } from "./experiment-collection-record";
import { aggregateExperimentUsage } from "./experiment-usage";
import type { LocalRunReceipt } from "@openpond/contracts/workspaces";
import { CostValue, localSpend } from "./RunCosts";
import { useHostedExperimentCost } from "./ExperimentCost";
import { useResultEvidenceVisible } from "./use-result-evidence-visible";

export function BenchmarkUsageCells({ row, receipt }: { row?: ExperimentCollectionRecord; receipt?: LocalRunReceipt }) {
  if (row?.kind === "training") return <Usage cost={row.execution.job.accruedSpendUsd} />;
  if (row?.kind !== "evaluation") return <Usage cost={receipt?.usage?.costUsd}
    input={receipt?.usage?.inputTokens} output={receipt?.usage?.outputTokens} />;
  if (row.raw.location === "hosted") return <HostedUsage row={row} run={row.raw.value} />;
  const run = row.raw.value;
  const usage = run.catalogUsage;
  return <Usage cost={run.completedAt ? run.usage.costUsd : null}
    reported={usage?.reportedCostUsd} input={usage?.inputTokens} output={usage?.outputTokens} />;
}

function HostedUsage({ row, run }: {
  row: EvaluationExperimentCollectionRecord;
  run: Extract<EvaluationExperimentCollectionRecord["raw"], { location: "hosted" }>["value"];
}) {
  const { cell, enabled } = useResultEvidenceVisible(row.resultAvailable);
  const summary = useFeedbackSummary(row, enabled);
  // An already-running local server may only include cost in its summary.
  if (enabled && summary.isSuccess && !summary.data.usage) {
    return <RetainedUsage row={row} run={run} />;
  }
  const usage = summary.data?.usage;
  return <Usage anchor={cell} loading={row.resultAvailable && summary.isPending}
    cost={summary.data?.costUsd} input={usage?.inputTokens} output={usage?.outputTokens} total={usage?.totalTokens} />;
}

function RetainedUsage({ row, run }: Parameters<typeof HostedUsage>[0]) {
  const evidence = useHostedExperimentCost(row.api, run, true);
  const usage = evidence.data && aggregateExperimentUsage(evidence.data.result.cases, row.total);
  return <Usage loading={evidence.isPending} cost={usage?.costUsd}
    input={usage?.inputTokens} output={usage?.outputTokens} total={usage?.totalTokens} />;
}

function Usage({ anchor, loading, cost, reported, input, output, total }: {
  anchor?: Ref<HTMLSpanElement>;
  loading?: boolean;
  cost?: number | null;
  reported?: number | null;
  input?: number | null;
  output?: number | null;
  total?: number | null;
}) {
  const usd = cost ?? reported;
  const tokens = total ?? (input != null && output != null ? input + output : null);
  const absent = loading ? <span className="evaluation-score-skeleton" role="status" aria-label="Loading usage" /> : "—";
  return <>
    <CollectionDetailCell label="Cost" column="cost" priority="wide" className="evaluation-numeric">
      <span ref={anchor} className="benchmark-cost">
        {usd == null ? absent : <CostValue value={localSpend(cost, reported)} />}
      </span>
    </CollectionDetailCell>
    <CollectionDetailCell label="Tokens" column="tokens" priority="wide" className="evaluation-numeric">
      {tokens == null ? absent : <CatalogText shortLabel={tokens.toLocaleString("en-US")}
        label={`${tokens.toLocaleString("en-US")} tokens, ${input?.toLocaleString("en-US") ?? "unknown"} input, ${output?.toLocaleString("en-US") ?? "unknown"} output`} />}
    </CollectionDetailCell>
  </>;
}
