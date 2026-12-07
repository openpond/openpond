import { LocalExperimentRecordSchema } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { verifyExperimentRunDetails } from "openpond-sdk/experiments";
import { DatasetWorkspaceReceiptSchema } from "openpond-sdk/dataset-workspaces";
import { HostedTasksetSummarySchema } from "openpond-sdk/taskset-catalog";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { connectionQueryScope } from "../../../lib/query-scope";
import { isNativeTrainingResource, type ModelsRoute } from "../models-route";
import { hostedExperimentRecord, localExperimentRecord } from "./experiment-collection-record";
import { useLocalLearningCatalog } from "./local-learning-catalog";
import { localRequest } from "./local-workspace-api";
import { isProjectExecution, isProjectExperiment } from "./project-experiment-scope";
import type { WorkspaceApi } from "./workspace-api";

export function useProjectInventoryAdmission(api: WorkspaceApi | null, route: ModelsRoute) {
  const scope = useProjectLearningScope();
  const id = route.resourceId ?? route.benchmarkId;
  const location = route.collection === "drafts" ? "hosted"
    : route.executionLocation ?? (id?.startsWith("local-") ? "local" : "hosted");
  const kind = route.page === "datasets" ? "dataset" : route.page === "graders" ? "grader" : "benchmark";
  const requiresAdmission = Boolean(id && scope.projectKey);
  // Managed detail clients independently verify the returned execution's project.
  const managedExecution = requiresAdmission && isNativeTrainingResource(id) && isProjectExecution(scope, api?.projectId);
  const direct = requiresAdmission && (kind !== "benchmark" || route.collection === "drafts") &&
    scope.allows(kind, location, id, route.revision, route.contentHash);
  const needsProof = Boolean(requiresAdmission && !direct && !scope.loading && api && id);
  const localGraders = useLocalLearningCatalog(api, needsProof && kind === "grader" && location === "local");
  const type = kind === "dataset" && location === "hosted"
    ? route.datasetKind === "release" ? "released-dataset" : "authored-dataset"
    : kind === "benchmark" && route.collection !== "drafts" && !route.executionKind && !id?.includes(":") ? "benchmark"
      : null;
  const proof = useQuery({
    queryKey: ["desktop-project-route-evidence", connectionQueryScope(api?.connection ?? null), api?.key, type, location, id, route.revision, route.contentHash],
    enabled: Boolean(type && needsProof),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const workspace = api!;
      if (type === "released-dataset") {
        const dataset = HostedTasksetSummarySchema.parse(await workspace.request("catalogDataset", { id }, signal));
        return dataset.id === id && dataset.teamId === workspace.teamId &&
          (!route.revision || route.revision === dataset.release.revision) &&
          (!route.contentHash || route.contentHash === dataset.release.contentHash)
          ? { kind: "release" as const, release: dataset.release } : null;
      }
      if (type === "authored-dataset") {
        const dataset = DatasetWorkspaceReceiptSchema.parse(await workspace.request(
          route.revision ? "datasetVersion" : "dataset",
          { id, ...(route.revision ? { revision: route.revision } : {}) }, signal));
        return dataset.datasetId === id && (!route.contentHash || dataset.publication?.release.contentHash === route.contentHash)
          ? { kind: "dataset" as const, publication: dataset.publication } : null;
      }
      const run = location === "local"
        ? localExperimentRecord(workspace, await localRequest(workspace, LocalExperimentRecordSchema, "read", { id }, signal))
        : hostedExperimentRecord(workspace, await verifyExperimentRunDetails(await workspace.request("experiment", { id }, signal)));
      return run.id === id ? { kind: "benchmark" as const, run } : null;
    },
  });
  const publication = proof.data?.kind === "dataset" ? proof.data.publication : null;
  const release = proof.data?.kind === "release" ? proof.data.release : publication?.release;
  const datasetIsRelated = release && (scope.allows("dataset", "hosted", release.id, release.revision, release.contentHash) ||
    scope.allows("dataset", "hosted", publication?.tasksetId, release.revision, release.contentHash));
  const graderIsRelated = localGraders.isSuccess && kind === "grader" && location === "local" &&
    localGraders.data.some(dataset =>
      dataset.graders.some(grader => grader.id === id && (!route.contentHash || route.contentHash === grader.configurationHash)) &&
      (!route.revision || route.revision === dataset.summary.revision) &&
      scope.allows("dataset", "local", dataset.summary.id, dataset.summary.revision, dataset.summary.contentHash));
  const benchmarkIsRelated = proof.isSuccess && proof.data?.kind === "benchmark" && isProjectExperiment(scope, proof.data.run);
  if (!requiresAdmission || managedExecution || direct || datasetIsRelated || graderIsRelated || benchmarkIsRelated) return "allowed";
  if (scope.loading || scope.evidencePending || proof.isLoading || localGraders.isLoading) return "loading";
  return "unavailable";
}
