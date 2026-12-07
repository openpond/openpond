import type { ProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import type { ResultsRunSnapshot } from "./results-history-memory";

export function isProjectEvaluation(scope: ProjectLearningScope, location: "local" | "hosted", run: {
  id: string;
  sourceBenchmarkId?: string | null;
  modelProjectId?: string | null;
}) {
  return scope.allows("benchmark", location, run.id) ||
    scope.allows("benchmark", location, run.sourceBenchmarkId) ||
    scope.allows("model", location, run.modelProjectId);
}

export function isProjectExperiment(scope: ProjectLearningScope, row: ResultsRunSnapshot) {
  if (!scope.projectKey) return true;
  if (scope.projectKey.startsWith("training:") && (row.kind === "training" || row.kind === "evaluation") && row.location === "hosted") {
    return `training:${row.executionProjectId}` === scope.projectKey;
  }
  if (row.kind === "training") {
    return scope.allows("model", "hosted", row.execution.job.modelProjectId);
  }
  if (row.kind === "managed-modification" || row.kind === "modification") return false;
  if (row.kind === "draft") return scope.allows("benchmark", "hosted", row.id);
  return isProjectEvaluation(scope, row.location, row);
}
