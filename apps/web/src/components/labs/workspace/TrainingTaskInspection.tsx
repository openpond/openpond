import { useState } from "react";
import type { TrainingEvaluationTaskPage, TrainingEvaluationTaskResult } from "openpond-sdk/training";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { Inspection, EvidenceValue, inspectKey } from "./ResultInspection";
import { EvidenceBlock, TaskEvidence } from "./ResultTaskEvidence";
import { useResultsEvidenceFollow } from "./results-evidence-follow";
import { ResultTaskHandoff } from "./ResultTaskHandoff";

export function TrainingTaskInspection({ page, projectId, actions }: {
  page: TrainingEvaluationTaskPage;
  projectId?: string | null;
  actions?: (task: TrainingEvaluationTaskResult) => React.ReactNode;
}) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const task = page.tasks.find(item => item.taskId === taskId);
  useResultsEvidenceFollow({ enabled: Boolean(task && projectId), taskId, dataset: page.taskset, projectId });
  const tasks = page.tasks.filter(item => item.taskId.toLowerCase().includes(search.trim().toLowerCase()));
  return <Inspection title={task?.taskId} close={() => setTaskId(null)} list={<>
    <div className="evaluation-workspace-scope">
      <input type="search" aria-label="Search tasks on this page" placeholder="Search tasks" value={search}
        onChange={event => { setSearch(event.target.value); setTaskId(null); }} />
      <span role="status">{tasks.length} of {page.tasks.length} tasks on this page ({page.total} total)</span>
    </div>
    <div className="training-table-wrap">
      <table className="training-data-table" aria-label="Retained evaluation tasks">
        <TechnicalTableHead><tr><th scope="col">Task</th><th scope="col">Score</th></tr></TechnicalTableHead>
        <tbody>{tasks.map(item => <tr key={item.taskId} tabIndex={0} aria-selected={taskId === item.taskId}
          onClick={() => setTaskId(item.taskId)}
          onKeyDown={event => inspectKey(event, () => setTaskId(item.taskId), () => setTaskId(item.taskId))}>
          <td>{item.taskId}</td><td>{item.score.toFixed(3)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>}>
    {task && <TaskEvidence key={task.taskId} output={task.output}
      input={<EvidenceBlock title="Frozen task input"><EvidenceValue value={task.input} /></EvidenceBlock>}
      feedback={<p>Recorded score {task.score.toFixed(3)}. Individual grader verdicts are unavailable for this evaluation.</p>}
      trace={<EvidenceBlock title="Retained evidence reference">
        <dl className="result-binding-list">
          <dt>Evidence kind</dt><dd>{task.evidence.kind.replaceAll("_", " ")}</dd>
          <dt>Evidence ID</dt><dd><code>{task.evidence.id}</code></dd>
          <dt>Task fingerprint</dt><dd><code>{task.taskSha256}</code></dd>
          <dt>Result fingerprint</dt><dd><code>{task.resultSha256}</code></dd>
          <dt>Output fingerprint</dt><dd><code>{task.outputSha256}</code></dd>
        </dl>
      </EvidenceBlock>}
      actions={<>
        {actions?.(task)}
        <ResultTaskHandoff allowChat={projectId !== undefined} teamId={page.teamId} projectId={projectId ?? null}
          evidence={{ input: task.input, output: task.output }} reference={{
            kind: "retained_evaluation_task",
            jobId: page.jobId, evaluation: page.evaluation, role: page.kind, policyVersion: page.policyVersion,
            dataset: page.taskset, pageHash: page.contentHash, taskId: task.taskId,
            taskHash: task.taskSha256, resultHash: task.resultSha256, outputHash: task.outputSha256,
            evidence: task.evidence,
          }} />
      </>} />}
  </Inspection>;
}
