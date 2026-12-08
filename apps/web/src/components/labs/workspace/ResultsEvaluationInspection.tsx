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
  const evidence = !denied && identityMatches ? detail.evidence.data : undefined;
  const project = useProjectLearningScope();
  const { scopedModelProjects } = useProjectMemberships();
  const benchmarkPin = useQuery({
    queryKey: ["results-benchmark-version", run.api.key, run.id, run.manifestHash],
    enabled: visible && Boolean(evidence && execution?.request.policy.kind === "hosted_chat" && execution.request.policy.candidate),
    retry: false,
    queryFn: async ({ signal }) => {
      const value = await chatResourceRequest<{ benchmark: unknown }>(run.api.connection, "experiment", {
        action: "benchmark_pin", payload: { id: run.id },
      }, signal);
      const pin = BenchmarkRunPinSchema.nullable().parse(value.benchmark)?.modelVersion;
      return pin?.projectId === run.modelProjectId ? pin : null;
    },
  });
  const pin = !benchmarkPin.error ? benchmarkPin.data : null;
  const modelId = pin && project.directlyAllows("model", "hosted", pin.projectId)
    ? scopedModelProjects.find(model => model.hostedProjectId === pin.projectId && model.teamId === run.api.teamId)?.id : undefined;
  const followedModel = useMemo(() => modelId && pin ? modelsLocation("versions", modelId, {
    resourceId: `hosted-version:${pin.versionHash}`,
  }) : undefined, [modelId, pin]);
  return <section aria-label="Benchmark tasks" className="results-task-inspection">
    <ScoringPassPicker selected={exact.passId} onSelect={onSelectPass} items={catalogAccessDenied(detail.passes.error) ? [] : detail.passItems}
      loadMore={detail.passes.hasNextPage ? detail.passes.fetchNextPage : undefined} loadingMore={detail.passes.isFetchingNextPage} />
    <ErrorToast error={error} prefix="Benchmark evidence">
      <button type="button" onClick={() => void detail.refresh()}>Retry evidence</button>
    </ErrorToast>
    {visible && !denied && !execution && detail.execution.isPending && <p role="status">Loading Benchmark tasks…</p>}
    {execution && !identityMatches && <ErrorToast error="The current Benchmark differs from the selected execution." />}
    <ResultsEvaluationControls run={run} passId={exact.passId} refresh={detail.refresh} onOpenRun={onOpenRun}
      source={onOpenRun && visible && !denied && !detail.execution.error && !detail.selectedPass.error && identityMatches && execution
        ? { location: "hosted", execution, pass } : undefined}>
    {onReviewRerun => visible && !denied && execution && identityMatches && (evidence
      ? <ExperimentCases key={exact.passId ?? "original"} previewOnly api={run.api} execution={execution}
          evidence={evidence} saved={execution.configuration} graders={pass?.graders ?? execution.configuration.graders}
          busy={false} onOpenGrader={onOpenGrader} followedModel={followedModel}
          selectedCaseKey={exact.caseKey} onSelectCase={onSelectCase} onReviewRerun={onReviewRerun} />
      : exact.passId ? <p role="status">{detail.selectedPass.isPending || pass?.resultAvailable && detail.evidence.isPending
          ? "Loading scoring pass…" : `No task results retained for this scoring pass${pass ? ` (${pass.status})` : ""}.`}</p>
        : <AdmittedExperimentTasks api={run.api} run={execution}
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
  const result = !denied && identityMatches && (!exact.passId || detail.selectedPass.isSuccess) ? detail.result.data : undefined;
  const items = catalogAccessDenied(detail.passes.error) ? [] : detail.passes.data?.pages.flatMap(page => page.items) ?? [];
  return <section aria-label="Benchmark tasks" className="results-task-inspection">
    <ScoringPassPicker selected={exact.passId} onSelect={onSelectPass} items={items}
      loadMore={detail.passes.hasNextPage ? detail.passes.fetchNextPage : undefined} loadingMore={detail.passes.isFetchingNextPage} />
    <ErrorToast error={error} prefix="Benchmark evidence">
      <button type="button" onClick={() => void detail.refresh()}>Retry evidence</button>
    </ErrorToast>
    {visible && !denied && detail.result.isPending && <p role="status">Loading local Benchmark tasks…</p>}
    {execution && !identityMatches && <ErrorToast error="The current Benchmark differs from the selected execution." />}
    <ResultsEvaluationControls run={run} passId={exact.passId} refresh={detail.refresh} onOpenRun={onOpenRun}
      source={onOpenRun && visible && !denied && !detail.execution.error && !detail.selectedPass.error && identityMatches && execution
        ? { location: "local", execution, pass: detail.selectedPass.data } : undefined}>
    {onReviewRerun => visible && execution && result && <LocalExperimentCases key={exact.passId ?? "original"} previewOnly
      api={run.api} result={result} model={execution.model} humanDataset={execution.configuration.request.taskset}
      projectId={execution.configuration.request.project?.id}
      graders={exact.passId ? detail.selectedPass.data?.graders ?? [] : execution.graders}
      onOpenGrader={onOpenGrader} selectedCaseKey={exact.caseKey} onSelectCase={onSelectCase} onReviewRerun={onReviewRerun} />}
    </ResultsEvaluationControls>
  </section>;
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
