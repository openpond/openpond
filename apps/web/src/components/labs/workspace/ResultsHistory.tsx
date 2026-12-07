import { useContext, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { MoreHorizontal } from "../../icons";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { WorkspaceCommandMenu } from "../../workspace/ui/WorkspaceFrame";
import { WorkspaceTabs } from "../../workspace/ui/WorkspaceTabs";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { EvaluationStatus, EvaluationTime } from "./EvaluationPresentation";
import type { ExperimentCollectionRecord } from "./experiment-collection-record";
import { experimentRecordRoute } from "./experiment-record-route";
import { experimentElapsed, useExperimentClock } from "./ExperimentIdentity";
import { ExperimentCost, HostedExperimentCost, LocalExperimentCost } from "./ExperimentCost";
import { ExperimentGraderResults, ExperimentPassCount } from "./ExperimentFeedbackCell";
import { useFollowRunLogs, useRunLogs, type LogSource } from "./logs/WorkspaceLogs";
import { EvidenceValue, Inspection } from "./ResultInspection";
import { DropdownSelect } from "../../DropdownSelect";
import { emptyResultsHistorySelection, ResultsHistoryMemory, snapshotResultRun, type ResultsRunSnapshot } from "./results-history-memory";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { isProjectExperiment } from "./project-experiment-scope";
import type { WorkspaceApi } from "./workspace-api";
import { useCatalogVisible } from "./catalog-visibility";

const ignoreSubscription = () => () => {};
const getEmptySelection = () => emptyResultsHistorySelection;
const historyTab = "history";
const liveTab = "live";

export type ResultsHistorySources = {
  local?: WorkspaceApi;
  hosted?: WorkspaceApi;
  deniedLocal?: boolean;
  deniedHosted?: boolean;
  deniedKey?: string;
};

export function ResultsHistory({
  rows,
  route,
  navigate,
  loading,
  pagination,
  sources,
}: {
  rows: ExperimentCollectionRecord[];
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  loading: boolean;
  pagination?: ReactNode;
  sources?: ResultsHistorySources;
}) {
  const projectScope = useProjectLearningScope();
  const panelVisible = useCatalogVisible();
  const logs = useRunLogs();
  const memory = useContext(ResultsHistoryMemory);
  const scopedKey = route.benchmarkId ? `${route.executionLocation}:${route.benchmarkId}` : null;
  const [localSelection, setLocalSelection] = useState(emptyResultsHistorySelection);
  const savedSelection = useSyncExternalStore(memory?.subscribe ?? ignoreSubscription, memory?.getSelection ?? getEmptySelection);
  const selection = memory ? savedSelection : localSelection;
  const { key, failed, ascending, kind, follow } = selection;
  const setSelection = memory?.setSelection ?? setLocalSelection;
  const idPrefix = useId();
  const table = useRef<HTMLDivElement>(null);
  const needsScrollRestore = useRef(true);
  const admittedScopedTab = useRef<string | null>(null);
  const { deniedLocal, deniedHosted, deniedKey } = sources ?? {};
  const canRead = (row: ResultsRunSnapshot) => row.key !== deniedKey &&
    !(row.location === "local" ? deniedLocal : deniedHosted) && isProjectExperiment(projectScope, row);
  const tabs = selection.tabs.filter(canRead);
  const liveRows = new Map(rows.filter(canRead).map(row => [row.key, row]));
  const scopedRow = scopedKey ? liveRows.get(scopedKey) : undefined;
  const baseline = selection.baseline && canRead(selection.baseline)
    ? liveRows.get(selection.baseline.key) ?? selection.baseline : null;
  const visible = rows.filter(
    (row) => canRead(row) && row.kind !== "draft" &&
      (kind === "all" || (kind === "methods" ? row.kind === "managed-modification" || row.kind === "modification" : row.kind === kind)) &&
      (!failed || row.error || ["failed", "budget_exhausted"].includes(row.status)),
  );
  const historyEntry = { value: historyTab, label: "History", pinned: true };
  const tabRows = tabs.map(tab => liveRows.get(tab.key) ?? tab);
  const nameCounts = new Map<string, number>();
  for (const row of tabRows) nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);
  const tabItems: { value: string; label: string; title?: string; closable?: boolean; pinned?: boolean }[] = [historyEntry, ...tabRows.map(row => {
    const label = (nameCounts.get(row.name) ?? 0) > 1 ? `${row.id.slice(-6)} ${row.name}` : row.name || row.id;
    return { value: row.key, label, title: `${row.name || row.id} (${row.id})`, closable: true };
  })];
  if (scopedKey && scopedKey !== deniedKey && !tabItems.some(tab => tab.value === scopedKey)) {
    tabItems.push({ value: scopedKey, label: scopedRow?.name || "Benchmark run", closable: true });
  }
  if (follow) tabItems.push({ value: liveTab, label: "Live", closable: true });
  const requestedTab = scopedKey ?? key;
  const active = tabItems.find(tab => tab.value === requestedTab)?.value ?? historyTab;
  const latest = visible[0];
  const now = useExperimentClock(panelVisible && visible.some((row) => row.status === "running"));
  if (ascending) visible.reverse();
  const snapshot = tabs.find(tab => tab.key === active);
  const snapshotApi = snapshot ? sources?.[snapshot.location] : undefined;
  const remembered = snapshot && snapshotApi ? { ...snapshot, api: snapshotApi } : undefined;
  const selected = active === liveTab ? latest : liveRows.get(active) ?? remembered;
  const title = active === historyTab ? undefined : selected?.name || selected?.id || (active === liveTab ? "Live runs" : "Benchmark run");
  const source = selected ? runLogSource(selected) : null;
  useFollowRunLogs(source, "results");

  useLayoutEffect(() => {
    if (!deniedLocal && !deniedHosted && !deniedKey) return;
    const revoked = (row: ResultsRunSnapshot) => row.key === deniedKey ||
      (row.location === "local" ? deniedLocal : deniedHosted);
    setSelection(previous => {
      const tabs = previous.tabs.filter(tab => !revoked(tab));
      const baseline = previous.baseline && revoked(previous.baseline) ? null : previous.baseline;
      const key = previous.tabs.some(tab => tab.key === previous.key && revoked(tab)) ? null : previous.key;
      return tabs.length === previous.tabs.length && baseline === previous.baseline && key === previous.key
        ? previous : { ...previous, tabs, baseline, key };
    });
  }, [deniedLocal, deniedHosted, deniedKey, setSelection]);

  useLayoutEffect(() => {
    if (needsScrollRestore.current && active === historyTab && !loading && memory && table.current) {
      table.current.scrollTo(memory.scroll.left, memory.scroll.top);
      needsScrollRestore.current = false;
    }
  }, [active, loading, memory]);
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
    navigate({ ...route, benchmarkId: undefined, executionLocation: undefined });
  }
  function selectTab(value: string) {
    setSelection(previous => ({ ...previous, key: value === historyTab ? null : value }));
    leaveScopedRun(value);
  }
  function closeTab(value: string) {
    const index = tabItems.findIndex(tab => tab.value === value);
    const next = tabItems[index + 1]?.value ?? tabItems[index - 1]?.value ?? historyTab;
    setSelection(previous => ({ ...previous,
      key: active === value ? next === historyTab ? null : next : previous.key,
      follow: value === liveTab ? false : previous.follow,
      tabs: previous.tabs.filter(tab => tab.key !== value),
    }));
    if (scopedKey === value) leaveScopedRun(next);
  }
  function select(row: ExperimentCollectionRecord) {
    setSelection(previous => ({ ...previous, key: row.key, tabs: rememberRun(previous.tabs, row) }));
    focusTab(row.key);
  }
  function returnToHistory() {
    selectTab(historyTab);
    focusTab(historyTab);
  }
  function open(row: ExperimentCollectionRecord) {
    navigate(experimentRecordRoute(row, route));
  }
  return (
    <>
      <WorkspaceTabs className="results-tabs" label="Results tabs" value={active} tabs={tabItems}
        idPrefix={idPrefix} onSelect={selectTab} onClose={closeTab} />
      <Inspection
        title={title}
        close={returnToHistory}
        open={selected ? () => open(selected) : undefined}
        tabs={{ historyId: `${idPrefix}-${historyTab}`, selectedId: active === historyTab ? null : `${idPrefix}-${active}`,
          canShowHistoryBeside: !scopedKey }}
        list={<>
          <div className="inspection-actions results-run-controls" role="group" aria-label="Run filters">
            <DropdownSelect compact floating label="Run kind" value={kind} onChange={value => setSelection(previous => ({ ...previous, kind: value }))} options={[
              { value: "all", label: "All runs" }, { value: "evaluation", label: "Benchmarks and evaluations" },
              { value: "training", label: "Training" }, { value: "methods", label: "Model modifications" },
            ]} />
            <WorkspaceCommandMenu label="Run actions" icon={<MoreHorizontal size={16} />} actions={[
              { id: "failures", label: "Show failed runs only", active: failed,
                action: () => setSelection(previous => ({ ...previous, failed: !previous.failed })) },
              { id: "follow", label: "Follow live", active: follow,
                action: () => {
                  setSelection(previous => ({ ...previous, follow: !previous.follow, key: previous.follow ? null : liveTab }));
                  if (!follow) focusTab(liveTab);
                } },
              { id: "comparisons", label: "Comparison review",
                action: () => navigate(modelsLocation("evaluations", null, { collection: "comparisons", query: route.query })) },
            ]} />
          </div>
          {baseline && (
            <div className="inspection-actions">
              <span>Baseline {baseline.name || baseline.id}. Select another run to compare.</span>
              <button type="button" onClick={() => setSelection(previous => ({ ...previous, baseline: null }))}>Clear baseline</button>
            </div>
          )}
          <div className="training-table-wrap" ref={table} onScroll={event => {
            if (memory && !needsScrollRestore.current) {
              memory.scroll.top = event.currentTarget.scrollTop;
              memory.scroll.left = event.currentTarget.scrollLeft;
            }
          }}>
            <table className="training-data-table" aria-label="Run results">
              <TechnicalTableHead>
                <tr>
                  <th>Run</th>
                  <th>Status</th>
                  <th>Model</th>
                  <th>Source</th>
                  <th>Progress</th>
                  <th>Passed</th>
                  <th>Elapsed</th>
                  <th aria-sort={ascending ? "ascending" : "descending"}>
                    <button onClick={() => setSelection(previous => ({ ...previous, ascending: !previous.ascending }))}>
                      Created {ascending ? "↑" : "↓"}
                    </button>
                  </th>
                </tr>
              </TechnicalTableHead>
              <tbody>
                {visible.map((row) => (
                  <tr
                    key={row.key}
                    tabIndex={0}
                    aria-selected={selected?.key === row.key}
                    onClick={() => select(row)}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        const next = event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                        if (next instanceof HTMLTableRowElement && next.hasAttribute("tabindex")) next.focus();
                      } else if (event.key === "Enter" && event.shiftKey) open(row);
                      else if (event.key === "Enter" || event.key === " ") select(row);
                      else return;
                      event.preventDefault();
                    }}
                  >
                    <td>{row.name || row.id}</td>
                    <td>
                      <EvaluationStatus status={row.status} />
                    </td>
                    <td>{row.modelId}</td>
                    <td>{`${row.location === "local" ? "Local" : "Hosted"} ${runMethod(row)}`}</td>
                    <td>{row.kind === "evaluation" ? `${row.completed}/${row.total}` :
                      row.kind === "training" ? `${Math.round(row.execution.job.progress * 100)}%` : "—"}</td>
                    <td>{row.kind === "evaluation" ? <ExperimentPassCount run={row} /> : "—"}</td>
                    <td>
                      {row.startedAt && (row.completedAt || row.status === "running")
                        ? experimentElapsed(row.startedAt, row.completedAt, now)
                        : "—"}
                    </td>
                    <td>
                      <EvaluationTime value={row.createdAt} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visible.length && (
              <p role="status">
                {loading ? "Loading runs…" : projectScope.projectKey ? "No runs linked to this project match this view." : "No matching runs."}
              </p>
            )}
            {pagination}
          </div>
        </>}
      >
        {active !== historyTab && !selected && <p role="status">{loading ? "Loading run…" : active === liveTab ? "No matching runs." : "This run is unavailable."}</p>}
        {selected && (
          <>
            {selected.kind === "evaluation" && <ExperimentGraderResults run={selected} />}
            {baseline && baseline.key !== selected.key ? (
              <RunComparison baseline={baseline} candidate={selected} />
            ) : (
              <div className="inspection-actions">
                <button
                  onClick={() => {
                    setSelection(previous => ({ ...previous, baseline: snapshotResultRun(selected) }));
                    returnToHistory();
                  }}
                >
                  Use as comparison baseline
                </button>
              </div>
            )}
            <dl className="result-binding-list">
              <dt>Execution</dt><dd><code>{selected.id}</code></dd>
              <dt>Outcome</dt><dd><EvaluationStatus status={selected.status} /></dd>
              <dt>Method</dt><dd>{runMethod(selected)}</dd>
              <dt>Model</dt><dd>{selected.modelId}</dd>
              <dt>Source</dt><dd>{selected.location === "local" ? "Local" : "Hosted"}</dd>
            </dl>
            {logs && source && <div className="inspection-actions"><button type="button" onClick={() => logs.open(source)}>Open logs</button></div>}
            {selected.error && <p>{selected.error}</p>}
            {selected.kind === "evaluation" && (
              <>
                <div className="inspection-actions">
                  <button onClick={() => open(selected)}>Tasks and scoring passes</button>
                </div>
                <dl className="result-binding-list">
                  <dt>Execution fingerprint</dt><dd><code>{selected.manifestHash}</code></dd>
                  <dt>Completed</dt><dd>{selected.completed} of {selected.total} admitted cases</dd>
                  {selected.packageHash && <><dt>Package fingerprint</dt><dd><code>{selected.packageHash}</code></dd></>}
                </dl>
                <div>
                  Recorded cost{" "}
                  {selected.raw.location === "hosted" ? (
                    <HostedExperimentCost api={selected.api} run={selected.raw.value} />
                  ) : (
                    <LocalExperimentCost api={selected.api} run={selected.raw.value} />
                  )}
                </div>
                <p>Configured spending limit USD {selected.maximumCostUsd}</p>
              </>
            )}
            {selected.dataset && (
              <>
                <strong>{selected.kind === "evaluation" ? "Evaluation dataset" : "Recorded training dataset"}</strong>
                <dl className="result-binding-list">
                  <dt>Dataset</dt><dd>{selected.dataset.id}</dd>
                  <dt>Revision</dt><dd>{selected.dataset.revision}</dd>
                  <dt>Fingerprint</dt><dd><code>{selected.dataset.contentHash}</code></dd>
                </dl>
              </>
            )}
            {selected.graders.length > 0 && (
              <>
                <strong>Configured scoring graders</strong>
                {selected.graders.map(grader => <dl key={grader.id} className="result-binding-list">
                  <dt>Grader</dt><dd>{grader.name ?? grader.feedbackKey}</dd>
                  <dt>Version</dt><dd>{grader.version}</dd>
                  <dt>Fingerprint</dt><dd><code>{grader.contentHash}</code></dd>
                  {grader.release && <><dt>Published revision</dt><dd>{grader.release.revision}</dd>
                    <dt>Release fingerprint</dt><dd><code>{grader.release.contentHash}</code></dd></>}
                </dl>)}
              </>
            )}
            {selected.kind === "training" && (
              <>
                <ExperimentCost costUsd={selected.execution.job.accruedSpendUsd} />
              </>
            )}
          </>
        )}
      </Inspection>
      {tabItems.filter(tab => tab.value !== active && tab.value !== historyTab).map(tab => (
        <div key={tab.value} hidden role="tabpanel" id={`${idPrefix}-${tab.value}-panel`} aria-labelledby={`${idPrefix}-${tab.value}`} />
      ))}
    </>
  );
}

function rememberRun(tabs: ResultsRunSnapshot[], row: ExperimentCollectionRecord) {
  const snapshot = snapshotResultRun(row);
  return tabs.some(tab => tab.key === row.key) ? tabs.map(tab => tab.key === row.key ? snapshot : tab) : [...tabs, snapshot];
}

function runMethod(row: ExperimentCollectionRecord) {
  switch (row.kind) {
    case "training": return row.execution.method?.replaceAll("_", " ") ?? "Training";
    case "managed-modification": return row.execution.method.replaceAll("_", " ");
    case "modification": return "Model modification";
    case "evaluation": return row.policyKind.replace(/^hosted_/, "").replaceAll("_", " ");
    default: return "Draft";
  }
}

function runLogSource(row: ExperimentCollectionRecord): LogSource | null {
  if (row.kind === "evaluation") return { api: row.api, id: row.id, manifestHash: row.manifestHash, label: row.name,
    executionProjectId: row.executionProjectId };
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
