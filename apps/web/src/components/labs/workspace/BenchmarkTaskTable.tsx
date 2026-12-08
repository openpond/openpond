import { inspectKey } from "./ResultInspection";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { experimentCaseKey } from "@openpond/evals/experiments";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { useMemo, useState } from "react";
import { DropdownSelect } from "../../DropdownSelect";
import { experimentElapsed } from "./ExperimentIdentity";
import { EvaluationStatus } from "./EvaluationPresentation";
import { EvaluationTableState } from "./EvaluationTableState";
import { ExperimentGraderLabel } from "./ExperimentGraderLabel";
import type { ExperimentEvidence } from "./workspace-api";

const taskFilters = [
  { value: "all", label: "All tasks" },
  { value: "failed-execution", label: "Failed executions" },
  { value: "failed-check", label: "Failed checks" },
  { value: "cancelled", label: "Cancelled" },
  { value: "unscored", label: "Unscored or incomplete" },
];

function outputPreview(output: unknown) {
  if (output === null) return "No output";
  if (typeof output === "object") return "Structured output";
  return String(output).slice(0, 320) || "Empty output";
}

export function BenchmarkTaskTable({ evidence, graders, onOpenGrader, onInspect, preview, onPreview, onGrader }: {
  evidence: ExperimentEvidence;
  graders: ExperimentGraderPin[];
  onOpenGrader?: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
  preview: string | null;
  onPreview: (key: string | null) => void;
  onGrader?: (key: string) => void;
  onInspect: (key: string) => void;
}) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [grader, setGrader] = useState("");
  const [descending, setDescending] = useState(false);
  const cases = evidence.result.cases;
  const evaluators = evidence.manifest.evaluators;
  const graderPins = useMemo(() => new Map(graders.map(pin => [pin.feedbackKey, pin])), [graders]);
  const { rows, coverage } = useMemo(() => {
    const coverage = new Map(evaluators.map(grader => [grader.feedbackKey, { scored: 0, sum: 0, numeric: 0 }]));
    const rows = cases.map(row => {
      const feedback = new Map(row.feedback.map(value => [value.feedbackKey, value]));
      let failedCheck = false;
      let scored = 0;
      for (const value of feedback.values()) {
        if (value.status !== "scored") continue;
        const aggregate = coverage.get(value.feedbackKey);
        if (!aggregate) continue;
        aggregate.scored++;
        scored++;
        failedCheck ||= value.passed === false;
        if (typeof value.value === "number" || typeof value.value === "boolean") {
          aggregate.sum += Number(value.value);
          aggregate.numeric++;
        }
      }
      return { row, feedback, failedCheck, incomplete: scored < evaluators.length };
    });
    return { rows, coverage };
  }, [cases, evaluators]);
  const visible = rows.filter(({ row, feedback, failedCheck, incomplete }) => {
    if (!row.identity.caseId.toLowerCase().includes(search.trim().toLowerCase())) return false;
    const picked = grader ? feedback.get(grader) : undefined;
    switch (filter) {
      case "failed-execution": return row.status === "failed";
      case "failed-check": return grader ? picked?.status === "scored" && picked.passed === false : failedCheck;
      case "cancelled": return row.status === "cancelled";
      case "unscored": return (grader ? picked?.status !== "scored" : incomplete) || row.status === "unavailable";
      default: return true;
    }
  }).sort(({ row: a }, { row: b }) => (descending ? -1 : 1) * a.identity.caseId.localeCompare(b.identity.caseId));
  const shown = evaluators.filter(item => !grader || item.feedbackKey === grader);
  const totalTasks = evidence.manifest.population.length;

  return <>
    <div className="evaluation-workspace-scope">
      <input type="search" aria-label="Search tasks" placeholder="Search tasks" value={search} onChange={event => {setSearch(event.target.value); onPreview(null);}} />
      {evaluators.length > 1 && <DropdownSelect label="Grader" compact floating value={grader} onChange={key => { setGrader(key); onGrader?.(key); }}
        options={[{value:"",label:"All graders"}, ...evaluators.map(item => ({value:item.feedbackKey,label:graderPins.get(item.feedbackKey)?.name ?? item.feedbackKey}))]} />}
      <DropdownSelect label="Filter tasks" compact floating value={filter} options={taskFilters} onChange={value => {setFilter(value); onPreview(null);}} />
      <span role="status">{visible.length} of {totalTasks} tasks</span>
    </div>
    <div className="training-table-wrap" role="region" aria-label="Benchmark results" tabIndex={0}>
      <table className="training-data-table evaluation-workspace-table benchmark-task-table">
        <colgroup>
          <col className="benchmark-task-column" />
          <col className="benchmark-output-column" />
          <col className="benchmark-status-column" />
          {shown.length ? <col className="benchmark-grader-column" span={shown.length} /> : null}
          <col className="benchmark-count-column" />
          <col className="benchmark-spend-column" />
          <col className="benchmark-count-column" />
        </colgroup>
        <TechnicalTableHead>
          <tr>
            <th scope="col" aria-sort={descending ? "descending" : "ascending"}>
              <button type="button" onClick={() => setDescending(value => !value)}>Task {descending ? "↓" : "↑"}</button>
            </th>
            <th scope="col">Output</th>
            <th scope="col">Status</th>
            {shown.map(({ feedbackKey }) => {
              const pin = graderPins.get(feedbackKey);
              const aggregate = coverage.get(feedbackKey)!;
              return <th key={feedbackKey} scope="col">
                {pin ? <ExperimentGraderLabel grader={pin} onOpen={onOpenGrader} /> : "Grader name unavailable"}
                <small className="evaluation-task-grade-coverage">
                  {aggregate.numeric > 0 ? `Mean ${(aggregate.sum / aggregate.numeric).toFixed(3)}, ` : ""}
                  {aggregate.scored} of {totalTasks} scored
                </small>
              </th>;
            })}
            <th scope="col" className="evaluation-numeric">Tokens</th>
            <th scope="col" className="evaluation-numeric">Spend</th>
            <th scope="col" className="evaluation-numeric">Duration</th>
          </tr>
        </TechnicalTableHead>
        <tbody>
          {visible.map(({ row, feedback }) => {
            const key = experimentCaseKey(row.identity);
            return <tr key={key} tabIndex={0} aria-selected={preview === key}
              onClick={() => onPreview(key)} onDoubleClick={() => onInspect(key)}
              onKeyDown={event => inspectKey(event, () => onPreview(key), () => onInspect(key))}>
              <td>
                <span className="evaluation-task-name" title={row.identity.caseId}>{row.identity.caseId}</span>
                <small className="evaluation-task-grade-coverage">Seed {row.identity.seed}</small>
              </td>
              <td><span className="evaluation-task-output">{outputPreview(row.output)}</span></td>
              <td><EvaluationStatus status={row.status} /></td>
              {shown.map(({ feedbackKey }) => {
                const value = feedback.get(feedbackKey);
                return <td key={feedbackKey}>
                  {value?.status === "scored" ? <>
                    {String(value.value)}
                    {value.passed === false ? <small className="evaluation-task-grade-coverage">Failed check</small> : null}
                  </> : value?.status === "failed" ? "Grader error" : "Unscored"}
                </td>;
              })}
              <td className="evaluation-numeric">{row.usage.totalTokens ?? "Unknown"}</td>
              <td className="evaluation-numeric">{row.usage.costUsd === null ? "Unknown" : `$${Number(row.usage.costUsd).toFixed(6)}`}</td>
              <td className="evaluation-numeric">{row.usage.latencyMs !== null
                ? `${(row.usage.latencyMs / 1000).toFixed(2)} s`
                : row.startedAt && row.completedAt ? experimentElapsed(row.startedAt, row.completedAt, 0) : "Unavailable"}</td>
            </tr>;
          })}
          <EvaluationTableState columns={6 + shown.length} empty={!visible.length}>
            {filter === "all" ? "No retained tasks." : "No tasks match this filter."}
          </EvaluationTableState>
        </tbody>
      </table>
    </div>
  </>;
}
