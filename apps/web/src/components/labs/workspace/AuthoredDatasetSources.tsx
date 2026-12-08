import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CloudUpload, RotateCw } from "lucide-react";
import type { AuthoredDatasetSourceRef } from "@openpond/contracts";
import type { ClientConnection } from "../../../api/api-client";
import { useAppToast, useErrorToast } from "../../../app/AppToastContext";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { CatalogText } from "../CatalogIndicators";
import { ResearchCardBackButton } from "../ResearchCardBack";
import { authoredDatasetDetailQuery, authoredDatasetKey, authoredDatasetRef, authoredDatasetStatus, useAuthoredDatasetCatalog } from "./authored-dataset-catalog";
import { DatasetTaskDialog, DatasetTaskInspector } from "./DatasetTaskInspector";
import { DatasetTaskPreview } from "./DatasetTaskPreview";
import { EvaluationStatus } from "./EvaluationPresentation";
import { WorkspacePanel } from "./WorkspacePanel";
import { useLocalResourceDisplayName } from "./local-resource-display-name";

const tablePageSize = 40;
export function AuthoredDatasetSources({ connection, onBack, initialSource, expectedRevision, onUpload }: {
  connection: ClientConnection; onBack(): void; initialSource?: AuthoredDatasetSourceRef;
  expectedRevision?: number;
  onUpload?: (source: AuthoredDatasetSourceRef) => Promise<void>;
}) {
  const [selected, setSelected] = useState<AuthoredDatasetSourceRef | null>(initialSource ?? null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [limit, setLimit] = useState(tablePageSize);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const toast = useAppToast();
  const displayLocalName = useLocalResourceDisplayName();
  const catalog = useAuthoredDatasetCatalog(connection, !selected);
  const { allowed: enabled, query: list } = catalog;
  const detail = useQuery({
    ...authoredDatasetDetailQuery(connection, catalog, selected),
    refetchOnWindowFocus: "always",
  });
  const current = enabled ? selected ? detail : list : null;
  const changed = expectedRevision != null && detail.data?.draft && detail.data.draft.revision !== expectedRevision;
  useErrorToast(current?.error ?? (changed ? "This dataset changed on disk. Reopen it from the Dataset list." : null), { prefix: "Authored datasets" });
  const draft = enabled && !detail.error && !changed ? detail.data?.draft : undefined;
  const draftName = draft ? displayLocalName(draft.name) : null;
  const task = draft?.tasks.find(task => task.id === selectedTaskId);
  const entries = enabled && !list.error ? list.data?.entries ?? [] : [];

  function goBack() {
    if (!selected || initialSource) return onBack();
    setSelected(null);
    setSelectedTaskId(null);
    setLimit(tablePageSize);
  }

  async function upload() {
    if (!onUpload || !selected || uploading) return;
    setUploading(true);
    try {
      await onUpload(selected);
      setUploadOpen(false);
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not upload the Dataset.", "error");
    } finally {
      setUploading(false);
    }
  }

  return <div className={selected ? "authored-dataset-detail" : "labs-flat-body"}>
    <div className="workspace-collection-toolbar">
      <ResearchCardBackButton label={selected && !initialSource ? "Back to authored datasets" : "Back to datasets"} onBack={goBack} />
      <CatalogText label={draftName || (selected ? "Authored dataset" : "Authored datasets")} />
      {draft && onUpload ? <WorkspaceActionButton label="Upload draft to cloud" icon={<CloudUpload size={16} />}
        action={() => setUploadOpen(true)} /> : null}
      <WorkspaceActionButton label="Refresh authored datasets" icon={<RotateCw />} disabled={!current || current.isFetching}
        action={() => void current?.refetch()} />
    </div>
    {!enabled ? <p>The authored sources are unavailable in the current Project.</p>
      : current?.isLoading ? <p role="status">Loading authored datasets…</p>
      : selected ? draft && <>
        <div className="evaluation-run-summary">
          <EvaluationStatus status={authoredDatasetStatus[draft.status]} />
          <span>Revision {draft.revision}</span>
        </div>
        <div className="evaluation-table-scroll evaluation-table-frame">
          <table className="training-data-table evaluation-workspace-table evaluation-task-table" aria-label="Authored tasks">
            <TechnicalTableHead><tr><th scope="col">Task</th><th scope="col">Input / error</th><th scope="col">Split</th></tr></TechnicalTableHead>
            <tbody>{draft.tasks.slice(0, limit).map(task => <tr key={task.id} tabIndex={0} aria-selected={task.id === selectedTaskId}
              onClick={() => setSelectedTaskId(task.id)} onKeyDown={event => {
                if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  setSelectedTaskId(task.id);
                }
              }}>
              <DatasetTaskPreview task={task} />
              <td>{task.split}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {!draft.tasks.length && <p>No task rows in the authored documents.</p>}
        {draft.tasks.length > limit && <button type="button" className="training-text-button"
          onClick={() => setLimit(count => count + tablePageSize)}>Load more tasks</button>}
      </> : <>
        {entries.length > 0 && <div className="training-table-wrap">
          <table className="training-data-table authored-dataset-table" aria-label="Authored datasets">
            <TechnicalTableHead><tr><th scope="col">Dataset</th><th scope="col">Revision</th><th scope="col">Source</th></tr></TechnicalTableHead>
            <tbody>{entries.slice(0, limit).map(entry => <tr key={authoredDatasetKey(entry)}>
              <td><CatalogText compact label={displayLocalName(entry.name) || entry.draftId} onClick={() => {
                setSelected(authoredDatasetRef(entry));
                setLimit(tablePageSize);
              }} /></td>
              <td>{entry.revision}</td>
              <td><CatalogText label={entry.relativePath ? entry.folderPath + "/" + entry.relativePath : entry.folderPath} /></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!entries.length && !list.error && <p>No authored datasets were found in the available source folders.</p>}
        {list.data?.incomplete && <p role="status">Some folders could not be scanned. Refresh to check current sources.</p>}
        {entries.length > limit && <button type="button" className="training-text-button"
          onClick={() => setLimit(count => count + tablePageSize)}>Load more datasets</button>}
      </>}
    {task && <DatasetTaskDialog onClose={() => setSelectedTaskId(null)}>
      <DatasetTaskInspector task={task} />
    </DatasetTaskDialog>}
    {uploadOpen && draft && <WorkspacePanel dialog label="Upload draft to cloud" onRequestClose={uploading ? undefined : () => setUploadOpen(false)}>
      <header><h2>Upload draft to cloud</h2></header>
      <p>Upload {draft.name}, including its tasks and package files, to the active cloud Project as a draft.</p>
      <footer className="creation-dialog-actions">
        <button type="button" className="training-button secondary" disabled={uploading} onClick={() => setUploadOpen(false)}>Cancel</button>
        <button type="button" className="training-button" disabled={uploading} onClick={() => void upload()}>{uploading ? "Uploading…" : "Upload draft"}</button>
      </footer>
    </WorkspacePanel>}
  </div>;
}
