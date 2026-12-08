import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, RotateCw } from "lucide-react";
import { z } from "zod";
import { AuthoredDatasetSourcesSchema, type AuthoredDatasetSourceRef } from "@openpond/contracts";
import { TasksetDraftSchema } from "@openpond/contracts/taskset-drafts";
import { apiFetch, type ClientConnection } from "../../../api/api-client";
import { useErrorToast } from "../../../app/AppToastContext";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { CatalogText } from "../CatalogIndicators";
import { useCatalogVisible } from "./catalog-visibility";
import { EvaluationCard } from "./EvaluationPresentation";
import { WorkspacePanel } from "./WorkspacePanel";

const detailSchema = z.object({ draft: TasksetDraftSchema, sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const tablePageSize = 40;
const datasetKey = (source: AuthoredDatasetSourceRef) => JSON.stringify([
  source.localProjectKey, source.localProjectCreatedAt, source.folderPath, source.relativePath, source.draftId,
]);

export function AuthoredDatasetSources({ connection, onBack }: { connection: ClientConnection; onBack(): void }) {
  const { scope, owner, projectKey, authorityLost } = useProjectMemberships();
  const visible = useCatalogVisible();
  const [selected, setSelected] = useState<AuthoredDatasetSourceRef | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [limit, setLimit] = useState(tablePageSize);
  const enabled = visible && Boolean(projectKey && scope && !authorityLost);
  const key = ["authored-dataset-sources", owner, projectKey];
  const list = useQuery({
    queryKey: key, enabled: enabled && !selected, retry: false, staleTime: 10_000,
    queryFn: async ({ signal }) => AuthoredDatasetSourcesSchema.parse(await apiFetch(connection, "/v1/project-memberships", {
      method: "POST", signal, body: JSON.stringify({ action: "authored_dataset_sources", scope, projectKey }),
    })),
  });
  const detail = useQuery({
    queryKey: [...key, selected && datasetKey(selected)], enabled: enabled && !!selected,
    retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => detailSchema.parse(await apiFetch(connection, "/v1/project-memberships", {
      method: "POST", signal, body: JSON.stringify({ action: "read_authored_dataset", scope, projectKey, source: selected }),
    })),
  });
  const current = enabled ? selected ? detail : list : null;
  useErrorToast(current?.error, { prefix: "Authored datasets" });
  const draft = enabled && !detail.error ? detail.data?.draft : undefined;
  const task = draft?.tasks.find(task => task.id === selectedTaskId);
  const entries = enabled && !list.error ? list.data?.entries ?? [] : [];

  function goBack() {
    if (!selected) return onBack();
    setSelected(null);
    setSelectedTaskId(null);
    setLimit(tablePageSize);
  }

  return <div className="labs-flat-body">
    <div className="workspace-collection-toolbar">
      <WorkspaceActionButton label={selected ? "Back to authored datasets" : "Back to datasets"}
        icon={<ArrowLeft />} action={goBack} />
      <span>{selected ? "Authored dataset" : "Authored datasets"}</span>
      <WorkspaceActionButton label="Refresh authored datasets" icon={<RotateCw />} disabled={!current || current.isFetching}
        action={() => void current?.refetch()} />
    </div>
    {!enabled ? <p>The authored sources are unavailable in the current Project.</p>
      : current?.isLoading ? <p role="status">Loading authored datasets…</p>
      : selected ? draft && <>
        <div className="workspace-collection-toolbar">
          <CatalogText label={draft.name || "Untitled dataset"} />
          <span>Revision {draft.revision}</span>
          <span>Read-only</span>
        </div>
        <div className="training-table-wrap">
          <table className="training-data-table" aria-label="Authored tasks">
            <TechnicalTableHead><tr><th scope="col">Task</th><th scope="col">Input</th></tr></TechnicalTableHead>
            <tbody>{draft.tasks.slice(0, limit).map(task => <tr key={task.id}>
              <td><CatalogText label={task.id} compact onClick={() => setSelectedTaskId(task.id)} /></td>
              <td><CatalogText label={typeof task.input.prompt === "string" ? task.input.prompt : JSON.stringify(task.input)} /></td>
            </tr>)}</tbody>
          </table>
        </div>
        {!draft.tasks.length && <p>No task rows in the authored documents.</p>}
        {draft.tasks.length > limit && <button type="button" className="training-text-button"
          onClick={() => setLimit(count => count + tablePageSize)}>Load more tasks</button>}
      </> : <>
        {entries.length > 0 && <div className="training-table-wrap">
          <table className="training-data-table" aria-label="Authored datasets">
            <TechnicalTableHead><tr><th scope="col">Dataset</th><th scope="col">Revision</th><th scope="col">Source</th></tr></TechnicalTableHead>
            <tbody>{entries.slice(0, limit).map(entry => <tr key={datasetKey(entry)}>
              <td><CatalogText compact label={entry.name || entry.draftId} onClick={() => {
                const { localProjectKey, localProjectCreatedAt, folderPath, relativePath, draftId } = entry;
                setSelected({ localProjectKey, localProjectCreatedAt, folderPath, relativePath, draftId });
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
    {task && <WorkspacePanel action="task" label="Authored task" onRequestClose={() => setSelectedTaskId(null)}>
      <header><h2>{task.id}</h2></header>
      <EvaluationCard title="Input"><pre>{JSON.stringify(task.input, null, 2)}</pre></EvaluationCard>
      <EvaluationCard title="Authored record"><pre>{JSON.stringify(task, null, 2)}</pre></EvaluationCard>
    </WorkspacePanel>}
  </div>;
}
