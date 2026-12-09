import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { TrainingEvaluationTaskResult } from "openpond-sdk/training";
import { ErrorToast } from "../../common/ErrorToast";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { DropdownSelect } from "../../DropdownSelect";
import { EvidenceValue, Inspection, inspectKey } from "./ResultInspection";
import { formatScoreChange } from "./ResultsRunPresentation";
import { TrainingCaseFeedback } from "./TrainingCaseFeedback";
import { TrainingCaseOutputs } from "./TrainingCaseOutputs";
import { useCatalogVisible } from "./catalog-visibility";
import type { TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { readResultsTrainingTasks, resultsTrainingApi, trainingValidationSides, type TrainingValidation } from "./results-training-evidence";

type Side = TrainingValidation["kind"];
type Cursors = Partial<Record<Side, string>>;
type TaskPair = { key: string; number: number; baseline?: TrainingEvaluationTaskResult; candidate?: TrainingEvaluationTaskResult };
const sortOptions = [{ value: "order", label: "Task order" }, { value: "regressions", label: "Biggest regressions" },
  { value: "gains", label: "Biggest gains" }];

export function ResultsTrainingCases({ run, validation }: { run: TrainingExperimentCollectionRecord; validation: TrainingValidation[] }) {
  const { baseline, candidate, comparable } = trainingValidationSides(validation);
  const visible = useCatalogVisible();
  const [selection, setSelection] = useState<string | null>(null);
  const [sort, setSort] = useState("order");
  const initial: Cursors = { ...(baseline && { baseline: "" }), ...(candidate && { candidate: "" }) };
  const cases = useInfiniteQuery({
    queryKey: ["results-training-tasks", resultsTrainingApi(run).key, run.id, run.execution.job.submissionHash,
      baseline?.id, baseline?.contentHash, candidate?.id, candidate?.contentHash],
    initialPageParam: initial,
    enabled: visible && Boolean(baseline || candidate),
    staleTime: 300_000,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      const [basePage, evalPage] = await Promise.all([
        baseline && pageParam.baseline !== undefined ? readResultsTrainingTasks(run, baseline, pageParam.baseline, signal) : null,
        candidate && pageParam.candidate !== undefined ? readResultsTrainingTasks(run, candidate, pageParam.candidate, signal) : null,
      ]);
      if (comparable && basePage && evalPage && (basePage.panelSha256 !== evalPage.panelSha256 ||
        basePage.taskset.contentHash !== evalPage.taskset.contentHash || basePage.taskset.id !== evalPage.taskset.id ||
        basePage.taskset.revision !== evalPage.taskset.revision || basePage.total !== evalPage.total)) {
        throw new Error("The baseline and checkpoint returned different held-out task sets.");
      }
      return { baseline: basePage, candidate: evalPage };
    },
    getNextPageParam: (page): Cursors | undefined => {
      const base = page.baseline?.nextCursor;
      const evaluation = page.candidate?.nextCursor;
      return base || evaluation ? { baseline: base ?? undefined, candidate: evaluation ?? undefined } : undefined;
    },
  });
  const pairs = new Map<string, TaskPair>();
  for (const page of cases.data?.pages ?? []) {
    for (const side of ["baseline", "candidate"] as const) {
      const evidence = page[side];
      if (!evidence) continue;
      evidence.tasks.forEach((task, index) => {
        const key = comparable ? JSON.stringify([task.taskId, task.taskSha256]) : JSON.stringify([side, task.taskId, task.taskSha256]);
        const pair = pairs.get(key) ?? { key, number: evidence.offset + index + 1 };
        pair[side] = task;
        pairs.set(key, pair);
      });
    }
  }
  const delta = (pair: TaskPair) => pair.baseline && pair.candidate ? pair.candidate.score - pair.baseline.score : null;
  const rows = [...pairs.values()].sort((a, b) => {
    const left = delta(a);
    const right = delta(b);
    if (sort === "order" || left === right) return a.number - b.number;
    if (left === null || right === null) return left === null ? 1 : -1;
    return sort === "regressions" ? left - right : right - left;
  });
  const selected = selection ? pairs.get(selection) : undefined;
  const first = cases.data?.pages[0];
  const dataset = (first?.candidate ?? first?.baseline)?.taskset;
  const baseScore = baseline?.score;
  const evalScore = candidate?.score;
  const scoreDelta = comparable && baseScore != null && evalScore != null ? evalScore - baseScore : null;
  const scored = candidate?.metrics?.taskCount ?? baseline?.metrics?.taskCount;
  const target = candidate?.metrics?.targetTaskCount ?? baseline?.metrics?.targetTaskCount;
  const taskLabel = (pair: TaskPair) => `Task ${pair.number}${!comparable && baseline && candidate ? pair.baseline ? " (Base)" : " (Eval)" : ""}`;
  if (!baseline && !candidate) return null;
  return <section className="results-training-evaluation" aria-label="Held-out evaluation">
    <div className="results-training-evaluation-header">
      <h3>Held-out evaluation</h3>
      {comparable && <DropdownSelect label="Sort evaluation tasks" compact floating topLayer options={sortOptions} value={sort} onChange={setSort} />}
    </div>
    <dl className="result-binding-list results-training-score-overview">
      <dt>Base</dt><dd>{baseScore?.toFixed(3) ?? "—"}</dd>
      <dt>Eval</dt><dd>{evalScore?.toFixed(3) ?? "—"}</dd>
      {scoreDelta !== null && <><dt>Change</dt><dd>{formatScoreChange(scoreDelta)}</dd></>}
      {scored !== undefined && <><dt>Tasks scored</dt><dd>{target ? `${scored}/${target}` : scored}</dd></>}
      {dataset && <><dt>Dataset</dt><dd title={`${dataset.id} (${dataset.contentHash})`}>Revision {dataset.revision} ({dataset.contentHash.slice(0, 8)})</dd></>}
    </dl>
    <ErrorToast error={cases.error} prefix="Evaluation tasks">
      <button type="button" onClick={() => void cases.refetch()}>Retry tasks</button>
    </ErrorToast>
    {cases.isPending && visible && <p role="status">Loading evaluation tasks…</p>}
    {rows.length > 0 && <Inspection title={selected ? taskLabel(selected) : undefined} close={() => setSelection(null)} list={<>
      <div className="training-table-wrap">
        <table className="training-data-table results-training-task-table" aria-label="Evaluation tasks">
          <TechnicalTableHead><tr><th scope="col">Task</th><th scope="col">Base</th><th scope="col">Eval</th>
            {comparable && <th scope="col">Change</th>}</tr></TechnicalTableHead>
          <tbody>{rows.map(pair => {
            const change = delta(pair);
            const open = () => setSelection(pair.key);
            return <tr key={pair.key} tabIndex={0} aria-selected={selection === pair.key} onClick={open}
              onKeyDown={event => inspectKey(event, open, open)}>
              <td title={(pair.baseline ?? pair.candidate)?.taskId}>{taskLabel(pair)}</td>
              <td>{pair.baseline?.score.toFixed(3) ?? "—"}</td><td>{pair.candidate?.score.toFixed(3) ?? "—"}</td>
              {comparable && <td>{change === null ? "—" : formatScoreChange(change)}</td>}
            </tr>;
          })}</tbody>
        </table>
      </div>
      {cases.hasNextPage && <button type="button" className="training-text-button" disabled={cases.isFetchingNextPage}
        onClick={() => void cases.fetchNextPage()}>Load more tasks</button>}
    </>}>
      {selected && <div className="result-task-evidence">
        <details><summary>Input</summary><EvidenceValue value={(selected.baseline ?? selected.candidate)?.input} /></details>
        <TrainingCaseOutputs baseline={selected.baseline?.output} checkpoint={selected.candidate?.output} />
        <TrainingCaseFeedback key={selected.key} run={run} comparable={comparable} baseline={baseline} candidate={candidate}
          baselineTask={selected.baseline} candidateTask={selected.candidate} />
      </div>}
    </Inspection>}
  </section>;
}
