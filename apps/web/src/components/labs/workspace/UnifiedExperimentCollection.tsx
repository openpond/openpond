import { readOptionalHistory } from "./result-reads";
import { useManagedWeightSpaceClient } from "./managed-weight-space-api";
import { useManagedAlphaEditClient } from "./managed-alphaedit-api";
import { useManagedNeuronTrainingClient } from "./managed-neuron-training-api";
import { useManagedDecisionClient } from "./managed-decision-api";
import { useManagedEngramClient } from "./managed-engram-api";
import type { ExperimentDraftPage } from "openpond-sdk/training";
import { ErrorToast } from "../../common/ErrorToast";
import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEvaluationCatalogs } from "./experiment-catalog-queries";
import { hostedTrainingFirstPageSize, useTrainingHistory } from "./training-history-catalog";
import { resultsHistoryKeyPart, useResultsHistoryQuery } from "./results-history-refresh";
import { createWorkspaceApi, workspaceApiForLocation, type WorkspaceApi } from "./workspace-api";
import { experimentDraftApi } from "./experiment-draft-api";
import { modificationRecordingApi } from "./modification-recording-api";
import { useManagedModificationClient } from "./managed-modification-api";
import { ExperimentCollectionTable } from "./ExperimentCollectionTable";
import { ResultsHistory } from "./ResultsHistory";
import type { ResultsRunSnapshot } from "./results-history-memory";
import { CollectionNextPage } from "../../workspace/ui/CollectionNextPage";
import { CatalogRefreshButton } from "./CatalogRefreshButton";
import { catalogAccessDenied, catalogStatus } from "./workspace-transport";
import { useCatalogVisible } from "./catalog-visibility";
import { ExperimentOverviewTable } from "./ExperimentOverviewTable";
import {
  managedModificationExperimentRecord,
  draftExperimentRecord,
  experimentActivityAt,
  hostedExperimentCatalogRecord,
  localExperimentRecord,
  modificationExperimentRecord,
  trainingExperimentRecord,
} from "./experiment-collection-record";
import type { ModelsRoute } from "../models-route";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { isProjectExecution, isProjectExperiment } from "./project-experiment-scope";

export function UnifiedExperimentCollection({
  api,
  route,
  navigate,
  datasetHash,
  datasetId,
  previewLimit,
  showRunEvidence,
  refreshTarget,
}: {
  api: WorkspaceApi;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  datasetHash?: string;
  datasetId?: string;
  previewLimit?: number;
  showRunEvidence?: boolean;
  refreshTarget?: HTMLElement | null;
}) {
  const results = route.page === "experiments" && route.collection === "results";
  const queries = useQueryClient();
  const scope = useProjectLearningScope();
  const { refresh: refreshProject, available: projectMembershipAvailable } = useProjectMemberships();
  const active = useCatalogVisible();
  const benchmarksOnly = route.page === "experiments" && !results;
  const showManagedTraining = isProjectExecution(scope, api.projectId) && !benchmarksOnly && !datasetHash && !datasetId;
  const readManagedIdentity = active && showManagedTraining;
  const readManagedTraining = readManagedIdentity && (!results || !scope.loading);
  const localApi = useMemo(() => workspaceApiForLocation(api, "local"), [api]);
  const hostedApi = useMemo(() => workspaceApiForLocation(api, "hosted"), [api]);
  const showObservations = !scope.projectKey && showManagedTraining && Boolean(localApi.actorId);
  const { local, hosted } = useEvaluationCatalogs(localApi, hostedApi, {
    search: route.query, datasetHash, enabled: active, results,
  });
  const showTraining = !benchmarksOnly && isProjectExecution(scope, hostedApi.projectId);
  const training = useTrainingHistory(hostedApi, { active: active && showTraining, datasetHash, search: route.query,
    limit: results ? hostedTrainingFirstPageSize : 30, results });
  const deviceProjectId = scope.deviceTraining?.projectId;
  const deviceApi = useMemo(() => deviceProjectId ? createWorkspaceApi(hostedApi.connection, {
    teamId: hostedApi.teamId, actorId: hostedApi.actorId, accountKey: hostedApi.accountKey, projectId: deviceProjectId,
  }) : hostedApi, [deviceProjectId, hostedApi]);
  const showDeviceTraining = results && Boolean(deviceProjectId && deviceProjectId !== hostedApi.projectId && scope.deviceTraining?.jobs.length);
  const deviceTraining = useTrainingHistory(deviceApi, {
    active: active && showDeviceTraining, datasetHash, search: route.query, limit: hostedTrainingFirstPageSize, results,
  });
  const drafts = useInfiniteQuery({
    queryKey: ["unified-experiments", hostedApi.key, "drafts", route.query],
    enabled: active && !results,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: ExperimentDraftPage) => page.nextCursor ?? undefined,
    queryFn: ({ signal, pageParam }) =>
      experimentDraftApi(hostedApi, signal).list({
        ...(route.query ? { search: route.query } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
  });
  const observations = useInfiniteQuery({
    queryKey: [
      "unified-experiments",
      localApi.key,
      localApi.actorId,
      "modification-recordings",
      route.query,
    ],
    enabled: active && showObservations,
    retry: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (
      page: Awaited<ReturnType<ReturnType<typeof modificationRecordingApi>["list"]>>,
    ) => page.nextCursor ?? undefined,
    queryFn: ({ signal, pageParam }) =>
      modificationRecordingApi(localApi, signal).list({
        ...(route.query ? { search: route.query } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
  });
  const modificationClient = useManagedModificationClient(hostedApi, readManagedIdentity);
  const decisionClient = useManagedDecisionClient(hostedApi, readManagedIdentity);
  const engramClient = useManagedEngramClient(hostedApi, readManagedIdentity);
  const alphaEditClient = useManagedAlphaEditClient(hostedApi, readManagedIdentity);
  const neuronTrainingClient = useManagedNeuronTrainingClient(hostedApi, readManagedIdentity);
  const weightSpaceClient = useManagedWeightSpaceClient(hostedApi, readManagedIdentity);
  const useSpareSlot = results && readManagedTraining && projectMembershipAvailable && hostedApi.projectId !== null &&
    scope.projectKey === `training:${hostedApi.projectId}` &&
    [local, hosted, training, ...(showDeviceTraining ? [deviceTraining] : [])].every(source =>
      source.data?.pages[0] && !source.error && !source.failureReason && !source.isFetching);
  const managedHistory = { api: hostedApi, active: readManagedTraining, results, useSpareSlot };
  const modifications = useManagedHistory(managedHistory, "managed-modifications", modificationClient.data);
  const decisions = useManagedHistory(managedHistory, "managed-decisions", decisionClient.data);
  const engrams = useManagedHistory(managedHistory, "managed-engrams", engramClient.data);
  const alphaEdits = useManagedHistory(managedHistory, "managed-alphaedit", alphaEditClient.data);
  const neuronTrainings = useManagedHistory(managedHistory, "managed-neuron-training", neuronTrainingClient.data);
  const weightSpaces = useManagedHistory(managedHistory, "managed-weight-space", weightSpaceClient.data);
  const localEvaluationDenied = catalogAccessDenied(local.error ?? local.failureReason);
  const hostedEvaluationDenied = catalogAccessDenied(hosted.error ?? hosted.failureReason);
  const trainingDenied = showTraining && catalogAccessDenied(training.error ?? training.failureReason);
  const deviceTrainingDenied = showDeviceTraining && catalogAccessDenied(deviceTraining.error ?? deviceTraining.failureReason);
  const observationsDenied = showObservations && catalogAccessDenied(observations.error ?? observations.failureReason);
  const isDenied = useMemo(() => {
    const managedErrors = {
      alphaedit: alphaEdits.error, selective_neuron_training: neuronTrainings.error,
      weight_space_programming: weightSpaces.error, decision_model: decisions.error,
      engram_adapter: engrams.error,
    };
    return (row: ResultsRunSnapshot) => {
      switch (row.kind) {
        case "evaluation": return row.location === "local" ? localEvaluationDenied : hostedEvaluationDenied;
        case "training": return showDeviceTraining && row.executionProjectId === deviceProjectId
          ? deviceTrainingDenied : trainingDenied;
        case "modification": return observationsDenied;
        case "managed-modification": {
          const method = row.execution.method;
          const error = method in managedErrors ? managedErrors[method as keyof typeof managedErrors] : modifications.error;
          return showManagedTraining && catalogAccessDenied(modificationClient.error ?? error);
        }
        default: return false;
      }
    };
  }, [localEvaluationDenied, hostedEvaluationDenied, showDeviceTraining, deviceProjectId, deviceTrainingDenied, trainingDenied,
    observationsDenied, showManagedTraining, modificationClient.error, modifications.error, alphaEdits.error, neuronTrainings.error,
    weightSpaces.error, decisions.error, engrams.error]);
  const rows = [
    ...new Map(
      [
        ...(
          alphaEdits.data?.pages
            .flatMap((page) => page.items)
            .filter(
              (item) =>
                !route.query ||
                `${item.name} ${item.model.modelId} ${item.id}`
                  .toLowerCase()
                  .includes(route.query.toLowerCase()),
            ) ?? []
        ).map((item) => managedModificationExperimentRecord(hostedApi, item)),
        ...(
          neuronTrainings.data?.pages
            .flatMap((page) => page.items)
            .filter(
              (item) =>
                !route.query ||
                `${item.name} ${item.model.modelId} ${item.id}`
                  .toLowerCase()
                  .includes(route.query.toLowerCase()),
            ) ?? []
        ).map((item) => managedModificationExperimentRecord(hostedApi, item)),
        ...(
          weightSpaces.data?.pages
            .flatMap((page) => page.items)
            .filter(
              (item) =>
                !route.query ||
                `${item.name} ${item.model.modelId} ${item.id}`
                  .toLowerCase()
                  .includes(route.query.toLowerCase()),
            ) ?? []
        ).map((item) => managedModificationExperimentRecord(hostedApi, item)),
        ...(
          decisions.data?.pages
            .flatMap((page) => page.items)
            .filter(
              (item) =>
                !route.query ||
                `${item.name} ${item.model.source.modelId} ${item.id}`
                  .toLowerCase()
                  .includes(route.query.toLowerCase()),
            ) ?? []
        ).map((item) => managedModificationExperimentRecord(hostedApi, item)),
        ...(
          engrams.data?.pages
            .flatMap((page) => page.items)
            .filter(
              (item) =>
                !route.query ||
                `${item.name} ${item.model.modelId} ${item.id}`
                  .toLowerCase()
                  .includes(route.query.toLowerCase()),
            ) ?? []
        ).map((item) => managedModificationExperimentRecord(hostedApi, item)),
        ...(
          modifications.data?.pages
            .flatMap((page) => page.items)
            .filter(
              (item) =>
                !route.query ||
                `${item.name} ${item.model.modelId} ${item.id}`
                  .toLowerCase()
                  .includes(route.query.toLowerCase()),
            ) ?? []
        ).map((item) => managedModificationExperimentRecord(hostedApi, item)),
        ...(drafts.data?.pages.flatMap((page) => page.items) ?? []).map((item) =>
          draftExperimentRecord(hostedApi, item),
        ),
        ...(showObservations
          ? (observations.data?.pages.flatMap((page) => page.items) ?? [])
          : []
        ).map((item) => modificationExperimentRecord(localApi, item)),
        ...(local.data?.pages.flatMap((page) => page.items) ?? []).map((item) =>
          localExperimentRecord(localApi, item),
        ),
        ...(!hostedEvaluationDenied ? hosted.data?.pages.flatMap((page) => page.items) ?? [] : []).map((item) =>
          hostedExperimentCatalogRecord(hostedApi, item),
        ),
        ...(showTraining && !trainingDenied ? training.data?.pages.flatMap(page =>
          page.items.map(item => trainingExperimentRecord(hostedApi, item, page.projectId))) ?? [] : []),
        ...(showDeviceTraining && !deviceTrainingDenied ? deviceTraining.data?.pages.flatMap(page =>
          page.items.filter(item => scope.deviceTrainingRunProject(item.job.id, item.job.modelProjectId) === deviceProjectId)
            .map(item => trainingExperimentRecord(deviceApi, item, page.projectId))) ?? [] : []),
      ].map((row) => [row.key, row]),
    ).values(),
  ].sort((a, b) => experimentActivityAt(b).localeCompare(experimentActivityAt(a)) || a.key.localeCompare(b.key));
  const scopedRows = rows.filter(row => !isDenied(row) && isProjectExperiment(scope, row));
  const collection = benchmarksOnly
    ? scopedRows.filter(row => row.kind === "evaluation" ||
        (row.kind === "draft" && row.record.draft.operationType === "evaluate"))
    : results ? scopedRows.filter(row => row.kind !== "draft") : scopedRows;
  const matching = datasetHash
    ? collection.filter((row) => row.dataset?.contentHash === datasetHash)
    : collection;
  const visible = datasetId
    ? matching.filter(
        (row) =>
          row.dataset &&
          (row.dataset.id === datasetId ||
            row.dataset.id.startsWith(`taskset-release-${datasetId}-r`)),
      )
    : matching;
  useEffect(() => {
    if (!active || !datasetId && !datasetHash) return;
    if (drafts.hasNextPage && !drafts.isFetchingNextPage && !drafts.isFetchNextPageError)
      void drafts.fetchNextPage();
    if (local.hasNextPage && !local.isFetchingNextPage && !local.isFetchNextPageError)
      void local.fetchNextPage();
    if (hosted.hasNextPage && !hosted.isFetchingNextPage && !hosted.isFetchNextPageError)
      void hosted.fetchNextPage();
    if (training.hasNextPage && !training.isFetchingNextPage && !training.isFetchNextPageError)
      void training.fetchNextPage();
  }, [
    active,
    datasetId,
    datasetHash,
    drafts.hasNextPage,
    drafts.isFetchingNextPage,
    drafts.isFetchNextPageError,
    drafts.fetchNextPage,
    local.hasNextPage,
    local.isFetchingNextPage,
    local.fetchNextPage,
    local.isFetchNextPageError,
    hosted.hasNextPage,
    hosted.isFetchingNextPage,
    hosted.fetchNextPage,
    hosted.isFetchNextPageError,
    training.hasNextPage,
    training.isFetchingNextPage,
    training.fetchNextPage,
    training.isFetchNextPageError,
  ]);
  if (previewLimit) {
    const sources = showObservations ? [local, hosted, drafts, observations] : [local, hosted, drafts];
    const error = sources.find(source => source.error)?.error;
    return <>
      <ErrorToast error={error} />
      {error ? <button className="training-text-button" type="button" onClick={() => { for (const source of sources) if (source.error) void source.refetch(); }}>Retry benchmarks</button> : null}
      <ExperimentOverviewTable rows={visible.slice(0, previewLimit)} loading={!visible.length && (scope.loading || sources.some(source => source.isLoading))} route={route} navigate={navigate} />
    </>;
  }
  const sources = [
    local, hosted,
    ...(showTraining ? [training] : []),
    ...(showDeviceTraining ? [deviceTraining] : []),
    ...(!results ? [drafts] : []),
    ...(showObservations ? [observations] : []),
    ...(showManagedTraining ? [modifications, alphaEdits, neuronTrainings, weightSpaces, engrams, decisions] : []),
  ].filter(source => source.hasNextPage);
  const available = sources.filter(source => !source.isFetchNextPageError);
  const nextPage = {
    hasNextPage: sources.length > 0,
    isFetching: sources.some(source => source.isFetchingNextPage) || sources.every(source => source.isFetching),
    isFetchNextPageError: !available.length && sources.length > 0,
    fetchNextPage: () => Promise.all((available.length ? available : sources)
      .filter(source => !source.isFetching)
      .map(source => source.fetchNextPage({ cancelRefetch: false }))),
  };
  // These clients share one workspace identity query. Retry that once before
  // attempting any dependent lists, and keep partial history usable.
  const optionalHistory = showManagedTraining ? [
    alphaEdits, neuronTrainings, weightSpaces, decisions, engrams, modifications,
    ...(showObservations ? [observations] : []),
  ] : [];
  const failedHistory = optionalHistory.filter(query => query.error && !query.isFetchNextPageError);
  const identityError = showManagedTraining ? modificationClient.error : null;
  const loading = scope.loading || local.isLoading || hosted.isLoading || (showTraining && training.isLoading) ||
    (showDeviceTraining && deviceTraining.isLoading) || (!results && drafts.isLoading) ||
    (showManagedTraining && (modificationClient.isLoading || optionalHistory.some(query => query.isLoading))) ||
    Boolean((datasetId || datasetHash) && [drafts, local, hosted, ...(showTraining ? [training] : [])]
      .some(source => source.hasNextPage && !source.isFetchNextPageError));
  const pagination = nextPage.hasNextPage ? <CollectionNextPage query={nextPage} manual={results}
    label={results ? "runs" : benchmarksOnly ? "benchmarks" : "experiments"} /> : undefined;
  async function retryHistory() {
    if (identityError && (await modificationClient.refetch()).error) return;
    await Promise.all(failedHistory.map(query => query.refetch()));
  }
  return (
    <>
      {refreshTarget ? createPortal(<CatalogRefreshButton label={benchmarksOnly ? "benchmarks" : "results"}
        snapshots={[catalogStatus(hosted.data?.pages[0]),
          ...(showTraining ? [catalogStatus(training.data?.pages[0])] : []),
          ...(showDeviceTraining ? [catalogStatus(deviceTraining.data?.pages[0])] : [])]}
        fetching={local.isFetching || hosted.isFetching || (showTraining && training.isFetching) || (showDeviceTraining && deviceTraining.isFetching)}
        error={Boolean(local.error || hosted.error || (showTraining && training.error) || (showDeviceTraining && deviceTraining.error))}
        onRefresh={() => {
          if (results && scope.projectKey) refreshProject();
          hostedApi.refreshCatalog("experiments");
          if (showTraining) hostedApi.refreshCatalog("trainingExecutions");
          if (showDeviceTraining) deviceApi.refreshCatalog("trainingExecutions");
          void queries.invalidateQueries({ queryKey: ["unified-experiments"],
            predicate: ({ queryKey }) => queryKey[1] === localApi.key || queryKey[1] === hostedApi.key || queryKey[1] === deviceApi.key });
          if (identityError) void retryHistory();
        }} />, refreshTarget) : null}
      {local.error ? (
        <ErrorToast error={local.error} prefix={benchmarksOnly ? "Desktop benchmarks" : "Desktop experiments"}>
          <button className="training-text-button" onClick={() => void local.refetch()}>
            Retry
          </button>
        </ErrorToast>
      ) : null}
      {hosted.error ? (
        <ErrorToast error={hosted.error} prefix={benchmarksOnly ? "Hosted benchmarks" : "Hosted experiments"}>
          <button className="training-text-button" onClick={() => void hosted.refetch()}>
            Retry
          </button>
        </ErrorToast>
      ) : null}
      {showTraining && training.error ? (
        <ErrorToast error={training.error} prefix="Training experiments">
          <button className="training-text-button" onClick={() => void training.refetch()}>
            Retry training history
          </button>
        </ErrorToast>
      ) : null}
      {showDeviceTraining && deviceTraining.error ? (
        <ErrorToast error={deviceTraining.error} prefix="Linked training history">
          <button type="button" className="training-text-button" onClick={() => void deviceTraining.refetch()}>Retry linked training history</button>
        </ErrorToast>
      ) : null}
      {drafts.error ? (
        <ErrorToast error={drafts.error} prefix={benchmarksOnly ? "Benchmark drafts" : "Experiment drafts"}>
          <button className="training-text-button" onClick={() => void drafts.refetch()}>
            Retry drafts
          </button>
        </ErrorToast>
      ) : null}
      <ErrorToast error={identityError ?? failedHistory[0]?.error} prefix="Some run history is unavailable">
        <button type="button" className="training-text-button" onClick={() => void retryHistory()}>
          Retry missing history
        </button>
      </ErrorToast>
      {results ? <ResultsHistory rows={visible} route={route} navigate={navigate} loading={loading} pagination={pagination}
        sources={{
          local: localApi,
          hosted: hostedApi,
          isDenied,
        }} />
        : <ExperimentCollectionTable rows={visible} showRunEvidence={showRunEvidence} pagination={pagination}
          loading={!visible.length && loading} route={route} navigate={navigate} />}
    </>
  );
}

type ManagedHistoryPage = { items: readonly { id: string; phase: string }[]; nextCursor: string | null };
const managedHistoryRowIsActive = ({ phase }: ManagedHistoryPage["items"][number]) =>
  !["prepared", "completed", "cancelled", "failed"].includes(phase);

function useManagedHistory<Page extends ManagedHistoryPage>(
  { api, active, results, useSpareSlot }: { api: WorkspaceApi; active: boolean; results: boolean; useSpareSlot: boolean },
  kind: string,
  client?: { list(query: { limit: number; cursor?: string }, signal: AbortSignal): Promise<Page> },
) {
  const enabled = active && Boolean(client);
  const readPage = (cursor: string | undefined, signal: AbortSignal, spareSlot = false) => {
    if (!client) throw new Error("Load the execution account first.");
    return readOptionalHistory(() => client.list({ limit: 25, ...(cursor ? { cursor } : {}) }, signal), signal, spareSlot);
  };
  return useResultsHistoryQuery({
    queryKey: ["unified-experiments", api.key, api.actorId, kind, ...(results ? [resultsHistoryKeyPart] : [])],
    enabled,
    retry: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    refetchInterval: results ? false : query =>
      !query.state.error && query.state.data?.pages.some(page => page.items.some(managedHistoryRowIsActive))
        ? 3_000
        : false,
    queryFn: ({ signal, pageParam, client: queries, queryKey }) => {
      const spareSlot = useSpareSlot && pageParam === undefined && document.visibilityState === "visible" &&
        queries.getQueryData(queryKey) === undefined;
      return readPage(pageParam, signal, spareSlot);
    },
  }, {
    readPage,
    rowId: row => row.id,
    rowIsActive: managedHistoryRowIsActive,
  }, { bounded: results, active: enabled, interval: 3_000 });
}
