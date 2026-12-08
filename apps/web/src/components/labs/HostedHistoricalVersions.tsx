import {ArchitectureCard, savedArchitectureSummary} from "./ArchitectureCard";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { ModelProject } from "@openpond/contracts";
import { HostedModelProjectDetailSchema } from "openpond-sdk/model-projects";
import { parseAndVerifySavedModelVersionRead, parseAndVerifyTrainingResult } from "openpond-sdk/training";
import { api } from "../../api";
import { ApiRequestError, apiFetch } from "../../api/api-client";
import { ErrorToast } from "../common/ErrorToast";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { connectionQueryScope } from "../../lib/query-scope";
import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { CatalogText } from "./CatalogIndicators";
import { modelsLocation, navigateModelsRoute } from "./lab-primary-tab-state";
import { useCatalogVisible } from "./workspace/catalog-visibility";
import type { WorkspaceApi } from "./workspace/workspace-api";

const pageSize = 6;
const savedResultRole = "saved_model_result";

export function HostedHistoricalVersions({ project, workspace }: { project: ModelProject; workspace: WorkspaceApi }) {
  const scope = useProjectLearningScope();
  const visible = useCatalogVisible();
  const [limit, setLimit] = useState(pageSize);
  const [selected, setSelected] = useState<string | null>(null);
  const hosted = project.hosted;
  const hostedId = hosted?.projectId;
  const authorized = Boolean(visible && hostedId && hosted?.teamId === workspace.teamId && !scope.loading &&
    scope.directlyAllows("model", "hosted", hostedId));
  const scopeKey = ["hosted-model-version-history", connectionQueryScope(workspace.connection), workspace.key, scope.projectKey, hostedId];
  const metadata = useQuery({
    enabled: authorized,
    queryKey: [...scopeKey, "metadata"],
    queryFn: async () => {
      // Opening an existing local summary reads the hosted descriptor. The server
      // leaves its authoring packages and histories in place.
      const response = await api.trainingRequest<{ hosted: unknown }>(workspace.connection,
        `/hosted-model-projects/${encodeURIComponent(hostedId!)}/open`, {
          profileId: project.profileId, teamId: workspace.teamId, apiOrigin: hosted!.apiOrigin, includeHistory: false,
        });
      const detail = HostedModelProjectDetailSchema.parse(response.hosted);
      if (detail.project.id !== hostedId || detail.project.teamId !== workspace.teamId ||
          detail.project.portableProjectId !== hosted!.portableProjectId) {
        throw new Error("The hosted Model version index belongs to another Model.");
      }
      return detail;
    },
    staleTime: 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const detail = authorized && !metadata.error ? metadata.data : undefined;
  const refs = detail?.resources.filter(link => link.kind === "model_version") ?? [];
  const jobRefs = refs.filter(link => link.role === savedResultRole);
  const pinnedRefs = refs.filter(link => link.role !== savedResultRole);
  const origin = scope.projectKey?.startsWith("training:") ? scope.projectKey.slice(9) : null;
  const deviceJobs = scope.deviceTraining?.jobs.filter(job => job.modelProjectId === hostedId).map(job => job.id) ?? [];
  const jobIds = jobRefs.length
    ? [...new Set([...(detail?.latestJobIds ?? []), ...deviceJobs])].filter(id => scope.allowsTrainingRun(id))
    : [];
  const reads = [
    ...pinnedRefs.map(({ ref }) => ({ kind: "version" as const, id: ref.contentHash })),
    ...jobIds.map(id => ({ kind: "result" as const, id })),
  ];
  const results = useQueries({ queries: reads.slice(0, limit).map(row => {
    const sourceProject = row.kind === "result" ? scope.deviceTrainingRunProject(row.id, hostedId) ?? origin : null;
    return {
      queryKey: [...scopeKey, row.kind, row.id, sourceProject], enabled: authorized,
      staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
      retry: (attempt: number, error: unknown) => attempt < 1 &&
        error instanceof ApiRequestError && (error.status === 429 || error.status >= 500),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const params = new URLSearchParams({ teamId: workspace.teamId });
        if (row.kind === "version") {
          params.set("versionHash", row.id);
          const read = await parseAndVerifySavedModelVersionRead(await apiFetch(workspace.connection,
            `/v1/training/saved-models/${encodeURIComponent(hostedId!)}/version?${params}`, { signal }),
          workspace.teamId, hostedId!, row.id);
          return read.version ? { version: read.version, name: read.model.name } : null;
        }
        if (sourceProject) params.set("projectId", sourceProject);
        const result = await parseAndVerifyTrainingResult(await apiFetch(workspace.connection,
          `/v1/training/hosted-jobs/${encodeURIComponent(row.id)}/result?${params}`, { signal }),
        { jobId: row.id, teamId: workspace.teamId });
        if (!result.savedVersion || result.job.modelProjectId !== hostedId) return null;
        const artifact = result.savedVersion.candidate.artifact;
        return jobRefs.some(({ ref }) => ref.id === artifact.id && ref.contentHash === artifact.contentHash)
          ? { version: result.savedVersion, name: result.name } : null;
      },
    };
  }) });
  const readError = results.find(result => result.error)?.error;
  useErrorToast(authorized ? metadata.error ?? readError : null, { prefix: "Hosted Model history" });
  if (!authorized) return null;
  const rows = [...new Map(results.flatMap(result => result.data && !result.error ?
    [[result.data.version.contentHash, result.data] as const] : [])).values()]
    .sort((left, right) => right.version.createdAt.localeCompare(left.version.createdAt));
  return <section aria-label="Hosted version history" className="labs-hosted-version-history">
    <h3>Hosted versions</h3>
    {metadata.isPending || results.some(result => result.isPending) ? <p role="status">Loading hosted version metadata…</p> : null}
    {metadata.error && <button type="button" className="training-text-button" onClick={() => void metadata.refetch()}>Retry hosted history</button>}
    {readError && <button type="button" className="training-text-button"
      onClick={() => { for (const result of results) if (result.isError) void result.refetch(); }}>Retry version reads</button>}
    {rows.length > 0 && <div className="training-table-wrap">
      <table className="training-data-table" aria-label="Saved hosted versions">
        <TechnicalTableHead><tr><th>Version</th><th>Saved</th><th>Source</th></tr></TechnicalTableHead>
        <tbody>{rows.map(({ version, name }) => {
          const exact = version.schemaVersion === "openpond.trainingModelVersion.v1" ? version : null;
          const openRun = exact && scope.allowsTrainingRun(exact.jobId);
          return <tr key={version.contentHash} aria-selected={selected === version.contentHash}>
            <td><CatalogText compact label={name} onClick={() => setSelected(selected === version.contentHash ? null : version.contentHash)} /></td>
            <td>{new Date(version.createdAt).toLocaleDateString()}</td>
            <td>{openRun ? <button type="button" className="training-text-button" onClick={() => void navigateModelsRoute(
              modelsLocation("runs", null, { area: "console", projectId: origin, resourceId: `hosted-run:${exact.jobId}` })
            )}>Open run</button> : "Hosted"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {rows.filter(({ version }) => version.contentHash === selected).map(({ version }) =>
      <div key={version.contentHash}><ArchitectureCard summary={savedArchitectureSummary(version)} connection={workspace.connection} teamId={workspace.teamId} modelProjectId={hostedId!} subject={{kind:"saved",versionHash:version.contentHash}}/>
      <details open className="results-provenance"><summary>Exact saved version</summary>
        <pre>{JSON.stringify(version, null, 2)}</pre>
      </details></div>)}
    {detail && limit >= reads.length && !rows.length && !readError && !results.some(result => result.isPending) &&
      <p>No saved hosted versions were found in this view.</p>}
    {reads.length > limit && <button type="button" className="training-text-button"
      disabled={results.some(result => result.isPending)} onClick={() => setLimit(previous => previous + pageSize)}>Load older versions</button>}
  </section>;
}

export function ExactHostedModelVersion({ project, workspace, versionHash }: {
  project: ModelProject;
  workspace: WorkspaceApi;
  versionHash: string;
}) {
  const scope = useProjectLearningScope();
  const visible = useCatalogVisible();
  const hosted = project.hosted;
  const allowed = hosted?.teamId === workspace.teamId && scope.directlyAllows("model", "hosted", hosted.projectId);
  const query = useQuery({
    enabled: visible && allowed,
    queryKey: ["exact-hosted-model-version", workspace.key, hosted?.projectId, versionHash],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ teamId: workspace.teamId, versionHash });
      const id = hosted!.projectId;
      return parseAndVerifySavedModelVersionRead(await apiFetch(workspace.connection,
        `/v1/training/saved-models/${encodeURIComponent(id)}/version?${params}`, { signal }),
        workspace.teamId, id, versionHash);
    },
  });
  if (!allowed) return null;
  return <section aria-label="Evaluated saved Model version" className="labs-hosted-version-history">
    <h3>Evaluated saved version</h3>
    <ArchitectureCard summary={!query.error && query.data?.version ? savedArchitectureSummary(query.data.version) : undefined} connection={workspace.connection} teamId={workspace.teamId} modelProjectId={hosted!.projectId} subject={{kind:"saved",versionHash}}/>
    <ErrorToast error={query.error} prefix="Saved Model version"><button type="button"
      onClick={() => void query.refetch()}>Retry version</button></ErrorToast>
    {query.isLoading && <p role="status">Loading the evaluated version…</p>}
    {!query.error && query.data?.version && <pre>{JSON.stringify(query.data.version, null, 2)}</pre>}
    {query.isSuccess && !query.data.version && <p>This exact Model version is unavailable.</p>}
  </section>;
}
