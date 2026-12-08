import { createContext, useContext, useEffect, useMemo } from "react";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { useCatalogVisible } from "./catalog-visibility";

type DatasetPin = { id: string; revision: number; contentHash: string };
type Release = NonNullable<ExperimentGraderPin["release"]>;

/** The shell applies these read-only references only to tools already following Results. */
export const ResultsEvidenceFollow = createContext<((routes: readonly ModelsRoute[]) => void) | null>(null);

export function useResultsEvidenceFollow({ enabled, dataset, taskId, grader, projectId, model }: {
  enabled: boolean;
  dataset?: DatasetPin;
  taskId?: string | null;
  grader?: Release;
  projectId?: string | null;
  model?: ModelsRoute;
}) {
  const follow = useContext(ResultsEvidenceFollow);
  const visible = useCatalogVisible();
  const scope = useProjectLearningScope();
  const datasetId = dataset?.id, revision = dataset?.revision, hash = dataset?.contentHash;
  const graderId = grader?.id, graderRevision = grader?.revision, graderHash = grader?.contentHash;
  const datasetAllowed = scope.allows("dataset", "hosted", datasetId, revision, hash);
  const graderAllowed = scope.allows("grader", "hosted", graderId, graderRevision, graderHash);
  const routes = useMemo(() => [
    ...(datasetAllowed && datasetId && revision && hash && taskId ? [modelsLocation("datasets", null, {
      resourceId: datasetId, revision, contentHash: hash, caseKey: taskId, detailTab: "tasks",
      datasetKind: "release", executionLocation: "hosted", projectId,
    })] : []),
    ...(graderAllowed && graderId && graderRevision && graderHash ? [modelsLocation("graders", null, {
      resourceId: graderId, revision: graderRevision, contentHash: graderHash, detailTab: "overview",
      executionLocation: "hosted", projectId,
    })] : []),
    ...(model ? [model] : []),
  ], [datasetAllowed, datasetId, revision, hash, taskId, graderAllowed, graderId, graderRevision, graderHash, projectId, model]);
  useEffect(() => {
    if (!enabled || !visible || !follow) return;
    follow(routes);
    return () => follow([]);
  }, [enabled, follow, routes, visible]);
}
