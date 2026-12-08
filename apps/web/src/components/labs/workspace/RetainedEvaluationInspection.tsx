import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { RetainedProjectEvaluation } from "@openpond/contracts";
import { parseAndVerifyTrainingEvaluationTaskPage } from "openpond-sdk/training";
import { apiFetch } from "../../../api/api-client";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { ErrorToast } from "../../common/ErrorToast";
import { DropdownSelect } from "../../DropdownSelect";
import { useCatalogVisible } from "./catalog-visibility";
import { TrainingTaskInspection } from "./TrainingTaskInspection";
import type { WorkspaceApi } from "./workspace-api";

export function RetainedEvaluationInspection({ run, api, openLogs }: {
  run: RetainedProjectEvaluation;
  api?: WorkspaceApi;
  openLogs?: { teamId: string; open: () => void };
}) {
  const { scope, projectKey, owner } = useProjectMemberships();
  const visible = useCatalogVisible();
  const [pageOffset, setPageOffset] = useState(0);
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
      onChange={value => setPageOffset(Number(value))} options={run.pages.map(item => ({
        value: String(item.offset), label: `Tasks from ${item.offset + 1}`,
      }))} />}
    {evidence.isLoading && <p role="status">Loading retained tasks…</p>}
    {evidence.data && !evidence.error && <TrainingTaskInspection key={page.hash} page={evidence.data}
      projectId={projectKey?.startsWith("training:") && scope?.teamId === evidence.data.teamId ? projectKey.slice(9) : undefined}
      actions={openLogs?.teamId === evidence.data.teamId ? () => <button type="button" onClick={openLogs.open}>Open run logs</button> : undefined} />}
  </>;
}
