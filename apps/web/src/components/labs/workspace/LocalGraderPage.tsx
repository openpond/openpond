import { ErrorToast } from "../../common/ErrorToast";
import { Code2 } from "lucide-react";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { WorkspaceCodeViewer } from "../../workspace/ui/WorkspaceViewer";
import { useOpenWorkspaceSource } from "../../workspace-diff/workspace-source-context";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { EvaluationCard } from "./EvaluationPresentation";
import { useLocalLearningCatalog, profileDisplayName, LocalDatasetMetadataSchema, localMetadataGraders } from "./local-learning-catalog";
import type { WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { localGraderInspectionQuery } from "./local-grader-source";
export function LocalGraderPage({ api, route, navigate }: { api: WorkspaceApi; route: ModelsRoute; navigate: (value: ModelsRoute) => void }) {
  const openSource = useOpenWorkspaceSource();
  const query = useLocalLearningCatalog(api);
  const found = query.data?.flatMap(dataset => dataset.graders.map(grader => ({ dataset, grader }))).find(row => row.grader.id === route.resourceId);
  const historical = useQuery({ queryKey: ["local-grader-revision", api.key, found?.dataset.summary.id, route.revision],
    enabled: Boolean(found && route.revision && route.revision !== found.dataset.summary.revision),
    queryFn: async ({signal}) => LocalDatasetMetadataSchema.parse(await api.localDatasets("read", {view:"metadata",revision:route.revision}, found!.dataset.summary.id, signal)),
  });
  const dataset = historical.data && found ? { ...found.dataset, summary: historical.data.summary } : found?.dataset;
  const grader = historical.data ? localMetadataGraders(historical.data.record).find(grader => grader.graderId === found?.grader.graderId) : found?.grader;
  const exact = dataset && grader && (!route.contentHash || route.contentHash === grader.configurationHash) &&
    (!route.revision || route.revision === dataset.summary.revision);
  const inspection = useQuery({ ...localGraderInspectionQuery(api, exact ? {
    datasetId: dataset.summary.id, revision: dataset.summary.revision, graderId: grader.graderId, configurationHash: grader.configurationHash,
  } : null), enabled: Boolean(exact), retry: false });
  useWorkspaceResourceName(grader?.name ?? null);
  if (query.isPending) return <p role="status">Loading grader…</p>;
  if (query.error) return <ErrorToast error={query.error.message}><button className="training-text-button" onClick={() => void query.refetch()}>Retry</button></ErrorToast>;
  if (!found) return <ErrorToast error={"This saved local grader is unavailable."} />;
  if (route.revision && route.revision !== found.dataset.summary.revision && historical.isPending) return <p role="status">Loading saved grader revision…</p>;
  if (historical.error) return <ErrorToast error={historical.error.message} />;
  if (!dataset || !grader) return <ErrorToast error={"This grader was not part of the selected Dataset revision."} />;
  if (!exact)
    return <ErrorToast error={"This grader's saved Dataset revision changed."}><button className="training-text-button" onClick={() => navigate({ ...route, revision: dataset.summary.revision, contentHash: grader.configurationHash })}>Open current version</button></ErrorToast>;
  const result = inspection.data;
  const source = result?.source;
  return <>
    <header className="evaluation-workspace-header"><h1>{grader.name}</h1>
      {source && openSource ? <WorkspaceActionButton label="Open grader source" icon={<Code2 />} action={() => openSource(source)} /> : null}
      <button className="training-button secondary" onClick={() => navigate({ ...route, page: "datasets",
        resourceId: dataset.summary.id, detailTab: "graders", revision: undefined, contentHash: undefined, executionLocation: "local" })}>Open Dataset</button>
    </header>
    <EvaluationCard title={grader.name}><dl className="evaluation-workspace-meta">
      <dt>Profile</dt><dd>{profileDisplayName(dataset.profileTarget?.profileId)}</dd><dt>Workflow</dt><dd>{dataset.profileTarget?.workflowId ?? "—"}</dd>
      <dt>Dataset</dt><dd>{dataset.summary.name}, Revision {dataset.summary.revision}</dd><dt>Grader</dt><dd>{grader.graderId}, Version {grader.version}</dd>
      <dt>Type</dt><dd>{grader.kind.replaceAll("_", " ")}</dd><dt>Checked examples</dt><dd>{grader.checkState}</dd>
      <dt>Weight</dt><dd>{grader.weight}</dd><dt>Hard gate</dt><dd>{grader.hardGate ? "Yes" : "No"}</dd>
      <dt>Training reward</dt><dd>{grader.rewardEligible ? "Eligible" : "Validation only"}</dd><dt>Expected answers</dt><dd>{grader.privileged ? "Evaluator-private" : "Policy-visible contract"}</dd>
      {grader.fields.length ? <><dt>Checked fields</dt><dd>{grader.fields.join(", ")}</dd></> : null}
      {result?.entryPoint ?? grader.verifierPath ? <><dt>Verifier entry point</dt><dd>{result?.entryPoint ?? grader.verifierPath}</dd></> : null}
      <dt>Configuration hash</dt><dd>{grader.configurationHash}</dd>
    </dl></EvaluationCard>
    {inspection.isPending ? <p role="status">Loading definition…</p> : null}
    {inspection.error ? <ErrorToast error={inspection.error}><button className="training-text-button" onClick={() => void inspection.refetch()}>Retry definition</button></ErrorToast> : null}
    {result ? <>
      {grader.kind === "custom_verifier" ? result.file ? <WorkspaceCodeViewer
        title={result.file.truncated ? `${result.file.path} (partial source)` : result.file.path} source={result.file.content} /> :
        <EvaluationCard title="Verifier source"><p>The saved revision contains the verifier definition. Its entry-point file is unavailable.</p></EvaluationCard> :
        <WorkspaceCodeViewer title="Definition" source={JSON.stringify(result.grader, null, 2)} />}
      <EvaluationCard title="Checks"><p>{grader.checkState}</p>
        {result.fixtures.total ? <><p>{result.fixtures.items.length} of {result.fixtures.total} saved fixtures</p>
          <ul>{result.fixtures.items.map(fixture => <li key={fixture.id}>{fixture.label}{fixture.expectedPassed === undefined ? "" : fixture.expectedPassed ? " (expected pass)" : " (expected fail)"}</li>)}</ul></> :
          <p>No fixtures saved for this grader.</p>}
      </EvaluationCard>
    </> : null}
  </>;
}
