import type {
  ManagedAlphaEditExecutionPage,
  ManagedNeuronTrainingExecutionPage,
  WeightSpaceExecutionPage,
  ManagedDecisionExecutionPage,
  ManagedEngramExecutionPage,
  ExperimentDraftRecord,
  ModificationRecording,
  ManagedModificationExecutionSummary,
  TrainingExecutionSummary,
} from "openpond-sdk/training";
import type { LocalExperimentRecordPageSchema } from "@openpond/contracts";
import type { ExperimentRunDetails, ExperimentGraderPin } from "openpond-sdk/experiments";
import type { WorkspaceApi } from "./workspace-api";

type LocalListItem = ReturnType<typeof LocalExperimentRecordPageSchema.parse>["items"][number];

type RunPolicy = ExperimentRunDetails["request"]["policy"];
type ResultSplit = NonNullable<Extract<RunPolicy, { kind: "hosted_harness" }>["externalDatasetBinding"]>["split"];
export type ExperimentHarnessSource = {
  harnessRelease: { id: string; contentHash: string };
  profileId?: string;
  sourceRevision?: string;
  target?: { kind: "workflow"; workflowId: string };
};
export type HostedExperimentCatalogRow = {
  summary: ExperimentRunDetails["summary"];
  request: Pick<ExperimentRunDetails["request"], "name" | "taskset" | "project"> & {
    policy: { kind: RunPolicy["kind"]; modelId?: string; harness?: ExperimentHarnessSource; runtime?: string; datasetSplit?: ResultSplit };
  };
  configuration: Pick<ExperimentRunDetails["configuration"], "maximumCostUsd" | "graders" | "sourceExperimentId">;
};

export type EvaluationExperimentCollectionRecord = {
  kind: "evaluation";
  name: string;
  dataset: ExperimentRunDetails["request"]["taskset"];
  datasetSplit?: ResultSplit;
  key: string;
  id: string;
  location: "local" | "hosted";
  api: WorkspaceApi;
  request?: ExperimentRunDetails["request"];
  policyKind: RunPolicy["kind"];
  harness?: ExperimentHarnessSource;
  runtime?: string;
  graders: ExperimentGraderPin[];
  maximumCostUsd: number;
  packageHash?: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  completed: number;
  total: number;
  modelId: string;
  modelProjectId: string | null;
  sourceBenchmarkId?: string;
  executionProjectId?: string | null;
  manifestHash: string;
  resultAvailable: boolean;
  error: string | null;
  installationRead?: boolean;
  raw:
    | { location: "local"; value: LocalListItem }
    | { location: "hosted"; value: Pick<ExperimentRunDetails, "summary"> };
};
export function localExperimentRecord(
  api: WorkspaceApi,
  value: LocalListItem,
  installationRead = false,
): EvaluationExperimentCollectionRecord {
  return {
    kind: "evaluation",
    name: value.configuration.request.name ?? value.id,
    installationRead,
    dataset: value.configuration.request.taskset,
    datasetSplit: value.configuration.request.datasetSplit ?? evaluationDatasetSplit(value.configuration.request.policy),
    key: `local:${value.id}`,
    id: value.id,
    location: "local",
    api,
    request: value.configuration.request,
    policyKind: value.configuration.request.policy.kind,
    graders: value.graders,
    maximumCostUsd: value.maximumCostUsd,
    packageHash: value.packageHash,
    status: value.status === "completed" && value.counts.failed ? "failed" : value.status,
    createdAt: value.createdAt,
    startedAt: value.startedAt ?? null,
    completedAt: value.completedAt,
    completed: value.counts.completed,
    total: Object.values(value.counts).reduce((sum, count) => sum + count, 0),
    modelId: value.model.modelId,
    modelProjectId: value.configuration.request.modelProjectId,
    executionProjectId: value.configuration.request.project?.id ?? null,
    manifestHash: value.executionHash,
    resultAvailable: Boolean(value.completedAt && value.cleanupComplete),
    error: value.error,
    raw: { location: "local", value },
  };
}
export function hostedExperimentRecord(
  api: WorkspaceApi,
  value: ExperimentRunDetails,
): EvaluationExperimentCollectionRecord {
  const { policy } = value.request;
  const source = policy.kind === "hosted_harness" ? policy.source : policy.kind === "hosted_chat" ? policy.harness : undefined;
  const harness = source && { harnessRelease: source.harnessRelease, ...("profileId" in source ? {
    profileId: source.profileId, sourceRevision: source.sourceRevision,
    target: source.target?.kind === "workflow" ? source.target : undefined,
  } : {}) };
  return { ...hostedExperimentCatalogRecord(api, { ...value, request: { ...value.request,
    policy: { kind: policy.kind, modelId: "modelId" in policy ? policy.modelId : undefined, harness,
      datasetSplit: value.request.datasetSplit ?? evaluationDatasetSplit(policy) } } }),
    request: value.request };
}

function evaluationDatasetSplit(policy: RunPolicy): ResultSplit | undefined {
  return policy.kind === "hosted_harness" ? policy.externalDatasetBinding?.split : undefined;
}

export function hostedExperimentCatalogRecord(api: WorkspaceApi, value: HostedExperimentCatalogRow): EvaluationExperimentCollectionRecord {
  return {
    kind: "evaluation",
    name: value.request.name ?? value.summary.id,
    dataset: value.request.taskset,
    datasetSplit: value.request.policy.datasetSplit,
    key: `hosted:${value.summary.id}`,
    id: value.summary.id,
    location: "hosted",
    api,
    policyKind: value.request.policy.kind,
    harness: value.request.policy.harness,
    runtime: value.request.policy.runtime,
    graders: value.configuration.graders,
    maximumCostUsd: value.configuration.maximumCostUsd,
    status:
      value.summary.status === "completed" && value.summary.counts.failed
        ? "failed"
        : value.summary.status,
    createdAt: value.summary.createdAt,
    startedAt: value.summary.startedAt,
    completedAt: value.summary.completedAt,
    completed: value.summary.counts.completed,
    total: value.summary.totalCount,
    modelId: value.request.policy.modelId ?? "Fixtures",
    modelProjectId: value.summary.modelProjectId,
    sourceBenchmarkId: value.configuration.sourceExperimentId,
    executionProjectId: value.request.project?.id ?? null,
    manifestHash: value.summary.manifestHash,
    resultAvailable: value.summary.resultAvailable,
    error: value.summary.error?.message ?? null,
    raw: { location: "hosted", value },
  };
}

export type TrainingExperimentCollectionRecord = {
  kind: "training";
  key: string;
  id: string;
  location: "hosted";
  executionProjectId?: string | null;
  api: WorkspaceApi;
  name: string;
  dataset: TrainingExecutionSummary["dataset"];
  modelId: string;
  graders: [];
  status: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  execution: TrainingExecutionSummary;
};
export type ExperimentCollectionRecord =
  | EvaluationExperimentCollectionRecord
  | ManagedModificationExperimentCollectionRecord
  | ModificationExperimentCollectionRecord
  | DraftExperimentCollectionRecord
  | TrainingExperimentCollectionRecord;

export function experimentActivityAt(row: ExperimentCollectionRecord | { kind: "retained"; createdAt: string }): string {
  if (row.kind === "draft") return row.record.updatedAt;
  if (row.kind === "training") return row.execution.job.updatedAt;
  if (row.kind === "retained") return row.createdAt;
  return row.completedAt ?? row.startedAt ?? row.createdAt;
}
export type ManagedModificationExperimentCollectionRecord = {
  kind: "managed-modification";
  key: string;
  id: string;
  location: "hosted";
  api: WorkspaceApi;
  name: string;
  dataset: null;
  modelId: string;
  graders: [];
  status: string;
  createdAt: string;
  startedAt: null;
  completedAt: null;
  error: null;
  execution:
    | ManagedModificationExecutionSummary
    | ManagedEngramExecutionPage["items"][number]
    | ManagedDecisionExecutionPage["items"][number]
    | ManagedAlphaEditExecutionPage["items"][number]
    | WeightSpaceExecutionPage["items"][number]
    | ManagedNeuronTrainingExecutionPage["items"][number];
};
export function managedModificationExperimentRecord(
  api: WorkspaceApi,
  execution:
    | ManagedModificationExecutionSummary
    | ManagedEngramExecutionPage["items"][number]
    | ManagedDecisionExecutionPage["items"][number]
    | ManagedAlphaEditExecutionPage["items"][number]
    | WeightSpaceExecutionPage["items"][number]
    | ManagedNeuronTrainingExecutionPage["items"][number],
): ManagedModificationExperimentCollectionRecord {
  return {
    kind: "managed-modification",
    key: `${execution.method === "weight_space_programming" ? "managed-weight-space" : execution.method === "alphaedit" ? "managed-alphaedit" : execution.method === "selective_neuron_training" ? "managed-neuron-training" : execution.method === "decision_model" ? "managed-decision" : execution.method === "engram_adapter" ? "managed-engram" : "managed-modification"}:${execution.id}`,
    id: execution.id,
    location: "hosted",
    api,
    name: execution.name,
    dataset: null,
    modelId:
      execution.model.schemaVersion === "openpond.decisionModelIdentity.v1"
        ? execution.model.source.modelId
        : execution.model.modelId,
    graders: [],
    status: execution.phase,
    createdAt: execution.plan.createdAt,
    startedAt: null,
    completedAt: null,
    error: null,
    execution,
  };
}
export type ModificationExperimentCollectionRecord = {
  kind: "modification";
  key: string;
  id: string;
  location: "local";
  api: WorkspaceApi;
  name: string;
  dataset: null;
  modelId: string;
  graders: [];
  status: "recorded";
  createdAt: string;
  startedAt: null;
  completedAt: null;
  error: null;
  recording: ModificationRecording;
};
export function modificationExperimentRecord(
  api: WorkspaceApi,
  recording: ModificationRecording,
): ModificationExperimentCollectionRecord {
  return {
    kind: "modification",
    key: `modification:${recording.id}`,
    id: recording.id,
    location: "local",
    api,
    name: recording.name,
    dataset: null,
    modelId: recording.model.modelId,
    graders: [],
    status: "recorded",
    createdAt: recording.createdAt,
    startedAt: null,
    completedAt: null,
    error: null,
    recording,
  };
}
export type DraftExperimentCollectionRecord = {
  kind: "draft";
  key: string;
  id: string;
  location: "local" | "hosted";
  api: WorkspaceApi;
  name: string;
  dataset: TrainingExecutionSummary["dataset"];
  modelId: string;
  graders: [];
  status: string;
  createdAt: string;
  startedAt: null;
  completedAt: null;
  error: null;
  record: ExperimentDraftRecord;
};
export function draftExperimentRecord(
  api: WorkspaceApi,
  record: ExperimentDraftRecord,
): DraftExperimentCollectionRecord {
  const draft = record.draft;
  return {
    kind: "draft",
    key: `draft:${record.id}`,
    id: record.id,
    api,
    name: draft.name,
    location: draft.evaluationForm?.executionLocation ?? "hosted",
    graders: [],
    status: record.status,
    dataset:
      draft.evaluationForm?.form.release ??
      draft.trainingForm?.evaluation ??
      draft.training?.settings?.evaluationTasksetRef ??
      null,
    modelId:
      draft.evaluationForm?.form.modelId ??
      draft.alphaEditForm?.baseModel?.modelId ??
      draft.neuronTrainingForm?.baseModel?.modelId ??
      draft.decisionForm?.baseModel?.modelId ??
      draft.engramForm?.baseModel?.modelId ??
      draft.activationForm?.baseModel?.modelId ??
      draft.trainingForm?.baseModel?.modelId ??
      draft.training?.baseModel?.modelId ??
      "",
    createdAt: record.createdAt,
    startedAt: null,
    completedAt: null,
    error: null,
    record,
  };
}
export function trainingExperimentRecord(
  api: WorkspaceApi,
  execution: TrainingExecutionSummary,
  executionProjectId?: string | null,
): TrainingExperimentCollectionRecord {
  const job = execution.job;
  return {
    kind: "training",
    key: `training:hosted:${job.id}`,
    id: job.id,
    location: "hosted",
    api,
    name: execution.name,
    dataset: execution.dataset,
    modelId: execution.model?.modelId ?? "Unknown model",
    graders: [],
    status: job.state,
    createdAt: job.createdAt,
    startedAt: execution.startedAt,
    completedAt: job.completedAt,
    error: job.terminalReason,
    execution,
    executionProjectId,
  };
}
