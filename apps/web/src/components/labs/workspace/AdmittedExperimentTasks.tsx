import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { experimentCaseKey } from "@openpond/evals/experiments";
import type { ExperimentRunDetails, ExperimentCaseInspection } from "openpond-sdk/experiments";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { ErrorToast } from "../../common/ErrorToast";
import { ExperimentGraderLabel } from "./ExperimentGraderLabel";
import { EvidenceValue, inspectKey, Inspection } from "./ResultInspection";
import { BenchmarkCaseConversation } from "./BenchmarkCaseConversation";
import { EvidenceBlock, TaskEvidence, TracePages } from "./ResultTaskEvidence";
import { ResultTaskHandoff } from "./ResultTaskHandoff";
import { useRunLogs } from "./logs/WorkspaceLogs";
import { useResultsEvidenceFollow } from "./results-evidence-follow";
import type { ModelsRoute } from "../models-route";
import type { WorkspaceApi } from "./workspace-api";

/** The admitted population survives a missing or incomplete result. */
export function AdmittedExperimentTasks({ api, run, loadingResults, retryResults, selectedCaseKey, onSelectCase, onReviewRerun,
  followEvidence = false, followedModel }: {
  api: WorkspaceApi;
  run: ExperimentRunDetails;
  loadingResults: boolean;
  retryResults?: () => void;
  selectedCaseKey?: string | null;
  onSelectCase?: (caseKey: string | null) => void;
  onReviewRerun?: (receiptId: string) => void;
  followEvidence?: boolean;
  followedModel?: ModelsRoute;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [pageIndex, setPage] = useState(0);
  const [tracePage, setTracePage] = useState<{ receiptId: string; afterId: string }>();
  const logs = useRunLogs();
  const { id, manifestHash } = run.summary;
  const projectId = run.request.project?.id ?? null;
  const matching = run.request.population.filter(item => selectedCaseKey
    ? experimentCaseKey({ caseId: item.taskId, seed: item.seed, fixtureId: item.fixtureId }) === selectedCaseKey
    : !onSelectCase && item.receiptId === selected);
  const member = matching.length === 1 ? matching[0] : undefined;
  useResultsEvidenceFollow({ enabled: followEvidence && Boolean(member), taskId: member?.taskId,
    dataset: run.request.taskset, projectId, model: followedModel });
  const cursor = tracePage?.receiptId === member?.receiptId ? tracePage?.afterId : undefined;
  const page = selectedCaseKey && member ? Math.floor(run.request.population.indexOf(member) / 25) : pageIndex;
  const inspection = useQuery({
    queryKey: ["admitted-task", api.key, id, manifestHash, member?.receiptId, cursor],
    enabled: Boolean(member),
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await api.request<ExperimentCaseInspection>("case",
        { id, receiptId: member!.receiptId, ...(cursor ? { afterId: cursor } : {}) }, signal);
      if (result.teamId !== api.teamId || result.executionId !== id || result.manifestHash !== manifestHash ||
          result.receiptId !== member!.receiptId || result.taskId !== member!.taskId || result.seed !== member!.seed) {
        throw new Error("Could not verify this admitted Benchmark task.");
      }
      return result;
    },
  });
  const result = inspection.error ? undefined : inspection.data;
  const rows = run.request.population.slice(page * 25, (page + 1) * 25);
  function select(receiptId: string | null) {
    if (onSelectCase) {
      const next = receiptId ? run.request.population.find(item => item.receiptId === receiptId) : undefined;
      onSelectCase(next ? experimentCaseKey({ caseId: next.taskId, seed: next.seed, fixtureId: next.fixtureId }) : null);
    } else setSelected(receiptId);
    setTracePage(undefined);
  }

  return <Inspection title={member?.taskId} close={() => select(null)} list={<>
    {selectedCaseKey && !member && <p role="status">This case is unavailable for the selected execution.</p>}
    <div className="training-table-wrap">
      <table className="training-data-table evaluation-workspace-table" aria-label="Admitted Benchmark tasks">
        <TechnicalTableHead><tr>
          <th>Task</th><th>Seed</th>
          {run.configuration.graders.map(pin => <th key={pin.feedbackKey}><ExperimentGraderLabel grader={pin} /></th>)}
        </tr></TechnicalTableHead>
        <tbody>{rows.map(item => <tr key={item.receiptId} tabIndex={0} aria-selected={member?.receiptId === item.receiptId}
          onClick={() => select(item.receiptId)}
          onKeyDown={event => inspectKey(event, () => select(item.receiptId), () => select(item.receiptId))}>
          <td>{item.taskId}</td><td>{item.seed}</td>
          {run.configuration.graders.map(pin => <td key={pin.feedbackKey}>—</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p role="status">{loadingResults ? "Loading retained results…" : `${run.request.population.length} admitted tasks`}</p>
    <div className="inspection-actions">
      {retryResults && <button type="button" onClick={retryResults}>Retry results</button>}
      <button type="button" disabled={page === 0} onClick={() => { select(null); setPage(page - 1); }}>Previous tasks</button>
      <button type="button" disabled={(page + 1) * 25 >= run.request.population.length}
        onClick={() => { select(null); setPage(page + 1); }}>More tasks</button>
    </div>
  </>}>
    {member && <>
      <ErrorToast error={inspection.error} prefix="Task evidence">
        <button type="button" onClick={() => void inspection.refetch()}>Retry task</button>
      </ErrorToast>
      {inspection.isPending && <p role="status">Loading retained evidence…</p>}
      <TaskEvidence key={member.receiptId} output={result?.output} failure={result?.error}
        input={<EvidenceBlock title="Frozen policy input"><EvidenceValue value={result?.input} /></EvidenceBlock>}
        feedback={<p>No grader verdicts are retained for this attempt.</p>}
        trace={<EvidenceBlock title="Retained events">
          <p>Case receipt <code>{member.receiptId}</code></p>
          <BenchmarkCaseConversation messages={result?.events.filter(event => event.kind === "model_message") ?? []} />
          <EvidenceValue value={result?.events.length ? result.events : null} empty="No trace events retained on this page." />
          <TracePages initial={cursor ? () => setTracePage(undefined) : undefined}
            next={result?.nextEventCursor ? () => setTracePage({ receiptId: member.receiptId, afterId: result.nextEventCursor! }) : undefined} />
        </EvidenceBlock>}
        actions={<>
          {onReviewRerun && <button type="button" onClick={() => onReviewRerun(member.receiptId)}>Rerun selected</button>}
          {logs && <button type="button" onClick={() => logs.open({
            api, id, manifestHash, taskId: member.taskId, executionProjectId: projectId,
            receiptId: member.receiptId,
            taskIdIsUnique: run.request.population.filter(item => item.taskId === member.taskId).length === 1,
            modelProjectId: run.summary.modelProjectId, sourceBenchmarkId: run.configuration.sourceExperimentId,
          })}>Open task logs</button>}
          {result && <ResultTaskHandoff teamId={api.teamId} projectId={projectId}
            evidence={{ input: result.input, output: result.output }}
            reference={{ kind: "admitted_benchmark_task", execution: { id, manifestHash }, dataset: run.request.taskset,
              task: { caseId: member.taskId, seed: member.seed, fixtureId: member.fixtureId },
              receiptId: member.receiptId, evidenceHash: result.contentHash }} />}
        </>} />
    </>}
  </Inspection>;
}
