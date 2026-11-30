import { experimentCaseKey } from "@openpond/evals/experiments";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { useMemo, useState } from "react";
import { DropdownSelect } from "../../DropdownSelect";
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

export function BenchmarkTaskTable({ evidence, graders, onOpenGrader, onInspect }: {
  evidence: ExperimentEvidence;
  graders: ExperimentGraderPin[];
  onOpenGrader?: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
  onInspect: (key: string) => void;
}) {
  const [filter, setFilter] = useState("all");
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
        const aggregate = coverage.get(value.feedbackKey)!;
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
  const visible = rows.filter(({ row, failedCheck, incomplete }) => {
    switch (filter) {
      case "failed-execution": return row.status === "failed";
      case "failed-check": return failedCheck;
      case "cancelled": return row.status === "cancelled";
      case "unscored": return incomplete || row.status === "unavailable";
      default: return true;
    }
  });
  const totalTasks = evidence.manifest.population.length;

  return <>
    <div className="evaluation-workspace-scope">
      <DropdownSelect label="Filter tasks" compact floating value={filter} options={taskFilters} onChange={setFilter} />
      <span role="status">{visible.length} of {totalTasks} tasks</span>
    </div>
    <div className="training-table-wrap" role="region" aria-label="Benchmark results" tabIndex={0}>
      <table className="training-data-table evaluation-workspace-table benchmark-task-table">
        <colgroup>
          <col className="benchmark-task-column" />
          <col className="benchmark-output-column" />
          <col className="benchmark-status-column" />
          {evaluators.length ? <col className="benchmark-grader-column" span={evaluators.length} /> : null}
          <col className="benchmark-count-column" />
          <col className="benchmark-spend-column" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Output</th>
            <th scope="col">Status</th>
            {evaluators.map(({ feedbackKey }) => {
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
            <th scope="col">Tokens</th>
            <th scope="col">Spend</th>
          </tr>
        </thead>
        <tbody>
          {visible.map(({ row, feedback }) => {
            const key = experimentCaseKey(row.identity);
            return <tr key={key} tabIndex={0} onClick={() => onInspect(key)} onKeyDown={event => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              onInspect(key);
            }}>
              <td>
                <span className="evaluation-task-name" title={row.identity.caseId}>{row.identity.caseId}</span>
                <small className="evaluation-task-grade-coverage">Seed {row.identity.seed}</small>
              </td>
              <td><span className="evaluation-task-output">{outputPreview(row.output)}</span></td>
              <td><EvaluationStatus status={row.status} /></td>
              {evaluators.map(({ feedbackKey }) => {
                const value = feedback.get(feedbackKey);
                return <td key={feedbackKey}>
                  {value?.status === "scored" ? <>
                    {String(value.value)}
                    {value.passed === false ? <small className="evaluation-task-grade-coverage">Failed check</small> : null}
                  </> : value?.status === "failed" ? "Grader error" : "Unscored"}
                </td>;
              })}
              <td>{row.usage.totalTokens ?? "Unknown"}</td>
              <td>{row.usage.costUsd === null ? "Unknown" : `$${Number(row.usage.costUsd).toFixed(6)}`}</td>
            </tr>;
          })}
          <EvaluationTableState columns={5 + evaluators.length} empty={!visible.length}>
            {filter === "all" ? "No retained tasks." : "No tasks match this filter."}
          </EvaluationTableState>
        </tbody>
      </table>
    </div>
  </>;
}
