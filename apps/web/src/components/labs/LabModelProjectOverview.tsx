import { ModelTrainingJourney } from "./ModelTrainingJourney";
import type { ClientConnection } from "../../api/api-client";
import type { ReactNode } from "react";
import type { ModelProject } from "@openpond/contracts";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";

import { formatDateTime, statusLabel } from "../training/training-model-data";
import type { LabModelVersion } from "./lab-models";
import { isActiveRunStatus, LabRunStatusBadge } from "./LabRunStatusBadge";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { LabProjectMetricCharts } from "./LabProjectMetricCharts";
import { modelProjectTasksetIds } from "./models-resource-scope";
import type { ModelOverviewRun } from "./model-overview-runs";
import { SavedTrainingModel, useSavedTrainingModel } from "./SavedTrainingModel";
import type { WorkspaceApi } from "./workspace/workspace-api";

export function LabModelProjectOverview({
  actions,
  connection,
  modelProject,
  modelRuns,
  onOpenRun,
  status,
  versions,
  hostedApiOrigin,
  servingApi,
  showSavedModifications,
  title,
}: {
  servingApi?: WorkspaceApi;
  showSavedModifications?: boolean;
  title?: string;
  hostedApiOrigin?: string | null;
  actions?: ReactNode;
  connection?: ClientConnection | null;
  modelProject: ModelProject | null;
  modelRuns: ModelOverviewRun[];
  onOpenRun: (runId: string) => void;
  status?: ReactNode;
  versions: LabModelVersion[];
}) {
  const orderedRuns = [...modelRuns].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
  const currentRun =
    orderedRuns.find((run) => isActiveRunStatus(run.status)) ?? orderedRuns[0] ?? null;
  const latestEvaluation =
    orderedRuns.find((run) => run.evaluation || run.kind === "evaluation") ?? null;
  const evaluation = latestEvaluation?.evaluation;
  const currentVersion = versions.find((version) => version.current) ?? versions[0] ?? null;
  const savedModel = useSavedTrainingModel(
    connection,
    modelProject?.hosted && modelProject.hosted.apiOrigin === hostedApiOrigin
      ? modelProject.hosted
      : undefined,
  );
  const savedVersion = savedModel.data?.version;
  const trainingModel =
    (savedVersion?.schemaVersion === "openpond.steeringModelVersion.v1"
      ? savedVersion.publication.baseModel
      : savedVersion?.schemaVersion === "openpond.engramModelVersion.v1" ||
          savedVersion?.schemaVersion === "openpond.decisionModelVersion.v1" ||
          savedVersion?.schemaVersion === "openpond.alphaEditModelVersion.v1" ||
          (savedVersion?.schemaVersion === "openpond.neuronTrainingModelVersion.v1" || savedVersion?.schemaVersion === "openpond.weightSpaceModelVersion.v1")
        ? savedVersion.baseModel
        : savedVersion?.schemaVersion === "openpond.trainingModelVersion.v1" ? savedVersion.request.baseModel : null) ??
    modelProject?.trainingSetup.baseModel ??
    modelProject?.defaultBaseModel ??
    null;
  const servingReady = currentVersion?.lineage.managedServing?.customerBindingAllowed ?? false;
  const tasksetCount = modelProjectTasksetIds(modelProject).size;
  const { retainedEvaluations, scope } = useProjectMemberships();
  const host = modelProject?.hosted;
  const retained = host && host.teamId === scope?.teamId && host.apiOrigin === hostedApiOrigin
    ? (retainedEvaluations ?? []).filter(run => run.model?.projectId === host.projectId) : [];
  const latestRetained = retained.find(run => run.kind === "candidate");
  const baseline = latestRetained && retained.find(run => run.kind === "baseline" &&
    run.jobId === latestRetained.jobId && run.panelHash === latestRetained.panelHash &&
    run.scored === run.total && latestRetained.scored === latestRetained.total);

  const toolbar = <div className="model-header-tools" role="group" aria-label="Model actions">{actions}</div>;
  if (showSavedModifications && connection && modelProject?.hosted && modelProject.hosted.apiOrigin === hostedApiOrigin) {
    return <><ModelProjectPageHeader title={title ?? modelProject.name} actions={toolbar} status={status} /><SavedTrainingModel query={savedModel} connection={connection} api={servingApi} /></>;
  }

  return (
    <div className="labs-model-overview">
      <ModelProjectPageHeader
        actions={toolbar}
        metrics={[
          {
            label: savedVersion ? "Base model" : "Training model",
            value: savedVersion?.schemaVersion === "openpond.registeredAdapterVersion.v1"
              ? savedVersion.baseModel.repository : trainingModel?.modelId ?? "Choose a model",
            hint: savedVersion
              ? savedVersion.schemaVersion === "openpond.steeringModelVersion.v1"
                ? "Neuron steering, Saved profile"
                : savedVersion.schemaVersion === "openpond.engramModelVersion.v1"
                  ? "Engram memory, Saved module"
                  : savedVersion.schemaVersion === "openpond.decisionModelVersion.v1"
                    ? "Decision model, Saved adapter"
                    : savedVersion.schemaVersion === "openpond.alphaEditModelVersion.v1"
                      ? "AlphaEdit, Saved matrix patch"
                      : savedVersion.schemaVersion === "openpond.neuronTrainingModelVersion.v1"
                        ? "Neuron training, Saved delta"
                        : savedVersion.schemaVersion === "openpond.weightSpaceModelVersion.v1" ? "Weight-space programming, Saved parameter patch"
                        : savedVersion.schemaVersion === "openpond.registeredAdapterVersion.v1" ? "Uploaded adapter"
                        : `${String(savedVersion.request.recipe.method).toUpperCase()}, Saved checkpoint`
              : modelProject?.trainingSetup.method
                ? `${modelProject.trainingSetup.method.toUpperCase()}, ${trainingModel?.source ?? "unconfigured"}`
                : "Training setup is not configured",
          },
          {
            label: "Current version",
            value: savedVersion
              ? savedVersion.schemaVersion === "openpond.steeringModelVersion.v1"
                ? "Saved steering profile"
                : savedVersion.schemaVersion === "openpond.engramModelVersion.v1"
                  ? "Saved memory module"
                  : savedVersion.schemaVersion === "openpond.decisionModelVersion.v1"
                    ? "Saved Decision adapter"
                    : savedVersion.schemaVersion === "openpond.alphaEditModelVersion.v1"
                      ? "Saved AlphaEdit matrices"
                      : savedVersion.schemaVersion === "openpond.neuronTrainingModelVersion.v1"
                        ? "Saved neuron delta"
                        : savedVersion.schemaVersion === "openpond.weightSpaceModelVersion.v1" ? "Saved parameter patch"
                        : savedVersion.schemaVersion === "openpond.registeredAdapterVersion.v1" ? "Saved LoRA adapter" : "Saved checkpoint"
              : currentVersion
                ? `Version ${currentVersion.number}`
                : "Base only",
            hint: savedVersion
              ? "Open Saved modifications in the toolbar"
              : currentVersion
                ? servingReady
                  ? "Ready to serve"
                  : "Not serving"
                : `${versions.length} trained version${versions.length === 1 ? "" : "s"}`,
          },
          {
            label: "Current run",
            value: currentRun ? (
              <span>
                <LabRunStatusBadge status={currentRun.status} />
                {currentRun.continuation ? (
                  <small className="training-continual-status">Continual learning on</small>
                ) : null}
              </span>
            ) : (
              "Not started"
            ),
            hint: currentRun
              ? `${currentRun.label}, ${formatDateTime(currentRun.updatedAt)}`
              : `${tasksetCount} attached Taskset release${tasksetCount === 1 ? "" : "s"}`,
            onSelect: currentRun ? () => onOpenRun(currentRun.key) : undefined,
            ariaLabel: currentRun
              ? `Open ${currentRun.label} run with status ${statusLabel(currentRun.status)}`
              : undefined,
          },
          {
            label: "Latest evaluation",
            value: evaluation
              ? evaluation.passRate
                ? percent(evaluation.score)
                : evaluation.score.toFixed(3)
              : latestEvaluation
                ? statusLabel(latestEvaluation.status)
                : latestRetained?.meanScore.toFixed(3) ?? "Not run",
            hint: evaluation
              ? evaluation.baseline === null
                ? "Retained candidate score"
                : evaluation.passRate
                  ? `${signedPercent(evaluation.score - evaluation.baseline)}, retention ${evaluation.retentionPassed ? "passed" : "failed"}`
                  : `Baseline ${evaluation.baseline.toFixed(3)}, retained evaluation`
              : latestRetained
                ? `Retained candidate score, ${latestRetained.scored}/${latestRetained.total} tasks`
                : "No linked evaluation history",
          },
        ]}
        status={status}
        title={title ?? modelProject?.name ?? "Model Project"}
      />
      {connection && modelProject?.hosted && currentRun?.hostedJobId ? (
        <ModelTrainingJourney
          key={`${modelProject.hosted.projectId}:${currentRun.hostedJobId}`}
          connection={connection}
          teamId={modelProject.hosted.teamId}
          projectId={modelProject.hosted.projectId}
          jobId={currentRun.hostedJobId}
          onOpenRun={() => onOpenRun(currentRun.key)}
          initialStatus={currentRun.status}
        />
      ) : null}
      {modelRuns.length > 0 && <LabProjectMetricCharts runs={modelRuns} />}
      {latestRetained && <section className="training-detail-section labs-retained-model-metrics" aria-label="Retained evaluation scores">
        <h2>Retained evaluation scores</h2>
        {[baseline, latestRetained].filter(run => run !== undefined).map(run => <div key={run.id}>
          <span>{run.kind === "baseline" ? "Baseline" : "Candidate"}</span>
          <meter min={0} max={1} value={run.meanScore} aria-label={`${run.kind} score`} />
          <strong>{run.meanScore.toFixed(3)}</strong>
        </div>)}
      </section>}
    </div>
  );
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function signedPercent(value: number): string {
  const result = Math.round(value * 100);
  return `${result > 0 ? "+" : ""}${result}% vs baseline`;
}
