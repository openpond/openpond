import { ErrorToast } from "../../common/ErrorToast";
import { Code2 } from "lucide-react";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { WorkspaceCodeViewer } from "../../workspace/ui/WorkspaceViewer";
import { useOpenWorkspaceSource } from "../../workspace-diff/workspace-source-context";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { EvaluationCard } from "./EvaluationPresentation";
import { useLocalLearningCatalog, profileDisplayName, localDatasetMetadataQuery, localMetadataGraders } from "./local-learning-catalog";
import type { WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { localGraderInspectionQuery } from "./local-grader-source";
export function LocalGraderPage({ api, route, navigate }: { api: WorkspaceApi; route: ModelsRoute; navigate: (value: ModelsRoute) => void }) {
  const openSource = useOpenWorkspaceSource();
  const query = useLocalLearningCatalog(api, !route.sourceId);
  const found = query.data?.flatMap(dataset => dataset.graders.map(grader => ({ dataset, grader }))).find(row => row.grader.id === route.resourceId);
  const datasetId = route.sourceId ?? found?.dataset.summary.id ?? null;
  const needsMetadata = Boolean(datasetId && (route.sourceId || route.revision && route.revision !== found?.dataset.summary.revision));
  const metadata = useQuery({ ...localDatasetMetadataQuery(api, datasetId, route.revision), enabled: needsMetadata });
  const summary = needsMetadata ? metadata.data?.summary : found?.dataset.summary;
  const grader = needsMetadata ? metadata.data && localMetadataGraders(metadata.data.record).find(grader => grader.id === route.resourceId) : found?.grader;
  const profile = needsMetadata ? metadata.data?.record.workspace.draft.metadata.profileTarget : found?.dataset.profileTarget;
  const profileId = profile && typeof profile === "object" && "profileId" in profile && typeof profile.profileId === "string" ? profile.profileId : null;
  const workflowId = profile && typeof profile === "object" && "workflowId" in profile && typeof profile.workflowId === "string" ? profile.workflowId : null;
  const exact = summary && grader && (!route.contentHash || route.contentHash === grader.configurationHash) &&
    (!route.revision || route.revision === summary.revision);
  const inspection = useQuery({ ...localGraderInspectionQuery(api, exact ? {
    datasetId: summary.id, revision: summary.revision, graderId: grader.graderId, configurationHash: grader.configurationHash,
  } : null), enabled: Boolean(exact), retry: false });
  useWorkspaceResourceName(grader?.name ?? null);
  if ((!route.sourceId && query.isPending) || (needsMetadata && metadata.isPending)) return <p role="status">Loading grader…</p>;
  if (!route.sourceId && query.error) return <ErrorToast error={query.error.message}><button className="training-text-button" onClick={() => void query.refetch()}>Retry</button></ErrorToast>;
  if (needsMetadata && metadata.error) return <ErrorToast error={metadata.error.message}><button className="training-text-button" onClick={() => void metadata.refetch()}>Retry</button></ErrorToast>;
  if (!summary || !grader) return <ErrorToast error={"This grader was not part of the selected Dataset revision."} />;
  if (!exact) return <ErrorToast error={"The saved grader differs from the selected revision."}>
    {!needsMetadata ? <button className="training-text-button" onClick={() => navigate({ ...route,
      sourceId: summary.id, revision: summary.revision, contentHash: grader.configurationHash,
    })}>Open current version</button> : null}
  </ErrorToast>;
  const result = inspection.data;
  const source = result?.source;
  return <>
    <header className="evaluation-workspace-header"><h1>{grader.name}</h1>
      {source && openSource ? <WorkspaceActionButton label="Open grader source" icon={<Code2 />} action={() => openSource(source, {
        kind: "models", route: { ...route, sourceId: summary.id, revision: summary.revision, contentHash: grader.configurationHash },
      })} /> : null}
      <button className="training-button secondary" onClick={() => navigate({ ...route, page: "datasets",
        resourceId: summary.id, detailTab: "graders", sourceId: undefined, revision: summary.revision,
        contentHash: summary.evaluationHash, executionLocation: "local" })}>Open Dataset</button>
    </header>
    <EvaluationCard title={grader.name}><dl className="evaluation-workspace-meta">
      <dt>Profile</dt><dd>{profileDisplayName(profileId)}</dd><dt>Workflow</dt><dd>{workflowId ?? "—"}</dd>
      <dt>Dataset</dt><dd>{summary.name}, Revision {summary.revision}</dd><dt>Grader</dt><dd>{grader.graderId}, Version {grader.version}</dd>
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
