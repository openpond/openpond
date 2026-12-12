import type { ProjectLearningLocation, ProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import type { ResultsRunSnapshot } from "./results-history-memory";

export function isProjectExecution(scope: ProjectLearningScope, executionProjectId?: string | null) {
  return !scope.projectKey || Boolean(executionProjectId && scope.projectKey === `training:${executionProjectId}`);
}

export function isProjectEvaluation(scope: ProjectLearningScope, location: ProjectLearningLocation, run: {
  id: string;
  executionProjectId?: string | null;
}) {
  // Local and repository projects can have private attachments to an exact run.
  return isProjectExecution(scope, run.executionProjectId) ||
    Boolean(scope.projectKey && !scope.projectKey.startsWith("training:") &&
      scope.directlyAllows("benchmark", location, run.id));
}

export function isProjectExperiment(scope: ProjectLearningScope, row: ResultsRunSnapshot) {
  if (!scope.projectKey) return true;
  if (row.kind === "draft") return scope.directlyAllows("benchmark", "hosted", row.id);
  if (row.kind === "managed-modification") return isProjectExecution(scope, row.execution.projectId);
  if (row.kind === "evaluation" && row.installationRead) {
    const { id, revision } = row.dataset;
    const release = id.match(/^taskset-release-(.+)-r(\d+)$/);
    return Boolean(release && Number(release[2]) === revision && scope.directlyAllows("dataset", "local", release[1]));
  }
  if (row.kind === "evaluation") return isProjectEvaluation(scope, row.location, row);
  return row.kind === "training" && (isProjectExecution(scope, row.executionProjectId) ||
    Boolean(row.executionProjectId && scope.deviceTrainingRunProject(row.id, row.execution.job.modelProjectId) === row.executionProjectId));
}
