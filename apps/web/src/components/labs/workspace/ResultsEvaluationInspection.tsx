import { useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BenchmarkRunPinSchema } from "@openpond/contracts/resource-setup";
import { chatResourceRequest } from "../../../api/chat-resource-api";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { DropdownSelect } from "../../DropdownSelect";
import { ErrorToast } from "../../common/ErrorToast";
import { benchmarkResultsLocation, modelsLocation, type ModelsRoute } from "../models-route";
import { AdmittedExperimentTasks } from "./AdmittedExperimentTasks";
import { ExperimentCases } from "./ExperimentCases";
import { LocalExperimentCases } from "./LocalExperimentCases";
import { ResultsEvaluationControls } from "./ResultsEvaluationControls";
import { useCatalogVisible } from "./catalog-visibility";
import { experimentRecordRoute } from "./experiment-record-route";
import type { EvaluationExperimentCollectionRecord } from "./experiment-collection-record";
import { ResultsHistoryMemory } from "./results-history-memory";
import { useFollowRunLogs, useRunLogs } from "./logs/WorkspaceLogs";
import type { EvaluationLogSource } from "./logs/workspace-log-sources";
import { useHostedExperimentDetail } from "./useHostedExperimentDetail";
import { useLocalExperimentDetail } from "./useLocalExperimentDetail";
import { catalogAccessDenied } from "./workspace-transport";

type Props = {
  run: EvaluationExperimentCollectionRecord;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  embedded?: boolean;
  onOpenRun?: (record: EvaluationExperimentCollectionRecord) => void;
  onOpenGrader: (release: NonNullable<ExperimentGraderPin["release"]>) => void;
};

export function ResultsEvaluationInspection(props: Props) {
  const { run, route, navigate, embedded } = props;
  const memory = useContext(ResultsHistoryMemory);
  const [rememberedPass, setPass] = useState(() => memory?.passes.get(run.key) ?? null);
  const [embeddedCase, setEmbeddedCase] = useState<string | null>(null);
  const linked = route.benchmarkId === run.id && route.executionLocation === run.location;
  const passId = linked ? route.passId : rememberedPass;
  const exact = { ...experimentRecordRoute(run, route), projectId: run.api.projectId, passId,
    caseKey: linked ? route.caseKey : embeddedCase };
  const onSelectCase = (caseKey: string | null) => {
    if (embedded) setEmbeddedCase(caseKey);
    else navigate({ ...benchmarkResultsLocation(route, run.id, run.location), passId, caseKey });
  };
  const shared = { ...props, exact, onSelectPass: (id: string | null) => {
    if (memory) {
      if (id) memory.passes.set(run.key, id);
      else memory.passes.delete(run.key);
    }
    setPass(id);
    setEmbeddedCase(null);
    if (linked) navigate({ ...route, passId: id, caseKey: null });
  }, onSelectCase };
  return run.location === "local" ? <LocalResults {...shared} /> : <HostedResults {...shared} />;
}

type ExactProps = Props & { exact: ModelsRoute; onSelectPass: (id: string | null) => void; onSelectCase: (id: string | null) => void };

function HostedResults({ run, exact, onSelectCase, onSelectPass, onOpenGrader, onOpenRun }: ExactProps) {
  const visible = useCatalogVisible();
  const detail = useHostedExperimentDetail(run.api, exact, { enabled: visible, passes: true });
  const execution = detail.execution.data;
  const evidenceError = detail.selectedPass.error ?? detail.execution.error ?? detail.evidence.error;
  const error = evidenceError ?? detail.passes.error;
  const denied = catalogAccessDenied(evidenceError);
  const pass = detail.selectedPass.data;
  const identityMatches = execution?.summary.id === run.id && execution.summary.manifestHash === run.manifestHash &&
    (execution.request.project?.id ?? null) === (run.executionProjectId ?? null);
  const retained = detail.evidence.data;
  const evidenceMatches = !retained || (retained.executionId === run.id && retained.passId === (exact.passId ?? null) &&
    retained.manifest.lineage?.execution.contentHash === run.manifestHash);
  const evidence = !denied && identityMatches && evidenceMatches ? retained : undefined;
  const verifiedExecution = visible && !denied && !detail.execution.error && !detail.selectedPass.error &&
    identityMatches && (!exact.passId || pass?.id === exact.passId) ? execution : undefined;
  const project = useProjectLearningScope();
  const { scopedModelProjects } = useProjectMemberships();
  const policy = verifiedExecution?.request.policy;
  const candidate = policy?.kind === "hosted_chat" ? policy.candidate : undefined;
  const benchmarkPin = useQuery({
    queryKey: ["results-benchmark-version", run.api.key, run.id, run.manifestHash, candidate?.artifactId, candidate?.contentHash],
    enabled: Boolean(candidate),
    retry: false,
    queryFn: async ({ signal }) => {
      const value = await chatResourceRequest<{ benchmark: unknown }>(run.api.connection, "experiment", {
        action: "benchmark_pin", payload: { id: run.id },
      }, signal);
      const pin = BenchmarkRunPinSchema.nullable().parse(value.benchmark)?.modelVersion;
      return pin && candidate && pin.projectId === run.modelProjectId &&
        pin.artifact.id === candidate.artifactId && pin.artifact.contentHash === candidate.contentHash ? pin : null;
    },
  });
  const pin = !benchmarkPin.error ? benchmarkPin.data : null;
  const modelId = pin && project.directlyAllows("model", "hosted", pin.projectId)
    ? scopedModelProjects.find(model => model.hostedProjectId === pin.projectId && model.teamId === run.api.teamId)?.id : undefined;
  const followedModel = useMemo(() => modelId && pin ? modelsLocation("versions", modelId, {
    resourceId: `hosted-version:${pin.versionHash}`, projectId: exact.projectId,
  }) : undefined, [modelId, pin, exact.projectId]);
  return <section aria-label="Benchmark tasks" className="results-task-inspection">
    <ScoringPassPicker selected={exact.passId} onSelect={onSelectPass} items={catalogAccessDenied(detail.passes.error) ? [] : detail.passItems}
      loadMore={detail.passes.hasNextPage ? detail.passes.fetchNextPage : undefined} loadingMore={detail.passes.isFetchingNextPage} />
    <ErrorToast error={error} prefix="Benchmark evidence">
      <button type="button" onClick={() => void detail.refresh()}>Retry evidence</button>
    </ErrorToast>
    {visible && !denied && !execution && detail.execution.isPending && <p role="status">Loading Benchmark tasks…</p>}
    {execution && !identityMatches && <ErrorToast error="The current Benchmark differs from the selected execution." />}
    {!evidenceMatches && <ErrorToast error="The retained results differ from the selected Benchmark or scoring pass." />}
    <EvaluationLogsAction run={run} passId={pass?.id} verified={Boolean(verifiedExecution)} />
    <ResultsEvaluationControls run={run} passId={exact.passId} refresh={detail.refresh} onOpenRun={onOpenRun}
      source={onOpenRun && verifiedExecution ? { location: "hosted", execution: verifiedExecution, pass } : undefined}>
    {onReviewRerun => visible && !denied && execution && identityMatches && (evidence
      ? <ExperimentCases key={exact.passId ?? "original"} previewOnly api={run.api} execution={execution}
          evidence={evidence} saved={execution.configuration} graders={pass?.graders ?? execution.configuration.graders}
          busy={false} onOpenGrader={onOpenGrader} followedModel={followedModel}
          selectedCaseKey={exact.caseKey} onSelectCase={onSelectCase} onReviewRerun={onReviewRerun} />
      : exact.passId ? <p role="status">{detail.selectedPass.isPending || pass?.resultAvailable && detail.evidence.isPending
          ? "Loading scoring pass…" : `No task results retained for this scoring pass${pass ? ` (${pass.status})` : ""}.`}</p>
        : <AdmittedExperimentTasks api={run.api} run={execution}
            followEvidence followedModel={followedModel}
            loadingResults={execution.summary.resultAvailable && detail.evidence.isPending}
            retryResults={detail.evidence.error ? () => void detail.evidence.refetch() : undefined}
            selectedCaseKey={exact.caseKey} onSelectCase={onSelectCase} onReviewRerun={onReviewRerun} />)}
    </ResultsEvaluationControls>
  </section>;
}

function LocalResults({ run, exact, onSelectCase, onSelectPass, onOpenGrader, onOpenRun }: ExactProps) {
  const visible = useCatalogVisible();
  const detail = useLocalExperimentDetail(run.api, exact, { enabled: visible, comparison: false });
  const execution = detail.execution.data;
  const evidenceError = detail.execution.error ?? detail.selectedPass.error ?? detail.result.error;
  const error = evidenceError ?? detail.passes.error;
  const denied = catalogAccessDenied(evidenceError);
  const identityMatches = execution?.id === run.id && execution.executionHash === run.manifestHash &&
    (execution.configuration.request.project?.id ?? null) === (run.executionProjectId ?? null);
  const pass = detail.selectedPass.data;
  const verifiedExecution = visible && !denied && !detail.execution.error && !detail.selectedPass.error &&
    identityMatches && (!exact.passId || pass?.execution.id === exact.passId) ? execution : undefined;
  const retained = detail.result.data;
  const resultExecution = retained?.execution;
  const evidenceMatches = !resultExecution || (resultExecution.teamId === run.api.teamId &&
    (exact.passId
      ? resultExecution.kind === "scoring" && resultExecution.id === pass?.execution.id &&
        resultExecution.executionHash === pass.execution.executionHash
      : resultExecution.kind === "target" && resultExecution.id === run.id && resultExecution.executionHash === run.manifestHash));
  const result = !denied && identityMatches && evidenceMatches && (!exact.passId || detail.selectedPass.isSuccess) ? retained : undefined;
  const items = catalogAccessDenied(detail.passes.error) ? [] : detail.passes.data?.pages.flatMap(page => page.items) ?? [];
  const project = useProjectLearningScope();
  const { scopedModelProjects } = useProjectMemberships();
  const policy = verifiedExecution?.configuration.request.policy;
  const adapter = policy?.kind === "hosted_chat" && policy.localRuntime?.providerId === "local-sft-adapter"
    && policy.localRuntime.configurationHash === verifiedExecution?.model.configurationHash
    ? policy.localRuntime : undefined;
  const modelId = adapter && project.directlyAllows("model", "local", adapter.projectId) &&
    scopedModelProjects.some(model => model.id === adapter.projectId) ? adapter.projectId : undefined;
  const followedModel = useMemo(() => modelId && adapter ? modelsLocation("versions", modelId, {
    resourceId: `version:${adapter.versionId}`, projectId: exact.projectId,
  }) : undefined, [modelId, adapter, exact.projectId]);
  return <section aria-label="Benchmark tasks" className="results-task-inspection">
    <ScoringPassPicker selected={exact.passId} onSelect={onSelectPass} items={items}
      loadMore={detail.passes.hasNextPage ? detail.passes.fetchNextPage : undefined} loadingMore={detail.passes.isFetchingNextPage} />
    <ErrorToast error={error} prefix="Benchmark evidence">
      <button type="button" onClick={() => void detail.refresh()}>Retry evidence</button>
    </ErrorToast>
    {visible && !denied && detail.result.isPending && <p role="status">Loading local Benchmark tasks…</p>}
    {execution && !identityMatches && <ErrorToast error="The current Benchmark differs from the selected execution." />}
    {resultExecution && (!exact.passId || pass) && !evidenceMatches &&
      <ErrorToast error="The retained results differ from the selected Benchmark or scoring pass." />}
    <EvaluationLogsAction run={run} passId={pass?.execution.id} verified={Boolean(verifiedExecution)} />
    <ResultsEvaluationControls run={run} passId={exact.passId} refresh={detail.refresh} onOpenRun={onOpenRun}
      source={onOpenRun && verifiedExecution ? { location: "local", execution: verifiedExecution, pass } : undefined}>
    {onReviewRerun => visible && execution && result && <LocalExperimentCases key={exact.passId ?? "original"} previewOnly
      api={run.api} result={result} model={execution.model} humanDataset={execution.configuration.request.taskset}
      projectId={execution.configuration.request.project?.id} followedModel={followedModel}
      graders={exact.passId ? detail.selectedPass.data?.graders ?? [] : execution.graders}
      onOpenGrader={onOpenGrader} selectedCaseKey={exact.caseKey} onSelectCase={onSelectCase} onReviewRerun={onReviewRerun} />}
    </ResultsEvaluationControls>
  </section>;
}

function EvaluationLogsAction({ run, passId, verified }: {
  run: EvaluationExperimentCollectionRecord;
  passId?: string;
  verified: boolean;
}) {
  const logs = useRunLogs();
  const source: EvaluationLogSource | null = verified ? {
    api: run.api, id: run.id, manifestHash: run.manifestHash, label: run.name, passId,
    executionProjectId: run.executionProjectId, modelProjectId: run.modelProjectId, sourceBenchmarkId: run.sourceBenchmarkId,
  } : null;
  useFollowRunLogs(source, "results");
  return logs && source && <div className="inspection-actions">
    <button type="button" onClick={() => logs.open(source)}>Open logs</button>
  </div>;
}

function ScoringPassPicker({ selected, items, onSelect, loadMore, loadingMore }: {
  selected: string | null | undefined;
  items: readonly { id: string }[];
  onSelect: (id: string | null) => void;
  loadMore?: () => unknown;
  loadingMore: boolean;
}) {
  if (!selected && !items.length) return null;
  const ids = new Set([...items.map(item => item.id), ...(selected ? [selected] : [])]);
  return <div className="inspection-actions">
    <DropdownSelect label="Scoring pass" compact floating topLayer value={selected ?? ""} onChange={id => onSelect(id || null)}
      options={[{ value: "", label: "Original verdicts" },
        ...Array.from(ids, id => ({ value: id, label: `Scoring pass ${id.slice(-8)}`, description: id }))]} />
    {loadMore && <button type="button" disabled={loadingMore} onClick={() => void loadMore()}>More scoring passes</button>}
  </div>;
}
