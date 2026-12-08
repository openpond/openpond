import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { ErrorToast } from "../../common/ErrorToast";
import { DropdownSelect } from "../../DropdownSelect";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAppToast } from "../../../app/AppToastContext";
import { EvaluationCard } from "./EvaluationPresentation";
import { EvaluationTableState } from "./EvaluationTableState";
import { useWorkspaceResourceName, useWorkspaceActions, useWorkspacePanelControls, WorkspacePanel } from "./WorkspacePanel";
import { useLocalLearningCatalog, profileDisplayName, localDatasetMetadataQuery, localMetadataGraders, type LocalLearningApi } from "./local-learning-catalog";
import { useSelectLocalGrader } from "./local-grader-source";
import { UnifiedExperimentCollection } from "./UnifiedExperimentCollection";
import type { WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
export function LocalSavedDatasetPage({ api, experimentsApi, route, navigate }: {
  api: LocalLearningApi;
  experimentsApi?: WorkspaceApi;
  route: ModelsRoute;
  navigate: (value: ModelsRoute) => void;
}) {
  const tab = route.detailTab ?? "tasks";
  const catalog = useLocalLearningCatalog(api, Boolean(experimentsApi) || tab === "versions");
  const query = useQuery(localDatasetMetadataQuery(api, route.resourceId, route.revision));
  const queries = useQueryClient();
  const toast = useAppToast();
  const selectLocalGrader = useSelectLocalGrader(api, route, navigate);
  const revisionRequest = useRef(0);
  useEffect(() => () => { revisionRequest.current++; }, [api.key]);
  async function selectRevision(revision: number) {
    const request = ++revisionRequest.current;
    const location = window.location.href;
    const stillSelected = () => request === revisionRequest.current && location === window.location.href;
    try {
      const saved = await queries.fetchQuery(localDatasetMetadataQuery(api, route.resourceId, revision));
      if (!stillSelected()) return;
      setTaskId(null);
      navigate({ ...route, revision, contentHash: saved.record.workspace.contentHash });
    } catch (error) {
      if (stillSelected()) toast?.(error instanceof Error ? error.message : "Could not open the saved Dataset revision.", "error");
    }
  }
  const controls = useWorkspacePanelControls();
  const [taskId, setTaskId] = useState<string | null>(null);
  const dataset = catalog.data?.find(row => row.summary.id === route.resourceId);
  const record = query.data?.record, draft = record?.workspace.draft;
  const task = draft?.tasks.find(task => task.id === taskId);
  useWorkspaceActions(task ? [{ id: "task", label: "Task", onSelect: () => {} }] : []);
  useWorkspaceResourceName(draft?.name ?? null);
  if (query.isPending) return <p role="status">Loading saved Dataset…</p>;
  if (query.error) return <ErrorToast error={query.error.message}><button className="training-text-button" onClick={() => void query.refetch()}>Retry</button></ErrorToast>;
  if (!record || !draft) return <ErrorToast error={"This saved Dataset is unavailable."} />;
  if (route.contentHash && route.contentHash !== record.workspace.contentHash) return <ErrorToast error={"The saved Dataset differs from the selected revision."} />;
  const graders = localMetadataGraders(record);
  const sections = experimentsApi ? ["tasks", "graders", "experiments", "versions"] : ["tasks", "graders", "versions"];
  return <>
    <h2 className="research-resource-title">{draft.name}</h2>
    <nav className="evaluation-workspace-tabs" aria-label="Dataset sections">{sections.map(value =>
      <button key={value} aria-selected={tab === value} onClick={() => { setTaskId(null); navigate({ ...route, detailTab: value }); }}>{value[0]!.toUpperCase() + value.slice(1)}</button>)}</nav>
    {tab === "tasks" ? <div className="evaluation-table-scroll evaluation-table-frame"><table className="training-data-table evaluation-workspace-table"><TechnicalTableHead><tr><th>Task</th><th>Input</th><th>Split</th></tr></TechnicalTableHead><tbody>
      {draft.tasks.map(task => <tr key={task.id}><td><button className="training-text-button" onClick={() => { setTaskId(task.id); controls?.select({ id: "task", label: "Task", onSelect: () => {} }); }}>{task.id}</button></td>
        <td><code className="evaluation-cell-text evaluation-task-input">{JSON.stringify(task.input).slice(0, 200)}</code></td><td>{task.split}</td></tr>)}
      <EvaluationTableState columns={3} empty={!draft.tasks.length}>This Dataset has no saved tasks.</EvaluationTableState></tbody></table></div>
      : tab === "graders" ? <div className="evaluation-table-scroll evaluation-table-frame"><table className="training-data-table evaluation-workspace-table"><TechnicalTableHead><tr><th>Grader</th><th>Type</th><th>Version</th><th>Checks</th></tr></TechnicalTableHead><tbody>
        {graders.map(grader => <tr key={grader.id}><td><button className="training-text-button" onClick={() => selectLocalGrader(draft.id, draft.revision, grader,
          { ...route, detailTab: "graders", revision: draft.revision, contentHash: record.workspace.contentHash })}>{grader.name}</button></td>
          <td>{grader.kind.replaceAll("_", " ")}</td><td>{grader.version}</td><td>{grader.checkState}</td></tr>)}
        <EvaluationTableState columns={4} empty={!graders.length}>This Dataset has no saved graders.</EvaluationTableState></tbody></table></div>
      : tab === "experiments" ? experimentsApi
        ? <UnifiedExperimentCollection api={experimentsApi} route={route} navigate={navigate} datasetId={draft.id} />
        : <p>Choose an OpenPond workspace to view experiments for this Dataset.</p>
      : <><DropdownSelect label="Dataset revision" value={String(draft.revision)} searchable={(dataset?.summary.revision ?? draft.revision) > 8}
        options={Array.from({length:dataset?.summary.revision ?? draft.revision},(_,index)=>({value:String(index+1),label:`Revision ${index+1}`})).reverse()}
        onChange={value => void selectRevision(Number(value))} /><EvaluationCard title="Saved Dataset"><dl className="evaluation-workspace-meta"><dt>Location</dt><dd>Desktop</dd>
        {dataset?.profileTarget && <><dt>Profile</dt><dd>{profileDisplayName(dataset.profileTarget.profileId)}</dd></>}
        {dataset?.profileTarget?.workflowId && <><dt>Workflow</dt><dd>{dataset.profileTarget.workflowId}</dd></>}
        <dt>Revision</dt><dd>{draft.revision}</dd><dt>Workspace hash</dt><dd>{record.workspace.contentHash}</dd>
        <dt>Tasks</dt><dd>{query.data!.summary.taskCount}</dd><dt>Environment</dt><dd>{draft.environment.kind}</dd><dt>Objective</dt><dd>{draft.objective}</dd>
        <dt>Checks</dt><dd>{query.data!.summary.checkState}</dd></dl></EvaluationCard></>}
    {task ? <WorkspacePanel action="task" label="Task inspector" onRequestClose={() => setTaskId(null)}><header><h2>{task.id}</h2></header>
      <EvaluationCard title="Input"><pre>{JSON.stringify(task.input, null, 2)}</pre></EvaluationCard>
      <EvaluationCard title="Policy context"><pre>{JSON.stringify(task.policyVisibleContext, null, 2)}</pre></EvaluationCard></WorkspacePanel> : null}
  </>;
}
