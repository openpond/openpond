import { LocalExperimentRecordSchema } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { verifyExperimentRunDetails, verifyExperimentScoringPass } from "openpond-sdk/experiments";
import { verifyConnectedRecordedExecution } from "openpond-sdk/connected-evidence";
import { DatasetWorkspaceReceiptSchema } from "openpond-sdk/dataset-workspaces";
import { HostedTasksetSummarySchema } from "openpond-sdk/taskset-catalog";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { connectionQueryScope } from "../../../lib/query-scope";
import { isNativeTrainingResource, type ModelsRoute } from "../models-route";
import { hostedExperimentRecord, localExperimentRecord } from "./experiment-collection-record";
import { localDatasetMetadataQuery, localMetadataGraders, useLocalLearningCatalog } from "./local-learning-catalog";
import { localRequest } from "./local-workspace-api";
import { isProjectEvaluation, isProjectExecution, isProjectExperiment } from "./project-experiment-scope";
import { hostedExperimentExecutionQuery } from "./useHostedExperimentDetail";
import type { WorkspaceApi } from "./workspace-api";

export function useProjectInventoryAdmission(api: WorkspaceApi | null, route: ModelsRoute, installationRead = false) {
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
  const localGraderNeedsProof = needsProof && kind === "grader" && location === "local";
  const pinnedDatasetId = localGraderNeedsProof && route.sourceId && scope.allows("dataset", "local", route.sourceId, route.revision)
    ? route.sourceId : null;
  const localGraders = useLocalLearningCatalog(api, localGraderNeedsProof && !route.sourceId);
  const pinnedDataset = useQuery({ ...localDatasetMetadataQuery(api, pinnedDatasetId, route.revision), enabled: Boolean(pinnedDatasetId) });
  const type = kind === "dataset" && location === "hosted"
    ? route.datasetKind === "release" ? "released-dataset" : "authored-dataset"
    : kind === "benchmark" && route.collection !== "drafts" && !isNativeTrainingResource(id) &&
      !id?.startsWith("modification-recording:") ? "benchmark"
      : null;
  const sharedHostedExecution = type === "benchmark" && location === "hosted" && api?.location === "hosted" &&
    route.resourceId === id && !route.passId && !route.executionKind;
  const hostedExecution = useQuery({
    ...hostedExperimentExecutionQuery(api, route.resourceId),
    enabled: sharedHostedExecution && needsProof,
    staleTime: 30_000,
    retry: false,
  });
  const passSource = type === "benchmark" && location === "hosted" && !route.executionKind && !route.benchmarkId ? route.passId : null;
  const proof = useQuery({
    queryKey: ["desktop-project-route-evidence", connectionQueryScope(api?.connection ?? null), api?.key, type, location, id, route.revision, route.contentHash,
      route.executionKind, passSource],
    enabled: Boolean(type && needsProof && !sharedHostedExecution),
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
      const pass = passSource ? verifyExperimentScoringPass(await workspace.request("pass", { id: passSource }, signal)) : null;
      if (pass && (pass.id !== passSource || pass.teamId !== workspace.teamId || pass.request.execution.id !== id)) return null;
      if (route.executionKind === "recorded_evidence" || pass?.request.executionKind === "recorded_evidence") {
        const recorded = verifyConnectedRecordedExecution(await workspace.request("recordedExecution", { id }, signal));
        return recorded.id === id && recorded.teamId === workspace.teamId &&
          (!pass || pass.request.execution.contentHash === recorded.manifest.contentHash)
          ? { kind: "recorded" as const, id: recorded.id, executionProjectId: recorded.request.projectId } : null;
      }
      const run = location === "local"
        ? localExperimentRecord(workspace, await localRequest(workspace, LocalExperimentRecordSchema, "read", { id }, signal), installationRead)
        : hostedExperimentRecord(workspace, await verifyExperimentRunDetails(await workspace.request("experiment", { id }, signal)));
      return run.id === id ? { kind: "benchmark" as const, run } : null;
    },
  });
  const publication = proof.data?.kind === "dataset" ? proof.data.publication : null;
  const release = proof.data?.kind === "release" ? proof.data.release : publication?.release;
  const datasetIsRelated = release && (scope.allows("dataset", "hosted", release.id, release.revision, release.contentHash) ||
    scope.allows("dataset", "hosted", publication?.tasksetId, release.revision, release.contentHash));
  const savedDataset = pinnedDatasetId ? pinnedDataset.data : undefined;
  const pinnedGraderIsRelated = savedDataset && scope.allows("dataset", "local", savedDataset.summary.id,
    savedDataset.summary.revision, savedDataset.record.workspace.contentHash) &&
    localMetadataGraders(savedDataset.record).some(grader => grader.id === id && grader.configurationHash === route.contentHash);
  const graderIsRelated = localGraders.isSuccess && localGraderNeedsProof && !route.sourceId &&
    localGraders.data.some(dataset =>
      dataset.graders.some(grader => grader.id === id && (!route.contentHash || route.contentHash === grader.configurationHash)) &&
      (!route.revision || route.revision === dataset.summary.revision) &&
      scope.allows("dataset", "local", dataset.summary.id, dataset.summary.revision, dataset.summary.contentHash));
  const verifiedExecution = hostedExecution.isSuccess && hostedExecution.data;
  const benchmarkIsRelated =
    sharedHostedExecution && verifiedExecution && isProjectEvaluation(scope, "hosted", {
      id: verifiedExecution.summary.id, executionProjectId: verifiedExecution.request.project?.id,
    }) || proof.isSuccess && proof.data?.kind === "benchmark" && isProjectExperiment(scope, proof.data.run);
  const recordedIsRelated = proof.isSuccess && proof.data?.kind === "recorded" && isProjectEvaluation(scope, "hosted", proof.data);
  if (!requiresAdmission || managedExecution || direct || datasetIsRelated || graderIsRelated || pinnedGraderIsRelated || benchmarkIsRelated || recordedIsRelated) return "allowed";
  if (scope.loading || scope.evidencePending || hostedExecution.isLoading || proof.isLoading || localGraders.isLoading || pinnedDataset.isLoading) return "loading";
  return "unavailable";
}
