import { useContext, useEffect, useRef } from "react";
import type { RetainedProjectEvaluation } from "@openpond/contracts";
import { ProjectChatAttachmentCell, ProjectWorkspaceSelection } from "../ProjectWorkspaceReference";
import { CollectionDetailCell, CollectionDetailsToggle } from "../../common/CollectionRowDetails";
import { EvaluationTime } from "./EvaluationPresentation";
import { CatalogStatusDot, CatalogText } from "../CatalogIndicators";
import { matchesLocalRunSearch, ResultsLocalRunInspection, type LocalReceiptRow } from "./ResultsLocalRuns";
import type { LocalHistoryFocus } from "./research-results-focus";

export type RetainedPanelRow = {
  key: string;
  selection: LocalHistoryFocus;
  latest: RetainedProjectEvaluation;
  tasks: number;
  runs: number;
  models: Set<string>;
};

export type BenchmarkHistoryRow =
  | { kind: "retained-panel"; key: string; activity: string; panel: RetainedPanelRow; selection: LocalHistoryFocus }
  | { kind: "local-receipt"; key: string; activity: string; receipt: LocalReceiptRow; selection: LocalHistoryFocus };

export type BenchmarkHistory = {
  rows: BenchmarkHistoryRow[];
  loading: boolean;
  selection: LocalHistoryFocus | null;
  onSelect: (selection: LocalHistoryFocus | null) => void;
};

export function retainedBenchmarkRows(
  retained: RetainedProjectEvaluation[] | undefined, localRuns: LocalReceiptRow[], search: string,
): BenchmarkHistoryRow[] {
  const query = search.trim().toLowerCase();
  const panels = new Map<string, RetainedPanelRow>();
  for (const run of retained ?? []) {
    if (query && !`${run.name} ${run.tasksetId} ${run.panelHash} ${run.origin} ${run.model?.name ?? ""}`.toLowerCase().includes(query)) continue;
    const previous = panels.get(run.panelHash);
    const latest = previous && previous.latest.retainedAt >= run.retainedAt ? previous.latest : run;
    const models = previous?.models ?? new Set<string>();
    if (run.model) models.add(run.model.name);
    panels.set(run.panelHash, {
      key: `retained-panel:${run.panelHash}`, selection: { id: run.panelHash, name: latest.name, location: "retained" },
      latest, tasks: Math.max(previous?.tasks ?? 0, run.total), runs: (previous?.runs ?? 0) + 1, models,
    });
  }
  return [
    ...Array.from(panels.values(), panel => ({ kind: "retained-panel" as const, key: panel.key, activity: panel.latest.retainedAt,
      selection: panel.selection, panel })),
    ...localRuns.filter(row => matchesLocalRunSearch(row, query)).map(receipt => ({
      kind: "local-receipt" as const, key: receipt.key, activity: receipt.run.finishedAt,
      selection: { id: receipt.key, name: receipt.name, location: "local-run" as const }, receipt,
    })),
  ];
}

export function RetainedBenchmarkCatalog({ retained, localRuns, selection, onSelect }: {
  retained: RetainedProjectEvaluation[] | undefined;
  localRuns: LocalReceiptRow[];
  selection: LocalHistoryFocus | null;
  onSelect: BenchmarkHistory["onSelect"];
}) {
  const requested = useContext(ProjectWorkspaceSelection);
  const handled = useRef<typeof requested>(null);
  useEffect(() => {
    const ref = requested?.reference;
    if (!ref || requested === handled.current || ref.kind !== "benchmark" || ref.location !== "retained") return;
    const run = retained?.find(run => run.panelHash === ref.id);
    if (!run) return;
    handled.current = requested;
    onSelect({ id: ref.id, name: run.name, location: "retained" });
  }, [requested, retained, onSelect]);
  if (!selection) return null;
  const selected = retainedBenchmarkRows(retained, localRuns, "").find(row =>
    row.selection.id === selection.id && row.selection.location === selection.location);
  if (!selected) return null;
  return <section className="retained-benchmark-summary" aria-label="Selected local benchmark">
    <div className="benchmark-selection-header">
      <strong>{selected.selection.name}</strong>
      <button type="button" className="training-button secondary" aria-label="Clear local benchmark selection"
        onClick={() => onSelect(null)}>Clear</button>
    </div>
    {selected.kind === "local-receipt" ? <ResultsLocalRunInspection run={selected.receipt.run} /> : <dl className="result-binding-list">
      <dt>Panel</dt><dd><code>{selection.id}</code></dd>
      <dt>Retained runs</dt><dd>{selected.panel.runs}</dd>
      <dt>Admitted tasks</dt><dd>{selected.panel.tasks}</dd>
    </dl>}
  </section>;
}

export function BenchmarkHistoryTableRow({ row, selected, expanded, onToggle, onSelect, scoreColumns, showRunEvidence }: {
  row: BenchmarkHistoryRow;
  selected: boolean;
  expanded: boolean;
  onToggle: () => void;
  onSelect: () => void;
  scoreColumns: { key: string; label: string }[];
  showRunEvidence: boolean;
}) {
  const receipt = row.kind === "local-receipt" ? row.receipt.run : null;
  const panel = row.kind === "retained-panel" ? row.panel : null;
  const { name, id } = row.selection;
  const model = receipt?.model ?? (panel ? [...panel.models].sort().join(", ") : "");
  const tasks = receipt?.sampleCount ?? panel?.tasks;
  return <tr tabIndex={0} aria-selected={selected} data-collection-expanded={expanded || undefined}
    onClick={onSelect} onKeyDown={event => { if (event.key === "Enter" && event.target === event.currentTarget) onSelect(); }}>
    <ProjectChatAttachmentCell label={name} reference={panel ? { kind: "benchmark", id, location: "retained" } : undefined} />
    <td data-row-column="select">
      <input type="checkbox" className="training-chat-checkbox" checked={selected} aria-label={`Select ${name}`}
        onClick={event => event.stopPropagation()} onChange={onSelect} />
    </td>
    <td className="evaluation-centered" data-row-column="status">
      <CatalogStatusDot label={receipt ? "Complete" : "Retained"} tone="positive" />
    </td>
    {showRunEvidence ? <td className="evaluation-numeric" data-row-column="cost">—</td> : null}
    <td data-row-column="name"><CatalogText compact label={name} onClick={event => { event.stopPropagation(); onSelect(); }} /></td>
    <CollectionDetailsToggle name={name} expanded={expanded} onToggle={onToggle} />
    <CollectionDetailCell label="Type" column="type" priority="medium">{receipt ? "Local" : "Retained"}</CollectionDetailCell>
    <CollectionDetailCell label="Profile">—</CollectionDetailCell>
    <CollectionDetailCell label="Workflow">—</CollectionDetailCell>
    <CollectionDetailCell label="Model" column="model" priority="wide">
      <span className="evaluation-cell-text" title={model || undefined}>{model || "—"}</span>
    </CollectionDetailCell>
    <CollectionDetailCell label="Harness" column="harness" priority="wide">
      <span className="evaluation-cell-text" title={receipt?.harness}>{receipt?.harness ?? "—"}</span>
    </CollectionDetailCell>
    <CollectionDetailCell label="Elapsed">—</CollectionDetailCell>
    <CollectionDetailCell label="Location">Desktop</CollectionDetailCell>
    <CollectionDetailCell label="Dataset">
      <span className="evaluation-cell-text" title={panel?.latest.tasksetId}>{panel?.latest.tasksetId ?? "—"}</span>
      {panel ? <small>Version {panel.latest.tasksetRevision}</small> : null}
    </CollectionDetailCell>
    <CollectionDetailCell label="Tasks" column="progress" priority="medium" className="evaluation-numeric">
      {tasks?.toLocaleString() ?? "—"}
    </CollectionDetailCell>
    {scoreColumns.map(({ key, label }) => <CollectionDetailCell key={key} label={label} className="evaluation-numeric">—</CollectionDetailCell>)}
    <CollectionDetailCell label="Errors">—</CollectionDetailCell>
    <CollectionDetailCell label="Started" column="started" priority="wide" className="evaluation-time-cell">
      {receipt?.startedAt ? <EvaluationTime value={receipt.startedAt} absolute /> : "—"}
    </CollectionDetailCell>
  </tr>;
}
