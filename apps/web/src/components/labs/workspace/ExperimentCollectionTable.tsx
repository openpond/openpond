import { ResultsHistory } from "./ResultsHistory";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../../common/CollectionRowDetails";
import { BenchmarkHarnessVersion } from "./BenchmarkHarnessVersion";
import { modificationSpendLabel } from "./ManagedModificationPrice";
import { experimentOperationLabel } from "openpond-sdk/training";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useErrorToast } from "../../../app/AppToastContext";
import type { ExperimentRunDetails } from "openpond-sdk/experiments";
import { ExperimentIdentity, experimentElapsed, useExperimentClock } from "./ExperimentIdentity";
import { ExperimentCost, HostedExperimentCost, LocalExperimentCost } from "./ExperimentCost";
import { ExperimentFeedbackCell, ExperimentGraderResults, ExperimentPassCount, graderColumnKey } from "./ExperimentFeedbackCell";
import { EvaluationModel, EvaluationStatus, EvaluationTime } from "./EvaluationPresentation";
import { CatalogStatusDot } from "../CatalogIndicators";
import { EvaluationTableState } from "./EvaluationTableState";
import { ExperimentFailureCell } from "./ExperimentFailureCell";
import { useEvaluationSetup } from "./EvaluationSetupState";
import { profileDisplayName } from "./local-learning-catalog";
import {
  experimentActivityAt,
  type ExperimentCollectionRecord,
  type EvaluationExperimentCollectionRecord,
} from "./experiment-collection-record";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { experimentRecordRoute } from "./experiment-record-route";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { ResearchResultsFocus } from "./research-results-focus";
import { ProjectChatAttachmentCell, ProjectChatAttachmentHeading, useProjectChatAttachment } from "../ProjectWorkspaceReference";
import { BenchmarkHistoryTableRow, type BenchmarkHistory } from "./RetainedBenchmarkCatalog";

export function ExperimentCollectionTable({
  rows,
  loading,
  route,
  navigate,
  showRunEvidence = true,
  pagination,
  benchmarkHistory,
}: {
  rows: ExperimentCollectionRecord[];
  loading: boolean;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  showRunEvidence?: boolean;
  pagination?: ReactNode;
  benchmarkHistory?: BenchmarkHistory;
}) {
  const { projectKey } = useProjectLearningScope();
  const hasChat = useProjectChatAttachment();
  const focus = useContext(ResearchResultsFocus);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = benchmarkHistory?.selection ? undefined : rows.find(row => row.key === selectedKey);
  const selectionPanel = useRef<HTMLElement>(null);
  const selectionTrigger = useRef<HTMLInputElement>(null);
  const [detailsKey, setDetailsKey] = useState<string | null>(null);
  const [duplicateError, setDuplicateError] = useState<unknown>();
  const [duplicating, setDuplicating] = useState(false);
  const duplication = useRef<AbortController | null>(null);
  useEffect(() => () => duplication.current?.abort(), [selected?.api.key, selectedKey]);
  useErrorToast(duplicateError);
  const setup = useEvaluationSetup();
  const now = useExperimentClock(
    rows.some((row) =>
      row.kind === "training"
        ? !["succeeded", "failed", "cancelled", "budget_exhausted"].includes(row.status)
        : ["queued", "running", "cancelling"].includes(row.status),
    ),
  );
  const columns = showRunEvidence ? [
    ...new Map(
      rows.flatMap((row) => row.graders).map((grader) => [graderColumnKey(grader), grader]),
    ).values(),
  ] : [];
  const benchmarks = route.page === "experiments" && route.collection === "default";
  const tableRows = benchmarkHistory ? [...rows, ...benchmarkHistory.rows].sort((left, right) => {
    const date = (row: typeof left) => "activity" in row ? row.activity : experimentActivityAt(row);
    return date(right).localeCompare(date(left)) || left.key.localeCompare(right.key);
  }) : rows;
  const open = (row: ExperimentCollectionRecord, detailTab = benchmarks ? "overview" : "tasks") => {
    if (benchmarks && (row.kind === "evaluation" || row.kind === "draft")) {
      focus?.selectLocalHistoryBenchmark(null);
      focus?.reportBenchmarkName(row.id, row.name);
    }
    navigate(experimentRecordRoute(row, route, detailTab));
  };
  const selectedBenchmarkKey = benchmarks && selected?.kind === "evaluation" ? selected.key : null;
  useLayoutEffect(() => {
    if (!selectedBenchmarkKey || !selectionPanel.current) return;
    selectionPanel.current.scrollIntoView({ block: "start" });
    selectionPanel.current.focus({ preventScroll: true });
  }, [selectedBenchmarkKey]);
  if (route.page === "experiments" && route.collection === "results")
    return <ResultsHistory rows={rows} loading={loading} route={route} navigate={navigate} pagination={pagination} />;
  async function duplicate(row: EvaluationExperimentCollectionRecord) {
    setDuplicateError(undefined);
    setDuplicating(true);
    const controller = new AbortController();
    duplication.current = controller;
    try {
      const exact = row.request ? null : await row.api.request<ExperimentRunDetails>("experiment", { id: row.id }, controller.signal);
      if (controller.signal.aborted) return;
      if (exact && (exact.summary.id !== row.id || exact.summary.manifestHash !== row.manifestHash))
        throw new Error("Benchmark details differ from the selected execution.");
      const request = exact?.request ?? row.request;
      if (!request) return;
      setup.open({ id: row.id, request, graders: exact?.configuration.graders ?? row.graders,
        maximumCostUsd: exact?.configuration.maximumCostUsd ?? row.maximumCostUsd,
        ...(row.packageHash ? { packageHash: row.packageHash } : {}) }, null, { ...route, executionLocation: row.location });
    } catch (error) { if (!controller.signal.aborted) setDuplicateError(error); }
    finally { setDuplicating(false); }
  }
  return (
    <>
      {selected?.kind === "evaluation" && benchmarks ? (
        <section ref={selectionPanel} className="benchmark-selection" tabIndex={-1} aria-label="Selected benchmark">
          <div className="benchmark-selection-header">
            <strong>{selected.name || selected.id}</strong>
          </div>
          <div className="benchmark-selection-metrics">
            <EvaluationStatus status={selected.status} />
            <span>{selected.completed}/{selected.total} completed</span>
            <ExperimentPassCount run={selected} label />
          </div>
          <div className="benchmark-selection-actions">
            <button className="training-button" type="button" onClick={() => navigate(modelsLocation("experiments", null, {
              area: route.area,
              projectId: route.projectId,
              collection: "results",
              benchmarkId: selected.id,
              executionLocation: selected.location,
            }))}>View in Results</button>
            <button className="training-button secondary" type="button" disabled={duplicating} onClick={() => void duplicate(selected)}>Duplicate and edit</button>
            <button className="training-button secondary" type="button" onClick={() => {
              const trigger = selectionTrigger.current;
              setSelectedKey(null);
              requestAnimationFrame(() => trigger?.focus());
            }}>Clear</button>
          </div>
          <dl className="result-binding-list">
            <dt>Model</dt><dd><EvaluationModel name={selected.modelId} /></dd>
            <dt>Dataset</dt><dd className="benchmark-selection-dataset">
              <span title={selected.dataset.id}>{selected.dataset.id}</span>
              <small>v{selected.dataset.revision}</small>
            </dd>
          </dl>
          <ExperimentGraderResults run={selected} showOverview={false} />
        </section>
      ) : selected ? (
        <div className="evaluation-selection-bar" role="region"
          aria-label={route.page === "experiments" ? "Selected Benchmark" : "Selected Experiment"}>
          <span>
            Selected <strong>{selected.name || selected.id}</strong>
          </span>
          <button
            className="training-button"
            disabled={duplicating}
            onClick={() => (selected.kind === "evaluation" ? void duplicate(selected) : open(selected))}
          >
            {selected.kind === "evaluation"
              ? "Duplicate and edit"
              : selected.kind === "draft"
                ? "Edit draft"
                : selected.kind === "modification"
                  ? "Open observation"
                  : selected.kind === "managed-modification"
                    ? "Open managed experiment"
                    : "Open training run"}
          </button>
          <button className="training-button secondary" onClick={() => setSelectedKey(null)}>
            Clear
          </button>
        </div>
      ) : null}
      <div className="evaluation-table-scroll evaluation-table-frame dock-collection-frame benchmark-collection-frame">
        <table
          className="training-data-table evaluation-workspace-table evaluation-history-table dock-collection-table benchmark-collection-table"
          role="table"
          aria-label={benchmarks ? "Benchmarks" : undefined}
          data-benchmark-history={Boolean(benchmarkHistory) || undefined}
          data-run-evidence={showRunEvidence || undefined}
          style={{ minWidth: `${(showRunEvidence ? 1748 : 1620) + columns.length * 96}px` }}
        >
          <colgroup>
            {hasChat && <col className="catalog-chat-attachment-column" />}
            <col className="evaluation-col-select" />
            <col className="evaluation-col-status" />
            {showRunEvidence ? <col className="evaluation-col-cost" /> : null}
            <col className="evaluation-col-experiment" />
            <col className="evaluation-col-origin" />
            <col className="evaluation-col-profile" />
            <col className="evaluation-col-workflow" />
            <col className="evaluation-col-model" />
            <col className="evaluation-col-model" />
            {!benchmarkHistory ? <col className="evaluation-col-started" /> : null}
            <col className="evaluation-col-elapsed" />
            <col className="evaluation-col-origin" />
            <col className="evaluation-col-dataset" />
            <col className="evaluation-col-tasks" />
            {columns.map((grader) => (
              <col key={graderColumnKey(grader)} className="evaluation-col-score" />
            ))}
            <col className="evaluation-col-errors" />
            {benchmarkHistory ? <col className="evaluation-col-started" /> : null}
          </colgroup>
          <TechnicalTableHead>
            <tr>
              <ProjectChatAttachmentHeading />
              <th data-row-column="select">
                <span className="sr-only">Select row</span>
              </th>
              <th data-row-column="status">
                <span className="sr-only">Status</span>
              </th>
              {showRunEvidence ? <th className="evaluation-numeric" data-row-column="cost">Cost / usage</th> : null}
              <th data-row-column="name">Name</th>
              <th data-row-column="type" data-row-priority="medium">Type</th>
              <th data-row-priority="detail">Profile</th>
              <th data-row-priority="detail">Workflow</th>
              <th data-row-column="model" data-row-priority="wide">Model</th>
              <th data-row-column={benchmarkHistory ? "harness" : undefined} data-row-priority={benchmarkHistory ? "wide" : "detail"}>Harness</th>
              {!benchmarkHistory ? <th data-row-priority="detail">Activity</th> : null}
              <th className="evaluation-numeric" data-row-priority="detail">Elapsed</th>
              <th data-row-priority="detail">Location</th>
              <th data-row-priority="detail">Dataset</th>
              <th className="evaluation-numeric" data-row-column="progress" data-row-priority="medium">
                {benchmarkHistory ? "Tasks" : "Progress"}
              </th>
              {columns.map((grader) => (
                <th
                  className="evaluation-numeric"
                  data-row-priority="detail"
                  key={graderColumnKey(grader)}
                  title={`${grader.name ?? grader.id}: mean score`}
                >
                  {grader.name ?? grader.id}
                </th>
              ))}
              <th data-row-priority="detail">Errors</th>
              {benchmarkHistory ? <th data-row-column="started" data-row-priority="wide">Started</th> : null}
              <CollectionDetailsHeading />
            </tr>
          </TechnicalTableHead>
          <tbody>
            {tableRows.map((row) => {
              if ("selection" in row) {
                const current = benchmarkHistory?.selection;
                const isSelected = current?.id === row.selection.id && current.location === row.selection.location;
                return <BenchmarkHistoryTableRow key={row.key} row={row} selected={isSelected}
                  expanded={detailsKey === row.key} onToggle={() => setDetailsKey(detailsKey === row.key ? null : row.key)}
                  onSelect={() => { setSelectedKey(null); benchmarkHistory?.onSelect(isSelected ? null : row.selection); }}
                  scoreColumns={columns.map(grader => ({ key: graderColumnKey(grader), label: grader.name ?? grader.id }))}
                  showRunEvidence={showRunEvidence} />;
              }
              const draft = row.kind === "draft" ? row.record.draft.evaluationForm : undefined;
              const draftTasks = draft?.selection?.mode === "subset" ? draft.selection.ids.length : null;
              const source =
                row.kind === "evaluation" && row.policyKind === "hosted_harness"
                  ? (row.request?.policy.kind === "hosted_harness" ? row.request.policy.source : row.harness)
                  : null;
              const expanded = detailsKey === row.key;
              return (
                <tr
                  key={row.key}
                  data-collection-expanded={expanded || undefined}
                  tabIndex={0}
                  onClick={() => open(row)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.target === event.currentTarget) open(row);
                  }}
                >
                  <ProjectChatAttachmentCell label={row.name || row.id} reference={row.kind === "evaluation" || row.kind === "training" ?
                    { kind: row.kind === "training" ? "run" : "benchmark", location: row.location, id: row.id,
                      sourceId: row.kind === "evaluation" ? row.sourceBenchmarkId : undefined } : undefined} />
                  <td data-row-column="select">
                    <input
                      type="checkbox"
                      className="training-chat-checkbox"
                      aria-label={`Select ${row.name}`}
                      checked={selected?.key === row.key}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => {
                        selectionTrigger.current = event.currentTarget;
                        benchmarkHistory?.onSelect(null);
                        setSelectedKey(event.target.checked ? row.key : null);
                      }}
                    />
                  </td>
                  <td className="evaluation-centered" data-row-column="status">
                    {row.status === "running" ? <CatalogStatusDot label="Running" value="running" /> :
                      <EvaluationStatus iconOnly status={row.status} />}
                  </td>
                  {showRunEvidence ? <td className="evaluation-numeric" data-row-column="cost">
                    {row.kind === "managed-modification" ? (
                      modificationSpendLabel(row.execution.plan.maximumSpendUsd)
                    ) : row.kind === "draft" || row.kind === "modification" ? (
                      "—"
                    ) : row.kind === "training" ? (
                      <ExperimentCost costUsd={row.execution.job.accruedSpendUsd} />
                    ) : row.raw.location === "local" ? (
                      <LocalExperimentCost api={row.api} run={row.raw.value} />
                    ) : (
                      <HostedExperimentCost api={row.api} run={row.raw.value} />
                    )}
                  </td> : null}
                  <td data-row-column="name">
                    <ExperimentIdentity id={row.id} title={row.name} onOpen={() => open(row)} />
                  </td>
                  <CollectionDetailsToggle expanded={expanded} name={row.name || row.id}
                    onToggle={() => setDetailsKey(expanded ? null : row.key)} />
                  <CollectionDetailCell label="Type" column="type" priority="medium">
                    {row.kind === "evaluation"
                      ? benchmarkHistory ? "Run" : "Evaluate"
                      : row.kind === "draft"
                        ? benchmarkHistory ? "Definition" : experimentOperationLabel(row.record.draft.operationType)
                        : row.kind === "managed-modification"
                          ? row.execution.method === "weight_space_programming" ? "Weight-space programming" : experimentOperationLabel(row.execution.method)
                          : row.kind === "modification"
                            ? experimentOperationLabel(row.recording.method)
                            : row.execution.method === "sft"
                              ? "SFT"
                              : row.execution.method === "grpo"
                                ? "RL (GRPO)"
                                : row.execution.method === "reward_model_train"
                                  ? "Reward model"
                                  : "Training"}
                  </CollectionDetailCell>
                  <CollectionDetailCell label="Profile">
                    <span className="evaluation-cell-text" title={source?.profileId}>
                      {profileDisplayName(source?.profileId)}
                    </span>
                  </CollectionDetailCell>
                  <CollectionDetailCell label="Workflow">
                    <span className="evaluation-cell-text">
                      {source?.target?.kind === "workflow" ? source.target.workflowId : "—"}
                    </span>
                  </CollectionDetailCell>
                  <CollectionDetailCell label="Model" column="model" priority="wide">
                    <EvaluationModel name={row.modelId} />
                  </CollectionDetailCell>
                  <CollectionDetailCell label="Harness" column={benchmarkHistory ? "harness" : undefined} priority={benchmarkHistory ? "wide" : undefined}>
                    {row.kind === "evaluation" ? <BenchmarkHarnessVersion policy={row.request?.policy}
                      source={row.harness} policyKind={row.policyKind} runtime={row.runtime} />
                      : benchmarkHistory && draft?.source ? <BenchmarkHarnessVersion policy={draft.source.request.policy} /> : "—"}
                  </CollectionDetailCell>
                  {!benchmarkHistory ? <CollectionDetailCell label="Activity" className="evaluation-time-cell">
                    <EvaluationTime value={experimentActivityAt(row)} />
                  </CollectionDetailCell> : null}
                  <CollectionDetailCell label="Elapsed" className="evaluation-numeric">
                    {row.kind === "draft" ||
                    row.kind === "modification" ||
                    row.kind === "managed-modification"
                      ? "—"
                      : (experimentElapsed(
                          row.kind === "training"
                            ? row.startedAt
                            : (row.startedAt ?? row.createdAt),
                          row.completedAt,
                          now,
                        ) ?? "—")}
                  </CollectionDetailCell>
                  <CollectionDetailCell label="Location">
                    <span className="evaluation-muted">
                      {row.kind === "modification"
                        ? "Local observation"
                        : row.location === "local"
                          ? "Desktop"
                          : "Hosted"}
                    </span>
                  </CollectionDetailCell>
                  <CollectionDetailCell label="Dataset">
                    <span className="evaluation-cell-text" title={row.dataset?.id}>
                      {row.dataset?.id ?? "—"}
                    </span>
                    {row.dataset ? <small>Version {row.dataset.revision}</small> : null}
                  </CollectionDetailCell>
                  <CollectionDetailCell label={benchmarkHistory ? "Tasks" : "Progress"} column="progress" priority="medium" className="evaluation-numeric">
                    {row.kind === "draft" ? (benchmarkHistory && draftTasks != null ? draftTasks.toLocaleString() : "—") :
                    row.kind === "modification" ||
                    row.kind === "managed-modification"
                      ? "—"
                      : row.kind === "training"
                        ? `${Math.round(row.execution.job.progress * 100)}%`
                        : benchmarkHistory ? <span title={`${row.completed} of ${row.total} completed`}>{row.total.toLocaleString()}</span>
                          : `${row.completed}/${row.total}`}
                  </CollectionDetailCell>
                  {columns.map((grader) => (
                    <CollectionDetailCell label={grader.name ?? grader.id} className="evaluation-numeric" key={graderColumnKey(grader)}>
                      {row.kind === "evaluation" ? (
                        <ExperimentFeedbackCell
                          api={row.api}
                          id={row.id}
                          manifestHash={row.manifestHash}
                          available={row.resultAvailable}
                          graders={row.graders}
                          grader={grader}
                        />
                      ) : (
                        <span className="evaluation-muted">—</span>
                      )}
                    </CollectionDetailCell>
                  ))}
                  <CollectionDetailCell label="Errors">
                    {row.error ? (
                      <ExperimentFailureCell
                        label={row.error}
                        onDiagnostics={() => open(row, "diagnostics")}
                      />
                    ) : (
                      <span className="evaluation-muted">—</span>
                    )}
                  </CollectionDetailCell>
                  {benchmarkHistory ? <CollectionDetailCell label="Started" column="started" priority="wide" className="evaluation-time-cell">
                    {row.startedAt ? <EvaluationTime value={row.startedAt} absolute /> : "—"}
                  </CollectionDetailCell> : null}
                </tr>
              );
            })}
            <EvaluationTableState
              columns={(showRunEvidence ? 15 : 14) + columns.length + Number(hasChat)}
              loading={loading || Boolean(benchmarkHistory?.loading)}
              empty={!tableRows.length}
            >
              {projectKey ? "No linked benchmarks match this project view." : "Run an experiment to evaluate or train a model."}
            </EvaluationTableState>
          </tbody>
        </table>
        {pagination}
      </div>
    </>
  );
}
