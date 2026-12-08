import { useRunLogs } from "./logs/WorkspaceLogs";
import { useResultsEvidenceFollow } from "./results-evidence-follow";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import type { ModelsRoute } from "../models-route";
import { EvidenceValue, Inspection, inspectKey } from "./ResultInspection";
import { EvidenceBlock, TaskEvidence, TaskVerdicts, TracePages } from "./ResultTaskEvidence";
import { ResultTaskHandoff } from "./ResultTaskHandoff";
import { DropdownSelect } from "../../DropdownSelect";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { BenchmarkHarnessVersion } from "./BenchmarkHarnessVersion";
import { ErrorToast } from "../../common/ErrorToast";
import { BenchmarkCaseConversation } from "./BenchmarkCaseConversation";
import {LocalPublishedHumanResults} from "../../human-review/LocalPublishedHumanResults";
import {z} from "zod";
import {ClaudeProcessControls} from "../../human-review/ClaudeProcessControls";
import {useHumanGraderChoices} from "../../human-review/useHumanGraderChoices";
import {HumanReviewLaunch} from "../../human-review/HumanReviewLaunch";
import {HumanResultControls} from "../../human-review/HumanResultControls";
import {HumanReviewInspector} from "../../human-review/HumanReviewInspector";
import {humanApi,type HumanInboxContext} from "../../human-review/api";
import type {HumanReviewView} from "@openpond/evals/human-review";
import { ExperimentGraderLabel } from "./ExperimentGraderLabel";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { experimentElapsed } from "./ExperimentIdentity";
import { EvaluationTableState } from "./EvaluationTableState";
import { useEffect,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  LocalExperimentCaseInspectionSchema,
  type LocalExperimentRecord,
  type LocalExperimentResult,
} from "@openpond/contracts";
import { localRequest } from "./local-workspace-api";
import { WorkspacePanel, useWorkspaceActions, useWorkspacePanelControls } from "./WorkspacePanel";
import { EvaluationCard, EvaluationStatus } from "./EvaluationPresentation";
import type { WorkspaceApi } from "./workspace-api";

export function LocalExperimentCases({
  api,
  result,
  model,
  installationRead = false,
  selectedCaseKey,
  onSelectCase,
  graders = [],
  onOpenGrader, humanContext:contextInput, projectId:projectInput, humanDataset, previewOnly = false, onReviewRerun, followedModel,
}: {
  humanContext?:HumanInboxContext; projectId?:string; humanGraders?:{id:string;name:string}[]; humanDataset?:{id:string;revision:number;contentHash:string};
  api: WorkspaceApi;
  installationRead?: boolean;
  previewOnly?: boolean;
  followedModel?: ModelsRoute;
  result: LocalExperimentResult;
  model: LocalExperimentRecord["model"];
  selectedCaseKey?: string | null;
  onSelectCase: (caseKey: string | null) => void;
  graders?: ExperimentGraderPin[];
  onOpenGrader?: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
  onReviewRerun?: (receiptId: string) => void;
}) {
  const humanContext=previewOnly?undefined:contextInput??api.humanContext??undefined,projectId=projectInput??api.projectId??undefined;
  const humanChoices=useHumanGraderChoices(humanContext,projectId,humanDataset),humanGraders=humanChoices.choices;
  const [humanReview,setHumanReview]=useState<HumanReviewView|null>(null),[humanError,setHumanError]=useState<string|null>(null);
  async function openHuman(id:string){if(!humanContext)return;try{setHumanReview(await humanApi.get(humanContext,id));}catch(e){setHumanError(e instanceof Error?e.message:"Review unavailable.");}}
  const [tracePage, setTracePage] = useState<{ caseKey: string; cursor: number }>();
  const logs = useRunLogs();
  const [preview, setPreview] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [graderFilter, setGraderFilter] = useState("");
  const [descending, setDescending] = useState(false);
  const controls = useWorkspacePanelControls();
  const member = result.cases.find(row => row.receiptId === (selectedCaseKey ?? preview));
  const inlineCase = previewOnly ? selectedCaseKey ?? preview : selectedCaseKey ? null : preview;
  const selectPreview = (value: string | null) => {
    if (previewOnly && selectedCaseKey) onSelectCase(value);
    setPreview(value);
  };
  const after = tracePage?.caseKey === member?.receiptId ? tracePage?.cursor : undefined;
  const components = (row: LocalExperimentResult["cases"][number]) => row.grade?.grades.flatMap(grade => grade.components) ?? [];
  const visible = result.cases.filter(row => {
    if (!row.taskId.toLowerCase().includes(search.trim().toLowerCase())) return false;
    const checks = components(row).filter(check => !graderFilter || check.graderId === graderFilter);
    if (filter === "failed") return row.status === "failed" || checks.some(check => check.score !== null && !check.passed);
    if (filter === "unscored") return graderFilter ? !checks.some(check => check.score !== null) : row.grade?.score == null;
    if (filter === "cancelled") return row.status === "cancelled";
    return true;
  }).sort((a, b) => (descending ? -1 : 1) * a.taskId.localeCompare(b.taskId));
  const feedback = member ? components(member).map((check, index) => {
    const pin = graders.find(grader => grader.id === check.graderId && grader.version === check.graderVersion);
    const release = pin?.release;
    return {
      key: `${check.graderId}:${index}`, label: pin?.name ?? check.graderId,
      status: check.status ?? (check.score == null ? "unavailable" : "scored"),
      value: check.score, passed: check.passed, notes: check.feedback,
      revision: check.graderVersion, fingerprint: pin?.contentHash ?? check.contentHash,
      open: release && onOpenGrader ? () => onOpenGrader(release) : undefined,
    };
  }) : [];
  const project = useProjectLearningScope();
  const hostedDataset = humanDataset && project.hostedDatasets.some(({ release }) => release.id === humanDataset.id &&
    release.revision === humanDataset.revision && release.contentHash === humanDataset.contentHash) ? humanDataset : undefined;
  const recordedGrades = member ? components(member) : [];
  const selectedGrader = graderFilter ? recordedGrades.find(check => check.graderId === graderFilter)
    : recordedGrades.length === 1 ? recordedGrades[0] : undefined;
  const graderRelease = selectedGrader && graders.find(pin =>
    pin.id === selectedGrader.graderId && pin.version === selectedGrader.graderVersion)?.release;
  useResultsEvidenceFollow({ enabled: previewOnly && Boolean(member), taskId: member?.taskId, dataset: hostedDataset,
    grader: graderRelease ?? undefined, projectId, model: followedModel });
  const logOrigin = result.execution.sourceExecution ?? { id: result.execution.id, executionHash: result.execution.executionHash };
  useWorkspaceActions(!previewOnly && selectedCaseKey && member ? [{ id: "case", label: "Case", onSelect: () => {} }] : []);
  const inspection = useQuery({
    queryKey: ["local-experiments", api.key, "case", result.execution.id, result.execution.executionHash, member?.receiptId, after],
    enabled: Boolean(member),
    refetchInterval:member?.status==="running"?2000:false,
    queryFn: async ({ signal }) => {
      const value = await localRequest(api, LocalExperimentCaseInspectionSchema, "case", {
        id: result.execution.id, receiptId: member!.receiptId, ...(after ? { afterSequence: after } : {}),
      }, signal);
      if (value.execution.id !== result.execution.id || value.execution.executionHash !== result.execution.executionHash ||
        value.case.receiptId !== member!.receiptId || value.case.taskId !== member!.taskId || value.case.seed !== member!.seed) {
        throw new Error("Could not verify the retained local Benchmark task.");
      }
      return value;
    },
  });
  const nextSequence = inspection.data?.trace.nextCursor;
  const initialTrace=useQuery({queryKey:["local-experiments",api.key,"process-session",result.execution.id,member?.receiptId],enabled:member?.status==="running",refetchInterval:member?.status==="running"?2000:false,queryFn:({signal})=>localRequest(api,LocalExperimentCaseInspectionSchema,"case",{id:result.execution.id,receiptId:member!.receiptId,limit:100},signal)});
  const started=initialTrace.data?.trace.items.find(event=>event.type==="external.start"),session=started?z.object({provider:z.literal("claude-code"),sessionId:z.uuid(),holdOpen:z.boolean()}).safeParse(started.payload):null;
  const processSession=member?.externalProcess?.sessionId??(session?.success?session.data.sessionId:undefined);
  useEffect(()=>{setTracePage(undefined);setHumanReview(null);setHumanError(null);},[api.key,result.execution.id]);
  function inspect(id: string) {
    setPreview(id);
    if (id !== selectedCaseKey) onSelectCase(id);
    else if (!previewOnly) controls?.select({ id: "case", label: "Case", onSelect: () => {} });
  }
  const openTaskLogs = logs && member && <button type="button" onClick={() => logs.open({
    api, id: logOrigin.id, manifestHash: logOrigin.executionHash, taskId: member.taskId, receiptId: member.receiptId,
    passId: result.execution.kind === "scoring" ? result.execution.id : undefined,
    executionProjectId: projectInput, deviceLocal: installationRead,
  })}>Open task logs</button>;
  return (
    <>
      <p>{result.cases.length} retained local cases</p>
      {previewOnly && selectedCaseKey && !member && <p role="status">This case is unavailable for the selected execution and scoring pass.</p>}
      <Inspection title={inlineCase ? member?.taskId : undefined}
        close={() => selectPreview(null)} open={previewOnly && selectedCaseKey ? undefined : () => preview && inspect(preview)}
        list={<>
        <div className="evaluation-workspace-scope">
          <input type="search" aria-label="Search tasks" placeholder="Search tasks" value={search}
            onChange={event => { setSearch(event.target.value); setPreview(null); }} />
          <DropdownSelect label="Filter tasks" compact floating value={filter} onChange={value => { setFilter(value); setPreview(null); }} options={[
            { value: "all", label: "All tasks" }, { value: "failed", label: "Failures" },
            { value: "unscored", label: "Unscored" }, { value: "cancelled", label: "Cancelled" },
          ]} />
          {graders.length > 1 && <DropdownSelect label="Grader" compact floating value={graderFilter} onChange={setGraderFilter} options={[
            { value: "", label: "All graders" }, ...graders.map(grader => ({ value: grader.id, label: grader.name ?? grader.feedbackKey })),
          ]} />}
          <span role="status">{visible.length} of {result.cases.length} retained cases</span>
        </div>
        <div className="training-table-wrap" role="region" aria-label="Local Benchmark results" tabIndex={0}>
        <table className="training-data-table evaluation-workspace-table benchmark-task-table">
          <colgroup>
            <col className="benchmark-task-column" />
            <col className="benchmark-count-column" />
            <col className="benchmark-status-column" />
            <col className="benchmark-grader-column" />
            <col className="benchmark-count-column" />
          </colgroup>
          <TechnicalTableHead>
            <tr>
              <th scope="col" aria-sort={descending ? "descending" : "ascending"}>
                <button type="button" onClick={() => setDescending(value => !value)}>Task {descending ? "↓" : "↑"}</button>
              </th>
              <th>Seed</th>
              <th>Status</th>
              <th>{graderFilter ? "Grader score" : "Overall score"}</th>
              <th scope="col" className="evaluation-numeric">Duration</th>
            </tr>
          </TechnicalTableHead>
          <tbody>
            {visible.map((row) => (
              <tr
                key={row.receiptId}
                tabIndex={0}
                aria-selected={inlineCase === row.receiptId}
                onClick={() => selectPreview(row.receiptId)}
                onDoubleClick={() => inspect(row.receiptId)}
                onKeyDown={event => inspectKey(event, () => selectPreview(row.receiptId), () => inspect(row.receiptId))}
              >
                <td><span className="evaluation-task-name" title={row.taskId}>{row.taskId}</span></td>
                <td>{row.seed}</td>
                <td>
                  <EvaluationStatus status={row.status} />
                </td>
                <td>{graderFilter
                  ? components(row).filter(check => check.graderId === graderFilter && check.score !== null)
                    .map(check => check.score).join(", ") || "Unscored"
                  : row.grade?.score ?? "Unscored"}</td>
                <td className="evaluation-numeric">{row.profileNative
                  ? experimentElapsed(row.profileNative.startedAt, row.profileNative.completedAt, 0)
                  : "—"}</td>
              </tr>
            ))}
            <EvaluationTableState columns={5} empty={!visible.length}>
              {result.cases.length ? "No tasks match the current filters." : "No local cases retained."}
            </EvaluationTableState>
          </tbody>
        </table>
      </div></>}>
        {member && <TaskEvidence key={member.receiptId} output={member.output}
          input={<EvidenceBlock title="Frozen policy input"><EvidenceValue value={{ input: member.input, context: member.policyVisibleContext }} /></EvidenceBlock>}
          feedback={<TaskVerdicts verdicts={feedback} />}
          trace={<>
            <BenchmarkCaseConversation messages={member.messages} />
            <EvidenceBlock title="Retained events">
              {inspection.data?.trace.items.length ? <EvidenceValue value={inspection.data.trace.items} />
                : <p>{inspection.isFetching ? "Loading retained trace…" : "No events retained on this page."}</p>}
              <TracePages initial={after ? () => setTracePage(undefined) : undefined}
                next={nextSequence ? () => setTracePage({ caseKey: member.receiptId, cursor: nextSequence }) : undefined} />
              {inspection.error && <button type="button" className="training-text-button" onClick={() => void inspection.refetch()}>Retry trace</button>}
            </EvidenceBlock>
          </>}
          failure={member.error} error={inspection.error}
          actions={<>
            {onReviewRerun && <button type="button" onClick={() => onReviewRerun(member.receiptId)}>Rerun selected</button>}
            {openTaskLogs}
            <ResultTaskHandoff teamId={api.teamId} projectId={projectInput ?? null}
              evidence={{
                input: { input: member.input, context: member.policyVisibleContext }, output: member.output,
                verdicts: feedback.map(({ key, label, status, value, passed, revision, fingerprint }) =>
                  ({ key, label, status, value, passed, revision, fingerprint })),
              }}
              reference={{
                kind: "local_benchmark_task", execution: logOrigin, scoringPass: result.execution.kind === "scoring"
                  ? { id: result.execution.id, executionHash: result.execution.executionHash } : null,
                taskId: member.taskId, receiptId: member.receiptId, seed: member.seed, resultHash: result.contentHash,
                dataset: humanDataset, model: { providerId: model.providerId, modelId: model.modelId, configurationHash: model.configurationHash },
                graders: graders.map(({ id, version, contentHash, release }) => ({ id, version, contentHash, release })),
              }} />
          </>} />}
      </Inspection>
      {!previewOnly && selectedCaseKey && member ? (
        <WorkspacePanel
          action="case"
          label="Local case inspector"
          onRequestClose={() => onSelectCase(null)}
        >
          <header>
            <h2>{member.taskId}</h2>
            <small>Harness <BenchmarkHarnessVersion
              source={member.profileNative?.source ?? member.native?.source}
              policy={"configuration" in result.execution ? result.execution.configuration.request.policy : undefined}
            /></small>
            {openTaskLogs}
            {humanContext && projectId?<HumanReviewLaunch context={humanContext} projectId={projectId} selections={[{executionId:result.execution.id,receiptId:member.receiptId}]} graders={humanGraders} onOpenReview={setHumanReview}/>:null}
          </header>
          <BenchmarkCaseConversation messages={member.messages} />
          {processSession?<ClaudeProcessControls key={`${api.key}:${result.execution.id}:${member.receiptId}:${processSession}`} api={api} executionId={result.execution.id} receiptId={member.receiptId} sessionId={processSession} active={member.status==="running"&&Boolean(session?.success&&session.data.holdOpen)} onChanged={()=>{void inspection.refetch();void initialTrace.refetch();}}/>:null}
          {member.externalProcess?<EvaluationCard title="Sealed process receipt"><dl><dt>Session</dt><dd>{member.externalProcess.sessionId}</dd><dt>Interface</dt><dd>{member.externalProcess.runtime.version}</dd><dt>Retained events</dt><dd>{member.externalProcess.eventCount}</dd><dt>Trace hash</dt><dd>{member.externalProcess.traceHash}</dd><dt>Cleanup</dt><dd>Confirmed by the process owner</dd></dl></EvaluationCard>:null}
          <EvaluationCard title="Retained input">
            <pre>
              {JSON.stringify(
                { input: member.input, context: member.policyVisibleContext },
                null,
                2,
              )}
            </pre>
          </EvaluationCard>
          <EvaluationCard title="Output">
            <pre>{member.output ?? "No completed output retained."}</pre>
            {member.error ? <p>{member.error}</p> : null}
          </EvaluationCard>
          <EvaluationCard title="Grading">
            {graders.map((grader) => (
              <ExperimentGraderLabel key={grader.id} grader={grader} onOpen={onOpenGrader} />
            ))}
            <pre>{JSON.stringify(member.grade, null, 2)}</pre>
          </EvaluationCard>
          <EvaluationCard title="Available trace">
            {inspection.error ? <ErrorToast error={inspection.error} /> : null}
            {inspection.isPending ? (
              <p>Loading retained trace…</p>
            ) : inspection.data?.trace.items.length ? (
              <ol>
                {inspection.data.trace.items.map((event) => (
                  <li key={event.sequence}>
                    <strong>
                      {event.sequence}, {event.type}
                    </strong>
                    <pre>{JSON.stringify(event.payload, null, 2)}</pre>
                  </li>
                ))}
              </ol>
            ) : (
              <p>No model trace events retained.</p>
            )}
            {after ? (
              <button type="button" onClick={() => setTracePage(undefined)}>
                First trace page
              </button>
            ) : null}
            {nextSequence ? (
              <button type="button" onClick={() => setTracePage({
                caseKey: member.receiptId,
                cursor: nextSequence,
              })}>
                Next trace page
              </button>
            ) : null}
            {member.profileNative ? (
              <EvaluationCard title="Profile execution evidence">
                <pre>{JSON.stringify(member.profileNative, null, 2)}</pre>
              </EvaluationCard>
            ) : null}
            {member.native ? (
              <details>
                <summary>Native turn evidence</summary>
                <pre>{JSON.stringify(member.native, null, 2)}</pre>
              </details>
            ) : null}
          </EvaluationCard>
        </WorkspacePanel>
      ) : null}
      {humanError?<ErrorToast error={humanError} />:null}
      {humanContext?<LocalPublishedHumanResults context={humanContext} executionId={result.execution.id} onOpenReview={setHumanReview}/>:null}
      {humanContext ? <HumanResultControls context={humanContext} executionId={result.execution.id} onOpenReview={id=>void openHuman(id)}/>:null}
      {humanContext&&humanReview?<WorkspacePanel action="human-review" label={humanReview.title} onRequestClose={()=>setHumanReview(null)}><HumanReviewInspector context={humanReview.evidence?.publication&&humanReview.evidence.attempts.some(attempt=>attempt.localSource)?{...humanContext,location:"hosted"}:humanContext} record={humanReview} onChanged={setHumanReview} onClose={()=>setHumanReview(null)}/></WorkspacePanel>:null}
    </>
  );
}
