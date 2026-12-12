import type { LocalExperimentRecord } from "@openpond/contracts";
import { normalizeModelUsageTokens } from "../runtime/model-usage-normalization.js";
import type { OpenPondSqliteConnection } from "./sqlite/sqlite-driver.js";

// Claude's final result reports cumulative usage for its process session. Join
// both the admitted request and its session, including on historical runs.
// A subscription's reported value is separate from charge settlement.
const claudeResult = `(
  SELECT json_object('usd', json_extract(r.payload, '$.event.total_cost_usd'),
                     'usage', json_extract(r.payload, '$.event.usage'))
    FROM local_experiment_events r
   WHERE r.team_id=q.team_id AND r.execution_id=q.execution_id AND r.case_id=q.case_id
     AND r.type='external.stream' AND json_extract(r.payload,'$.event.type')='result'
     AND json_extract(r.payload,'$.sessionId')=(
       SELECT json_extract(s.payload,'$.sessionId') FROM local_experiment_events s
        WHERE s.team_id=q.team_id AND s.execution_id=q.execution_id AND s.case_id=q.case_id
          AND s.type='external.start' AND json_extract(s.payload,'$.requestId')=q.request_id
     )
   ORDER BY r.sequence DESC LIMIT 1
)`;

export function localBenchmarkUsage(db: OpenPondSqliteConnection, run: LocalExperimentRecord) {
  const claude = run.model.providerId === "claude-code";
  const charges = db.all<{ usage: string | null; cost_usd: number | null; reported: string | null }>(
    `SELECT q.usage, q.cost_usd, ${claude ? claudeResult : "NULL"} AS reported
       FROM local_experiment_charges q
      WHERE q.team_id=? AND q.execution_id=? AND q.status!='released'`, [run.teamId, run.id]);
  const rows = charges.map(charge => {
    const report = charge.reported ? JSON.parse(charge.reported) : null;
    const usage = normalizeModelUsageTokens(report?.usage ?? (charge.usage && JSON.parse(charge.usage)));
    const usd = charge.cost_usd ?? report?.usd;
    return { input: usage.promptTokens, output: usage.completionTokens,
      usd: typeof usd === "number" && Number.isFinite(usd) && usd >= 0 ? usd : null };
  });
  const sum = (key: "input" | "output" | "usd") =>
    rows.length && rows.every(row => row[key] !== null) ? rows.reduce((n, row) => n + row[key]!, 0) : null;
  return { inputTokens: sum("input"), outputTokens: sum("output"),
    reportedCostUsd: claude && run.usage.costUsd === null ? sum("usd") : null };
}
