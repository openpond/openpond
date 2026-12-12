import { useEventCallback } from "../../../hooks/useEventCallback";
import { lazy, memo, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { MoreHorizontal } from "../../icons";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { WorkspaceCommandMenu } from "../../workspace/ui/WorkspaceFrame";
import { PanelHeaderMenu } from "../../workspace/dock/PanelHeaderMenu";
import { WorkspaceTabs } from "../../workspace/ui/WorkspaceTabs";
import { useCollectionWindow } from "../../workspace/ui/CollectionNextPage";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { RunCost, trainingSpend } from "./RunCosts";
import { BenchmarkModelCell, EvaluationTime } from "./EvaluationPresentation";
import type { ExperimentCollectionRecord } from "./experiment-collection-record";
import { experimentRecordRoute } from "./experiment-record-route";
import { ExperimentElapsed } from "./ExperimentIdentity";
import { HostedExperimentCost, LocalExperimentCost } from "./ExperimentCost";
import { ExperimentGraderResults, ExperimentPassCount } from "./ExperimentFeedbackCell";
import { useFollowRunLogs, useRunLogs } from "./logs/WorkspaceLogs";
import type { RunLogSource } from "./logs/workspace-log-sources";
import { EvidenceValue, Inspection } from "./ResultInspection";
import { emptyResultsComparison, emptyResultsHistorySelection, ResultsHistoryMemory, snapshotResultRun, type ResultsRunSnapshot } from "./results-history-memory";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { isProjectExecution, isProjectExperiment } from "./project-experiment-scope";
import { createWorkspaceApi, type WorkspaceApi } from "./workspace-api";
import { useCatalogVisible } from "./catalog-visibility";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { ResearchResultsFocus } from "./research-results-focus";
import { VerifiedResultsComparison, type ComparableResultsSnapshot } from "./VerifiedResultsComparison";
import { ResultsTrainingInspection } from "./ResultsTrainingInspection";
import { ResultsEvaluationInspection } from "./ResultsEvaluationInspection";
import { ResultsRunStatus, ResultsRunStatusCell, ResultsTrainingScores } from "./ResultsRunPresentation";
import { ResultRunOverview } from "./ResultRunOverview";
import { ProjectChatAttachmentCell, ProjectChatAttachmentHeading, ProjectWorkspaceSelection } from "../ProjectWorkspaceReference";
import { RetainedEvaluationInspection } from "./RetainedEvaluationInspection";
import { RetainedEvaluationManager } from "./RetainedEvaluationManager";
import { CatalogSourceIcon, CatalogStatusDot, CatalogText } from "../CatalogIndicators";
import { comparisonPanelId, retainedComparisonEntry, RetainedRunComparison, type ComparisonEntry } from "./RetainedRunComparison";
import { useLocalResourceDisplayName } from "./local-resource-display-name";
import type { TrainingOperationStatus } from "openpond-sdk/training";
import { isVisibleTrainingRequest, ResultsTrainingRequestRow } from "./ResultsTrainingRequests";
import { canStopHostedTraining, HostedTrainingStop } from "../HostedTrainingStop";
import { ErrorToast } from "../../common/ErrorToast";
import { LocalRunScore, matchesLocalRunSearch, ResultsLocalRunInspection, useResultsLocalRuns, type LocalReceiptRow } from "./ResultsLocalRuns";

const ResultsModificationInspection = lazy(() => import("./ResultsModificationInspection"));
const ignoreSubscription = () => () => {};
const getEmptySelection = () => emptyResultsHistorySelection;
const getEmptyComparison = () => emptyResultsComparison;
const historyTab = "history";
const compareTab = "compare";
const liveTab = "live";
const splitLabels = { train: "Train", validation: "Validation", test: "Test", frozen_eval: "Held-out" };

export type ResultsHistorySources = {
  local?: WorkspaceApi;
  hosted?: WorkspaceApi;
  isDenied?(row: ResultsRunSnapshot): boolean;
  deniedKey?: string;
};

export function ResultsHistory({
  rows,
  trainingRequests = [],
  route,
  navigate,
  loading,
  pagination,
  sources,
  allowLocalRuns = false,
}: {
  rows: ExperimentCollectionRecord[];
  trainingRequests?: TrainingOperationStatus[];
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  loading: boolean;
  pagination?: ReactNode;
  sources?: ResultsHistorySources;
  allowLocalRuns?: boolean;
}) {
  const projectScope = useProjectLearningScope();
  const { retainedEvaluations, sourceFolders, projectKey, owner, available } = useProjectMemberships();
  const displayLocalName = useLocalResourceDisplayName();
  const [manageRetained, setManageRetained] = useState<string | null>(null);
  const registrationScope = JSON.stringify([owner, projectKey]);
  const registrationConnection = sources?.local?.connection ?? sources?.hosted?.connection;
  const canManageRetained = Boolean(registrationConnection && available && projectKey?.startsWith("training:") &&
    (sourceFolders.some(folder => !folder.unavailable) || retainedEvaluations?.length));
  useEffect(() => { setManageRetained(null); }, [registrationScope]);
  const researchFocus = useContext(ResearchResultsFocus);
  const focus = researchFocus?.filterResults ? { model: researchFocus.resultsModel, benchmark: researchFocus.resultsBenchmark,
    clearModel: researchFocus.clearModel, clearBenchmark: researchFocus.clearBenchmark } : null;
  const panelVisible = useCatalogVisible();
  const logs = useRunLogs();
  const memory = useContext(ResultsHistoryMemory);
  const scopedKey = route.benchmarkId ? `${route.executionLocation}:${route.benchmarkId}` : null;
  const localRuns = useResultsLocalRuns(sources?.local, allowLocalRuns && panelVisible && !scopedKey);
  const [localSelection, setLocalSelection] = useState(emptyResultsHistorySelection);
  const [localComparison, setLocalComparison] = useState(emptyResultsComparison);
  const savedComparison = useSyncExternalStore(memory?.subscribe ?? ignoreSubscription, memory?.getComparison ?? getEmptyComparison);
  const comparison = memory ? savedComparison : localComparison;
  const setComparison = memory?.setComparison ?? setLocalComparison;
  const savedSelection = useSyncExternalStore(memory?.subscribe ?? ignoreSubscription, memory?.getSelection ?? getEmptySelection);
  const selection = memory ? savedSelection : localSelection;
  const { key, failed, ascending, kind, follow } = selection;
  const setSelection = memory?.setSelection ?? setLocalSelection;
  const idPrefix = useId();
  const table = useRef<HTMLDivElement>(null);
  const needsScrollRestore = useRef(true);
  const admittedScopedTab = useRef<string | null>(null);
  const { isDenied: deniedBySource, deniedKey } = sources ?? {};
  const configurationId = (row: ResultsRunSnapshot) => row.kind === "evaluation" ? row.modelProjectId :
    row.kind === "training" ? row.execution.job.modelProjectId : null;
  const isDenied = useCallback((row: ResultsRunSnapshot) => row.key === deniedKey || Boolean(deniedBySource?.(row)), [deniedBySource, deniedKey]);
  const canRead = (row: ResultsRunSnapshot) => !isDenied(row) && isProjectExperiment(projectScope, row);
  const tabs = selection.tabs.filter(canRead);
  const liveRows = new Map(rows.filter(canRead).map(row => [row.key, row]));
  const scopedRow = scopedKey ? liveRows.get(scopedKey) : undefined;
  const baseline = selection.baseline && canRead(selection.baseline)
    ? liveRows.get(selection.baseline.key) ?? selection.baseline : null;
  const matchesModel = (id?: string | null) => !focus?.model || Boolean(id && focus.model.ids.includes(id));
  const matchesBenchmark = (row: ExperimentCollectionRecord) => !focus?.benchmark ||
    row.kind === "evaluation" && row.location === focus.benchmark.location &&
      (row.id === focus.benchmark.id || row.sourceBenchmarkId === focus.benchmark.id);
  const visible = rows.filter(
    (row) => canRead(row) && row.kind !== "draft" &&
      matchesModel(configurationId(row)) &&
      matchesBenchmark(row) &&
      (kind === "all" || (kind === "methods" ? row.kind === "managed-modification" || row.kind === "modification" : row.kind === kind)) &&
      (!failed || row.error || ["failed", "budget_exhausted"].includes(row.status)),
  );
  const retainedRows = (retainedEvaluations ?? []).map(run => ({
    kind: "retained" as const, key: `retained:${run.id}`, id: run.id, run,
    name: `${displayLocalName(run.name)} (${run.kind})`, createdAt: run.retainedAt,
  }));
  const retainedByKey = new Map(retainedRows.map(row => [row.key, row]));
  const localRunsByKey = new Map(localRuns.rows.map(row => [row.key, row]));
  const workspaceSelection = useContext(ProjectWorkspaceSelection);
  const handledWorkspaceReference = useRef<typeof workspaceSelection>(null);
  const pickedNative = new Map(comparison.native.filter(canRead).map(row => [row.key, liveRows.get(row.key) ?? row]));
  const selectedEntries: ComparisonEntry[] = [...comparison.retained.flatMap(key => {
    const row = retainedByKey.get(key);
    return row ? [retainedComparisonEntry(row.run, displayLocalName(row.run.name))] : [];
  }), ...Array.from(pickedNative.values(), row => ({
    key: row.key, name: row.name || row.id,
    model: projectScope.hostedModelName(configurationId(row)) ?? row.modelId,
    split: row.kind === "evaluation" && row.datasetSplit ? splitLabels[row.datasetSplit] : undefined,
    location: row.location,
    reference: row.kind === "evaluation" || row.kind === "training" ?
      { kind: row.kind === "training" ? "run" as const : "benchmark" as const, location: row.location, id: row.id,
        sourceId: row.kind === "evaluation" ? row.sourceBenchmarkId : undefined } : undefined,
    ...nativeTestSet(row),
    role: runMethod(row),
    trainingCost: row.kind === "training" ? trainingSpend(row.execution.job) : undefined,
    coverage: row.kind === "evaluation" ? `${row.completed}/${row.total}` : undefined,
  })), ...(comparison.localRuns ?? []).flatMap(key => {
    const row = localRunsByKey.get(key);
    return row ? [{ key, name: row.name, model: row.run.model ?? row.run.method, testSet: row.run.split,
      split: row.run.split, location: "local" as const, role: "Exploratory run", metrics: row.run.metrics }] : [];
  })];
  const pickedKeys = new Set(selectedEntries.map(row => row.key));
  const paired = pickedKeys.size === 2 ? Array.from(pickedNative.values()) : [];
  const pairedBaseline = comparableRun(paired[0]) ? paired[0] : null;
  const candidateSnapshot = comparableRun(paired[1]) ? paired[1] : null;
  function snapshotSource(row: ResultsRunSnapshot | null) {
    if (!row) return undefined;
    const api = sources?.[row.location];
    if (api && row.kind === "evaluation" && row.installationRead && row.raw.location === "local") {
      return createWorkspaceApi(api.connection, { teamId: row.raw.value.teamId, accountKey: api.accountKey,
        projectId: null, executionLocation: "local" });
    }
    if (api && row.kind === "training" && row.executionProjectId !== api.projectId) {
      return createWorkspaceApi(api.connection, { teamId: api.teamId, actorId: api.actorId,
        accountKey: api.accountKey, projectId: row.executionProjectId ?? null });
    }
    return api;
  }
  const pairedApi = snapshotSource(pairedBaseline);
  const baselineApi = snapshotSource(baseline);
  const candidateApi = snapshotSource(candidateSnapshot);
  const pairedCandidate = candidateSnapshot && candidateApi
    ? { ...candidateSnapshot, api: candidateApi } : undefined;
  const query = route.query.trim().toLowerCase();
  const receiptFocus = focus?.benchmark?.location === "local-run" ? focus.benchmark.id : null;
  const localRunRows = !failed && !focus?.model && (!focus?.benchmark || receiptFocus) && (kind === "all" || kind === "evaluation" || kind === "local-run")
    ? localRuns.rows.filter(row => (!receiptFocus || row.key === receiptFocus) && matchesLocalRunSearch(row, query)) : [];
  const history = [...visible, ...retainedRows.filter(({ run, name }) =>
    !scopedKey && !failed && (kind === "all" || kind === "evaluation") && matchesModel(run.model?.projectId) &&
    (!focus?.benchmark || focus.benchmark.location === "retained" && run.panelHash === focus.benchmark.id) &&
    (!query || `${name} ${run.name} ${run.jobId} ${run.origin} ${run.tasksetId} ${run.model?.name ?? ""}`.toLowerCase().includes(query))
  )];
  const requests = !scopedKey && !failed && (kind === "all" || kind === "training") && !focus?.benchmark && !focus?.model
    ? trainingRequests.filter(operation => isVisibleTrainingRequest(operation) &&
      (!query || `${operation.request.name} ${operation.id}`.toLowerCase().includes(query))) : [];
  const runHistory = [...history, ...localRunRows, ...requests.map(operation => ({ kind: "training-request" as const,
    key: `training-request:${operation.id}`, createdAt: operation.createdAt, operation }))]
    .sort((a, b) => (ascending ? 1 : -1) * runStart(a).localeCompare(runStart(b)) || a.key.localeCompare(b.key));
  const { visible: historyWindow, nextPage: moreFromMemory } = useCollectionWindow(runHistory, memory?.scroll.rows);
  const historyEntry = { value: historyTab, label: "Evals", pinned: true };
  const tabRows = tabs.map(tab => liveRows.get(tab.key) ?? tab);
  const nameCounts = new Map<string, number>();
  for (const row of tabRows) nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);
  const tabItems: { value: string; label: string; title?: string; closable?: boolean; pinned?: boolean }[] = [historyEntry, ...tabRows.map(row => {
    const label = (nameCounts.get(row.name) ?? 0) > 1 ? `${row.id.slice(-6)} ${row.name}` : row.name || row.id;
    return { value: row.key, label, title: `${row.name || row.id} (${row.id})`, closable: true };
  })];
  // Compare is opened from the view menu and then lives as a closable tab, so the tab row is hidden until there is more than Evals.
  if ((scopedKey ?? key) === compareTab) tabItems.splice(1, 0, { value: compareTab, label: selectedEntries.length ? `Compare (${selectedEntries.length})` : "Compare", closable: true });
  const retainedTabs = retainedRows.filter(row => selection.retainedTabs.includes(row.key));
  for (const row of retainedTabs) tabItems.push({ value: row.key, label: row.name, title: row.run.jobId, closable: true });
  const localTabs = localRuns.rows.filter(row => selection.localRunTabs.includes(row.key));
  for (const row of localTabs) tabItems.push({ value: row.key, label: row.name, title: row.id, closable: true });
  if (scopedKey && scopedKey !== deniedKey && !tabItems.some(tab => tab.value === scopedKey)) {
    tabItems.push({ value: scopedKey, label: scopedRow?.name || "Benchmark run", closable: true });
  }
  const latest = visible.find(row => row.status === "running") ?? visible.find(row =>
    ["queued", "starting", "admitting", "provisioning", "preparing", "stopping", "cancelling", "reconciling"].includes(row.status));
  if (latest || follow) tabItems.splice(2, 0, { value: liveTab, label: "Live", closable: follow && !latest });
  const requestedTab = scopedKey ?? key;
  const active = tabItems.find(tab => tab.value === requestedTab)?.value ?? historyTab;
  const snapshot = tabs.find(tab => tab.key === active);
  const snapshotApi = snapshotSource(snapshot ?? null);
  const remembered = snapshot && snapshotApi ? { ...snapshot, api: snapshotApi } : undefined;
  const selected = active === liveTab ? latest : liveRows.get(active) ?? remembered;
  const selectedRetained = retainedTabs.find(row => row.key === active);
  const selectedLocal = localTabs.find(row => row.key === active);
  useEffect(() => {
    const reference = workspaceSelection?.reference;
    if (!reference || workspaceSelection === handledWorkspaceReference.current || reference.kind !== "run" || reference.location !== "retained") return;
    const selectedKey = `retained:${reference.id}`;
    if (!retainedEvaluations?.some(run => run.id === reference.id)) return;
    handledWorkspaceReference.current = workspaceSelection;
    setSelection(previous => ({ ...previous, key: selectedKey,
      retainedTabs: previous.retainedTabs.includes(selectedKey) ? previous.retainedTabs : [...previous.retainedTabs, selectedKey] }));
  }, [workspaceSelection, retainedEvaluations, setSelection]);
  const retainedRun = selectedRetained ? rows.find(row => row.kind === "training" &&
    row.id === selectedRetained.run.jobId && canRead(row) &&
    (!selectedRetained.run.model || row.execution.job.modelProjectId === selectedRetained.run.model.projectId)) : undefined;
  const retainedLogs = retainedRun ? runLogSource(retainedRun) : null;
  const title = active === historyTab || active === compareTab ? undefined : selectedLocal?.name || selectedRetained?.name || selected?.name || selected?.id || (active === liveTab ? "Live runs" : "Benchmark run");
  const source = panelVisible && selected?.kind === "training" ? runLogSource(selected) : null;
  useFollowRunLogs(source, "results");

  useLayoutEffect(() => {
    if (!deniedBySource && !deniedKey) return;
    setSelection(previous => {
      const tabs = previous.tabs.filter(tab => !isDenied(tab));
      const baseline = previous.baseline && isDenied(previous.baseline) ? null : previous.baseline;
      const key = previous.tabs.some(tab => tab.key === previous.key && isDenied(tab)) ? null : previous.key;
      return tabs.length === previous.tabs.length && baseline === previous.baseline && key === previous.key
        ? previous : { ...previous, tabs, baseline, key };
    });
  }, [deniedBySource, deniedKey, isDenied, setSelection]);

  useLayoutEffect(() => {
    if (needsScrollRestore.current && active === historyTab && memory && table.current &&
        (!loading || table.current.scrollHeight - table.current.clientHeight >= memory.scroll.top)) {
      table.current.scrollTo(memory.scroll.left, memory.scroll.top);
      needsScrollRestore.current = false;
    }
  }, [active, historyWindow.length, loading, memory]);
  useLayoutEffect(() => {
    if (!scopedRow || admittedScopedTab.current === scopedRow.key) return;
    admittedScopedTab.current = scopedRow.key;
    setSelection(previous => ({ ...previous, key: scopedRow.key, tabs: rememberRun(previous.tabs, scopedRow) }));
  }, [scopedRow, setSelection]);
  useLayoutEffect(() => {
    if (!scopedKey && memory?.focusTab) {
      document.getElementById(`${idPrefix}-${memory.focusTab}`)?.focus({ preventScroll: true });
      memory.focusTab = null;
    }
  }, [idPrefix, memory, scopedKey]);

  function focusTab(value: string) {
    requestAnimationFrame(() => document.getElementById(`${idPrefix}-${value}`)?.focus({ preventScroll: true }));
  }
  function leaveScopedRun(value: string) {
    if (!scopedKey || value === scopedKey) return;
    if (memory) memory.focusTab = value;
    navigate({ ...route, benchmarkId: undefined, executionLocation: undefined, passId: undefined, caseKey: undefined });
  }
  function selectTab(value: string) {
    const matchingPanels = value === compareTab && comparison.mode === "discover" && (focus?.model || focus?.benchmark) ? new Set(retainedRows
      .filter(({ run }) => matchesModel(run.model?.projectId) &&
        (!focus.benchmark || focus.benchmark.location === "retained" && focus.benchmark.id === run.panelHash))
      .map(({ run }) => comparisonPanelId(run))) : null;
    setSelection(previous => ({ ...previous, key: value === historyTab ? null : value,
      comparisonPanel: matchingPanels?.size === 1 ? [...matchingPanels][0]! : previous.comparisonPanel }));
    leaveScopedRun(value);
  }
  function closeTab(value: string) {
    const index = tabItems.findIndex(tab => tab.value === value);
    const adjacent = tabItems[index + 1]?.value ?? tabItems[index - 1]?.value ?? historyTab;
    const next = adjacent === compareTab ? historyTab : adjacent;
    setSelection(previous => ({ ...previous,
      key: active === value ? next === historyTab ? null : next : previous.key,
      follow: value === liveTab ? false : previous.follow,
      tabs: previous.tabs.filter(tab => tab.key !== value),
      retainedTabs: previous.retainedTabs.filter(tab => tab !== value),
      localRunTabs: previous.localRunTabs.filter(tab => tab !== value),
    }));
    if (scopedKey === value) leaveScopedRun(next);
  }
  function select(row: typeof history[number] | LocalReceiptRow) {
    setSelection(previous => row.kind === "local-run" ? { ...previous, key: row.key,
      localRunTabs: previous.localRunTabs.includes(row.key) ? previous.localRunTabs : [...previous.localRunTabs, row.key],
    } : row.kind === "retained" ? { ...previous, key: row.key,
      retainedTabs: previous.retainedTabs.includes(row.key) ? previous.retainedTabs : [...previous.retainedTabs, row.key],
    } : { ...previous, key: row.key, tabs: rememberRun(previous.tabs, row) });
    focusTab(row.key);
  }
  function compare(row: typeof retainedRows[number]) {
    setComparison(previous => ({ ...previous, mode: "discover" }));
    setSelection(previous => ({ ...previous, key: compareTab, comparisonPanel: comparisonPanelId(row.run) }));
    leaveScopedRun(compareTab);
    focusTab(compareTab);
  }
  function nativeTestSet(row: ResultsRunSnapshot) {
    if (row.kind !== "evaluation") return { testSet: "—" };
    const benchmark = row.sourceBenchmarkId ?? row.id;
    return {
      testSet: projectScope.benchmarkName(row.location, benchmark) ?? `Evaluation set (${row.dataset.contentHash.slice(0, 6)})`,
      testDetails: `${row.dataset.id}, revision ${row.dataset.revision} · ${row.dataset.contentHash}`,
    };
  }
  function pick(row: typeof history[number] | LocalReceiptRow) {
    setComparison(previous => {
      if (row.kind === "local-run") return { ...previous, mode: "selected",
        localRuns: [...new Set([...(previous.localRuns ?? []), row.key])],
      };
      const retained = row.kind === "retained" && !previous.retained.includes(row.key) ? [...previous.retained, row.key] : previous.retained;
      const native = row.kind !== "retained" && !previous.native.some(item => item.key === row.key)
        ? [...previous.native, snapshotResultRun(row)] : previous.native;
      return { ...previous, retained, native, mode: "selected" };
    });
  }
  function unpick(key: string) {
    setComparison(previous => ({ ...previous,
      retained: previous.retained.filter(item => item !== key),
      native: previous.native.filter(item => item.key !== key),
      localRuns: (previous.localRuns ?? []).filter(item => item !== key),
    }));
  }
  function inspectComparison(key: string) {
    const row = retainedByKey.get(key) ?? liveRows.get(key) ?? localRunsByKey.get(key);
    if (row) {
      select(row);
      return;
    }
    const snapshot = pickedNative.get(key);
    if (!snapshot) return;
    setSelection(previous => ({ ...previous, key, tabs: [...previous.tabs.filter(item => item.key !== key), snapshot] }));
    focusTab(key);
  }
  const toggleRun = useEventCallback((key: string, checked: boolean) => {
    if (!checked) return unpick(key);
    const row = historyWindow.find(item => item.key === key);
    if (row && row.kind !== "training-request") pick(row);
  });
  function checkRun(row: typeof history[number] | LocalReceiptRow) {
    return <RunCheckbox rowKey={row.key} name={row.name || row.id} checked={pickedKeys.has(row.key)} onChange={toggleRun} />;
  }
  function returnToHistory(restoreRow = false) {
    selectTab(historyTab);
    if (!restoreRow || scopedKey || !active) {
      focusTab(historyTab);
      return;
    }
    requestAnimationFrame(() => {
      const row = table.current?.querySelector<HTMLElement>(`[data-result-key="${CSS.escape(active)}"]`);
      (row ?? document.getElementById(`${idPrefix}-${historyTab}`))?.focus({ preventScroll: true });
    });
  }
  function open(row: ExperimentCollectionRecord) {
    navigate(experimentRecordRoute(row, route));
  }
  return (
    <>
      {tabItems.length > 1 && <div className="results-navigation">
        <WorkspaceTabs className="results-tabs" label="Results tabs" value={active} tabs={tabItems}
          idPrefix={idPrefix} onSelect={selectTab} onClose={closeTab} />
      </div>}
      <PanelHeaderMenu actions={[
        ...([["all", "All runs"], ["evaluation", "Benchmarks and evaluations"], ["training", "Training"], ["methods", "Model modifications"],
          ...(allowLocalRuns ? [["local-run", "Local exploratory runs"]] : [])] as const).map(([value, label]) => ({
          id: `kind-${value}`, label, section: "Show", active: kind === value,
          action: () => setSelection(previous => ({ ...previous, kind: value })) })),
        { id: "compare", section: "Actions", label: selectedEntries.length ? `Compare runs (${selectedEntries.length})` : "Compare runs", action: () => selectTab(compareTab) },
        { id: "failures", section: "Actions", label: "Show failed runs only", active: failed,
          action: () => setSelection(previous => ({ ...previous, failed: !previous.failed })) },
        { id: "follow", section: "Actions", label: "Follow live", active: follow,
          action: () => {
            setSelection(previous => ({ ...previous, follow: !previous.follow, key: previous.follow ? null : liveTab }));
            if (!follow) focusTab(liveTab);
          } },
        { id: "comparisons", section: "Actions", label: "Comparison review",
          action: () => navigate(modelsLocation("evaluations", null, { area: route.area, projectId: route.projectId, collection: "comparisons", query: route.query })) },
        ...(canManageRetained ? [{ id: "retained", section: "Actions", label: "Manage retained evaluations",
          action: () => setManageRetained(registrationScope) }] : []),
      ]} />
      {manageRetained === registrationScope && canManageRetained && registrationConnection &&
        <RetainedEvaluationManager connection={registrationConnection} onClose={() => setManageRetained(null)} />}
      {active === compareTab && <section className="results-comparison" role="tabpanel" id={`${idPrefix}-${compareTab}-panel`}
        aria-labelledby={`${idPrefix}-${compareTab}`}>
        <RetainedRunComparison runs={retainedEvaluations ?? []} panelId={selection.comparisonPanel}
          selected={comparison.mode === "selected" ? selectedEntries : null}
          onSelectPanel={value => setSelection(previous => ({ ...previous, comparisonPanel: value }))}
          onInspect={inspectComparison}
          onSelect={key => { const row = retainedByKey.get(key); if (row) pick(row); }}
          onRemove={unpick} onAdd={() => returnToHistory()}
          onDiscover={() => setComparison(previous => ({ ...previous, mode: "discover" }))}
          onOpenSaved={() => navigate(modelsLocation("evaluations", null, { area: route.area, projectId: route.projectId, collection: "comparisons", query: route.query }))} />
        {comparison.mode === "selected" && pairedBaseline && pairedCandidate &&
          pairedApi && <div className="results-history-scroll verified-results-comparison">
            <VerifiedResultsComparison key={JSON.stringify([pairedBaseline.key, pairedCandidate.key])}
              baseline={pairedBaseline} baselineApi={pairedApi} candidate={pairedCandidate} />
          </div>}
      </section>}
      {active === historyTab && selectedEntries.length > 0 && <div className="results-selection-bar" role="status">
        <span>{selectedEntries.length} selected</span>
        <button type="button" className="training-button" onClick={() => selectTab(compareTab)}>Compare</button>
        <button type="button" className="training-button secondary" onClick={() => { for (const key of [...pickedKeys]) unpick(key); }}>Clear</button>
      </div>}
      <div className="results-inspection-frame" hidden={active === compareTab}>
      <Inspection
        title={title}
        close={() => returnToHistory(true)}
        open={selected && selected.kind !== "managed-modification" ? () => open(selected) : undefined}
        tabs={{ historyId: `${idPrefix}-${historyTab}`, selectedId: active === historyTab ? null : `${idPrefix}-${active}`,
          canShowHistoryBeside: !scopedKey }}
        list={<>
          {focus && (focus.model || focus.benchmark) && <div className="inspection-actions results-scope-filters" aria-label="Selected resources">
            {focus.model && <button type="button" title={focus.model.name} onClick={focus.clearModel}
              aria-label={`Clear model filter: ${focus.model.name}`}>{focus.model.name} ×</button>}
            {focus.benchmark && <button type="button" title={focus.benchmark.name} onClick={focus.clearBenchmark}
              aria-label={`Clear benchmark filter: ${focus.benchmark.name}`}>{focus.benchmark.name} ×</button>}
          </div>}
          {baseline && (
            <div className="inspection-actions">
              <span>Baseline {baseline.name || baseline.id}. Select another run to compare.</span>
              <button type="button" onClick={() => setSelection(previous => ({ ...previous, baseline: null }))}>Clear baseline</button>
            </div>
          )}
          {localRuns.hasErrors && <ErrorToast error="Some local run receipts could not be read." />}
          <div className="training-table-wrap results-history-scroll" ref={table} onScroll={event => {
            if (memory && !needsScrollRestore.current) {
              memory.scroll.top = event.currentTarget.scrollTop;
              memory.scroll.left = event.currentTarget.scrollLeft;
              memory.scroll.rows = memory.scroll.top ? historyWindow.length : 0;
            }
          }}>
            <table className="training-data-table results-history-table" aria-label="Run results">
              <TechnicalTableHead>
                <tr>
                  <ProjectChatAttachmentHeading />
                  <th className="results-run-selection"><span className="sr-only">Select run</span></th>
                  <th className="results-run-name">Run</th>
                  <th className="results-status">Status</th>
                  <th className="results-eval" scope="col" title="Evaluation metric or pass count">Eval</th>
                  <th className="results-cost" title="Recorded run cost">Cost</th>
                  <th className="results-model-name">Model</th>
                  <th className="results-started" aria-sort={ascending ? "ascending" : "descending"}>
                    <button className="results-date-sort" type="button" onClick={() => setSelection(previous => ({ ...previous, ascending: !previous.ascending }))}>
                      Started <span className="sort-arrow" aria-hidden="true">{ascending ? "↑" : "↓"}</span>
                    </button>
                  </th>
                </tr>
              </TechnicalTableHead>
              <tbody>
                {historyWindow.map((row) => row.kind === "training-request" ? <ResultsTrainingRequestRow key={row.key}
                  operation={row.operation} api={sources?.hosted} /> : row.kind === "local-run" ? (
                  <tr key={row.key} data-result-key={row.key} tabIndex={0} aria-selected={active === row.key}
                    onClick={() => select(row)} onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        const next = event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                        if (next instanceof HTMLTableRowElement && next.hasAttribute("tabindex")) next.focus();
                      } else if (event.key === "Enter" || event.key === " ") select(row);
                      else return;
                      event.preventDefault();
                    }}>
                    <ProjectChatAttachmentCell label={row.name} />
                    {checkRun(row)}
                    <td className="results-run-name"><div className="catalog-named-cell"><CatalogSourceIcon location="local" label="Local exploratory run" />
                      <CatalogText compact label={row.name} /></div></td>
                    <td><span className="results-run-status"><CatalogStatusDot label="Complete" text="Complete" tone="positive" /></span></td>
                    <td className="results-run-score"><LocalRunScore metric={row.run.metrics[0]!} /></td>
                    <td className="results-cost"><RunCost receipt={row.run} /></td>
                    <td className="results-model-name"><BenchmarkModelCell names={[row.run.model ?? row.run.method]} /></td>
                    <td><RunStarted start={row.run.startedAt} end={row.run.finishedAt} /></td>
                  </tr>
                ) : row.kind === "retained" ? (
                  <tr key={row.key} data-result-key={row.key} tabIndex={0} aria-selected={active === row.key}
                    onClick={() => select(row)} onKeyDown={event => {
                      if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                        event.preventDefault();
                        select(row);
                      }
                    }}>
                    <ProjectChatAttachmentCell label={row.name} reference={{ kind: "run", location: "retained", id: row.id }} />
                    {checkRun(row)}
                    <td className="results-run-name"><div className="catalog-named-cell"><CatalogSourceIcon location="retained" />
                      <CatalogText compact label={row.name} /></div></td>
                    <td><span className="results-run-status"><CatalogStatusDot label={`Complete, ${row.run.scored} of ${row.run.total} tasks scored`}
                      text="Complete" tone="positive" /></span></td>
                    <td className="results-run-score" title={row.run.kind === "baseline" ? "Baseline score" : "Evaluation score"}>
                      {row.run.meanScore.toFixed(3)}
                    </td>
                    <td>—</td>
                    <td className="results-model-name">{row.run.model ? <CatalogText compact label={row.run.kind === "baseline" ? `Comparator for ${row.run.model.name}` : row.run.model.name}
                      shortLabel={row.run.model.name} /> : "—"}</td>
                    <td>—</td>
                  </tr>
                ) : (
                  <tr
                    key={row.key}
                    data-result-key={row.key}
                    tabIndex={0}
                    aria-selected={selected?.key === row.key}
                    onClick={() => select(row)}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        const next = event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                        if (next instanceof HTMLTableRowElement && next.hasAttribute("tabindex")) next.focus();
                      } else if (event.key === "Enter" && event.shiftKey && row.kind !== "managed-modification") open(row);
                      else if (event.key === "Enter" || event.key === " ") select(row);
                      else return;
                      event.preventDefault();
                    }}
                  >
                    <ProjectChatAttachmentCell label={row.name || row.id} reference={row.kind === "evaluation" || row.kind === "training" ?
                      { kind: row.kind === "training" ? "run" : "benchmark", location: row.location, id: row.id,
                        sourceId: row.kind === "evaluation" ? row.sourceBenchmarkId : undefined } : undefined} />
                    {checkRun(row)}
                    <td className="results-run-name"><div className="catalog-named-cell">
                      <CatalogSourceIcon location={row.location} label={`${row.location === "local" ? "Local" : "Hosted"} ${runMethod(row)}`} />
                      <CatalogText compact label={row.name || row.id} /></div></td>
                    <ResultsRunStatusCell run={row} />
                    {row.kind === "training" ? <ResultsTrainingScores run={row} open={() => select(row)} /> :
                      <td className="results-run-score">{row.kind === "evaluation" ? <ExperimentPassCount run={row} label /> : "—"}</td>}
                    <td className="results-cost"><RunCost row={row} /></td>
                    <td className="results-model-name"><BenchmarkModelCell names={[projectScope.hostedModelName(configurationId(row)) ?? row.modelId]} /></td>
                    <td><div className="results-run-started">
                      <RunStarted start={row.startedAt} end={row.completedAt} active={row.status === "running"} />
                      {row.kind === "training" && row.api.actorId && canStopHostedTraining(row.execution.job) &&
                        <span onClick={event => event.stopPropagation()}>
                          <HostedTrainingStop api={row.api} job={row.execution.job} compactLabel={row.name || row.id} />
                        </span>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!runHistory.length && (
              <p role="status">
                {loading || localRuns.loading ? "Loading runs…" : pagination ? "No runs match in the loaded history."
                  : focus?.model || focus?.benchmark ? "No runs match the selected resources."
                  : projectScope.projectKey ? "No runs linked to this project match this view." : "No matching runs."}
              </p>
            )}
            {!runHistory.length && !loading && focus && (focus.model || focus.benchmark) &&
              <button className="training-text-button" type="button" onClick={() => {
                focus.clearModel();
                focus.clearBenchmark();
              }}>Show all project runs</button>}
            {loading && history.length > 0 ? <p role="status" className="training-muted">Loading more run sources…</p> : null}
            {moreFromMemory ?? pagination}
          </div>
        </>}
      >
        {active !== historyTab && active !== compareTab && !selected && !selectedRetained && !selectedLocal && <p role="status">{loading ? "Loading run…" : active === liveTab ? "No matching active runs." : "This run is unavailable."}</p>}
        {selectedLocal && <ResultsLocalRunInspection key={selectedLocal.key} run={selectedLocal.run} />}
        {selectedRetained &&
          <RetainedEvaluationInspection key={selectedRetained.key} run={selectedRetained.run} api={sources?.local}
            compare={() => compare(selectedRetained)}
            openLogs={logs && retainedLogs ? { teamId: retainedLogs.api.teamId, open: () => logs.open(retainedLogs) } : undefined} />}
        {selected && (
          <>
            <ResultRunOverview fields={[
              { label: "Status", value: <ResultsRunStatus run={selected} /> },
              ...(selected.startedAt && (selected.completedAt || selected.status === "running") ? [
                { label: "Elapsed", value: <ExperimentElapsed start={selected.startedAt} end={selected.completedAt} active={selected.status === "running"} /> },
              ] : []),
              { label: "Method", value: runMethod(selected) },
              { label: "Model", value: <CatalogText label={projectScope.hostedModelName(configurationId(selected)) ?? selected.modelId} /> },
              { label: "Source", value: selected.location === "local" ? "Local" : "Hosted" },
              ...(selected.kind === "evaluation" ? [{ label: "Completed", value: `${selected.completed} / ${selected.total}` }] : []),
              ...(selected.kind === "evaluation" && selected.datasetSplit ? [{ label: "Split", value: splitLabels[selected.datasetSplit] }] : []),
              ...(selected.kind === "training" ? [{ label: "Progress", value: `${Math.round(selected.execution.job.progress * 100)}%` }] : []),
            ]} actions={<>
              {logs && source && <button type="button" className="training-text-button" onClick={() => logs.open(source)}>Open logs</button>}
              {(!baseline || baseline.key === selected.key) && <WorkspaceCommandMenu label="Run detail actions" icon={<MoreHorizontal size={16} />} actions={[
                { id: "baseline", label: "Use as comparison baseline", action: () => {
                  setSelection(previous => ({ ...previous, baseline: snapshotResultRun(selected) }));
                  returnToHistory();
                } },
              ]} />}
            </>} />
            {baseline && baseline.key !== selected.key && (
              <>
                {comparableRun(baseline) && comparableRun(selected) && baselineApi &&
                  <VerifiedResultsComparison key={JSON.stringify([baseline.key, selected.key])} baseline={baseline}
                    baselineApi={baselineApi} candidate={selected} />}
                <RunComparison baseline={baseline} candidate={selected} />
              </>
            )}
            {selected.error && <p>{selected.error}</p>}
            {selected.kind === "evaluation" && (
              <>
                <ExperimentGraderResults run={selected} />
                <ResultsEvaluationInspection key={`${selected.api.key}:${selected.key}`} run={selected} route={route} navigate={navigate}
                  onOpenRun={isProjectExecution(projectScope, selected.executionProjectId)
                    ? record => { select(record); leaveScopedRun(record.key); } : undefined}
                  onOpenGrader={release => navigate(modelsLocation("graders", null, {
                    area: route.area, projectId: route.projectId, resourceId: release.id, revision: release.revision,
                    contentHash: release.contentHash, executionLocation: "hosted",
                  }))} />
              </>
            )}
            {selected.kind === "training" && <ResultsTrainingInspection key={selected.key} run={selected} route={route} navigate={navigate} />}
            {(selected.kind === "managed-modification" || selected.kind === "modification") && (
              <Suspense fallback={<p role="status">Loading modification evidence…</p>}>
                <ResultsModificationInspection key={`${selected.api.key}:${selected.key}`} run={selected} onOpenControls={() => open(selected)} />
              </Suspense>
            )}
            <details className="results-provenance">
              <summary>Provenance</summary>
              <dl className="result-binding-list">
                <dt>Execution</dt><dd><code>{selected.id}</code></dd>
                {selected.kind === "evaluation" && <>
                  <dt>Execution fingerprint</dt><dd><code>{selected.manifestHash}</code></dd>
                  {selected.packageHash && <><dt>Package fingerprint</dt><dd><code>{selected.packageHash}</code></dd></>}
                </>}
                {selected.dataset && <>
                  <dt>{selected.kind === "evaluation" ? "Test set" : "Training dataset"}</dt><dd>{selected.dataset.id}</dd>
                  <dt>Revision</dt><dd>{selected.dataset.revision}</dd>
                  <dt>Dataset fingerprint</dt><dd><code>{selected.dataset.contentHash}</code></dd>
                </>}
              </dl>
              {selected.graders.map(grader => <dl key={grader.id} className="result-binding-list">
                  <dt>Grader</dt><dd>{grader.name ?? grader.feedbackKey}</dd>
                  <dt>Version</dt><dd>{grader.version}</dd>
                  <dt>Fingerprint</dt><dd><code>{grader.contentHash}</code></dd>
                  {grader.release && <><dt>Published revision</dt><dd>{grader.release.revision}</dd>
                    <dt>Release fingerprint</dt><dd><code>{grader.release.contentHash}</code></dd></>}
              </dl>)}
              {selected.kind === "evaluation" && <dl className="result-binding-list">
                <dt>Recorded cost</dt><dd>{selected.raw.location === "hosted" ?
                  <HostedExperimentCost api={selected.api} run={selected.raw.value} /> :
                  <LocalExperimentCost api={selected.api} run={selected.raw.value} />}</dd>
                <dt>Spending limit</dt><dd>USD {selected.maximumCostUsd}</dd>
              </dl>}
            </details>
          </>
        )}
      </Inspection>
      </div>
      {tabItems.filter(tab => tab.value !== active && tab.value !== historyTab).map(tab => (
        <div key={tab.value} hidden role="tabpanel" id={`${idPrefix}-${tab.value}-panel`} aria-labelledby={`${idPrefix}-${tab.value}`} />
      ))}
    </>
  );
}

const RunCheckbox = memo(function RunCheckbox({ rowKey, name, checked, onChange }: {
  rowKey: string; name: string; checked: boolean; onChange: (key: string, checked: boolean) => void;
}) {
  return <td className="results-run-selection"><input type="checkbox" checked={checked}
    aria-label={`Select ${name} for comparison`} onClick={event => event.stopPropagation()}
    onChange={event => onChange(rowKey, event.currentTarget.checked)} /></td>;
});

const RunStarted = memo(function RunStarted({ start, end, active = false }: {
  start?: string | null; end?: string | null; active?: boolean;
}) {
  if (!start) return <>—</>;
  return <span className="results-start-time"><EvaluationTime value={start} absolute />
    {(end || active) && <span className="results-duration"> (<ExperimentElapsed start={start} end={end} active={active} />)</span>}</span>;
});

function runStart(row: ExperimentCollectionRecord | { kind: "retained" | "training-request" | "local-run"; createdAt: string }) {
  return "startedAt" in row ? row.startedAt ?? row.createdAt : row.createdAt;
}

function rememberRun(tabs: ResultsRunSnapshot[], row: ExperimentCollectionRecord) {
  const snapshot = snapshotResultRun(row);
  return tabs.some(tab => tab.key === row.key) ? tabs.map(tab => tab.key === row.key ? snapshot : tab) : [...tabs, snapshot];
}

function comparableRun<T extends ResultsRunSnapshot>(row: T | undefined): row is Extract<T, ComparableResultsSnapshot> {
  return row?.kind === "evaluation" || row?.kind === "training";
}

function runMethod(row: ResultsRunSnapshot) {
  switch (row.kind) {
    case "training": return row.execution.method?.replaceAll("_", " ") ?? "Training";
    case "managed-modification": return row.execution.method.replaceAll("_", " ");
    case "modification": return "Model modification";
    case "evaluation": return row.policyKind.replace(/^hosted_/, "").replaceAll("_", " ");
    default: return "Draft";
  }
}

function runLogSource(row: ExperimentCollectionRecord): RunLogSource | null {
  if (row.kind === "evaluation") return { api: row.api, id: row.id, manifestHash: row.manifestHash, label: row.name,
    executionProjectId: row.executionProjectId, modelProjectId: row.modelProjectId,
    sourceBenchmarkId: row.sourceBenchmarkId };
  if (row.kind === "training") return {
    kind: "training", api: row.api, id: row.id, label: row.name, manifestHash: row.execution.job.submissionHash,
    modelProjectId: row.execution.job.modelProjectId, executionProjectId: row.executionProjectId,
  };
  return null;
}

function RunComparison({
  baseline,
  candidate,
}: {
  baseline: ResultsRunSnapshot;
  candidate: ExperimentCollectionRecord;
}) {
  const fields: [string, (row: ResultsRunSnapshot) => unknown][] = [
    ["Execution", (row) => row.id],
    ["Source", (row) => row.location],
    ["Method", (row) => (row.kind === "training" ? row.execution.method : row.kind)],
    ["Outcome", (row) => row.status],
    ["Model", (row) => row.modelId],
    ["Dataset", (row) => row.dataset],
    ["Graders", (row) => (row.graders.length ? row.graders : null)],
    [
      "Completed tasks",
      (row) => (row.kind === "evaluation" ? `${row.completed}/${row.total}` : null),
    ],
  ];
  if (baseline.kind === "training" || candidate.kind === "training") {
    fields.push(["Training cost", row => row.kind === "training" ? trainingSpend(row.execution.job)?.detail : null]);
  }
  return (
    <div className="training-table-wrap">
      <table className="training-data-table run-comparison">
        <caption>Recorded inputs and outcomes</caption>
        <thead>
          <tr>
            <th>Field</th>
            <th>Baseline</th>
            <th>Candidate</th>
          </tr>
        </thead>
        <tbody>
          {fields.map(([label, read]) => {
            const a = read(baseline),
              b = read(candidate);
            return (
              <tr key={label}>
                <th scope="row">
                  {label}
                  {a != null && b != null && JSON.stringify(a) !== JSON.stringify(b) && (
                    <small> · differs</small>
                  )}
                </th>
                <td>
                  <EvidenceValue value={a} />
                </td>
                <td>
                  <EvidenceValue value={b} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
