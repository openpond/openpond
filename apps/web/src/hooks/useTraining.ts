import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { connectionQueryScope } from "../lib/query-scope";
import { fetchApiResponse } from "../api/api-client";
import { modelBatchReviewActions } from "./model-batch-review-actions";
import { tasksetDraftActions } from "./taskset-draft-actions";
import type {
  BaseModelPreference,
  ChatModelRef,
  CodexReasoningEffort,
  CreateImproveRun,
  TaskMinerRun,
  TaskCreationRequest,
  TaskCreationSnapshot,
  TaskMinerConfig,
  TrainingBundleManifest,
  TrainingPreparedStart,
  TrainingPreparationPlan,
  TrainingExecutionStatus,
  TrainingPlan,
  TrainingSourceRef,
  TrainingSourceEstimate,
  TrainingChatSearchResult,
  TrainingStateResponse,
  TrainingNavigationResponse,
  LocalModelChatConfiguration,
  ModelComparisonDecision,
  ContinualBenchIssueReview,
  ContinualLearningDailyBatch,
  ContinualLearningDailyBatchManifest,
  ContinualLearningResponseTarget,
  ModelComparisonEntryStatus,
  ModelComparisonEvaluationLink,
  ModelComparisonQueueReleaseRequest,
  ModelComparisonSeries,
  ModelComparisonSeriesEntry,
  ModelRun,
  ModelBinding,
  ModelProject,
  PublicHostedModelProjectDetail,
  CrossSystemExpertBootstrapPreview,
  CrossSystemExpertBootstrapApproval,
  DatasetImportJob,
  DatasetImportMapping,
  DatasetRowPage,
  GradeResult,
  GraderSpec,
  TaskAttemptArtifact,
  TaskAttemptResult,
  Taskset,
  TasksetGraderDetailsResponse,
  TasksetOperationalState,
  LearnedPreferenceRewardBinding,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { ModelProjectSchema } from "@openpond/contracts";
import type { TrainingProjection } from "../components/labs/models-route";
import { trainingCreationForSession } from "../components/training/training-flow";
import { createModelStarterActions } from "./model-starter-actions";
export type { ModelStarterPreview, ModelStarterPage } from "./model-starter-actions";

export type PreferenceComparisonReview = {
  assignment: {
    id: string;
    assignment: {
      presentedCandidateOrder: string[];
    };
  };
  taskPrompt: unknown;
  candidates: Array<{
    label: string;
    attemptId: string;
    output: Record<string, unknown>;
    artifacts: Array<{ id: string; mediaType: string | null; sizeBytes: number }>;
  }>;
};

export type PreferenceCalibrationStatus = {
  release: {
    id: string;
    contentHash: string;
    calibration: { minimumSamples: number };
  } | null;
  assignmentCount: number;
  humanCompleted: number;
  canonicalModelCompleted: number;
  swappedModelCompleted: number;
  minimumSamples: number | null;
  readyToFinalize: boolean;
  latestReport: {
    id: string;
    passed: boolean;
    sampleCount: number;
    orderAgreement: number;
    tieAgreement: number;
    orderSwapAgreement: number;
  } | null;
};

export type PreferenceDatasetReleaseView = {
  id: string;
  contentHash: string;
  authority: "human" | "synthetic_fixture";
  qualificationEligibility: "smoke_only" | "human_heldout";
  groups: Array<{
    id: string;
    partition: "reward_train" | "reward_validation" | "reward_qualification";
    attemptRefs: Array<{ id: string; contentHash: string }>;
  }>;
  derivedPairs: Array<{ groupId: string; relation: "preferred" | "tie" }>;
  createdAt: string;
};

const ACTIVE_TRAINING_POLL_INTERVAL_MS = 10_000;
const IDLE_TRAINING_POLL_INTERVAL_MS = 30_000;

export function useTraining(input: { connection: ClientConnection | null; profileId: string; enabled?: boolean; visible?: boolean; chatSessionId?: string | null; projection?: TrainingProjection }) {
  const { connection, profileId, enabled = true, visible = true, projection: requestedProjection = "full" } = input;
  const [fullStateRequired, setFullStateRequired] = useState(false);
  const projection = fullStateRequired ? "full" : requestedProjection;
  const selection = typeof projection === "string"
    ? `projection=${projection}`
    : new URLSearchParams(projection.entries.map(entry => ["entry", entry])).toString();
  const queries = useQueryClient();
  const connectionScope = connectionQueryScope(connection);
  const queryKey = useMemo(() => ["training", connectionScope, profileId, selection] as const, [connectionScope, profileId, selection]);
  const queryFn = useCallback(({ signal }: { signal: AbortSignal }) =>
    api.trainingState(connection!, profileId, signal, selection), [connection, profileId, selection]);
  const chatSessionId = input.chatSessionId;
  const creationQuery = useQuery({
    queryKey: ["training", connectionScope, profileId, "chat", chatSessionId],
    enabled: Boolean(connection && chatSessionId),
    queryFn: async ({ signal }) => trainingCreationForSession(
      await api.chatTrainingCreation(connection!, profileId, chatSessionId!, signal), chatSessionId,
    ),
    staleTime: 10_000,
    gcTime: 30_000,
    refetchInterval: query => query.state.data && ["planning", "materializing", "validating"].includes(query.state.data.state)
      ? ACTIVE_TRAINING_POLL_INTERVAL_MS : IDLE_TRAINING_POLL_INTERVAL_MS,
  });
  const stateQuery = useQuery({
    queryKey: enabled ? queryKey : ["training-inactive", connectionScope, profileId],
    queryFn,
    enabled: Boolean(connection) && enabled,
    // Release large histories after navigating away; navigation has its own compact query.
    gcTime: projection === "models" ? 60_000 : 15_000,
    staleTime: 10_000,
  });
  const payload = stateQuery.data ?? null;
  const loading = Boolean(connection) && enabled && stateQuery.isPending;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activityRevisionRef = useRef<string | null>(null);
  activityRevisionRef.current = payload?.activityRevision ?? null;

  const refresh = useCallback(async (): Promise<TrainingStateResponse | null> => {
    if (!connection) return null;
    try {
      const next = await queries.fetchQuery({ queryKey, queryFn, staleTime: 0 });
      setError(null);
      return next;
    } catch (caught) { setError(message(caught)); return null; }
  }, [connection, queries, queryKey, queryFn]);

  const refreshAfterMutation = useCallback(async (): Promise<TrainingStateResponse | null> => {
    // A pre-mutation read must not overwrite the newly committed projection.
    const stateKeys = ["training", connectionScope, profileId];
    await queries.cancelQueries({ queryKey: stateKeys });
    await queries.invalidateQueries({ queryKey: stateKeys, refetchType: "none" });
    await queries.invalidateQueries({ queryKey: ["task-inventory", connectionScope, profileId] });
    await queries.invalidateQueries({ queryKey: ["training-navigation", connectionScope, profileId] });
    if (!enabled) {
      await queries.refetchQueries({ queryKey: stateKeys, type: "active" });
      return null;
    }
    return refresh();
  }, [queries, connectionScope, profileId, enabled, refresh]);

  const mutate = useCallback(async <T,>(key: string, path: string, body: unknown, method: "POST" | "PUT" | "PATCH" | "DELETE" = "POST", options: { silent?: boolean } = {}): Promise<T | null> => {
    if (!connection) return null;
    if (!options.silent) setBusyAction(key);
    try {
      const result = await api.trainingRequest<T>(connection, path, body, method);
      await refreshAfterMutation();
      if (!options.silent) setError(null);
      return result;
    } catch (caught) {
      if (!options.silent) setError(message(caught));
      return null;
    } finally { if (!options.silent) setBusyAction(null); }
  }, [connection, refreshAfterMutation]);


  const hasActiveWork = payload
    ? [
        payload.jobs.some((job) => ["queued", "starting", "running", "cancelling", "reconciling"].includes(job.status)),
        payload.modelRuns.some(run => run.localSft && (run.status === "prepared" || run.status === "running")),
        payload.creations.some((creation) => ["planning", "materializing", "validating"].includes(creation.state)),
        payload.minerRuns.some((run) => ["queued", "running", "cancelling"].includes(run.status)),
        payload.datasetImports.some((job) => ["inspecting", "materializing", "validating", "cancelling"].includes(job.status)),
      ].some(Boolean)
    : false;
  useEffect(() => {
    if (!connection || !enabled || !visible) return undefined;
    let active = true;
    let timer: number | null = null;
    // The state projection includes immutable training and evaluation history and
    // can become large. Poll the compact activity projection frequently enough
    // for run monitoring, but do not force the renderer to parse a full state
    // snapshot twice per second while training is active.
    const initialDelay = hasActiveWork
      ? ACTIVE_TRAINING_POLL_INTERVAL_MS
      : IDLE_TRAINING_POLL_INTERVAL_MS;
    const poll = async () => {
      let nextDelay = initialDelay;
      if (document.visibilityState === "hidden") {
        if (active) timer = window.setTimeout(() => void poll(), IDLE_TRAINING_POLL_INTERVAL_MS);
        return;
      }
      try {
        const activity = await queries.fetchQuery({
          queryKey: ["training-activity", connectionScope, profileId],
          queryFn: ({ signal }) => api.trainingActivity(connection, profileId, signal),
          // Share recent heartbeats across the application and dock observers.
          staleTime: query =>
            (hasActiveWork || query.state.data?.active ? ACTIVE_TRAINING_POLL_INTERVAL_MS : IDLE_TRAINING_POLL_INTERVAL_MS) - 1000,
          retry: false,
        });
        if (!active) return;
        nextDelay = activity.active
          ? ACTIVE_TRAINING_POLL_INTERVAL_MS
          : IDLE_TRAINING_POLL_INTERVAL_MS;
        if (
          activityRevisionRef.current === null
          || activityRevisionRef.current !== activity.revision
        ) {
          await refresh();
        }
      } catch (caught) {
        if (active) setError(message(caught));
      }
      if (active) timer = window.setTimeout(() => void poll(), nextDelay);
    };
    timer = window.setTimeout(() => void poll(), initialDelay);
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [connection, connectionScope, enabled, visible, hasActiveWork, profileId, queries, refresh]);

  const actions = useMemo(() => ({
    ...createModelStarterActions(connection, mutate),
    saveComparisonSeries: (series: ModelComparisonSeries) =>
      mutate<ModelComparisonSeries>(
        "save-comparison-series",
        "/comparison-series",
        { series },
      ),
    saveContinualBenchIssueReview: (review: ContinualBenchIssueReview) =>
      mutate<ContinualBenchIssueReview>(
        "save-continual-support-issue-review",
        "/continual-support/issue-reviews",
        { review },
        "PUT",
      ),
    importContinualLearningDailyBatch: (
      manifest: ContinualLearningDailyBatchManifest,
      source: "json_upload" | "sealed_fixture" = "json_upload",
    ) => mutate<ContinualLearningDailyBatch>(
      "import-continual-learning-daily-batch",
      "/continual-learning/daily-batches/import",
      { manifest, source },
    ),
    saveContinualLearningDailyBatch: (batch: ContinualLearningDailyBatch) =>
      mutate<ContinualLearningDailyBatch>(
        "save-continual-learning-daily-batch",
        "/continual-learning/daily-batches",
        { batch },
        "PUT",
      ),
    generateContinualLearningResponses: (input: {
      seriesId: string;
      batchIds?: string[];
      targets?: ContinualLearningResponseTarget[];
    }) => mutate<ContinualLearningDailyBatch[]>(
      "generate-continual-learning-responses",
      "/continual-learning/responses",
      input,
    ),
    sealComparisonSeries: (seriesId: string, expectedRevision: number) =>
      mutate<ModelComparisonSeries>(
        "seal-comparison-series",
        `/comparison-series/${encodeURIComponent(seriesId)}/seal`,
        { expectedRevision },
      ),
    archiveComparisonSeries: (seriesId: string, expectedRevision: number) =>
      mutate<ModelComparisonSeries>(
        "archive-comparison-series",
        `/comparison-series/${encodeURIComponent(seriesId)}/archive`,
        { expectedRevision },
      ),
    queueComparisonRelease: (input: ModelComparisonQueueReleaseRequest) =>
      mutate<{ series: ModelComparisonSeries; entry: ModelComparisonSeriesEntry }>(
        "queue-comparison-release",
        `/comparison-series/${encodeURIComponent(input.seriesId)}/releases`,
        input,
      ),
    startComparisonEvaluation: (input: {
      entryId: string;
      cohortRole: ModelComparisonEvaluationLink["cohortRole"];
      panelId?: string;
      taskset?: { id: string; revision: number; contentHash: string };
      targetModelVersionId?: string;
      targetBaseCheckpointId?: string;
      idempotencyKey?: string;
      seeds?: number[];
      repetitions?: number;
      maximumSpendUsd?: number;
      maxGpuSeconds?: number;
    }) => mutate<ModelRun>(
      "start-comparison-evaluation",
      `/comparison-series-entries/${encodeURIComponent(input.entryId)}/evaluations`,
      input,
    ),
    loadComparisonAttemptEvidence: (input: {
      runId: string;
      attemptId: string;
      kind: "transcript" | "trace";
    }) => connection
      ? api.trainingRequest<{
          runId: string;
          attemptId: string;
          kind: "transcript" | "trace";
          artifactPath: string;
          jsonPointer: string;
          contentHash: string | null;
          value: unknown;
        }>(
          connection,
          `/model-runs/${encodeURIComponent(input.runId)}/attempts/${encodeURIComponent(input.attemptId)}/evidence?kind=${input.kind}`,
          {},
          "GET",
        )
      : Promise.resolve(null),
    linkComparisonRun: (input: {
      entryId: string;
      expectedStatus: ModelComparisonEntryStatus;
      status: ModelComparisonEntryStatus;
      trainingPlanId?: string | null;
      modelRunId?: string | null;
      modelVersionId?: string | null;
      evaluations?: ModelComparisonEvaluationLink[];
    }) => mutate<ModelComparisonSeriesEntry>(
      "link-comparison-run",
      `/comparison-series-entries/${encodeURIComponent(input.entryId)}/run`,
      input,
      "PATCH",
    ),
    decideComparisonEntry: (input: {
      entryId: string;
      expectedSeriesRevision: number;
      decision: ModelComparisonDecision;
    }) => mutate<{ series: ModelComparisonSeries; entry: ModelComparisonSeriesEntry }>(
      "decide-comparison-entry",
      `/comparison-series-entries/${encodeURIComponent(input.entryId)}/decision`,
      input,
    ),
    recordComparisonPromotion: (input: {
      entryId: string;
      bindingId: string;
      expectedSeriesRevision: number;
    }) => mutate<{ series: ModelComparisonSeries; entry: ModelComparisonSeriesEntry }>(
      "record-comparison-promotion",
      `/comparison-series-entries/${encodeURIComponent(input.entryId)}/promotion`,
      input,
    ),
    checkModelProject: async (project: ModelProject, expectedRevision = project.revision) => {
      const { checkModelConfiguration } = await import("../lib/model-project-configuration");
      return checkModelConfiguration(connection, project, expectedRevision);
    },
    ...modelBatchReviewActions(connection, profileId, request => mutate("begin-model-batch-review", "/models/batch-review", { profileId, request })),
    saveModelProject: async (project: ModelProject, expectedRevision = project.revision) => {
      const { modelConfigurationRequest } = await import("../lib/model-project-configuration");
      return mutate<ModelProject>(
        "save-model-project",
        "/models",
        await modelConfigurationRequest(project, expectedRevision),
        "PUT",
      );
    },
    openHostedModelProject: async (hostedProjectId: string, teamId: string, apiOrigin: string, options: { silent?: boolean; includeHistory?: boolean } = {}) => {
      if (!connection) return null;
      const key = `open-hosted-model-project:${hostedProjectId}`;
      if (!options.silent) setBusyAction(key);
      try {
        const result = await api.trainingRequest<{ project: ModelProject; importedJobCount: number; importedMetricCount: number; unavailableHistoryCount?: number }>(connection,
          `/hosted-model-projects/${encodeURIComponent(hostedProjectId)}/open`,
          { profileId, teamId, apiOrigin, includeHistory: options.includeHistory === true }, "POST");
        const opened = ModelProjectSchema.parse(result.project);
        if (opened.hosted?.projectId !== hostedProjectId || opened.hosted.teamId !== teamId
          || opened.hosted.apiOrigin !== new URL(apiOrigin).origin) throw new Error("The opened Model belongs to another workspace.");
        // The owner already returned the opened Model. Navigation must not wait
        // for an unrelated full history refresh, which can take many seconds.
        await queries.cancelQueries({ queryKey, exact: true });
        queries.setQueryData<TrainingStateResponse>(queryKey, previous => previous ? { ...previous,
          modelProjects: [...previous.modelProjects.filter(project => project.id !== result.project.id), result.project],
        } : previous);
        // The scope picker needs the verified name and binding before the background refresh finishes.
        const identity = {
          id: opened.id, name: opened.name, profileId, teamId, hostedProjectId,
          apiOrigin: opened.hosted.apiOrigin,
          baseModelId: opened.trainingSetup?.baseModel?.modelId ?? opened.defaultBaseModel?.modelId ?? null,
        };
        queries.setQueryData<TrainingNavigationResponse>(["training-navigation", connectionScope, profileId], previous =>
          previous ? { ...previous, projects: [identity, ...previous.projects.filter(project => project.id !== identity.id)] } : previous);
        void refreshAfterMutation();
        if (!options.silent) setError(null);
        return result;
      } catch (caught) {
        if (!options.silent) setError(message(caught));
        return null;
      } finally { if (!options.silent) setBusyAction(current => current === key ? null : current); }
    },
    pullHostedModelProject: (hostedProjectId: string, options: { includeHistory?: boolean } = {}) =>
      mutate<{
        project: ModelProject;
        hosted: PublicHostedModelProjectDetail;
        importedJobCount: number;
        importedMetricCount: number;
      }>(
        `pull-hosted-model-project:${hostedProjectId}`,
        `/hosted-model-projects/${encodeURIComponent(hostedProjectId)}/pull`,
        { profileId, includeHistory: options.includeHistory !== false },
      ),
    syncModelProject: (modelId: string) =>
      mutate<ModelProject>(
        "sync-model-project",
        `/models/${encodeURIComponent(modelId)}/sync`,
        {},
      ),
    publishModelProjectTaskset: (modelId: string, tasksetId: string) =>
      mutate<ModelProject>(
        "publish-model-project-taskset",
        `/models/${encodeURIComponent(modelId)}/tasksets/${encodeURIComponent(tasksetId)}/publish`,
        {},
      ),
    createScorer: (
      grader: GraderSpec,
      tasksetId: string,
      modelProjectId?: string | null,
    ) => mutate<{
      grader: GraderSpec;
      taskset: Taskset;
      hostedSync: {
        state: "local" | "synced" | "sync_failed";
        error: string | null;
      };
    }>(
      "create-scorer",
      "/scorers",
      { grader, tasksetId, modelProjectId: modelProjectId ?? null },
    ),
    prepareLearningBatch: (batchId: string) => mutate<Taskset>("prepare-learning-batch", "/learning-batches/prepare", { profileId, batchId }),
    ...tasksetDraftActions(connection, profileId, mutate, caught => setError(message(caught))),
    tasksetGraderDetails: async (tasksetId: string) => {
      if (!connection) return null;
      try {
        return await api.trainingRequest<TasksetGraderDetailsResponse>(
          connection,
          `/tasksets/${encodeURIComponent(tasksetId)}/graders`,
          {},
          "GET",
        );
      } catch (caught) {
        setError(message(caught));
        return null;
      }
    },
    inspectHuggingFaceDataset: (url: string) =>
      mutate<DatasetImportJob>(
        "inspect-huggingface-dataset",
        "/dataset-imports/huggingface/inspect",
        { profileId, url },
      ),
    materializeDatasetImport: (
      importId: string,
      input: {
        name: string;
        objective: string;
        mapping: DatasetImportMapping;
        targetStorageRoot: string | null;
        licenseApproved: boolean;
      },
    ) =>
      mutate<DatasetImportJob>(
        "materialize-dataset-import",
        `/dataset-imports/${encodeURIComponent(importId)}/materialize`,
        input,
      ),
    cancelDatasetImport: (importId: string) =>
      mutate<DatasetImportJob>(
        "cancel-dataset-import",
        `/dataset-imports/${encodeURIComponent(importId)}/cancel`,
        {},
      ),
    datasetRows: (
      tasksetId: string,
      input: {
        split?: "train" | "validation" | "test" | "frozen_eval" | null;
        cursor?: string | null;
        limit?: number;
        columns?: string[];
      } = {},
    ) => {
      if (!connection) return Promise.resolve(null);
      const params = new URLSearchParams();
      if (input.split) params.set("split", input.split);
      if (input.cursor) params.set("cursor", input.cursor);
      params.set("limit", String(input.limit ?? 25));
      for (const column of input.columns ?? []) params.append("column", column);
      return api.trainingRequest<DatasetRowPage>(
        connection,
        `/tasksets/${encodeURIComponent(tasksetId)}/rows?${params}`,
        {},
        "GET",
      );
    },
    addSource: (sessionId: string, turnIds?: string[]) => mutate<TrainingSourceRef>("add-source", "/sources", { profileId, sessionId, turnIds }),
    addSources: (sessionIds: string[]) => mutate<TrainingSourceRef[]>("add-sources", "/sources/batch", { profileId, sessionIds }),
    estimateSources: (sessionIds: string[]) => connection
      ? api.trainingRequest<TrainingSourceEstimate[]>(connection, "/sources/estimate", { sessionIds })
      : Promise.resolve([]),
    searchChats: (query: string, candidates: Array<{ sessionId: string; title: string; updatedAt: string }>, offset = 0, limit = 20) => connection
      ? api.trainingRequest<TrainingChatSearchResult>(connection, "/sources/search", { query, candidates, offset, limit })
      : Promise.resolve({ schemaVersion: "openpond.trainingChatSearchResult.v1" as const, query, offset, limit, total: 0, hasMore: false, indexedChats: 0, totalChats: 0, indexing: false, entries: [] }),
    removeSource: (sourceId: string) => mutate("remove-source", `/sources/${encodeURIComponent(sourceId)}`, {}, "DELETE"),
    deleteTaskset: (tasksetId: string) => mutate<{ deleted: boolean; tasksetId: string }>("delete-model", `/tasksets/${encodeURIComponent(tasksetId)}`, {}, "DELETE"),
    runBenchmark: (
      tasksetId: string,
      phase: "baseline" | "candidate",
      model: ChatModelRef,
      reasoningEffort: CodexReasoningEffort | "none" | null,
    ) => mutate<{
      run: TrainingStateResponse["benchmarkRuns"][number];
      comparison: TrainingStateResponse["benchmarkComparisons"][number] | null;
    }>(
      `run-benchmark-${phase}`,
      `/tasksets/${encodeURIComponent(tasksetId)}/benchmark-runs`,
      {
        phase,
        model,
        reasoningEffort,
        seeds: [17],
        repetitions: 1,
      },
    ),
    startHarnessRefinerBenchmark: (
      modelId: string,
      model: ChatModelRef,
      reasoningEffort: CodexReasoningEffort | "none" | null,
    ) => mutate<TrainingStateResponse["modelRuns"][number]>(
      "run-harness-refiner-benchmark",
      `/models/${encodeURIComponent(modelId)}/harness-refiner-benchmark`,
      {
        profileId,
        model,
        reasoningEffort,
        maximumSpendUsd: 10,
      },
    ),
    acceptHarnessReview: (
      workspaceId: string,
      reviewRef: { id: string; contentHash: string },
      analysisModel: ChatModelRef | null = null,
      analysisReasoningEffort: CodexReasoningEffort | null = null,
    ) => mutate<TaskCreationSnapshot>("accept-harness-review", "/harness-reviews/accept", {
      profileId,
      workspaceId,
      reviewRef,
      analysisModel,
      analysisReasoningEffort,
    }),
    startCreation: (sourceIds: string[], options: { objective?: string; buildIntent?: TaskCreationRequest["buildIntent"]; buildSpecification?: TaskCreationRequest["buildSpecification"]; methodHint?: TaskCreationRequest["methodHint"]; preferredBaseModel?: BaseModelPreference | null; resourceIntent?: TaskCreationRequest["resourceIntent"]; mode?: "defaults" | "customize"; entryMode?: TaskCreationRequest["entryMode"]; surface?: TaskCreationRequest["surface"]; candidateId?: string | null; analysisModel?: ChatModelRef | null; analysisReasoningEffort?: CodexReasoningEffort | null; createImproveRunId?: string | null; targetIntent?: TaskCreationRequest["targetIntent"] } = {}) => mutate<TaskCreationSnapshot>("create-taskset", "/task-creations", { profileId, sourceIds, surface: options.surface ?? "training_page", mode: options.mode ?? "defaults", entryMode: options.entryMode ?? "manual", resourceIntent: options.resourceIntent ?? "workproduct", buildIntent: options.buildIntent ?? "demonstrations", buildSpecification: options.buildSpecification ?? null, objective: options.objective ?? null, methodHint: options.methodHint ?? null, preferredBaseModelId: options.preferredBaseModel?.modelId ?? null, preferredBaseModel: options.preferredBaseModel ?? null, candidateId: options.candidateId ?? null, analysisModel: options.analysisModel ?? null, analysisReasoningEffort: options.analysisReasoningEffort ?? null, createImproveRunId: options.createImproveRunId ?? null, targetIntent: options.targetIntent ?? { kind: "model", id: null, displayName: null, operation: "create" } }),
    createModelFromTaskset: (tasksetId: string, preferredBaseModel: BaseModelPreference) =>
      mutate<CreateImproveRun>("create-model", "/models/from-taskset", {
        profileId,
        tasksetId,
        preferredBaseModelId: preferredBaseModel.modelId,
        preferredBaseModel,
      }),
    scanBaseModels: async () => {
      if (!connection) return null;
      setBusyAction("scan-base-models");
      try {
        const next = await refresh();
        setError(null);
        return next;
      } catch (caught) {
        setError(message(caught));
        return null;
      } finally {
        setBusyAction(null);
      }
    },
    approveDisclosure: (id: string, approved: boolean) => mutate<TaskCreationSnapshot>("approve-disclosure", `/task-creations/${encodeURIComponent(id)}/disclosure`, { approved }),
    retryCreation: (id: string) => mutate<TaskCreationSnapshot>("retry-creation", `/task-creations/${encodeURIComponent(id)}/retry`, {}),
    answerQuestions: (id: string, answers: Record<string, string>) => mutate("answer-questions", `/task-creations/${encodeURIComponent(id)}/questions`, { answers }),
    materialize: (id: string, approved: boolean) => mutate<TaskCreationSnapshot>("materialize", `/task-creations/${encodeURIComponent(id)}/materialize`, { approved }),
    chatCreation: (id: string, message: string) => mutate<TaskCreationSnapshot>("task-creator-chat", `/task-creations/${encodeURIComponent(id)}/chat`, { message }),
    renameCreation: (id: string, name: string) => mutate<TaskCreationSnapshot>("rename-creation", `/task-creations/${encodeURIComponent(id)}/name`, { name }, "PATCH"),
    cancelCreation: (id: string) => mutate<TaskCreationSnapshot>("cancel-creation", `/task-creations/${encodeURIComponent(id)}/cancel`, {}),
    runMiner: (sourceIds: string[] = [], sessionIds: string[] = [], config?: TaskMinerConfig) => mutate<TaskMinerRun>("run-miner", "/miner/run", { profileId, sourceIds, sessionIds, config }),
    cancelMinerRun: (runId: string) => mutate<TaskMinerRun>("cancel-miner-run", `/miner/runs/${encodeURIComponent(runId)}/cancel`, {}),
    configureMiner: (config: TaskMinerConfig) => mutate("configure-miner", "/miner/config", { profileId, config }, "PUT"),
    patchCandidate: (id: string, patch: Record<string, unknown>) => mutate("candidate", `/candidates/${encodeURIComponent(id)}`, patch, "PATCH"),
    createCandidate: (id: string, mode: "defaults" | "customize", analysisModel?: ChatModelRef | null, analysisReasoningEffort?: CodexReasoningEffort | null) => mutate<TaskCreationSnapshot>("create-candidate", `/candidates/${encodeURIComponent(id)}/create`, { mode, analysisModel: analysisModel ?? null, analysisReasoningEffort: analysisReasoningEffort ?? null }),
    auditGraders: (tasksetId: string) => mutate<{ passed: boolean; results: Array<{ id: string; label: string; expectedPassed?: boolean; expectedRewardEligible?: boolean; result: { passed: boolean; score: number | null; rewardEligible: boolean } }>; failures: Array<{ label: string; gradeId: string }> }>("audit-graders", "/audit-graders", { tasksetId }),
    executeTasksetAttempt: (
      tasksetId: string,
      taskId: string,
      model: ChatModelRef,
    ) => mutate<{
      attempt: TaskAttemptResult;
      grade: GradeResult;
      artifacts: TaskAttemptArtifact[];
    }>(
      "execute-taskset-attempt",
      `/tasksets/${encodeURIComponent(tasksetId)}/attempts`,
      {
        taskId,
        model,
        seed: 17,
        attempt: 0,
        sampling: {
          maxOutputTokens: 4_096,
          temperature: 0,
          topP: 1,
        },
      },
    ),
    materializeSyntheticPreferenceCollection: (input: {
      tasksetId: string;
      actorKey: string;
      comparisonReleaseId?: string;
      preferenceDatasetId: string;
      preferenceDatasetRevision: number;
      collection: unknown;
    }) => mutate<{
      collection: { id: string; attempts: TaskAttemptResult[] };
      assignments: Array<{ assignment: { id: string }; partition: "reward_train" | "reward_validation" }>;
      dataset: PreferenceDatasetReleaseView;
    }>(
      "materialize-synthetic-preference-collection",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/synthetic-preference-collection`,
      input,
    ),
    tasksetOperationalState: (tasksetId: string) => {
      if (!connection) return Promise.resolve(null);
      return api.trainingRequest<TasksetOperationalState>(
        connection,
        `/tasksets/${encodeURIComponent(tasksetId)}/operations`,
        {},
        "GET",
      );
    },
    calibrateJudges: (tasksetId: string) => mutate<{ passed: boolean }>("calibrate-judges", "/calibrate-judges", { tasksetId }),
    nextPreferenceComparison: (tasksetId: string, reviewerKey: string) => mutate<PreferenceComparisonReview | null>(
      "next-preference-comparison",
      `/tasksets/${encodeURIComponent(tasksetId)}/preference-comparisons/next`,
      { reviewerKey },
    ),
    submitPreferenceComparison: (input: {
      tasksetId: string;
      assignmentId: string;
      reviewerKey: string;
      order: string[][];
      rejectAll: boolean;
      criterionScores?: Record<string, Record<string, number>>;
      startedAt: string;
    }) => mutate(
      "submit-preference-comparison",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/${encodeURIComponent(input.assignmentId)}/submit`,
      input,
    ),
    submitSyntheticFixturePreference: (input: {
      tasksetId: string;
      assignmentId: string;
      actorKey: string;
      labelerRelease: { id: string; contentHash: string };
      fixtureRelease: { id: string; contentHash: string };
      ratings: Record<string, "love" | "like" | "reject">;
      startedAt: string;
    }) => mutate(
      "submit-synthetic-fixture-preference",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/${encodeURIComponent(input.assignmentId)}/fixture-submit`,
      { ...input, id: crypto.randomUUID() },
    ),
    listPreferenceDatasets: (tasksetId: string) => {
      if (!connection) return Promise.resolve(null);
      return api.trainingRequest<PreferenceDatasetReleaseView[]>(
        connection,
        `/tasksets/${encodeURIComponent(tasksetId)}/preference-datasets`,
        {},
        "GET",
      );
    },
    materializePreferenceDataset: (input: {
      tasksetId: string;
      comparisonReleaseId: string;
      authority: "human" | "synthetic_fixture";
      groups: Array<{
        assignmentId: string;
        partition: "reward_train" | "reward_validation" | "reward_qualification";
      }>;
      actorKey: string;
    }) => mutate<PreferenceDatasetReleaseView>(
      "materialize-preference-dataset",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-datasets`,
      { ...input, id: `preference-dataset-${crypto.randomUUID()}`, revision: 1 },
    ),
    launchRewardModelRun: (input: {
      tasksetId: string;
      modelProjectId: string;
      rewardModelId: string;
      preferenceDatasetReleaseId: string;
    }) => mutate<TrainingStateResponse["rewardModelRuns"][number]>(
      "launch-reward-model-run",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/reward-model-runs`,
      { ...input, id: `reward-model-run-${crypto.randomUUID()}` },
    ),
    learnedPreferenceRewardBinding: (input: {
      tasksetId: string;
      rewardModelVersionId: string;
    }) => mutate<LearnedPreferenceRewardBinding>(
      "learned-preference-reward-binding",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/learned-preference-reward-binding`,
      input,
    ),
    retryRewardModelQualification: (input: {
      runId: string;
      id: string;
    }) => mutate(
      "retry-reward-model-qualification",
      `/reward-model-runs/${encodeURIComponent(input.runId)}/retry-qualification`,
      input,
    ),
    cancelRewardModelRun: (runId: string) => mutate(
      "cancel-reward-model-run",
      `/reward-model-runs/${encodeURIComponent(runId)}/cancel`,
      {},
    ),
    markPreferenceComparisonUnreviewable: (input: {
      tasksetId: string;
      assignmentId: string;
      reviewerKey: string;
      reason: string;
    }) => mutate(
      "mark-preference-comparison-unreviewable",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/${encodeURIComponent(input.assignmentId)}/unreviewable`,
      input,
    ),
    preferenceCalibrationStatus: (
      tasksetId: string,
      reviewerKey: string,
      comparisonReleaseId?: string | null,
    ) => {
      if (!connection) return Promise.resolve(null);
      const params = new URLSearchParams({ reviewerKey });
      if (comparisonReleaseId) params.set("comparisonReleaseId", comparisonReleaseId);
      return api.trainingRequest<PreferenceCalibrationStatus>(
        connection,
        `/tasksets/${encodeURIComponent(tasksetId)}/preference-comparisons/calibration/status?${params}`,
        {},
        "GET",
      );
    },
    startPreferenceCalibrationBatch: (input: {
      tasksetId: string;
      reviewerKey: string;
      rubric: string;
      minimumSamples: number;
      taskId?: string | null;
    }) => mutate<{
      release: { id: string; contentHash: string };
      job: { id: string; state: string };
      requestHash: string;
    }>(
      "start-preference-calibration-batch",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/calibration/batches`,
      { ...input, id: crypto.randomUUID() },
    ),
    syncPreferenceCalibrationBatch: (input: {
      tasksetId: string;
      reviewerKey: string;
      jobId: string;
    }) => mutate<{
      job: { id: string; state: string; terminalReason?: string | null };
      batch: unknown | null;
      assignment?: { id: string };
    }>(
      "sync-preference-calibration-batch",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/calibration/batches/${encodeURIComponent(input.jobId)}/sync`,
      input,
    ),
    reviewPreferenceComparisonWithModel: (input: {
      tasksetId: string;
      assignmentId: string;
      reviewerKey: string;
      model: ChatModelRef;
      rubric: string;
      reviewVariant?: "canonical" | "order_swap";
    }) => mutate(
      "review-preference-comparison-with-model",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/${encodeURIComponent(input.assignmentId)}/model-review`,
      { ...input, id: crypto.randomUUID() },
    ),
    runNextPreferenceCalibrationReview: (input: {
      tasksetId: string;
      reviewerKey: string;
      comparisonReleaseId?: string | null;
      model: ChatModelRef;
      rubric: string;
    }) => mutate(
      "run-next-preference-calibration-review",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/calibration/model-reviews/next`,
      { ...input, id: crypto.randomUUID() },
    ),
    savePreferenceCalibration: (input: {
      tasksetId: string;
      reviewerKey: string;
      comparisonReleaseId: string;
      model: ChatModelRef;
    }) => mutate(
      "save-preference-calibration",
      `/tasksets/${encodeURIComponent(input.tasksetId)}/preference-comparisons/calibration/report`,
      { ...input, id: crypto.randomUUID() },
    ),
    preferenceArtifactUrl: async (artifactId: string) => {
      if (!connection) return null;
      const response = await fetchApiResponse(connection, `/v1/training/artifacts/${encodeURIComponent(artifactId)}/download`);
      if (!response.ok) throw new Error(await response.text());
      return URL.createObjectURL(await response.blob());
    },
    readiness: (tasksetId: string) => mutate("readiness", "/readiness", { tasksetId }),
    previewExpertBootstrap: (tasksetId: string) => mutate<CrossSystemExpertBootstrapPreview>(
      "preview-expert-bootstrap",
      `/tasksets/${encodeURIComponent(tasksetId)}/expert-bootstrap/preview`,
      {},
    ),
    approveExpertBootstrap: (tasksetId: string, previewHash: string) => mutate<{
      approval: CrossSystemExpertBootstrapApproval;
      taskset: Taskset;
    }>(
      "approve-expert-bootstrap",
      `/tasksets/${encodeURIComponent(tasksetId)}/expert-bootstrap/approve`,
      { previewHash },
    ),
    createPlan: (body: Record<string, unknown>) => mutate<TrainingPlan>("create-plan", "/plans", { ...body, tasksetId: body.tasksetId }),
    buildBundle: (planId: string) => mutate<{ manifest: TrainingBundleManifest; directory: string; validation: { valid: boolean; issues: string[] } }>("build-bundle", "/bundles", { planId }),
    approveTraining: (planId: string, bundleId: string) => mutate<{ id: string }>("approve-training", "/approvals", { planId, bundleId }),
    launch: (planId: string, approvalId: string) => mutate("launch", "/launch", { planId, approvalId }),
    prepareTraining: (body: {
      modelId: string;
      tasksetId: string;
      destinationId: string;
      environmentPlacement?: "local" | "remote";
      recipe: unknown;
      exportApproved: boolean;
      retentionDays: number | null;
      region: string | null;
    }) => mutate<TrainingPreparedStart>("prepare-training", "/prepare", body),
    prepareModelRun: (
      modelProjectId: string,
      input: {
        maximumSpendUsd: number | null;
        retentionDays: number | null;
      },
    ) => mutate<TrainingPreparationPlan>(
      "prepare-model-run",
      `/model-projects/${encodeURIComponent(modelProjectId)}/training/prepare`,
      input,
    ),
    startModelRun: (
      modelProjectId: string,
      input: {
        maximumSpendUsd: number | null;
        retentionDays: number | null;
        exportApproved: boolean;
        manifest?: unknown;
        comparisonSeriesEntryId?: string | null;
      },
    ) => mutate<{
      manifest: { id: string; contentHash: string };
      job: { id: string };
    }>(
      "start-model-run",
      `/model-projects/${encodeURIComponent(modelProjectId)}/training/start`,
      input,
    ),
    startPreparedTraining: (body: {
      planId: string;
      bundleId: string;
      maximumCostUsd: number | null;
    }) => mutate<{
      plan: TrainingPlan;
      bundle: TrainingBundleManifest;
      approval: { id: string };
      job: { id: string };
      createImproveRunId: string;
    }>("start-prepared-training", "/start/prepared", body),
    startTraining: (body: { modelId: string; tasksetId: string; destinationId: string; environmentPlacement?: "local" | "remote"; recipe: unknown; exportApproved: boolean; maximumCostUsd: number | null; retentionDays: number | null; region: string | null }) => mutate<{ plan: TrainingPlan; bundle: TrainingBundleManifest; approval: { id: string }; job: { id: string } }>("start-training", "/start", body),
    cancelJob: (jobId: string) => mutate("cancel-job", `/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
    retryModelRunCollection: (modelRunId: string) => mutate<TrainingExecutionStatus>(
      "retry-model-run-collection",
      `/model-runs/${encodeURIComponent(modelRunId)}/retry-collection`,
      {},
    ),
    cancelModelRun: (modelRunId: string) => mutate(
      "cancel-model-run",
      `/model-runs/${encodeURIComponent(modelRunId)}/cancel`,
      {},
    ),
    rejectModel: (modelId: string, reason: string) => mutate("reject-model", `/models/${encodeURIComponent(modelId)}/reject`, { reason }),
    bindModel: (
      modelId: string,
      role: "chat_manual" | "agent" | "extension" | "authoring_optimizer",
      roleTargetId: string,
    ) => mutate<ModelBinding>("bind-model", `/models/${encodeURIComponent(modelId)}/bind`, {
      profileId,
      role,
      roleTargetId,
      promotedBy: profileId,
    }),
    rollbackModelBinding: (bindingId: string) => mutate(
      "rollback-model-binding",
      `/bindings/${encodeURIComponent(bindingId)}/rollback`,
      { rolledBackBy: profileId },
    ),
    updateModelConfiguration: (modelId: string, configuration: LocalModelChatConfiguration) => mutate("update-model-configuration", `/models/${encodeURIComponent(modelId)}/configuration`, configuration, "PATCH", { silent: true }),
    setModelPinned: (modelId: string, pinned: boolean) => mutate(
      "pin-model-version",
      `/models/${encodeURIComponent(modelId)}/pin`,
      { pinned },
      "PATCH",
    ),
    downloadArtifact: async (artifactId: string) => {
      if (!connection) return false;
      setBusyAction("download-artifact");
      try {
        const response = await fetchApiResponse(connection, `/v1/training/artifacts/${encodeURIComponent(artifactId)}/download`);
        if (!response.ok) throw new Error(await response.text());
        const disposition = response.headers.get("content-disposition") ?? "";
        const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "openpond-model-artifact";
        const url = URL.createObjectURL(await response.blob());
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
        return true;
      } catch (caught) {
        setError(message(caught));
        return false;
      } finally { setBusyAction(null); }
    },
    downloadModelPackage: async (modelId: string) =>
      downloadAuthenticated(
        `/models/${encodeURIComponent(modelId)}/download`,
        `${modelId}.openpond-lora.tar`,
      ),
    downloadBundle: async (bundleId: string) => downloadAuthenticated(`/bundles/${encodeURIComponent(bundleId)}/download`, "openpond-model-improvement-bundle.json"),
  }), [connection, connectionScope, mutate, profileId, refresh, queries, queryKey, refreshAfterMutation]);

  async function downloadAuthenticated(path: string, fallbackName: string) {
    if (!connection) return false;
    setBusyAction("download-bundle");
    try {
      const response = await fetchApiResponse(connection, `/v1/training${path}`);
      if (!response.ok) throw new Error(await response.text());
      const disposition = response.headers.get("content-disposition") ?? "";
      const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
      return true;
    } catch (caught) { setError(message(caught)); return false; }
    finally { setBusyAction(null); }
  }

  return { connection, payload, chatCreation: creationQuery.data, loading, busyAction,
    error: error ?? stateQuery.error?.message ?? creationQuery.error?.message ?? null, refresh, actions, setFullStateRequired };
}

function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }
