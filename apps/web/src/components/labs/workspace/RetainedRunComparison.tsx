import { Plus, X } from "lucide-react";
import type { RetainedProjectEvaluation } from "@openpond/contracts";
import { DropdownSelect } from "../../DropdownSelect";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { LabStatusBadge } from "../LabStatusBadge";
import { CatalogText } from "../CatalogIndicators";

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
  role: string;
  coverage?: string;
  score?: number;
  scoring?: RetainedProjectEvaluation["scoreCohort"];
};

export function retainedComparisonEntry(run: RetainedProjectEvaluation): ComparisonEntry {
  return {
    key: `retained:${run.id}`, name: run.name,
    model: run.model ? run.kind === "baseline" ? `Comparator for ${run.model.name}` : run.model.name : undefined,
    testSet: retainedTestSet(run), testDetails: `${run.tasksetId}, revision ${run.tasksetRevision}`,
    role: run.kind === "baseline" ? "Baseline" : "Candidate",
    coverage: `${run.scored}/${run.total}`, score: run.meanScore,
    scoring: run.scored === run.total ? run.scoreCohort : undefined,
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
  const rows = selected ?? (panel ? panels.get(panel)?.map(retainedComparisonEntry) ?? [] : []);
  const groups = new Map<string, ComparisonEntry[]>();
  for (const row of rows) {
    const key = row.scoring?.id ?? row.key;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const labels = new Map<string, string>();
  const ordered = [...groups.values()].flatMap(group => {
    const scoring = group[0]!.scoring;
    if (!scoring) return group;
    labels.set(scoring.id, `Matching rules ${labels.size + 1}`);
    const direction = scoring.direction === "lower" ? 1 : -1;
    return group.sort((a, b) => direction * ((a.score ?? 0) - (b.score ?? 0)));
  });
  return <>
    <div className="inspection-actions retained-comparison-controls">
      {selected ? <span>{selected.length} selected</span> : panel && <DropdownSelect compact floating topLayer searchable
        label="Test set" value={panel} options={options} floatingMenuWidth={280} onChange={onSelectPanel} />}
      <button type="button" onClick={onAdd}><Plus size={14} aria-hidden /> Add runs</button>
      {selected && <button type="button" onClick={onDiscover}>Browse test sets</button>}
      <button type="button" onClick={onOpenSaved}>Saved comparisons</button>
    </div>
    {ordered.length ? <div className="training-table-wrap results-history-scroll">
      <table className="training-data-table comparison-results-table" aria-label={selected ? "Selected run comparison" : "Test set comparison"}>
        <TechnicalTableHead><tr><th className="results-run-name">Run</th><th className="results-model-name">Model</th><th>Test set</th><th>Role</th><th>Scored</th><th>Mean score</th><th>Scoring rules</th>
          <th><span className="sr-only">{selected ? "Remove run" : "Select run"}</span></th></tr></TechnicalTableHead>
        <tbody>{ordered.map(row => {
          const score = row.score?.toFixed(6);
          const group = row.scoring ? groups.get(row.scoring.id) : undefined;
          const best = group && group.length > 1 && row.score === group[0]?.score;
          return <tr key={row.key} data-best-score={best || undefined}>
            <td className="results-run-name"><CatalogText compact label={row.name} onClick={() => onInspect(row.key)} /></td>
            <td className="results-model-name">{row.model ? <CatalogText compact label={row.model} /> : "—"}</td>
            <td><CatalogText label={row.testDetails ?? row.testSet} shortLabel={row.testSet} /></td>
            <td>{row.role}</td>
            <td>{row.coverage ?? "—"}</td>
            <td>{score ?? "—"} {best && <LabStatusBadge label={row.scoring?.direction === "lower" ? "Lowest mean" : "Highest mean"} tone="positive" />}</td>
            <td>{row.scoring ? <CatalogText label={row.scoring.id} shortLabel={labels.get(row.scoring.id)} /> : "Unverified"}</td>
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
