import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { RetainedProjectEvaluation } from "@openpond/contracts";
import { parseAndVerifyTrainingEvaluationTaskPage } from "openpond-sdk/training";
import { apiFetch } from "../../../api/api-client";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { ErrorToast } from "../../common/ErrorToast";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { DropdownSelect } from "../../DropdownSelect";
import { WorkspaceTabs } from "../../workspace/ui/WorkspaceTabs";
import { useCatalogVisible } from "./catalog-visibility";
import { EvidenceValue, inspectKey } from "./ResultInspection";
import type { WorkspaceApi } from "./workspace-api";

export function RetainedEvaluationInspection({ run, api }: { run: RetainedProjectEvaluation; api?: WorkspaceApi }) {
  const { scope, projectKey, owner } = useProjectMemberships();
  const visible = useCatalogVisible();
  const idPrefix = useId();
  const [pageOffset, setPageOffset] = useState(0);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [evidenceTab, setEvidenceTab] = useState("output");
  const page = run.pages.find(item => item.offset === pageOffset) ?? run.pages[0]!;
  const evidence = useQuery({
    queryKey: ["project-retained-evaluation", owner, projectKey, run.id, page.hash],
    enabled: visible && Boolean(api && scope && projectKey),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (!api || !scope || !projectKey) throw new Error("Reopen the selected project.");
      const result = await parseAndVerifyTrainingEvaluationTaskPage(await apiFetch(api.connection, "/v1/project-memberships", {
        method: "POST", signal,
        body: JSON.stringify({ action: "retained_evaluation_page", scope, projectKey, runId: run.id, pageHash: page.hash }),
      }), { jobId: run.jobId, evaluation: { id: run.evaluationId, contentHash: run.evaluationHash }, offset: page.offset });
      if (result.contentHash !== page.hash) throw new Error("The retained evaluation changed. Refresh the project.");
      return result;
    },
  });
  const tasks = evidence.error ? [] : evidence.data?.tasks ?? [];
  const selected = tasks.find(task => task.taskId === taskId);
  return <>
    <dl className="result-binding-list">
      <dt>Source</dt><dd>Retained locally, {run.origin}</dd>
      <dt>Evaluation</dt><dd>{run.kind === "candidate" ? "Candidate" : "Baseline"}, policy {run.policyVersion}</dd>
      <dt>Mean score</dt><dd>{run.meanScore.toFixed(3)} across {run.scored}/{run.total} tasks</dd>
      {run.model && <><dt>{run.kind === "baseline" ? "Compared candidate" : "Model configuration"}</dt><dd>{run.model.name}</dd></>}
    </dl>
    <details className="results-provenance">
      <summary>Provenance</summary>
      <dl className="result-binding-list">
        <dt>Job</dt><dd><code>{run.jobId}</code></dd>
        <dt>Test set</dt><dd>{run.tasksetId}, revision {run.tasksetRevision}</dd>
        <dt>Evaluation fingerprint</dt><dd><code>{run.evaluationHash}</code></dd>
        <dt>Test set fingerprint</dt><dd><code>{run.tasksetHash}</code></dd>
        {run.model?.versionHash && <><dt>Saved version fingerprint</dt><dd><code>{run.model.versionHash}</code></dd></>}
      </dl>
    </details>
    <ErrorToast error={evidence.error} prefix="Retained evaluation">
      <button type="button" className="training-text-button" onClick={() => void evidence.refetch()}>Retry loading tasks</button>
    </ErrorToast>
    {run.pages.length > 1 && <DropdownSelect compact floating label="Task page" value={String(page.offset)}
      onChange={value => { setTaskId(null); setPageOffset(Number(value)); }} options={run.pages.map(item => ({
        value: String(item.offset), label: `Tasks from ${item.offset + 1}`,
      }))} />}
    {evidence.isLoading && <p role="status">Loading retained tasks…</p>}
    {tasks.length > 0 && <div className="training-table-wrap">
      <table className="training-data-table" aria-label="Retained evaluation tasks">
        <TechnicalTableHead><tr><th>Task</th><th>Score</th></tr></TechnicalTableHead>
        <tbody>{tasks.map(task => <tr key={task.taskId} tabIndex={0} aria-selected={selected === task}
          onClick={() => setTaskId(task.taskId)} onKeyDown={event =>
            inspectKey(event, () => setTaskId(task.taskId), () => setTaskId(task.taskId))}>
          <td>{task.taskId}</td><td>{task.score.toFixed(3)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {selected && <section className="retained-task-evidence" aria-label={`Evidence for ${selected.taskId}`}>
      <WorkspaceTabs className="research-detail-tabs" label="Task evidence" value={evidenceTab} onSelect={setEvidenceTab} idPrefix={idPrefix}
        tabs={[{ value: "output", label: "Output" }, { value: "input", label: "Input" }, { value: "trace", label: "Trace" }]} />
      <div className="retained-task-value" role="tabpanel" id={`${idPrefix}-${evidenceTab}-panel`} aria-labelledby={`${idPrefix}-${evidenceTab}`}>
        {evidenceTab === "output" ? <EvidenceValue value={selected.output} /> : evidenceTab === "input" ?
          <EvidenceValue value={selected.input} /> : <dl className="result-binding-list">
            <dt>Evidence kind</dt><dd>{selected.evidence.kind.replaceAll("_", " ")}</dd>
            <dt>Evidence ID</dt><dd><code>{selected.evidence.id}</code></dd>
            <dt>Task fingerprint</dt><dd><code>{selected.taskSha256}</code></dd>
            <dt>Result fingerprint</dt><dd><code>{selected.resultSha256}</code></dd>
            <dt>Output fingerprint</dt><dd><code>{selected.outputSha256}</code></dd>
          </dl>}
      </div>
    </section>}
  </>;
}
