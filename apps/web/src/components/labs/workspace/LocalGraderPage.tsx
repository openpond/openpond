import { ErrorToast } from "../../common/ErrorToast";
import { Code2 } from "lucide-react";
import { contentHash } from "@openpond/harness/common";
import { useRef, useState } from "react";
import { useAppToast } from "../../../app/AppToastContext";
import { chatResourceRequest } from "../../../api/chat-resource-api";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { useOpenWorkspaceSource } from "../../workspace-diff/workspace-source-context";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { EvaluationCard } from "./EvaluationPresentation";
import { useLocalLearningCatalog, profileDisplayName, LocalDatasetMetadataSchema, localMetadataGraders } from "./local-learning-catalog";
import type { WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
export function LocalGraderPage({ api, route, navigate }: { api: WorkspaceApi; route: ModelsRoute; navigate: (value: ModelsRoute) => void }) {
  const openSource = useOpenWorkspaceSource();
  const toast = useAppToast();
  const [sourceBusy, setSourceBusy] = useState(false);
  const latestRoute = useRef(route);
  latestRoute.current = route;
  const query = useLocalLearningCatalog(api);
  const found = query.data?.flatMap(dataset => dataset.graders.map(grader => ({ dataset, grader }))).find(row => row.grader.id === route.resourceId);
  const historical = useQuery({ queryKey: ["local-grader-revision", api.key, found?.dataset.summary.id, route.revision],
    enabled: Boolean(found && route.revision && route.revision !== found.dataset.summary.revision),
    queryFn: async ({signal}) => LocalDatasetMetadataSchema.parse(await api.localDatasets("read", {view:"metadata",revision:route.revision}, found!.dataset.summary.id, signal)),
  });
  useWorkspaceResourceName(found?.grader.name ?? null);
  if (query.isPending) return <p role="status">Loading grader…</p>;
  if (query.error) return <ErrorToast error={query.error.message}><button className="training-text-button" onClick={() => void query.refetch()}>Retry</button></ErrorToast>;
  if (!found) return <ErrorToast error={"This saved local grader is unavailable."} />;
  if (route.revision && route.revision !== found.dataset.summary.revision && historical.isPending) return <p role="status">Loading saved grader revision…</p>;
  if (historical.error) return <ErrorToast error={historical.error.message} />;
  const dataset = historical.data ? {...found.dataset,summary:historical.data.summary} : found.dataset;
  const grader = historical.data ? localMetadataGraders(historical.data.record).find(grader=>grader.graderId===found.grader.graderId) : found.grader;
  if (!grader) return <ErrorToast error={"This grader was not part of the selected Dataset revision."} />;
  if (route.contentHash && route.contentHash !== grader.configurationHash || route.revision && route.revision !== dataset.summary.revision)
    return <ErrorToast error={"This grader's saved Dataset revision changed."}><button className="training-text-button" onClick={() => navigate({ ...route, revision: dataset.summary.revision, contentHash: grader.configurationHash })}>Open current version</button></ErrorToast>;
  async function showSource() {
    if (!openSource || !grader?.verifierPath || sourceBusy) return;
    setSourceBusy(true);
    try {
      const result = await chatResourceRequest<{
        dataset: { id: string; revision: number };
        grader: unknown;
        files: { path: string; content: string; truncated: boolean }[];
      }>(api.connection, "dataset", {
        action: "read_grader", id: dataset.summary.id, expectedRevision: dataset.summary.revision,
        payload: { graderId: grader.graderId, view: "inspection", limit: 1 },
      });
      if (latestRoute.current.resourceId !== route.resourceId || latestRoute.current.revision !== route.revision) return;
      if (result.dataset.id !== dataset.summary.id || result.dataset.revision !== dataset.summary.revision ||
        contentHash(result.grader) !== grader.configurationHash) throw new Error("The saved source differs from the selected grader revision.");
      const source = result.files.find(file => file.path === grader.verifierPath);
      if (!source || source.truncated) throw new Error("The saved grader does not have a complete verifier source available.");
      openSource({ owner: `local-grader/${dataset.summary.id}/${dataset.summary.revision}/${grader.configurationHash}`, ...source });
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not open the saved grader source.", "error");
    } finally {
      setSourceBusy(false);
    }
  }
  return <>
    <header className="evaluation-workspace-header"><h1>{grader.name}</h1>
      {grader.verifierPath && openSource ? <WorkspaceActionButton label="Open grader source" icon={<Code2 />} disabled={sourceBusy} action={() => void showSource()} /> : null}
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
      {grader.verifierPath ? <><dt>Verifier</dt><dd>{grader.verifierPath}</dd></> : null}
      <dt>Configuration hash</dt><dd>{grader.configurationHash}</dd>
    </dl></EvaluationCard>
  </>;
}
