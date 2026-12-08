import { authoredDatasetReferenceId, type AuthoredDatasetSourceRef } from "@openpond/contracts";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { WorkspaceCollectionSearch } from "../../workspace/dock/WorkspaceCollectionSearch";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { ArrowDownWideNarrow, Compass, FolderOpen, History } from "lucide-react";
import { useEvaluationSetup } from "./EvaluationSetupState";
import { ErrorToast } from "../../common/ErrorToast";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useCatalogVisible } from "./catalog-visibility";
import { catalogAccessDenied } from "./workspace-transport";
import { useProjectResourceLink } from "../../../hooks/useProjectResourceLink";
import { DatasetCollectionTable } from "./DatasetCollectionTable";
import { CatalogArchiveToggle, useCatalogRowOrganization } from "../CatalogRowOrganization";
import { DismissProjectWorkspaceSelection, ProjectWorkspaceSelection } from "../ProjectWorkspaceReference";
import { authoredDatasetRef, useAuthoredDatasetCatalog } from "./authored-dataset-catalog";
import { useAppToast } from "../../../app/AppToastContext";
import { AuthoredDatasetSources } from "./AuthoredDatasetSources";
import {WorkflowEvaluationDiscovery} from "./WorkflowEvaluationDiscovery";
import { ConnectedRecordedSetup } from "./connected-evidence/ConnectedRecordedSetup";
import { ConnectedSources } from "./connected-evidence/ConnectedSources";
import { useDatasetVisibilityMenu } from "./useDatasetVisibilityMenu";
import { EvaluationTableState } from "./EvaluationTableState";
import { EvaluationStatus } from "./EvaluationPresentation";
import { DatasetTaskDialog, DatasetTaskInspector } from "./DatasetTaskInspector";
import { DatasetTaskPreview } from "./DatasetTaskPreview";
import { useWorkspaceActions, useWorkspacePanelControls } from "./WorkspacePanel";
import { DatasetVisibility } from "./DatasetVisibility";
import { DiscoverDatasets } from "./DiscoverDatasets";
import { ReleasedDatasetDetail } from "./ReleasedDatasetDetail";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { DatasetExperiments } from "./DatasetExperiments";
import { DatasetExperimentButton, DatasetTaskCheckbox, DatasetTaskSelection } from "./DatasetTaskSelection";
import { DatasetGraders } from "./DatasetGraders";
import { DatasetVersions } from "./DatasetVersions";
import { HostedDatasetEditor } from "./HostedDatasetEditor";
import { WorkspacePanel } from "./WorkspacePanel";
import { WorkspaceActionMenu, type WorkspaceMenuAction } from "./WorkspaceActionMenu";
import { DropdownSelect } from "../../DropdownSelect";
import { useContext, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DatasetWorkspaceListSchema, type DatasetWorkspaceReceipt } from "openpond-sdk/dataset-workspaces";
import { draftPublishIssues } from "openpond-sdk/taskset-drafts";
import type { ModelsRoute } from "../models-route";
import type { Inventory, WorkspaceApi } from "./workspace-api";
export function HostedDatasetsPage({ refreshControl, nextPage, api, inventory, route, navigate, onLocalDatasets, onRefresh, inventoryError, inventoryLoading, releaseError, onRetryReleases }: {
  refreshControl: React.ReactNode; nextPage: React.ReactNode;
  api: WorkspaceApi; inventory: Inventory | null; route: ModelsRoute; navigate: (route: ModelsRoute) => void;
  onLocalDatasets: () => void; onRefresh: () => void; inventoryError?: string; inventoryLoading?: boolean;
  releaseError?: string; onRetryReleases: () => void;
}) {
  const { projectKey } = useProjectLearningScope();
  const visible = useCatalogVisible();
  const organization = useCatalogRowOrganization("dataset");
  const linkProjectResource = useProjectResourceLink();
  const controls = useWorkspacePanelControls();
  const [editing, setEditing] = useState(false);
  const [connectedSources, setConnectedSources] = useState(Boolean(!projectKey && route.reviewSource));
  const [recordedScoring, setRecordedScoring] = useState(false);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [showHistory, setShowHistory] = useState(Boolean(projectKey));
  const requested = useContext(ProjectWorkspaceSelection);
  const dismissSelection = useContext(DismissProjectWorkspaceSelection);
  const [authored, setAuthored] = useState<{ projectKey: string; source?: AuthoredDatasetSourceRef; revision?: number; request?: typeof requested } | null>(null);
  const handled = useRef<typeof requested>(null);
  const toast = useAppToast();
  const reference = requested?.reference;
  const wantsFolder = Boolean(projectKey && reference?.kind === "dataset" && reference.location === "folder" && handled.current !== requested);
  const folderLookup = useAuthoredDatasetCatalog(api.connection, wantsFolder);
  useEffect(() => {
    if (!wantsFolder || !projectKey || !folderLookup.query.isSuccess || folderLookup.query.isFetching) return;
    handled.current = requested;
    const entry = folderLookup.query.data?.entries.find(dataset => authoredDatasetReferenceId(dataset) === reference?.id &&
      (!reference.revision || dataset.revision === reference.revision));
    if (entry) setAuthored({ projectKey, source: authoredDatasetRef(entry), revision: reference?.revision, request: requested });
    else toast?.("This dataset revision is unavailable in the attached folders.", "info");
  }, [wantsFolder, projectKey, requested, folderLookup.query.data, folderLookup.query.isSuccess, folderLookup.query.isFetching, reference, toast]);
  const [workflowEvaluations,setWorkflowEvaluations]=useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importPath, setImportPath] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const versionRevision = route.revision ?? null;
  const collection = !route.resourceId;
  const liveDataset = !collection && !versionRevision && route.datasetKind !== "release";
  const readsHead = (collection && !route.after && !inventoryLoading) || (liveDataset && Boolean(route.resourceId?.startsWith("tool-captures-")));
  const head = useQuery({ queryKey: ["evaluation-workspace", api.key, "datasets-head"], queryFn: async ({ signal }) => DatasetWorkspaceListSchema.parse(await api.request("datasets", { limit: 1 }, signal)),
    enabled: visible && readsHead, staleTime: 10_000, retry: false,
    refetchInterval: query => !readsHead || query.state.error ? false : 15_000 });
  const pinned = catalogAccessDenied(head.error) ? undefined : head.data?.datasets.find(item => item.id.startsWith("tool-captures-"));
  const pinnedMatchesQuery = pinned && (!route.query.trim() || pinned.name.toLowerCase().includes(route.query.trim().toLowerCase()));
  const liveInventory = inventory && pinned && pinnedMatchesQuery && !route.after ? { ...inventory, datasets: { ...inventory.datasets, datasets: [pinned, ...inventory.datasets.datasets.filter(item => item.id !== pinned.id)] } } : inventory;
  const selected = useQuery({ queryKey: ["evaluation-workspace", api.key, "dataset", route.resourceId], enabled: liveDataset, queryFn: ({ signal }) => api.request<DatasetWorkspaceReceipt>("dataset", { id: route.resourceId }, signal),
    refetchOnWindowFocus: !editing, refetchOnReconnect: !editing,
    // Retry a missed revision on the next poll, including after request retries fail.
    refetchInterval: query => !editing && !route.revision && pinned?.id === route.resourceId && pinned.revision > (query.state.data?.revision ?? 0) ? 15_000 : false });
  const refreshedHead = useRef<string | null>(null);
  useEffect(() => {
    const key = `${api.key}:${pinned?.id}:${pinned?.revision}`;
    if (liveDataset && !editing && !selected.isFetching && pinned?.id === route.resourceId && selected.data && pinned.revision > selected.data.revision && refreshedHead.current !== key) { refreshedHead.current = key; void selected.refetch(); }
  }, [api.key, editing, liveDataset, pinned?.id, pinned?.revision, route.resourceId, selected.data, selected.isFetching, selected.refetch]);
  const version = useQuery({ queryKey: ["evaluation-workspace", api.key, "datasetVersion", route.resourceId, versionRevision, route.contentHash], enabled: Boolean(route.resourceId && versionRevision && route.datasetKind !== "release"), queryFn: async ({ signal }) => { const value = await api.request<DatasetWorkspaceReceipt>("datasetVersion", { id: route.resourceId, revision: versionRevision }, signal); if (value.publication?.release.contentHash !== route.contentHash) throw new Error("Dataset version differs from its pinned release."); return value; } });
  const dataset = versionRevision ? version.data : selected.data;
  const datasetReadError = versionRevision ? version.error : selected.error;
  const visibilityMenu = useDatasetVisibilityMenu(api,dataset?.publication ?? null,()=>{setVisibilityOpen(true);controls?.select({id:"visibility",label:"Visibility",onSelect:()=>{}});});
  const tab = route.detailTab ?? "tasks";
  const executableRelease = dataset?.workspace.draft.status === "published" ? dataset.publication?.release ?? null : null;
  const taskSelection = useEvaluationSetup();
  const task = dataset?.workspace.draft.tasks.find(item => item.id === taskId);
  async function closeEditor(id?: string) {
    setEditing(false); onRefresh();
    if (id === route.resourceId) void selected.refetch();
    if (id && (id === route.resourceId || await linkProjectResource({ kind: "dataset", location: "hosted", id })))
      navigate({ ...route, resourceId: id, detailTab: "tasks" });
  }
  async function upload() {
    if (busy) return; setBusy(true); setError(null);
    try {
      const folder = window.openpond?.selectFolder ? await window.openpond.selectFolder() : { canceled: false, path: importPath?.trim() };
      if (folder.canceled || !folder.path) return;
      await uploadFolder(folder.path);
      setImportOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  }
  async function uploadFolder(path: string) {
    const operation = await api.operation("uploadFolder", { path });
    const value = await api.request<DatasetWorkspaceReceipt>("uploadFolder", { directory: path, operationId: operation.id });
    await operation.acknowledge();
    onRefresh();
    if (await linkProjectResource({ kind: "dataset", location: "hosted", id: value.datasetId })) {
      setAuthored(null);
      navigate({ ...route, resourceId: value.datasetId, detailTab: "tasks", after: null });
    }
  }
  async function beginVersion() {
    if (!selected.data || busy) return; setBusy(true); setError(null);
    try { const operation = await api.operation("beginDatasetVersion", { id: selected.data.datasetId, revision: selected.data.revision });
      await api.request("beginDatasetVersion", { id: selected.data.datasetId, request: { operationId: operation.id, expectedRevision: selected.data.revision } });
      await operation.acknowledge(); navigate({ ...route, revision: undefined, contentHash: undefined }); await selected.refetch(); onRefresh(); setEditing(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  }
  async function publish() {
    if (!dataset || busy) return; setBusy(true); setError(null);
    try {
      const issues = draftPublishIssues(dataset.workspace.draft);
      if (issues.length) throw new Error(issues.map(issue => issue.message).join(" "));
      if (dataset.workspace.draft.metadata.connectedActivity) {
        const intent = { datasetId: dataset.datasetId, expectedRevision: dataset.revision };
        const operation = await api.operation("connectedPublishDataset", intent);
        await api.request("connectedPublishDataset", { ...intent, operationId: operation.id });
        await operation.acknowledge(); await selected.refetch(); onRefresh(); return;
      }
      const validated = await api.request<{ workspaceHash: string; packageHash: string }>("validateDataset", { id: dataset.datasetId, expectedRevision: dataset.revision });
      const operation = await api.operation("publishDataset", { id: dataset.datasetId, revision: dataset.revision, hash: validated.packageHash });
      await api.request("publishDataset", { id: dataset.datasetId, request: { operationId: operation.id, expectedRevision: dataset.revision, workspaceHash: validated.workspaceHash, packageHash: validated.packageHash } });
      await operation.acknowledge(); await selected.refetch(); onRefresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  }
  const inspectTask = setTaskId;
  const selectSidebarAction = useWorkspaceActions([
    { id: "workflow-evaluations",label:"Existing Workflow evaluations",onSelect:()=>setWorkflowEvaluations(true) },
    { id: "discover", label: "Discover", onSelect: () => setDiscovering(true) },
    { id: "connected-sources", label: "Recorded activity and imports", onSelect: () => setConnectedSources(true) },
    ...(visibilityOpen && dataset?.publication ? [{ id: "visibility", label: "Visibility", onSelect: () => {} }] : []),
  ]);
  useWorkspaceResourceName(dataset?.workspace.draft.name ?? (datasetReadError ? "Unavailable dataset" : null));
  const discoverPanel = discovering ? <DiscoverDatasets api={api} onClose={() => setDiscovering(false)} onImported={async id => {
    setDiscovering(false); onRefresh();
    if (await linkProjectResource({ kind: "dataset", location: "hosted", id }))
      navigate({ ...route, resourceId: id, datasetKind: "release", detailTab: "tasks" });
  }} /> : null;
  if (collection && projectKey && authored?.projectKey === projectKey && (!authored.request || authored.request === requested)) {
    return <AuthoredDatasetSources key={projectKey} connection={api.connection} initialSource={authored.source} expectedRevision={authored.revision}
      onBack={() => { if (authored.request) dismissSelection?.(); setAuthored(null); }} onUpload={api.projectId ? source =>
        uploadFolder(source.relativePath ? `${source.folderPath}/${source.relativePath}` : source.folderPath) : undefined} />;
  }
  if (route.datasetKind === "release" && route.resourceId) return <><ReleasedDatasetDetail api={api} inventory={inventory} route={route} navigate={navigate} />{discoverPanel}</>;
  const published = dataset?.workspace.draft.status === "published";
  const recordedSource = Boolean(dataset && executableRelease && dataset.workspace.draft.sourceRefs.some(source => "kind" in source && source.kind === "connected_activity"));
  const moreActions: WorkspaceMenuAction[] = [
    ...(dataset?.publication ? [{ id: "visibility", label: visibilityMenu.checked ? "Make Dataset private" : "Make Dataset public", description: visibilityMenu.checked ? "Currently public" : "Currently private", disabled: visibilityMenu.disabled, onSelect: () => visibilityMenu.change(!visibilityMenu.checked) }] : []),
    ...(recordedSource ? [{ id: "score-recorded", label: "Score recorded outputs", onSelect: () => setRecordedScoring(true) }] : []),
    { id: "connected-sources", label: "Recorded activity and imports", disabled: busy, onSelect: () => selectSidebarAction("connected-sources") },
    { id: "workflow-evaluations", label: "Use existing evaluation", disabled: busy, onSelect: () => selectSidebarAction("workflow-evaluations") },
    ...(dataset ? [{ id: "discover", label: "Discover datasets", disabled: busy, onSelect: () => selectSidebarAction("discover") }] : []),
    { id: "import-folder", label: "Import authored folder", disabled: busy, onSelect: () => { if (window.openpond?.selectFolder) void upload(); else setImportOpen(true); } },
    { id: "local-authoring", label: "Local authoring and import", onSelect: onLocalDatasets },
  ];
  return <><header className={`evaluation-workspace-header${route.resourceId ? "" : " workspace-collection-toolbar"}`}>
      <h1>{dataset?.workspace.draft.name ?? "Datasets"}</h1>
      {!route.resourceId ? <>
        <WorkspaceCollectionSearch label="Search datasets" value={route.query} onChange={query => navigate({ ...route, query, after: null })} />
        <DropdownSelect compact floating topLayer floatingMenuWidth={176}
          label="Sort datasets" triggerContent={<ArrowDownWideNarrow size={14} aria-hidden />}
          tooltip={route.sort === "name" ? "Name" : route.sort === "id" ? "Dataset identity" : "Latest update"}
          value={route.sort ?? "updated"} options={[{ value: "name", label: "Name" }, { value: "updated", label: "Latest update" }, { value: "id", label: "Dataset identity" }]}
          onChange={value => navigate({ ...route, sort: value as "id" | "name" | "updated", after: null })} />
        <WorkspaceActionButton label="Discover datasets" icon={<Compass />} disabled={busy} action={() => selectSidebarAction("discover")} />
        {projectKey && <WorkspaceActionButton label="Browse authored datasets" icon={<FolderOpen />} action={() => setAuthored({ projectKey })} />}
        <WorkspaceActionButton label={showHistory ? "Hide history datasets" : "Show history datasets"} icon={<History />}
          active={showHistory} action={() => setShowHistory(value => !value)} />
        <CatalogArchiveToggle organization={organization} />
        {refreshControl}
      </> : null}
      {executableRelease ? <DatasetExperimentButton release={executableRelease} route={route} /> : null}
      {dataset && dataset.workspace.draft.status === "draft" ? <button className="training-button secondary" disabled={busy || selected.isFetching} onClick={() => void publish()}>{busy ? "Checking…" : "Check and publish"}</button> : null}
      {dataset ? <button className="training-button" disabled={busy || selected.isFetching || Boolean(versionRevision)} onClick={() => { if (published) void beginVersion(); else setEditing(true); }}>{published ? "Create editable version" : "Edit Dataset"}</button> : null}
      <WorkspaceActionMenu label="More dataset actions" actions={moreActions} triggerClassName={route.resourceId ? undefined : ""} />
    </header>
    {visibilityMenu.error ? <ErrorToast error={visibilityMenu.error} /> : null}
    {readsHead && head.error ? <ErrorToast error={head.error.message} /> : null}
    {datasetReadError || error ? <ErrorToast error={datasetReadError?.message ?? error} /> : null}
    {versionRevision ? <p className="evaluation-version-banner" role="status">Viewing immutable published version. <button className="evaluation-link-button" onClick={() => { navigate({ ...route, revision: undefined, contentHash: undefined }); setTaskId(null); }}>Return to current workspace</button></p> : null}
    {dataset ? <><div className="evaluation-run-summary"><span className="evaluation-run-counts"><b>{dataset.workspace.draft.name}</b></span><EvaluationStatus status={dataset.publication ? "published" : "Not published"} /><span>{dataset.publication ? `Revision ${dataset.publication.release.revision}` : "Draft"}</span><span>{dataset.workspace.draft.tasks.length} {dataset.workspace.draft.tasks.length === 1 ? "task" : "tasks"}</span></div><nav className="evaluation-workspace-tabs" aria-label="Dataset tabs">{["tasks", "experiments", "graders", "versions"].map(value => <button key={value} aria-selected={tab === value} onClick={() => { setTaskId(null); navigate({ ...route, detailTab: value }); }}>{value[0]!.toUpperCase() + value.slice(1)}</button>)}</nav>
      {tab === "tasks" ? <><div className="evaluation-table-scroll evaluation-table-frame"><table className="training-data-table evaluation-workspace-table evaluation-task-table"><TechnicalTableHead><tr>{executableRelease ? <th scope="col"><DatasetTaskSelection release={executableRelease!} count={dataset.workspace.draft.tasks.length} route={route} /></th> : null}<th>Task</th><th>Input / error</th><th>Split</th></tr></TechnicalTableHead><tbody>{dataset.workspace.draft.tasks.map(item => <tr key={item.id} tabIndex={0} onClick={() => inspectTask(item.id)} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); inspectTask(item.id); } }}>{executableRelease ? <DatasetTaskCheckbox release={executableRelease} id={item.id} route={route} /> : null}<DatasetTaskPreview task={item} /><td>{item.split}</td></tr>)}<EvaluationTableState columns={executableRelease ? 4 : 3} empty={!dataset.workspace.draft.tasks.length}>Edit Dataset to add tasks, then check and publish the version.</EvaluationTableState></tbody></table></div></> : tab === "experiments" ? <DatasetExperiments api={api} releaseHash={dataset.publication?.release.contentHash ?? null} route={route} navigate={navigate} /> : tab === "graders" ? null : <><DatasetVersions api={api} datasetId={dataset.datasetId} onSelect={(revision, publication) => { setTaskId(null); navigate({ ...route, revision: revision ?? undefined, contentHash: publication?.release.contentHash, detailTab: "tasks" }); }} /><dl className="evaluation-workspace-meta evaluation-card"><dt>Workspace revision</dt><dd>{dataset.revision}</dd><dt>Workspace hash</dt><dd>{dataset.workspace.contentHash}</dd><dt>Published release</dt><dd>{dataset.publication?.release.id ?? "Unpublished"}</dd><dt>Release hash</dt><dd>{dataset.publication?.release.contentHash ?? "Unpublished"}</dd><dt>Package hash</dt><dd>{dataset.publication?.packageHash ?? "Unpublished"}</dd></dl></>}
      <div hidden={tab !== "graders"}><DatasetGraders key={`${dataset.datasetId}:${dataset.revision}`} api={api} dataset={dataset} readOnly={Boolean(versionRevision) || dataset.workspace.draft.status !== "draft"} onSaved={() => { void selected.refetch(); onRefresh(); }} /></div>
    </> : collection ? <>{releaseError ? <ErrorToast error={releaseError} prefix="Released datasets">
      <button className="training-text-button" onClick={onRetryReleases}>Retry</button>
    </ErrorToast> : null}<DatasetCollectionTable nextPage={nextPage} api={api} inventory={liveInventory} route={route} navigate={navigate} loading={inventoryLoading ?? !inventory} showHistory={showHistory} organization={organization}
      onOpenAuthored={source => { if (projectKey) setAuthored({ projectKey, source }); }}
      error={inventoryError} retry={() => { if (readsHead) void head.refetch(); onRefresh(); }} />{route.after ? <button type="button" onClick={() => navigate({ ...route, after: null })}>First dataset page</button> : null}</> : !datasetReadError ? <p role="status">Loading dataset…</p> : null}
    {visibilityOpen && dataset?.publication ? <DatasetVisibility api={api} dataset={dataset} onClose={() => setVisibilityOpen(false)} /> : null}
    {discoverPanel}
    {importOpen ? <WorkspacePanel dialog label="Import authored folder" onRequestClose={() => { if (!busy) setImportOpen(false); }}><header><h2>Import authored folder</h2></header>
      <form onSubmit={event => { event.preventDefault(); if (importPath?.trim()) void upload(); }}><label>Authored folder path<input data-autofocus value={importPath ?? ""} disabled={busy} onChange={event => setImportPath(event.target.value)} /></label>
        <div className="settings-button-row"><button className="training-button secondary" type="button" disabled={busy} onClick={() => setImportOpen(false)}>Cancel</button><button className="training-button" type="submit" disabled={busy || !importPath?.trim()}>{busy ? "Importing…" : "Import folder"}</button></div>
      </form></WorkspacePanel> : null}
    {workflowEvaluations?<WorkflowEvaluationDiscovery key={api.key} api={api} inventory={inventory} route={route} navigate={navigate} onClose={()=>setWorkflowEvaluations(false)}/>:null}
    {recordedScoring && dataset && executableRelease ? <ConnectedRecordedSetup api={api} dataset={dataset} caseIds={dataset.workspace.draft.tasks.filter(task => taskSelection.selected(executableRelease, task.id)).map(task => task.id)} onClose={() => setRecordedScoring(false)} onStarted={async (execution, pass) => { setRecordedScoring(false); onRefresh(); if (await linkProjectResource({ kind: "benchmark", location: "hosted", id: execution.id })) navigate({ ...route, page: "experiments", resourceId: execution.id, projectId: execution.request.projectId, passId: pass.id, detailTab: "cases", datasetKind: undefined, revision: undefined, contentHash: undefined }); }} /> : null}
    {connectedSources && api.humanContext ? <ConnectedSources key={api.key + JSON.stringify(route.reviewSource ?? null)} initialSelection={route.reviewSource} api={api} ownerUserId={api.humanContext.actorId} projects={inventory?.projects.projects.filter(project => !project.archived && project.ownerScope === "personal" && project.creatorUserId === api.humanContext!.actorId).map(project => ({ id: project.id, name: project.content.name })) ?? []} onClose={() => { setConnectedSources(false); if(route.reviewSource) navigate({ ...route, reviewSource: undefined }); }} onDataset={(id, projectId) => { setConnectedSources(false); onRefresh(); navigate({ ...route, reviewSource: undefined, projectId, resourceId: id, detailTab: "tasks", datasetKind: undefined }); }} /> : null}
    {editing ? <HostedDatasetEditor api={api} existing={dataset ?? null} onClose={closeEditor} onSaved={closeEditor} /> : null}
    {task ? <DatasetTaskDialog onClose={() => setTaskId(null)}><DatasetTaskInspector task={task} /></DatasetTaskDialog> : null}
  </>;
}
