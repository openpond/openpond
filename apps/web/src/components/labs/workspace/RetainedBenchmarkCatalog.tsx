import { useContext, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { CatalogText } from "../CatalogIndicators";
import { ResearchResultsFocus } from "./research-results-focus";
import { WorkspaceDockHeaderContext } from "../../workspace/dock/workspace-dock-context";
import { ProjectChatAttachmentCell, ProjectChatAttachmentHeading, ProjectWorkspaceSelection } from "../ProjectWorkspaceReference";

export function RetainedBenchmarkCatalog({ search }: { search: string }) {
  const { retainedEvaluations } = useProjectMemberships();
  const focus = useContext(ResearchResultsFocus);
  const header = useContext(WorkspaceDockHeaderContext);
  const requested = useContext(ProjectWorkspaceSelection);
  const handled = useRef<typeof requested>(null);
  const query = search.trim().toLowerCase();
  const panels = new Map<string, { name: string; tasks: number; runs: number; updatedAt: string }>();
  for (const run of retainedEvaluations ?? []) {
    if (query && !`${run.name} ${run.tasksetId} ${run.panelHash} ${run.origin}`.toLowerCase().includes(query)) continue;
    const previous = panels.get(run.panelHash);
    panels.set(run.panelHash, {
      name: previous && previous.updatedAt >= run.retainedAt ? previous.name : run.name,
      tasks: Math.max(previous?.tasks ?? 0, run.total),
      runs: (previous?.runs ?? 0) + 1,
      updatedAt: previous && previous.updatedAt > run.retainedAt ? previous.updatedAt : run.retainedAt,
    });
  }
  const selection = focus?.retainedBenchmark;
  const selected = selection ? panels.get(selection.id) : null;
  useEffect(() => {
    const ref = requested?.reference;
    if (!focus || !ref || requested === handled.current || ref.kind !== "benchmark" || ref.location !== "retained") return;
    const run = retainedEvaluations?.find(run => run.panelHash === ref.id);
    if (!run) return;
    handled.current = requested;
    focus.selectRetainedBenchmark({ id: ref.id, name: run.name, location: "retained" });
  }, [requested, retainedEvaluations, focus]);
  if (!focus) return null;
  const back = <button type="button" className="research-card-back" aria-label="Back to retained panels" title="Back to retained panels"
    onClick={() => focus.selectRetainedBenchmark(null)}><ArrowLeft size={16} aria-hidden />{!header && "Retained panels"}</button>;
  return selected && selection ? <section className="retained-benchmark-summary" aria-label="Selected retained evaluation panel">
    {header ? createPortal(back, header) : back}
    <strong>{selected.name}</strong>
    <dl className="result-binding-list">
      <dt>Source</dt><dd>Local evaluation history</dd>
      <dt>Panel</dt><dd><code>{selection.id}</code></dd>
      <dt>Retained runs</dt><dd>{selected.runs}</dd>
      <dt>Admitted tasks</dt><dd>{selected.tasks}</dd>
    </dl>
  </section> : <div className="training-table-wrap">
    <table className="training-data-table" aria-label="Retained benchmark panels">
      <TechnicalTableHead><tr><ProjectChatAttachmentHeading /><th className="catalog-plain-name">Test set</th><th>Runs</th><th>Tasks</th></tr></TechnicalTableHead>
      <tbody>{[...panels].sort(([leftId, left], [rightId, right]) =>
        right.updatedAt.localeCompare(left.updatedAt) || leftId.localeCompare(rightId)).map(([id, panel]) => <tr key={id}>
        <ProjectChatAttachmentCell label={panel.name} reference={{ kind: "benchmark", id, location: "retained" }} />
        <td className="catalog-plain-name"><CatalogText compact label={panel.name} onClick={() =>
          focus.selectRetainedBenchmark({ id, name: panel.name, location: "retained" })} /></td>
        <td>{panel.runs}</td><td>{panel.tasks}</td>
      </tr>)}</tbody>
    </table>
    {!panels.size && <p role="status">No matching retained panels.</p>}
  </div>;
}
