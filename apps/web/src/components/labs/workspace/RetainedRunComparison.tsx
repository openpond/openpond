import { Plus, X } from "../../icons";
import type { ProjectWorkspaceReference, RetainedProjectEvaluation } from "@openpond/contracts";
import type { LocalRunReceipt } from "@openpond/contracts/workspaces";
import { DropdownSelect } from "../../DropdownSelect";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CatalogSourceIcon, CatalogText } from "../CatalogIndicators";
import { ProjectChatAttachmentCell, ProjectChatAttachmentHeading } from "../ProjectWorkspaceReference";
import { useLocalResourceDisplayName } from "./local-resource-display-name";
import { formatLocalRunMetric } from "./ResultsLocalRuns";

export function comparisonPanelId(run: RetainedProjectEvaluation) {
  return run.comparisonPanel ?? JSON.stringify([run.panelHash, run.tasksetId, run.tasksetRevision, run.tasksetHash, run.origin]);
}

export function retainedTestSet(run: RetainedProjectEvaluation) {
  return `Held-out set, ${run.total} tasks (${(run.comparisonPanel ?? run.panelHash).slice(0, 6)})`;
}

export type ComparisonEntry = {
  key: string;
  name: string;
  model?: string;
  testSet: string;
  testDetails?: string;
  split?: string;
  location?: "retained" | "hosted" | "local";
  role: string;
  coverage?: string;
  trainingCost?: { label: string; detail: string } | null;
  score?: number;
  scoring?: RetainedProjectEvaluation["scoreCohort"];
  scoringGroup?: string;
  metrics?: LocalRunReceipt["metrics"];
  reference?: Omit<ProjectWorkspaceReference, "projectKey">;
};

export function retainedComparisonEntry(run: RetainedProjectEvaluation, displayName: string): ComparisonEntry {
  return {
    key: `retained:${run.id}`, name: displayName,
    model: run.model ? run.kind === "baseline" ? `Comparator for ${run.model.name}` : run.model.name : undefined,
    testSet: retainedTestSet(run), testDetails: `${run.tasksetId}, revision ${run.tasksetRevision}`,
    split: "Held-out", location: "retained",
    reference: { kind: "run", location: "retained", id: run.id },
    role: run.kind === "baseline" ? "Baseline" : "Candidate",
    coverage: `${run.scored}/${run.total}`, score: run.meanScore,
    scoring: run.scored === run.total ? run.scoreCohort : undefined,
    scoringGroup: run.scored === run.total && run.scoreCohort ? JSON.stringify([comparisonPanelId(run), run.scoreCohort.id]) : undefined,
  };
}

export function RetainedRunComparison({ runs, selected, panelId, onSelectPanel, onInspect, onSelect,
  onRemove, onAdd, onDiscover, onOpenSaved }: {
  runs: readonly RetainedProjectEvaluation[];
  selected: ComparisonEntry[] | null;
  panelId: string | null;
  onSelectPanel: (value: string) => void;
  onInspect: (key: string) => void;
  onSelect: (key: string) => void;
  onRemove: (key: string) => void;
  onAdd: () => void;
  onDiscover: () => void;
  onOpenSaved: () => void;
}) {
  const displayLocalName = useLocalResourceDisplayName();
  const panels = new Map<string, RetainedProjectEvaluation[]>();
  for (const run of runs) {
    const key = comparisonPanelId(run);
    const group = panels.get(key);
    if (group) group.push(run);
    else panels.set(key, [run]);
  }
  const options = [...panels].map(([value, group]) => ({ value, label: retainedTestSet(group[0]!),
    description: `${group.length} retained evaluations` }));
  const panel = panelId && panels.has(panelId) ? panelId : options.find(option => (panels.get(option.value)?.length ?? 0) > 1)?.value ?? options[0]?.value;
  const rows = selected ?? (panels.get(panel ?? "") ?? []).map(run => retainedComparisonEntry(run, displayLocalName(run.name)));
  const metricColumns = new Map(rows.flatMap(row => row.metrics?.map(metric => [metricKey(metric), metric] as const) ?? []));
  const showTrainingCost = rows.some(row => row.trainingCost !== undefined);
  const showScoring = !metricColumns.size || rows.some(row => !row.metrics);
  const groups = new Map<string, { label: string; count: number; best: number }>();
  for (const row of rows) {
    if (!row.scoringGroup || !row.scoring || row.score === undefined) continue;
    const group = groups.get(row.scoringGroup);
    if (group) {
      group.count++;
      group.best = row.scoring.direction === "lower" ? Math.min(group.best, row.score) : Math.max(group.best, row.score);
    } else groups.set(row.scoringGroup, { label: `Matching rules ${groups.size + 1}`, count: 1, best: row.score });
  }
  const ordered = [...rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return <>
    <div className="inspection-actions retained-comparison-controls">
      {!selected && panel && <DropdownSelect compact floating topLayer searchable
        label="Test set" value={panel} options={options} floatingMenuWidth={280} onChange={onSelectPanel} />}
      <button type="button" onClick={onAdd}><Plus size={14} aria-hidden /> Add runs</button>
      {selected && <button type="button" onClick={onDiscover}>Browse test sets</button>}
      <button type="button" onClick={onOpenSaved}>Saved comparisons</button>
    </div>
    {ordered.length ? <div className="training-table-wrap results-history-scroll">
      <table className="training-data-table comparison-results-table" aria-label={selected ? "Selected run comparison" : "Test set comparison"}>
        <TechnicalTableHead><tr><ProjectChatAttachmentHeading /><th className="results-run-name">Run</th><th className="results-model-name">Model</th><th>Split</th><th>Role</th>
          {showTrainingCost && <th>Training cost</th>}
          {showScoring && <><th>Scored</th><th>Mean score</th><th>Scoring rules</th></>}
          {Array.from(metricColumns, ([key, metric]) => <th key={key} scope="col">{metric.label}{metric.unit ? ` (${metric.unit})` : ""}</th>)}
          <th><span className="sr-only">{selected ? "Remove run" : "Select run"}</span></th></tr></TechnicalTableHead>
        <tbody>{ordered.map(row => {
          const score = row.score?.toFixed(6);
          const group = row.scoringGroup ? groups.get(row.scoringGroup) : undefined;
          const best = group && group.count > 1 && row.score === group.best;
          const metrics = new Map(row.metrics?.map(metric => [metricKey(metric), metric]));
          return <tr key={row.key} data-best-score={best || undefined}>
            <ProjectChatAttachmentCell label={row.name} reference={row.reference} />
            <td className="results-run-name"><div className="catalog-named-cell">
              {row.location && <CatalogSourceIcon location={row.location} />}
              <CatalogText compact label={row.name} onClick={() => onInspect(row.key)} /></div></td>
            <td className="results-model-name">{row.model ? <CatalogText compact label={row.model} /> : "—"}</td>
            <td>{row.split ? row.metrics ? <CatalogText compact label={row.split} />
              : <span className="results-split-pill" title={row.testDetails ?? row.testSet}>{row.split}</span> : "—"}</td>
            <td>{row.role}</td>
            {showTrainingCost && <td>{row.trainingCost ? <CatalogText label={row.trainingCost.detail} shortLabel={row.trainingCost.label} /> : "—"}</td>}
            {showScoring && <>
              <td>{row.coverage ?? "—"}</td>
              <td>{score === undefined ? "—" : `${score} / 1`}{best && <span className="sr-only"> Best in matching test set</span>}</td>
              <td>{row.scoring && group ? <CatalogText label={row.scoring.id} shortLabel={group.label} /> : row.metrics ? "—" : "Unverified"}</td>
            </>}
            {Array.from(metricColumns.keys(), key => {
              const metric = metrics.get(key);
              return <td key={key}>{metric ? formatLocalRunMetric(metric) : "—"}</td>;
            })}
            <td>{selected ? <button className="training-text-button" type="button" aria-label={`Remove ${row.name} from comparison`} onClick={() => onRemove(row.key)}>
              <X size={14} aria-hidden />
            </button> : <button className="training-text-button" type="button" aria-label={`Select ${row.name} for comparison`} onClick={() => onSelect(row.key)}>
              <Plus size={14} aria-hidden />
            </button>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p role="status">{selected ? "Select runs from History to compare them." : "No retained test sets for this Project."}</p>}
  </>;
}

function metricKey(metric: LocalRunReceipt["metrics"][number]) {
  return JSON.stringify([metric.label, metric.unit ?? null]);
}
