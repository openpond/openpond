import { useResultsEvidenceFollow } from "./results-evidence-follow";
import { useRunLogs } from "./logs/WorkspaceLogs";
import { EvidenceValue, Inspection } from "./ResultInspection";
import { EvidenceBlock, TaskEvidence, TaskVerdicts, TracePages } from "./ResultTaskEvidence";
import { ResultTaskHandoff } from "./ResultTaskHandoff";
import { BenchmarkHarnessVersion } from "./BenchmarkHarnessVersion";
import { ErrorToast } from "../../common/ErrorToast";
import {useHumanGraderChoices} from "../../human-review/useHumanGraderChoices";
import {HumanReviewLaunch} from "../../human-review/HumanReviewLaunch";
import {HumanResultControls} from "../../human-review/HumanResultControls";
import {HumanReviewInspector} from "../../human-review/HumanReviewInspector";
import {humanApi,type HumanInboxContext} from "../../human-review/api";
import type {HumanReviewView} from "@openpond/evals/human-review";
import { experimentCaseKey } from "@openpond/evals/experiments";
import { BenchmarkCaseConversation } from "./BenchmarkCaseConversation";
import { BenchmarkTaskTable } from "./BenchmarkTaskTable";
import { experimentGraderName } from "./ExperimentGraderLabel";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { useDraftNavigation } from "../useDraftNavigation";
import { CaseUsage } from "./CaseUsage";
import { EvaluationCard, EvaluationStatus } from "./EvaluationPresentation";
import { GraderReleasePicker } from "./GraderReleasePicker";
import { GraderFieldMappings } from "./GraderFieldMappings";
import { learningRef, type RewardRelease } from "openpond-sdk/learning";
import {
  ExperimentFieldMappingsSchema,
  type ExperimentFieldMapping,
} from "openpond-sdk/experiments";
import { useQuery } from "@tanstack/react-query";
import type { ExperimentCaseInspection } from "openpond-sdk/experiments";
import { WorkspacePanel, useWorkspaceActions, useWorkspacePanelControls } from "./WorkspacePanel";
import { useState } from "react";
import { type ExperimentRunDetails, type ExperimentScoringPass } from "openpond-sdk/experiments";
import type { ModelsRoute } from "../models-route";
import type { ExperimentEvidence, WorkspaceApi } from "./workspace-api";
export function ExperimentCases({
  evidence,
  api,
  execution,
  saved,
  busy,
  onScore,
  onSelectPass,
  selectedCaseKey,
  onSelectCase,
  graders = saved.graders,
  onOpenGrader, humanContext:contextInput, projectId:projectInput, previewOnly = false, followedModel, onReviewRerun,
}: {
  evidence: ExperimentEvidence;
  humanContext?:HumanInboxContext; projectId?:string; humanGraders?:{id:string;name:string}[]; humanDataset?:{id:string;revision:number;contentHash:string};
  api: WorkspaceApi;
  execution: ExperimentRunDetails | null;
  saved: {
    request: ExperimentRunDetails["request"];
    graders: ExperimentRunDetails["configuration"]["graders"];
    maximumCostUsd: number;
  };
  graders?: ExperimentGraderPin[];
  onOpenGrader?: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
  busy: boolean;
  onScore?: (action: () => Promise<void>) => void;
  previewOnly?: boolean;
  followedModel?: ModelsRoute;
  onSelectPass?: (id: string) => void;
  selectedCaseKey?: string | null;
  onSelectCase: (caseKey: string | null) => void;
  onReviewRerun?: (receiptId: string) => void;
}) {
  const humanContext=previewOnly?undefined:contextInput??api.humanContext??undefined,projectId=projectInput??api.projectId??undefined;
  const humanChoices=useHumanGraderChoices(humanContext,projectId,saved.request.taskset),humanGraders=humanChoices.choices;
  const [humanReview,setHumanReview]=useState<HumanReviewView|null>(null),[humanError,setHumanError]=useState<string|null>(null);
  async function openHuman(id:string){if(!humanContext)return;try{setHumanReview(await humanApi.get(humanContext,id));}catch(e){setHumanError(e instanceof Error?e.message:"Review unavailable.");}}
  const logs = useRunLogs();
  const controls = useWorkspacePanelControls();
  const [selectingGrader, setSelectingGrader] = useState(false);
  const [newGrader, setNewGrader] = useState<RewardRelease | null>(null);
  const [newMappings, setNewMappings] = useState<ExperimentFieldMapping[]>([]);
  const [scoreBudget, setScoreBudget] = useState(saved.maximumCostUsd);
  const gradingState = JSON.stringify({
    grader: newGrader ? learningRef(newGrader) : null,
    mappings: newMappings,
    budget: scoreBudget,
  });
  const [gradingBaseline, setGradingBaseline] = useState(gradingState);
  const gradingGuard = useDraftNavigation({
    name: "Retained output grading",
    dirty: selectingGrader && gradingState !== gradingBaseline,
    busy: selectingGrader && busy,
    onLeave: () => setSelectingGrader(false),
  });
  function openGrading() {
    if (!selectingGrader) setGradingBaseline(gradingState);
    setSelectingGrader(true);
  }
  const cases = evidence.result.cases;
  const [tracePage, setTracePage] = useState<{ caseKey: string; cursor: string }>();
  const [preview, setPreview] = useState<string | null>(null);
  const [graderFocus, setGraderFocus] = useState("");
  const key = previewOnly ? selectedCaseKey ?? null : selectedCaseKey ?? preview;
  const inlineCase = previewOnly ? key : selectedCaseKey ? null : preview;
  const selectPreview = (next: string | null) => {
    if (previewOnly) onSelectCase(next);
    else setPreview(next);
  };
  const eventCursor = tracePage?.caseKey === key ? tracePage?.cursor : undefined;
  const item = key ? cases.find(row => experimentCaseKey(row.identity) === key) : undefined;
  const matchingMembers = execution?.request.population.filter(
    (member) =>
      member.taskId === item?.identity.caseId &&
      member.seed === item.identity.seed &&
      member.fixtureId === item.identity.fixtureId,
  );
  const population = matchingMembers?.length === 1 ? matchingMembers[0] : undefined;
  const selectedGrader = graderFocus || (item?.feedback.length === 1 ? item.feedback[0]?.feedbackKey : undefined);
  const graderPin = graders.find(grader => grader.feedbackKey === selectedGrader)?.release;
  const evaluator = item?.feedback.find(value => value.feedbackKey === selectedGrader)?.evaluator;
  const verifiedGrader = graderPin && evaluator && graderPin.id === evaluator.id &&
    graderPin.revision === evaluator.revision && graderPin.contentHash === evaluator.contentHash ? graderPin : undefined;
  useResultsEvidenceFollow({ enabled: previewOnly && Boolean(item), taskId: item?.identity.caseId,
    dataset: evidence.manifest.dataset, grader: verifiedGrader, projectId, model: followedModel });
  const inspection = useQuery({
    queryKey: [
      "evaluation-workspace",
      api.key,
      "case",
      execution?.summary.id,
      execution?.summary.manifestHash,
      population?.receiptId,
      eventCursor,
    ],
    enabled: Boolean(execution && population),
    queryFn: async ({ signal }) => {
      const data = await api.request<ExperimentCaseInspection>(
        "case",
        {
          id: execution!.summary.id,
          receiptId: population!.receiptId,
          ...(eventCursor ? { afterId: eventCursor } : {}),
        },
        signal,
      );
      if (data.teamId !== api.teamId || data.executionId !== execution!.summary.id ||
          data.receiptId !== population!.receiptId || data.manifestHash !== execution!.summary.manifestHash ||
          data.taskId !== population!.taskId || data.seed !== population!.seed)
        throw new Error("Could not verify the retained Benchmark task.");
      return data;
    },
  });
  const retainedCase = inspection.error ? undefined : inspection.data;
  const nextEventCursor = retainedCase?.nextEventCursor;
  const totalTokens = cases.every((row) => row.usage.totalTokens !== null)
    ? cases.reduce((total, row) => total + row.usage.totalTokens!, 0)
    : null;
  const cost = cases.every((row) => row.usage.costUsd !== null)
    ? cases.reduce((total, row) => total + Number(row.usage.costUsd), 0)
    : null;
  function score(useNewGrader = selectingGrader) {
    if (!execution || !onScore) return;
    onScore(async () => {
      const graders = useNewGrader
        ? newGrader
          ? [learningRef(newGrader)]
          : []
        : saved.graders.flatMap((grader) => (grader.release ? [grader.release] : []));
      if (!graders.length)
        throw new Error("Select a published reusable grader for a retained-output scoring pass.");
      const fields =
        useNewGrader && newGrader
          ? [{ graderId: newGrader.id, fields: ExperimentFieldMappingsSchema.parse(newMappings) }]
          : saved.graders.flatMap((grader) =>
              grader.release
                ? [{ graderId: grader.release.id, fields: grader.mappings ?? [] }]
                : [],
            );
      const request = {
        execution: { id: execution.summary.id, contentHash: execution.summary.manifestHash },
        graders,
        maximumCostUsd: scoreBudget,
        mappings: fields,
      };
      const operation = await api.operation("score", request);
      const pass = await api.request<ExperimentScoringPass>("score", {
        ...request,
        operationId: operation.id,
      });
      await operation.acknowledge();
      gradingGuard.allowNextNavigation();
      setSelectingGrader(false);
      onSelectPass?.(pass.id);
    });
  }
  function inspectCase(key: string) {
    if (previewOnly) {
      onSelectCase(key);
      return;
    }
    setPreview(key);
    if (key !== selectedCaseKey) onSelectCase(key);
    else controls?.select({ id: "case", label: "Case", onSelect: () => {} });
  }
  const selectSidebarAction = useWorkspaceActions([
    ...(execution && !previewOnly ? [{ id: "grader", label: "Grader", onSelect: openGrading }] : []),
    ...(!previewOnly && selectedCaseKey && item ? [{ id: "case", label: "Case", onSelect: () => {} }] : []),
  ]);
  const events = retainedCase?.events;
  const feedback = item?.feedback.map(value => {
    const pin = graders.find(candidate => candidate.feedbackKey === value.feedbackKey);
    const release = pin?.release;
    const verifiedRelease = release && release.id === value.evaluator.id &&
      release.revision === value.evaluator.revision && release.contentHash === value.evaluator.contentHash;
    return {
      key: value.feedbackKey,
      label: pin?.name ?? value.feedbackKey,
      status: value.status,
      value: value.value,
      passed: value.passed,
      revision: value.evaluator.revision,
      fingerprint: value.evaluator.contentHash,
      notes: value.reasoning ? [value.reasoning] : [],
      open: verifiedRelease && onOpenGrader ? () => onOpenGrader(release) : undefined,
    };
  }) ?? [];
  return (
    <>
      {gradingGuard.dialog}
      {selectingGrader ? (
        <WorkspacePanel
          action="grader"
          label="Retained output grading"
          onRequestClose={() => void gradingGuard.requestLeave(() => setSelectingGrader(false))}
        >
          <header>
            <h2>Apply grader</h2>
          </header>
          <EvaluationCard title="Retained Experiment">
            <p>
              {saved.request.name}, {execution?.summary.id}
            </p>
            <p>Dataset revision {execution?.summary.taskset.revision}</p>
          </EvaluationCard>
          <EvaluationCard title="Grader and version">
            <GraderReleasePicker api={api} value={newGrader} onChange={setNewGrader} />
          </EvaluationCard>
          <EvaluationCard title="Field mappings">
            <GraderFieldMappings value={newMappings} onChange={setNewMappings} />
          </EvaluationCard>
          <EvaluationCard title="Grading budget">
            <label>
              Grading cost limit ($)
              <input
                type="number"
                min="0.000001"
                step="0.000001"
                value={scoreBudget}
                onChange={(event) => setScoreBudget(Number(event.target.value))}
              />
            </label>
            <p>
              This creates a separate scoring pass against retained outputs. Original results keep
              their grader pins.
            </p>
          </EvaluationCard>
          <button
            className="training-button"
            disabled={
              busy || !newGrader || !ExperimentFieldMappingsSchema.safeParse(newMappings).success
            }
            onClick={() => score(true)}
          >
            Grade retained output
          </button>
          <button type="button" className="training-button secondary"
            disabled={busy || !execution || !saved.graders.some(grader => grader.release)}
            onClick={() => score(false)}>Reapply original graders</button>
        </WorkspacePanel>
      ) : null}
      {previewOnly && selectedCaseKey && !item && <p role="status">This case is unavailable for the selected execution and scoring pass.</p>}
      <Inspection title={inlineCase ? item?.identity.caseId : undefined}
        close={() => selectPreview(null)} open={previewOnly ? undefined : () => preview && inspectCase(preview)}
        list={<BenchmarkTaskTable preview={inlineCase} onPreview={selectPreview} key={evidence.manifest.id} evidence={evidence} graders={graders}
        onOpenGrader={onOpenGrader} onInspect={inspectCase} onGrader={setGraderFocus} />}>
        {item && <TaskEvidence key={key} output={item.output ?? retainedCase?.output}
          input={<EvidenceBlock title={evidence.passId ? "Original execution policy input" : "Frozen policy input"}><EvidenceValue value={retainedCase?.input}
            empty={inspection.isFetching ? "Loading retained input…" : "Policy input is unavailable."} /></EvidenceBlock>}
          feedback={<TaskVerdicts verdicts={feedback} />}
          trace={<>
            <BenchmarkCaseConversation messages={events?.filter(event => event.kind === "model_message") ?? []} />
            <EvidenceBlock title={evidence.passId ? "Original execution events" : "Retained events"}>
              {population && <p>Case receipt <code>{population.receiptId}</code></p>}
              {events?.length ? <EvidenceValue value={events} /> : <p>{inspection.isFetching ? "Loading retained trace…" : "No events retained on this page."}</p>}
              <TracePages initial={eventCursor ? () => setTracePage(undefined) : undefined}
                next={nextEventCursor && key ? () => setTracePage({ caseKey: key, cursor: nextEventCursor }) : undefined} />
              {item.traceRef && <details><summary>Trace identity</summary><EvidenceValue value={item.traceRef} /></details>}
              {inspection.error && <button type="button" className="training-text-button" onClick={() => void inspection.refetch()}>Retry trace</button>}
            </EvidenceBlock>
          </>}
          failure={item.error?.message} error={inspection.error}
          actions={<>
            {population && onReviewRerun && <button type="button" onClick={() => onReviewRerun(population.receiptId)}>Rerun selected</button>}
            {logs && execution && population && <button type="button" onClick={() => logs.open({
              api, id: execution.summary.id, manifestHash: execution.summary.manifestHash,
              taskId: item.identity.caseId, passId: evidence.passId ?? undefined, label: execution.summary.name,
              receiptId: population.receiptId,
              taskIdIsUnique: execution.request.population.filter(member => member.taskId === item.identity.caseId).length === 1,
              executionProjectId: execution.request.project?.id ?? null,
              modelProjectId: execution.summary.modelProjectId, sourceBenchmarkId: execution.configuration.sourceExperimentId,
            })}>Open task logs</button>}
            {execution && population && <ResultTaskHandoff teamId={api.teamId} projectId={saved.request.project?.id ?? null}
              evidence={{
                input: retainedCase?.input, output: item.output ?? retainedCase?.output,
                verdicts: feedback.map(({ key, label, status, value, passed, revision, fingerprint }) =>
                  ({ key, label, status, value, passed, revision, fingerprint })),
              }}
              reference={{
                kind: "hosted_benchmark_task", execution: { id: execution.summary.id, manifestHash: execution.summary.manifestHash },
                passId: evidence.passId, resultHash: evidence.result.contentHash, resultManifest: evidence.result.manifest,
                dataset: saved.request.taskset, task: item.identity, receiptId: population.receiptId,
                graders: item.feedback.map(value => value.evaluator), model: evidence.manifest.target,
              }} />}
          </>} />}
      </Inspection>
      <div className="evaluation-workspace-scope">
        <span>{cases.length} retained tasks{totalTokens === null ? "" : `, ${totalTokens.toLocaleString()} tokens`}{cost === null ? "" : `, $${cost.toFixed(6)} recorded spend`}</span>
        {!previewOnly && <button type="button" className="training-button secondary" disabled={busy || !execution}
          onClick={() => selectSidebarAction("grader")}>Rescore</button>}
      </div>
      {!previewOnly && selectedCaseKey && item ? (
        <WorkspacePanel
          action="case"
          label="Case inspector"
          onRequestClose={() => onSelectCase(null)}
        >
          <header>
            <h2>{item.identity.caseId}</h2>
            <small>Harness <BenchmarkHarnessVersion policy={execution?.request.policy ?? saved.request.policy} /></small>
          {humanContext && projectId && execution && population?<HumanReviewLaunch context={humanContext} projectId={projectId} selections={[{executionId:execution.summary.id,receiptId:population.receiptId}]} graders={humanGraders} onOpenReview={setHumanReview}/>:null}
          </header>
          <p>
            <EvaluationStatus status={item.status} />
          </p>
          {inspection.error ? <ErrorToast error={inspection.error} /> : null}
          <BenchmarkCaseConversation messages={inspection.data?.events.filter(event => event.kind === "model_message") ?? []} />
          <EvaluationCard title="Retained input">
            {inspection.data?.input ? (
              <pre>{JSON.stringify(inspection.data.input, null, 2)}</pre>
            ) : (
              <p>{inspection.isPending ? "Loading retained input…" : "Input not retained."}</p>
            )}
          </EvaluationCard>
          <EvaluationCard title="Output">
            <pre>
              {typeof item.output === "string" ? item.output : JSON.stringify(item.output, null, 2)}
            </pre>
          </EvaluationCard>
          {item.error ? (
            <p>
              {item.error.code}: {item.error.message}
            </p>
          ) : null}
          {item.feedback.map((feedback) => (
            <EvaluationCard
              key={feedback.feedbackKey}
              title={experimentGraderName(graders, feedback.feedbackKey)}
            >
              <p className="evaluation-workspace-meta">
                Feedback key: <code>{feedback.feedbackKey}</code>
              </p>
              <p>
                {feedback.status}, {feedback.value === null ? "No score" : String(feedback.value)}
                {feedback.passed === null || feedback.passed === undefined
                  ? ""
                  : feedback.passed
                    ? ", Pass"
                    : ", Fail"}
              </p>
              {feedback.reasoning ? <p>{feedback.reasoning}</p> : null}
            </EvaluationCard>
          ))}
          <EvaluationCard title="Usage">
            {execution && population ? (
              <CaseUsage
                api={api}
                executionId={execution.summary.id}
                receiptId={population.receiptId}
                pass={Boolean(evidence.passId)}
                usage={{
                  totalTokens: item.usage.totalTokens,
                  costUsd: item.usage.costUsd === null ? null : Number(item.usage.costUsd),
                }}
              />
            ) : (
              <pre>{JSON.stringify(item.usage, null, 2)}</pre>
            )}
          </EvaluationCard>
          <EvaluationCard title="Available trace">
            {inspection.data?.events.length ? (
              <ol>
                {inspection.data.events.map((event, index) => (
                  <li key={String(event.id ?? event.sequence ?? index)}>
                    <pre>{JSON.stringify(event, null, 2)}</pre>
                  </li>
                ))}
              </ol>
            ) : (
              <p>No trace events retained for this case.</p>
            )}
            {eventCursor ? (
              <button onClick={() => setTracePage(undefined)}>First trace page</button>
            ) : null}
            {selectedCaseKey && nextEventCursor ? (
              <button onClick={() => setTracePage({
                caseKey: selectedCaseKey,
                cursor: nextEventCursor,
              })}>
                Next trace page
              </button>
            ) : null}
            {item.traceRef ? (
              <details>
                <summary>Trace identity</summary>
                <pre>{JSON.stringify(item.traceRef, null, 2)}</pre>
              </details>
            ) : null}
          </EvaluationCard>
          <EvaluationCard title="Artifacts">
            <pre>
              {JSON.stringify(
                item.feedback.flatMap((feedback) => feedback.evidenceRefs),
                null,
                2,
              )}
            </pre>
          </EvaluationCard>
        </WorkspacePanel>
      ) : null}
      {humanError?<ErrorToast error={humanError} />:null}
      {humanContext && execution ? <HumanResultControls context={humanContext} executionId={execution!.summary.id} onOpenReview={id=>void openHuman(id)}/>:null}
      {humanContext&&humanReview?<WorkspacePanel action="human-review" label={humanReview.title} onRequestClose={()=>setHumanReview(null)}><HumanReviewInspector context={humanContext} record={humanReview} onChanged={setHumanReview} onClose={()=>setHumanReview(null)}/></WorkspacePanel>:null}
    </>
  );
}
