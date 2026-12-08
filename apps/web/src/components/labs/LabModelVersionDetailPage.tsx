import {ArchitectureCard} from "./ArchitectureCard";
import { comparisonParentLabel, continuationConfiguration, runConfiguration } from "./model-run-configuration";
import { Fragment, useContext, useMemo, useState } from "react";
import { DesktopNewContext } from "../chat/DesktopNewMenu";
import { ModelSetupLocalSftRun } from "../chat/ModelSetupLocalSftRun";
import { ErrorToast } from "../common/ErrorToast";
import {
  RftRecipeSchema,
  RunStageEvidenceSchema,
  type ModelEvaluationReceipt,
  type ModelEvaluationStopReceipt,
  type ModelRun,
  type TrainingMethod,
} from "@openpond/contracts";

import type { ClientConnection } from "../../api";
import {
  TrainingManagedAttempts,
  TrainingRolloutReceipts,
} from "../training/TrainingModelEvidence";
import { TrainingRunEvaluation } from "../training/TrainingRunEvaluation";
import { ManagedCandidateReview } from "../training/ManagedCandidateReview";
import { ManagedTrainingEvaluationResults } from "../training/ManagedTrainingEvaluationResults";
import { TrainingRunMetrics } from "../training/TrainingRunMetrics";
import {
  destinationLabel,
  formatDateTime,
  formatDuration,
  statusLabel,
  terminalRunEnd,
  trainingMethodLabel,
} from "../training/training-model-data";
import { useTrainingRunDetail } from "../training/useTrainingRunDetail";
import { LabModelRunSummary } from "./LabModelRunSummary";
import { TrainingRecoveryLineage } from "../training/TrainingRecoveryLineage";
import { TrainingRunLineage } from "../training/TrainingRunLineage";
import { EvaluationComparisonCharts } from "./EvaluationComparisonCharts";
import {
  benchmarkForegroundUsage,
  benchmarkTaskEfficiency,
} from "./benchmark-attempt-usage";
import {
  BenchmarkAttemptCharts,
  BenchmarkAttemptTable,
  BenchmarkComparisonSummary,
  BenchmarkProgress,
  StoppedEvaluationDetail,
} from "./LabModelEvaluationBenchmarkDetails";
import { LabStatusBadge } from "./LabStatusBadge";
import {
  isActiveRunStatus,
  LabRunStatusBadge,
  resolveRunStatus,
} from "./LabRunStatusBadge";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { LocalAdapterPublicationAction } from "./LocalAdapterPublicationAction";
import type { WorkspaceApi } from "./workspace/workspace-api";
import {
  eventSummary,
  formatBytes,
  TrainingEventLog,
} from "./LabModelTrainingActivity";
import {
  labLifecycleModelRuns,
  labModelJobs,
  labModelPlans,
  labModelTasksets,
  labModelVersions,
} from "./lab-models";
import {
  modelRunEntries,
  modelRunEntriesForMode,
  modelVersionEntries,
  type ModelWorkspaceProps,
} from "./LabModelWorkspace";

type RunDetailTab =
  | "overview"
  | "details"
  | "metrics"
  | "artifacts"
  | "evaluation"
  | "rollouts"
  | "activity";

type ManagedRolloutProgress = {
  groupsCompleted: number;
  groupsTarget: number;
  optimizerUpdatesApplied: number;
  optimizerUpdatesSkipped: number;
};

export function LabModelVersionDetailPage({
  connection,
  detailTab,
  onDetailTabChange,
  selectedEntryKey,
  workproduct,
  runs,
  training,
  onOpenDataset,
  onOpenConversation,
  detailKind,
  servingApi,
  hostedWebBaseUrl,
}: ModelWorkspaceProps & {
  connection: ClientConnection | null;
  servingApi?: WorkspaceApi;
  hostedWebBaseUrl: string | null;
  detailKind: "run" | "version";
  detailTab: string | null;
  onDetailTabChange: (tab: string) => void;
  selectedEntryKey: string;
  onOpenConversation: (conversationId: string) => void;
}) {
  const newResource = useContext(DesktopNewContext);
  const state = training.payload;
  const [runAction, setRunAction] = useState<{ runId: string; message: string } | null>(null);
  const jobs = useMemo(
    () => labModelJobs(workproduct, runs, state),
    [runs, state, workproduct]
  );
  const versions = useMemo(
    () => labModelVersions(workproduct, runs, state),
    [runs, state, workproduct]
  );
  const lifecycleRuns = useMemo(
    () => labLifecycleModelRuns(workproduct, state),
    [state, workproduct]
  );
  const plans = useMemo(
    () => labModelPlans(workproduct, runs, state),
    [runs, state, workproduct]
  );
  const planById = useMemo(
    () => new Map(plans.map((plan) => [plan.id, plan] as const)),
    [plans]
  );
  const entries = useMemo(
    () => modelVersionEntries(jobs, versions),
    [jobs, versions]
  );
  const selectedEntry =
    entries.find((entry) => entry.key === selectedEntryKey) ?? null;
  const selectedLifecycleRunId = selectedEntryKey.startsWith("model-run:")
    ? selectedEntryKey.slice("model-run:".length)
    : null;
  const selectedLifecycleRun = selectedLifecycleRunId
    ? lifecycleRuns.find((run) => run.id === selectedLifecycleRunId) ?? null
    : selectedEntry?.job
    ? lifecycleRuns.find(
        (run) => run.id === selectedEntry.job?.metadata.modelRunId
      ) ?? null
    : selectedEntry?.version?.localRun ?? null;
  const selectedJob =
    selectedEntry?.job ??
    (selectedLifecycleRun
      ? state?.jobs.find(
          (job) =>
            job.id === selectedLifecycleRun.id ||
            job.metadata.modelRunId === selectedLifecycleRun.id
        ) ?? null
      : null);
  const selectedComparisonEntry = state?.comparisonSeriesEntries.find(
    (entry) =>
      entry.modelRunId === selectedLifecycleRun?.id ||
      entry.modelRunId === selectedJob?.metadata.modelRunId,
  ) ?? null;
  const recoveryResult = RunStageEvidenceSchema.shape.recovery.safeParse(selectedJob?.metadata.hostedRecovery);
  const hostedRecovery = recoveryResult.success ? recoveryResult.data : undefined;
  const continuationResult = RftRecipeSchema.shape.continuation.safeParse(selectedJob?.metadata.hostedContinuation);
  const hostedContinuation = continuationResult.success ? continuationResult.data : undefined;
  const hostedParentVersion = hostedContinuation
    ? versions.find((version) => version.lineage.jobId === hostedContinuation.sourceArtifact.jobId)
    : undefined;
  const selectedBasedOn = hostedRecovery ? "Recovered checkpoint"
    : hostedParentVersion ? `Version ${hostedParentVersion.number}`
    : hostedContinuation ? `Checkpoint ${hostedContinuation.sourceArtifact.checkpointId}`
    : typeof selectedJob?.metadata.parentHostedArtifactId === "string"
      ? "Prior hosted run"
      : comparisonParentLabel(state, selectedComparisonEntry);
  const runEntries = useMemo(() => {
    const entries = modelRunEntries(jobs, versions, lifecycleRuns);
    return modelRunEntriesForMode(
      entries,
      selectedLifecycleRun?.kind === "evaluation" ? "evals" : "training",
    );
  }, [jobs, lifecycleRuns, selectedLifecycleRun?.kind, versions]);
  const selectedRunIndex = runEntries.findIndex(
    (entry) =>
      entry.key === selectedEntryKey ||
      (selectedJob !== null && entry.job?.id === selectedJob.id) ||
      (selectedLifecycleRun !== null &&
        entry.lifecycleRun?.id === selectedLifecycleRun.id)
  );
  const selectedRunNumber =
    selectedRunIndex < 0 ? null : runEntries.length - selectedRunIndex;
  const selectedVersion =
    selectedEntry?.version ??
    (selectedLifecycleRun?.adapterArtifactLineageId
      ? versions.find(
          (version) =>
            version.lineage.id === selectedLifecycleRun.adapterArtifactLineageId
        ) ?? null
      : null);
  const selectedBaseModelId =
    (selectedLifecycleRun
      ? state?.modelVersions.find(
          (version) => version.id === selectedLifecycleRun.modelVersionId
        )?.baseModel.modelId
      : null) ??
    state?.modelVersions
      .filter(
        (version) =>
          version.modelId === workproduct.id &&
          version.kind === "base_reference"
      )
      .sort((left, right) => right.version - left.version)[0]?.baseModel
      .modelId ??
    (typeof selectedJob?.metadata.baseModelId === "string"
      ? selectedJob.metadata.baseModelId
      : null);
  const selectedEvaluationArtifactId =
    selectedVersion?.lineage.frozenEvaluationArtifactId ?? null;
  const selectedPlan =
    selectedVersion?.plan ??
    (selectedJob ? planById.get(selectedJob.planId) ?? null : null);
  const selectedTaskset =
    selectedVersion?.taskset ??
    labModelTasksets(state).find(
      (taskset) =>
        taskset.id ===
        (selectedLifecycleRun?.taskset.id ?? selectedPlan?.tasksetId ?? selectedJob?.metadata.tasksetId)
    ) ??
    null;
  const selectedTasksetName =
    selectedTaskset?.name ??
    selectedLifecycleRun?.localSft?.datasetName ??
    (typeof selectedJob?.metadata.tasksetId === "string"
      ? selectedJob.metadata.tasksetId
      : "Unavailable");
  const selectedMethod =
    selectedLifecycleRun?.method ??
    selectedPlan?.recipe.method ??
    hostedTrainingMethod(selectedJob?.metadata);
  const detail = useTrainingRunDetail(
    connection,
    selectedJob?.id ?? null,
    selectedJob?.status ?? null,
    detailTab === "evaluation",
  );
  const receipts = selectedJob
    ? state?.rolloutReceipts.filter(
        (receipt) => receipt.jobId === selectedJob.id
      ) ?? []
    : [];
  const managedEvidence = detail.detail?.managedEvidence ?? null;
  const hasManagedAttempts = detail.detail?.events.some(
    (event) =>
      event.type === "metric" &&
      event.payload.metricKind === "rollout_trajectory",
  ) ?? false;
  const currentRunStatus = resolveRunStatus({
    lifecycleRun: selectedLifecycleRun,
    job: detail.detail?.job ?? selectedJob,
  });
  const runActive = isActiveRunStatus(currentRunStatus);
  const collectionFailed = selectedLifecycleRun?.status === "failed"
    && selectedJob?.metadata.phase === "artifact_collection_failed";
  const isGrpo = selectedMethod === "grpo";
  const rolloutProgress = managedRolloutProgress(selectedJob?.metadata);
  const optimizerStepsTarget =
    (selectedPlan &&
    (selectedPlan.recipe.method === "sft" ||
      selectedPlan.recipe.method === "dpo" ||
      selectedPlan.recipe.method === "grpo")
      ? selectedPlan.recipe.optimizer.maxSteps
      : null) ??
    managedEvidence?.progress.targetOptimizerSteps ??
    null;
  const locallyReconciledSteps =
    optimizerStepsTarget !== null &&
    typeof selectedJob?.metadata.progress === "number" &&
    Number.isFinite(selectedJob.metadata.progress)
      ? Math.floor(
          Math.max(0, selectedJob.metadata.progress) * optimizerStepsTarget,
        )
      : 0;
  const optimizerStepsObserved = Math.max(
    0,
    rolloutProgress?.optimizerUpdatesApplied ?? 0,
    locallyReconciledSteps,
    detail.detail?.policyMetrics.reduce(
      (maximum, metric) => Math.max(maximum, metric.step),
      0,
    ) ?? 0,
    detail.detail?.stepMetrics.reduce(
      (maximum, metric) => Math.max(maximum, metric.step),
      0,
    ) ?? 0,
    managedEvidence?.progress.committedOptimizerSteps ?? 0,
  );
  const progressMetric = formatTrainingProgress(
    isGrpo && rolloutProgress
      ? rolloutProgress.groupsCompleted
      : optimizerStepsObserved,
    isGrpo && rolloutProgress
      ? rolloutProgress.groupsTarget
      : optimizerStepsTarget,
  );
  const summaryTab: { id: RunDetailTab; label: string } = detailKind === "run"
    ? { id: "details", label: "Details" }
    : { id: "overview", label: "Overview" };
  const detailTabs: Array<{ id: RunDetailTab; label: string }> = [
    ...(detailKind === "run" && selectedJob
      ? [{ id: "metrics" as const, label: "Metrics" }]
      : []),
    summaryTab,
    ...(detailKind === "version" && selectedJob
      ? [{ id: "metrics" as const, label: "Metrics" }]
      : []),
    { id: "evaluation", label: "Evaluation" },
    ...(receipts.length || hasManagedAttempts
      ? [{ id: "rollouts" as const, label: "Rollouts" }]
      : []),
    { id: "artifacts", label: "Artifacts" },
    ...(selectedJob
      ? [{ id: "activity" as const, label: "Activity" }]
      : []),
  ];
  const requestedDetailTab = detailTab as RunDetailTab | null;
  const localSft = selectedLifecycleRun?.localSft;
  const localReceipt = selectedLifecycleRun?.receipt?.schemaVersion === "openpond.localSftModelRunReceipt.v1"
    ? selectedLifecycleRun.receipt : null;
  const activeDetailTab = detailTabs.some(
    (tab) => tab.id === requestedDetailTab,
  )
    ? requestedDetailTab!
    : detailTabs[0]!.id;
  if (!selectedEntry && !selectedLifecycleRun && training.loading) return <div className="labs-model-version-detail"><ModelProjectPageHeader title="Run details" /><p role="status">Loading training run…</p></div>;
  if (!selectedEntry && !selectedLifecycleRun) {
    return (
      <div className="labs-model-version-detail">
        <div className="training-run-placeholder">
          This training attempt is no longer available.
        </div>
      </div>
    );
  }
  if (selectedLifecycleRun?.kind === "evaluation") {
    return (
      <LabModelEvaluationRunDetail
        run={selectedLifecycleRun}
        runNumber={selectedRunNumber}
        tasksetName={selectedTaskset?.name ?? "Unavailable"}
        onOpenTaskset={
          selectedTaskset
            ? () => onOpenDataset(selectedTaskset.id)
            : undefined
        }
        onOpenConversation={onOpenConversation}
      />
    );
  }

  return (
    <div className="labs-model-version-detail">
      <ModelProjectPageHeader
        title={detailKind === "version" && selectedVersion ? `Version ${selectedVersion.number}` : selectedLifecycleRun || selectedJob
          ? selectedRunNumber ? `Run ${selectedRunNumber}` : "Run details"
          : selectedVersion ? `Version ${selectedVersion.number}` : "Run details"}
        description={`${trainingMethodLabel(selectedMethod)} on ${baseModelName(selectedPlan, selectedBaseModelId)}`}
        status={<LabRunStatusBadge status={currentRunStatus} />}
        actions={runActive && !localSft && (selectedLifecycleRun || selectedJob) ? (
          <button
            type="button"
            className="training-button secondary"
            disabled={training.busyAction !== null || currentRunStatus === "cancelling"}
            onClick={async () => {
              const runId = selectedLifecycleRun?.id ?? selectedJob!.id;
              const result = selectedLifecycleRun
                ? await training.actions.cancelModelRun(selectedLifecycleRun.id)
                : await training.actions.cancelJob(selectedJob!.id);
              setRunAction({ runId, message: result
                ? "Cancellation requested. Waiting for the training service to confirm."
                : "Cancellation could not be requested. Try again." });
            }}
          >
            {currentRunStatus === "cancelling" ? "Cancelling…"
              : training.busyAction === "cancel-model-run" || training.busyAction === "cancel-job"
                ? "Requesting cancellation…" : "Cancel run"}
          </button>
        ) : collectionFailed && selectedLifecycleRun ? (
          <button
            type="button"
            className="training-button secondary"
            disabled={training.busyAction !== null}
            onClick={async () => {
              const result = await training.actions.retryModelRunCollection(selectedLifecycleRun.id);
              setRunAction({ runId: selectedLifecycleRun.id, message: result?.state === "succeeded"
                ? "Outputs collected from the completed training job."
                : "Collection failed. The training job and its outputs are retained." });
            }}
          >
            {training.busyAction === "retry-model-run-collection" ? "Collecting…" : "Retry collection"}
          </button>
        ) : selectedVersion ? <>
          {newResource ? <button className="training-button secondary" type="button"
          onClick={() => newResource.create("benchmark", {
            label: `${workproduct.name} Version ${selectedVersion.number}`,
            location: "local",
            projectId: workproduct.id,
            versionId: selectedVersion.lineage.id,
            artifactId: selectedVersion.lineage.artifactId,
            bundleHash: selectedVersion.lineage.bundleHash,
          })}>Benchmark this version</button> : null}
          {detailKind === "version" && localReceipt && servingApi?.actorId && selectedLifecycleRun ? <LocalAdapterPublicationAction
            key={`${servingApi.key}:${selectedVersion.lineage.id}`} api={servingApi} profileId={selectedLifecycleRun.profileId}
            name={`${workproduct.name} Version ${selectedVersion.number}`} hostedWebBaseUrl={hostedWebBaseUrl}
            version={{ location: "local", projectId: workproduct.id, versionId: selectedVersion.lineage.id,
              artifactId: selectedVersion.lineage.artifactId, bundleHash: selectedVersion.lineage.bundleHash }} /> : null}
        </> : undefined}
        metrics={[
          {
            label: isGrpo && rolloutProgress ? "Training groups" : "Training steps",
            value: localSft?.progress ? `${localSft.progress.step} of ${localSft.progress.steps}` : progressMetric.value,
          },
          ...(hostedRecovery && rolloutProgress ? [{ label: "Optimizer updates",
            value: `${Math.max(0, rolloutProgress.optimizerUpdatesApplied - hostedRecovery.policyVersion)} new, ${hostedRecovery.policyVersion} reused`,
          }] : []),
          { label: runActive ? "Latest reward" : "Final reward", value: formatMetric(selectedLifecycleRun?.reward?.raw ?? managedEvidence?.reward.finalMean ?? null) },
          { label: "Duration", value: selectedLifecycleRun ? formatDuration(selectedLifecycleRun.startedAt, terminalRunEnd(selectedLifecycleRun.status, selectedLifecycleRun.completedAt, selectedLifecycleRun.updatedAt)) : selectedJob ? formatDuration(selectedJob.startedAt, terminalRunEnd(selectedJob.status, selectedJob.completedAt, selectedJob.updatedAt)) : "Not recorded" },
          { label: "Output", value: selectedVersion ? `Version ${selectedVersion.number}` : "No version" },
          { label: "Based on", value: selectedBasedOn },
          {
            label: "Taskset",
            value: selectedTasksetName,
            onSelect: selectedTaskset
              ? () => onOpenDataset(selectedTaskset.id)
              : undefined,
            ariaLabel: selectedTaskset
              ? `Open Taskset ${selectedTaskset.name}`
              : undefined,
          },
        ]}
      />
      <TrainingRecoveryLineage recovery={hostedRecovery} />
      {localSft && connection ? <>
        <ModelSetupLocalSftRun connection={connection} sessionId={localSft.sessionId}
          planHash={localSft.planHash} attemptId={localSft.attemptId} />
        <button type="button" className="training-button secondary"
          onClick={() => onOpenConversation(localSft.sessionId)}>Open setup chat</button>
      </> : null}
      {hostedContinuation ? <TrainingRunLineage continuation={{ sourceJobId: hostedContinuation.sourceArtifact.jobId, checkpointId: hostedContinuation.sourceArtifact.checkpointId }} /> : null}
      {runAction && runAction.runId === (selectedLifecycleRun?.id ?? selectedJob?.id)
        ? <p role="status">{runAction.message}</p> : null}

      <section className="labs-run-detail-tabs">
        <div
          className="training-detail-tabs"
          role="tablist"
          aria-label="Run details"
        >
          {detailTabs.map((tab) => (
            <button
              aria-controls={`run-detail-panel-${tab.id}`}
              aria-selected={activeDetailTab === tab.id}
              className={activeDetailTab === tab.id ? "active" : undefined}
              id={`run-detail-tab-${tab.id}`}
              key={tab.id}
              role="tab"
              type="button"
              onClick={() => onDetailTabChange(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div
          aria-labelledby={`run-detail-tab-${activeDetailTab}`}
          className="labs-run-detail-tab-panel"
          id={`run-detail-panel-${activeDetailTab}`}
          role="tabpanel"
        >
          {activeDetailTab === summaryTab.id ? <LabModelRunSummary
        baseModel={baseModelName(selectedPlan, selectedBaseModelId)}
        compute={
          selectedLifecycleRun
            ? destinationLabel(selectedLifecycleRun.destinationId ?? "")
            : selectedPlan
            ? destinationLabel(selectedPlan.destinationId)
            : selectedJob
            ? destinationLabel(selectedJob.destinationId)
            : "Not recorded"
        }
        duration={
          selectedLifecycleRun
            ? formatDuration(
                selectedLifecycleRun.startedAt,
                terminalRunEnd(
                  selectedLifecycleRun.status,
                  selectedLifecycleRun.completedAt,
                  selectedLifecycleRun.updatedAt
                )
              )
            : selectedJob
            ? formatDuration(
                selectedJob.startedAt,
                terminalRunEnd(
                  selectedJob.status,
                  selectedJob.completedAt,
                  selectedJob.updatedAt
                )
              )
            : "Not recorded"
        }
        failure={selectedJob?.error ?? selectedLifecycleRun?.failure ?? null}
        configuration={[
          ...(hostedContinuation ? [
            { label: "Starting checkpoint", value: [
              hostedParentVersion ? `Version ${hostedParentVersion.number}` : null,
              hostedContinuation.sourceArtifact.checkpointId,
            ].filter(Boolean).join(", ") },
            { label: "Parent run", value: hostedContinuation.sourceArtifact.jobId },
            { label: "Parent artifact", value: hostedContinuation.sourceArtifact.artifactId },
            { label: "Optimizer", value: hostedContinuation.optimizerMode === "reset" ? "Reset" : "Continue" },
          ] : continuationConfiguration(state, selectedComparisonEntry)),
          ...runConfiguration(selectedPlan),
        ]}
        evidence={managedEvidence}
        method={trainingMethodLabel(selectedMethod)}
        output={
          selectedVersion
            ? `Version ${selectedVersion.number}`
            : "No version created"
        }
        reward={
          selectedLifecycleRun?.reward?.raw ??
          managedEvidence?.reward.finalMean ??
          null
        }
        status={
          selectedLifecycleRun
            ? statusLabel(selectedLifecycleRun.status)
            : selectedJob
            ? statusLabel(selectedJob.status)
            : "Imported"
        }
        statusValue={
          selectedLifecycleRun?.status ?? selectedJob?.status ?? "imported"
        }
        taskset={selectedTasksetName}
        telemetry={
          selectedLifecycleRun?.receipt?.schemaVersion
            === "openpond.modelRunReceipt.v1"
            ? selectedLifecycleRun.receipt.telemetry
            : null
        }
        title={
          selectedLifecycleRun || selectedJob
            ? selectedRunNumber
              ? `Run ${selectedRunNumber}`
              : "Run details"
            : selectedVersion
            ? `Version ${selectedVersion.number}`
            : "Run details"
        }
        versionStatus={
          selectedVersion
            ? selectedVersion.current
              ? "Active"
              : "Available"
            : null
        }
        onOpenTaskset={
          selectedTaskset
            ? () => onOpenDataset(selectedTaskset.id)
            : undefined
        }
        showHeader={false}
      /> : null}
          {activeDetailTab === summaryTab.id && connection && selectedVersion && selectedLifecycleRun && localReceipt ? (
            <ArchitectureCard summary={baseModelName(selectedPlan, selectedBaseModelId) + " / " + trainingMethodLabel(selectedMethod)} connection={connection} teamId={selectedLifecycleRun.profileId} modelProjectId={workproduct.id}
              subject={{kind:"saved",versionHash:selectedVersion.lineage.bundleHash}}
              local={{profileId:selectedLifecycleRun.profileId,projectId:workproduct.id,versionId:selectedVersion.lineage.id,
                artifactId:selectedVersion.lineage.artifactId,bundleHash:selectedVersion.lineage.bundleHash}}/>
          ) : null}
          {activeDetailTab === "metrics" && selectedJob ? (
          <TrainingRunMetrics
            detail={detail.detail}
            error={detail.error}
            loading={detail.loading}
            refreshing={detail.refreshing}
            onRefresh={detail.refresh}
            taskset={selectedTaskset}
          />
        ) : null}
          {activeDetailTab === "artifacts" ? (
            <dl className="training-configuration-list">
              <Fact
                label="Training attempt"
                value={localSft?.attemptId ?? selectedJob?.id ?? "Provider import"}
              />
              <Fact
                label="Taskset"
                value={selectedTasksetName}
              />
              <Fact
                label="Prepared data"
                value={localReceipt?.datasetPackageHash ?? selectedJob?.bundleHash ?? "Provider managed"}
              />
              {localReceipt ? <>
                <Fact label="Adapter hash" value={localReceipt.adapterHash} />
                <Fact label="Adapter configuration hash" value={localReceipt.adapterConfigHash} />
              </> : null}
              <Fact
                label="Version ID"
                value={
                  selectedVersion?.lineage.id ?? "No version created"
                }
              />
              {managedEvidence?.checkpoint ? (
                <>
                  <Fact
                    label="Checkpoint"
                    value={managedEvidence.checkpoint.id}
                  />
                  <Fact
                    label="Checkpoint size"
                    value={
                      managedEvidence.checkpoint.sizeBytes == null
                        ? "Not reported"
                        : formatBytes(managedEvidence.checkpoint.sizeBytes)
                    }
                  />
                  <Fact
                    label="Checkpoint hash"
                    value={
                      managedEvidence.checkpoint.sha256 ?? "Not reported"
                    }
                  />
                </>
              ) : null}
              {managedEvidence?.canonicalPublication.state ? (
                <Fact
                  label="Registry publication"
                  value={managedStateLabel(
                    managedEvidence.canonicalPublication.state
                  )}
                />
              ) : null}
            </dl>
          ) : null}
          {activeDetailTab === "evaluation" ? (
            <div className="training-run-evaluation">
              {!managedEvidence?.evaluations.length || detail.detail?.evaluation ? (
                <TrainingRunEvaluation
                  detail={detail.detail}
                  loading={detail.loading}
                  pending={runActive}
                />
              ) : null}
              {!detail.detail?.evaluation &&
              managedEvidence?.evaluations.length ? (
                <dl className="labs-inline-facts">
                  {managedEvidence.evaluations.map((evaluation) => (
                    <Fragment key={`${evaluation.kind}:${evaluation.policyVersion}`}>
                      <Fact
                        label={evaluation.kind === "baseline" ? "Baseline score" : "Candidate score"}
                        value={evaluation.score == null ? "Not reported" : evaluation.score.toFixed(6)}
                      />
                      <Fact
                        label={evaluation.kind === "baseline" ? "Baseline coverage" : "Candidate coverage"}
                        value={evaluation.taskCount == null
                          ? "Not reported"
                          : evaluation.targetTaskCount == null
                            ? `${evaluation.taskCount} ${evaluation.taskCount === 1 ? "task" : "tasks"} scored`
                            : `${evaluation.taskCount} of ${evaluation.targetTaskCount} ${evaluation.targetTaskCount === 1 ? "task" : "tasks"} scored`}
                      />
                    </Fragment>
                  ))}
                </dl>
              ) : null}
              {selectedVersion && selectedJob?.destinationId === "openpond_managed" ? <ManagedCandidateReview key={selectedVersion.lineage.id} connection={connection} lineageId={selectedVersion.lineage.id} onSaved={training.refresh} /> : null}
              {!selectedVersion && selectedJob?.metadata.source === "hosted_model_project_import" && selectedJob.status === "succeeded" ? <ManagedCandidateReview key={`candidate:${selectedJob.id}`} connection={connection} jobId={selectedJob.id} onSaved={training.refresh} /> : null}
              {selectedJob && managedEvidence?.evaluations.length ? (
                <ManagedTrainingEvaluationResults key={selectedJob.id} connection={connection} jobId={selectedJob.id} evaluations={managedEvidence.evaluations} />
              ) : null}
              {selectedEvaluationArtifactId ? (
                <button
                  className="training-button secondary"
                  type="button"
                  onClick={() =>
                    void training.actions.downloadArtifact(
                      selectedEvaluationArtifactId
                    )
                  }
                >
                  Download evaluation receipt
                </button>
              ) : null}
            </div>
          ) : null}
          {activeDetailTab === "rollouts" ? (
            receipts.length ? (
              <TrainingRolloutReceipts receipts={receipts} />
            ) : (
              <TrainingManagedAttempts events={detail.detail?.events ?? []} />
            )
          ) : null}
          {activeDetailTab === "activity" && selectedJob ? (
            <>
              <ErrorToast error={detail.error} />
              <TrainingEventLog
                error={selectedJob.error}
                events={detail.detail?.events ?? []}
                loading={detail.loading}
                pending={runActive}
              />
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}

export function formatTrainingProgress(
  observed: number,
  target: number | null,
): { value: string; hint: string } {
  const completed = Math.max(0, Math.floor(observed));
  if (target === null || !Number.isFinite(target) || target <= 0) {
    return {
      value: completed.toLocaleString(),
      hint: completed === 1 ? "completed update" : "completed updates",
    };
  }
  const planned = Math.max(1, Math.floor(target));
  return {
    value: `${completed.toLocaleString()} / ${planned.toLocaleString()}`,
    hint: "completed / planned",
  };
}

export function managedRolloutProgress(
  metadata: Record<string, unknown> | null | undefined,
): ManagedRolloutProgress | null {
  const value = metadata?.rolloutProgress;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const progress = value as Record<string, unknown>;
  const fields = [
    "groupsCompleted",
    "groupsTarget",
    "optimizerUpdatesApplied",
    "optimizerUpdatesSkipped",
  ] as const;
  if (
    fields.some(
      (field) =>
        typeof progress[field] !== "number" ||
        !Number.isInteger(progress[field]) ||
        (progress[field] as number) < 0,
    )
  ) {
    return null;
  }
  return {
    groupsCompleted: progress.groupsCompleted as number,
    groupsTarget: progress.groupsTarget as number,
    optimizerUpdatesApplied: progress.optimizerUpdatesApplied as number,
    optimizerUpdatesSkipped: progress.optimizerUpdatesSkipped as number,
  };
}

function LabModelEvaluationRunDetail({
  run,
  runNumber,
  tasksetName,
  onOpenTaskset,
  onOpenConversation,
}: {
  run: ModelRun;
  runNumber: number | null;
  tasksetName: string;
  onOpenTaskset?: () => void;
  onOpenConversation: (conversationId: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<"results" | "scenarios" | "activity">("results");
  const receipt = run.receipt?.schemaVersion === "openpond.modelEvaluationReceipt.v1"
    ? run.receipt as ModelEvaluationReceipt
    : null;
  const stopReceipt = run.receipt?.schemaVersion === "openpond.modelEvaluationStopReceipt.v1"
    ? run.receipt as ModelEvaluationStopReceipt
    : null;
  const foregroundUsage = receipt ? benchmarkForegroundUsage(receipt) : null;
  const taskEfficiency = receipt ? benchmarkTaskEfficiency(receipt) : null;
  return (
    <div className="labs-model-version-detail labs-model-evaluation-detail">
      <ModelProjectPageHeader
        title={runNumber ? `Eval ${runNumber}` : "Evaluation run"}
        description={`Harness Refiner benchmark, ${tasksetName}`}
        status={<LabStatusBadge
                label={receipt
                  ? taskEfficiency?.comparedTaskCount
                    ? `${taskEfficiency.passedTaskCount}/${taskEfficiency.comparedTaskCount} passed`
                    : "No paired result"
                  : stopReceipt
                    ? "Inconclusive"
                    : statusLabel(run.status)}
                value={receipt
                  ? taskEfficiency?.comparedTaskCount
                    && taskEfficiency.passed
                    ? "succeeded"
                    : "neutral"
                  : stopReceipt?.terminalClassification ?? run.status}
              />}
        metrics={[
          { label: "Baseline pass rate", value: receipt ? `${(receipt.quality.baselinePassRate * 100).toFixed(1)}%` : "—" },
          { label: "Candidate pass rate", value: receipt ? `${(receipt.quality.candidatePassRate * 100).toFixed(1)}%` : "—" },
          { label: "Scenarios", value: receipt?.attempts?.length ?? 0 },
          { label: "Execution", value: statusLabel(run.status) },
        ]}
      />
      <div className="training-detail-tabs" role="tablist" aria-label="Evaluation details">
        {(["results", "scenarios", "activity"] as const).map((tab) => (
          <button key={tab} className={activeTab === tab ? "active" : undefined} aria-selected={activeTab === tab} role="tab" type="button" onClick={() => setActiveTab(tab)}>
            {tab === "results" ? "Results" : tab === "scenarios" ? "Scenarios" : "Activity"}
          </button>
        ))}
      </div>

      {activeTab === "results" && receipt ? (
        <>
          <EvaluationComparisonCharts
            series={[
              {
                id: "baseline",
                label: "Held-out baseline",
                inputTokens: foregroundUsage!.baseline.inputTokens,
                outputTokens: foregroundUsage!.baseline.outputTokens,
                tokens: foregroundUsage!.baseline.totalTokens,
                passRate: receipt.quality.baselinePassRate,
                costUsd: foregroundUsage!.baseline.costUsd,
              },
              {
                id: "candidate",
                label: "Held-out refined",
                inputTokens: foregroundUsage!.candidate.inputTokens,
                outputTokens: foregroundUsage!.candidate.outputTokens,
                tokens: foregroundUsage!.candidate.totalTokens,
                passRate: receipt.quality.candidatePassRate,
                costUsd: foregroundUsage!.candidate.costUsd,
              },
            ]}
          />
          <EvaluationComparisonCharts
            series={[
              {
                id: "adaptation-baseline",
                label: "Adaptation baseline",
                inputTokens: foregroundUsage!.adaptation.inputTokens,
                outputTokens: foregroundUsage!.adaptation.outputTokens,
                tokens: foregroundUsage!.adaptation.totalTokens,
                passRate: receipt.quality.adaptationBaselinePassRate,
                costUsd: foregroundUsage!.adaptation.costUsd,
              },
              {
                id: "adaptation-candidate",
                label: "Adaptation replay",
                inputTokens: foregroundUsage!.candidate_adaptation.inputTokens,
                outputTokens: foregroundUsage!.candidate_adaptation.outputTokens,
                tokens: foregroundUsage!.candidate_adaptation.totalTokens,
                passRate: receipt.quality.adaptationCandidatePassRate,
                costUsd: foregroundUsage!.candidate_adaptation.costUsd,
              },
            ]}
          />
          <BenchmarkComparisonSummary
            receipt={receipt}
            run={run}
            tasksetName={tasksetName}
            onOpenTaskset={onOpenTaskset}
          />
        </>
      ) : activeTab === "results" && stopReceipt ? (
        <StoppedEvaluationDetail
          receipt={stopReceipt}
          onOpenConversation={onOpenConversation}
        />
      ) : activeTab === "results" ? (
        <section className="labs-run-summary-card">
          {run.failure ? (
            <p className="training-run-placeholder">{run.failure}</p>
          ) : (
            <BenchmarkProgress run={run} />
          )}
        </section>
      ) : null}
      {activeTab === "scenarios" && receipt ? (
        <>
          {(receipt.attempts ?? []).length ? <BenchmarkAttemptCharts receipt={receipt} /> : null}
          {(receipt.attempts ?? []).length ? <BenchmarkAttemptTable receipt={receipt} onOpenConversation={onOpenConversation} /> : <div className="training-run-placeholder">No per-scenario attempts were retained.</div>}
        </>
      ) : null}
      {activeTab === "activity" ? (
        <dl className="labs-inline-facts">
          <Fact label="Run ID" value={run.id} />
          <Fact label="Status" value={statusLabel(run.status)} />
          <Fact label="Started" value={run.startedAt ? formatDateTime(run.startedAt) : "Not started"} />
          <Fact label="Completed" value={run.completedAt ? formatDateTime(run.completedAt) : "In progress"} />
        </dl>
      ) : null}
    </div>
  );
}

function baseModelName(
  plan: ReturnType<typeof labModelPlans>[number] | null,
  fallback: string | null = null
) {
  if (!plan) return fallback ? modelRefName(fallback) : "Not recorded";
  const model =
    plan.recipe.method === "sft" || plan.recipe.method === "grpo"
      ? plan.recipe.baseModel
      : plan.recipe.method === "dpo"
      ? plan.recipe.policyModel
      : plan.recipe.method === "ppo"
      ? plan.recipe.policyOptimization.policyModel
      : null;
  return model ? modelRefName(model.id) : "Not recorded";
}

function hostedTrainingMethod(
  metadata: Record<string, unknown> | null | undefined,
): TrainingMethod | null {
  const method = metadata?.trainingMethod;
  return method === "sft" || method === "dpo" || method === "grpo" ||
    method === "ppo" || method === "sdft" || method === "opd" ||
    method === "opsd" || method === "sdpo"
    ? method
    : null;
}

function modelRefName(modelId: string) {
  return modelId.split("/").at(-1) ?? modelId;
}

function formatMetric(value: number | null): string {
  return value === null ? "Not reported" : value.toFixed(4);
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function managedStateLabel(value: string | null): string {
  return value
    ? value
        .replaceAll("_", " ")
        .replace(/^./, (character) => character.toUpperCase())
    : "Pending";
}

export { eventSummary };
