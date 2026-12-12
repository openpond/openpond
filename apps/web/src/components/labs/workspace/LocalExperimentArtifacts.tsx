import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LocalExperimentArtifactListSchema, type LocalExperimentArtifact, type WorkspaceDiffFile } from "@openpond/contracts/workspaces";
import { apiFetch, type ClientConnection } from "../../../api/api-client";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { connectionQueryScope } from "../../../lib/query-scope";
import { ErrorToast } from "../../common/ErrorToast";
import { WorkspaceCodeViewer } from "../../workspace/ui/WorkspaceViewer";
import { ResearchCardBackButton } from "../ResearchCardBack";
import { useCatalogVisible } from "./catalog-visibility";
import { ResultRunOverview } from "./ResultRunOverview";

export type LocalExperimentArtifactRow = LocalExperimentArtifact & { key: string; workspaceId: string };

const emptyArtifacts: LocalExperimentArtifactRow[] = [];

export function useLocalExperimentArtifacts(connection: ClientConnection | null) {
  const { authorityLost, inventoryBlock, projectKey, sourceFolders } = useProjectMemberships();
  const visible = useCatalogVisible();
  const ids = sourceFolders.filter(folder => !folder.unavailable).map(folder => folder.workspaceId);
  const allowed = Boolean(connection && ids.length && !inventoryBlock && !authorityLost);
  const query = useQuery({
    queryKey: ["local-experiment-artifacts", connectionQueryScope(connection), projectKey, ids],
    enabled: allowed && visible,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: allowed && visible ? 30_000 : false,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!connection) throw new Error("Connect to the desktop to read local experiment files.");
      const pages = await Promise.allSettled(ids.map(async workspaceId => {
        const page = LocalExperimentArtifactListSchema.parse(await apiFetch(connection,
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/local-experiment-artifacts`, { signal }));
        return { workspaceId, ...page };
      }));
      return {
        rows: pages.flatMap<LocalExperimentArtifactRow>(page => page.status === "fulfilled" ? page.value.items.map(artifact => ({
          ...artifact, workspaceId: page.value.workspaceId, key: `local-artifact:${page.value.workspaceId}:${artifact.id}`,
        })) : []),
        failed: pages.some(page => page.status === "rejected" || page.value.invalidCount > 0),
      };
    },
  });
  return {
    available: allowed,
    rows: allowed ? query.data?.rows ?? emptyArtifacts : emptyArtifacts,
    loading: allowed && query.isPending,
    error: allowed ? query.error ?? (query.data?.failed ? "Some local experiment files could not be read." : null) : null,
    retry: query.refetch,
    projectKey,
  };
}

export function LocalExperimentArtifactDetail({ artifact, connection, onBack }: {
  artifact: LocalExperimentArtifactRow;
  connection: ClientConnection;
  onBack: () => void;
}) {
  const [sourcePath, setSourcePath] = useState(artifact.sourcePaths[0]);
  const source = useQuery({
    queryKey: ["local-experiment-source", connectionQueryScope(connection), artifact.key, sourcePath, artifact.updatedAt],
    queryFn: async ({ signal }) => {
      const file = await apiFetch<WorkspaceDiffFile>(connection,
        `/v1/workspaces/${encodeURIComponent(artifact.workspaceId)}/file?path=${encodeURIComponent(sourcePath)}`, { signal });
      if (file.content == null || file.contentEncoding) throw new Error("This file has no text preview.");
      return file.content;
    },
    retry: false,
  });
  return <>
    <ResearchCardBackButton label={`Back to ${artifact.kind === "model" ? "models" : "graders"}`} onBack={onBack} />
    <ResultRunOverview fields={[
      { label: artifact.kind === "model" ? "Model" : "Grader", value: artifact.name },
      { label: "Source", value: "Local project folder" },
      { label: "Method", value: artifact.method },
      { label: "Version", value: artifact.version },
    ]} />
    <p>{artifact.description}</p>
    <div className="workspace-collection-toolbar" role="group" aria-label="Artifact files">
      {artifact.sourcePaths.map(path => <button className="training-button secondary" type="button" key={path}
        aria-pressed={sourcePath === path} onClick={() => setSourcePath(path)}>{path.split("/").at(-1)}</button>)}
    </div>
    {source.error ? <ErrorToast error={source.error} prefix="Local source" /> : source.isPending ? <p role="status">Loading source…</p> :
      <WorkspaceCodeViewer title={sourcePath} source={source.data} />}
  </>;
}
