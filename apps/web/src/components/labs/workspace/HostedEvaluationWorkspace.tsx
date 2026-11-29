import { ErrorToast } from "../../common/ErrorToast";
import { UnifiedExperimentsPage } from "./UnifiedExperimentsPage";
import {
  WorkspaceResourceName,
  WorkspacePanelControls,
  InlineWorkspaceAction,
  useWorkspaceActions,
  type EvaluationSidebarControl,
} from "./WorkspacePanel";
import { lazy, Suspense, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch, type ClientConnection } from "../../../api/api-client";
import { connectionQueryScope } from "../../../lib/query-scope";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { createWorkspaceApi, workspaceApiForLocation, type Inventory } from "./workspace-api";
import { ExperimentWorkspaceFrame } from "./ExperimentWorkspaceFrame";
import { EvaluationSetupProvider, useEvaluationSetup } from "./EvaluationSetupState";
import "../../../styles/labs/evaluation-workspace.css";

// Load detail views only when a collection route selects their record.
const WeightSpaceDetail = lazy(() =>
  import("./WeightSpaceDetail").then((module) => ({ default: module.WeightSpaceDetail }))
);
const ManagedAlphaEditDetail = lazy(() =>
  import("./ManagedAlphaEditDetail").then((module) => ({ default: module.ManagedAlphaEditDetail }))
);
const ManagedNeuronTrainingDetail = lazy(() =>
  import("./ManagedNeuronTrainingDetail").then((module) => ({ default: module.ManagedNeuronTrainingDetail }))
);
const ManagedDecisionDetail = lazy(() =>
  import("./ManagedDecisionDetail").then((module) => ({ default: module.ManagedDecisionDetail }))
);
const ManagedEngramDetail = lazy(() =>
  import("./ManagedEngramDetail").then((module) => ({ default: module.ManagedEngramDetail }))
);
const LocalGraderPage = lazy(() =>
  import("./LocalGraderPage").then((module) => ({ default: module.LocalGraderPage }))
);
const LocalSavedDatasetPage = lazy(() =>
  import("./LocalSavedDatasetPage").then((module) => ({ default: module.LocalSavedDatasetPage }))
);
const ManagedModificationDetail = lazy(() =>
  import("./ManagedModificationDetail").then((module) => ({ default: module.ManagedModificationDetail }))
);
const ModificationRecordingDetail = lazy(() =>
  import("./ModificationRecordingDetail").then((module) => ({ default: module.ModificationRecordingDetail }))
);
const LocalProfileDatasetPage = lazy(() =>
  import("./LocalProfileDatasetPage").then((module) => ({ default: module.LocalProfileDatasetPage }))
);

const HostedDatasetsPage = lazy(() =>
  import("./HostedDatasetsPage").then((module) => ({ default: module.HostedDatasetsPage }))
);
const HostedGradersPage = lazy(() =>
  import("./HostedGradersPage").then((module) => ({ default: module.HostedGradersPage }))
);
const HostedExperimentsPage = lazy(() =>
  import("./HostedExperimentsPage").then((module) => ({ default: module.HostedExperimentsPage }))
);
const LocalExperimentsPage = lazy(() =>
  import("./LocalExperimentsPage").then((module) => ({ default: module.LocalExperimentsPage }))
);
const ExperimentSetupPanel = lazy(() =>
  import("./ExperimentSetupPanel").then((module) => ({ default: module.ExperimentSetupPanel }))
);
const StoredExperimentDraftEntry = lazy(() =>
  import("./StoredExperimentDraftEntry").then((module) => ({ default: module.StoredExperimentDraftEntry }))
);

const deviceOwnerSchema = z.object({ teamId: z.string().nullable() });

function HostedEvaluationWorkspaceContent({
  connection,
  teamId,
  accountKey,
  apiBaseUrl,
  webBaseUrl,
  actorId,
  route,
  onNavigate,
  onLocalDatasets,
  onResourceName,
  onOpenWork,
  modelProjectId = null,
}: {
  connection: ClientConnection | null;
  teamId: string | null;
  accountKey: string;
  apiBaseUrl?: string | null;
  webBaseUrl?: string | null;
  actorId?: string | null;
  route: ModelsRoute;
  onNavigate: (route: ModelsRoute) => void;
  onLocalDatasets: () => void;
  onResourceName: (name: string | null) => void;
  onOpenWork?: (id: string) => void;
  modelProjectId?: string | null;
  onSidebarControl?: (control: EvaluationSidebarControl | null) => void;
}) {
  const setup = useEvaluationSetup();
  const storedDraft = route.collection === "drafts" && Boolean(route.resourceId);
  useWorkspaceActions(
    !storedDraft && (setup.draft || setup.advancedTarget)
      ? [{ id: "experiment", label: setup.operationType === "evaluate" ? "Benchmark" : "Experiment", onSelect: () => {} }]
      : [],
  );
  const localResultId = route.page === "experiments" && route.collection === "default" &&
    !route.projectId && route.resourceId &&
    (route.executionLocation ?? (route.resourceId.startsWith("local-") ? "local" : "hosted")) === "local"
    ? route.resourceId : null;
  const deviceOwner = useQuery({
    queryKey: ["device-benchmark-owner", connectionQueryScope(connection), localResultId],
    enabled: Boolean(connection && localResultId),
    queryFn: async ({ signal }) => deviceOwnerSchema.parse(await apiFetch(connection!, "/v1/local-experiments", {
      method: "POST",
      body: JSON.stringify({ action: "deviceOwner", payload: { id: localResultId } }),
      signal,
    })),
  });
  const deviceTeamId = deviceOwner.data?.teamId;
  const deviceApi = useMemo(() => connection && deviceTeamId
    ? createWorkspaceApi(connection, { teamId: deviceTeamId, accountKey: connectionQueryScope(connection),
        projectId: null, executionLocation: "local" })
    : null, [connection, deviceTeamId]);
  const resolvingDevice = Boolean(connection && localResultId && !deviceOwner.isSuccess);
  const api = useMemo(
    () =>
      connection && teamId
        ? createWorkspaceApi(connection, {
            teamId,
            accountKey,
            actorId,
            projectId: route.projectId ?? null,
            modelProjectId,
            executionLocation: route.resourceId
              ? (route.executionLocation ??
                (route.resourceId.startsWith("local-") ? "local" : "hosted"))
              : "local",
          })
        : null,
    [
      connection,
      teamId,
      accountKey,
      actorId,
      route.projectId,
      route.executionLocation,
      route.resourceId,
      modelProjectId,
    ],
  );
  const hostedApi = useMemo(() => (api ? workspaceApiForLocation(api, "hosted") : null), [api]);
  const setupApi = useMemo(
    () =>
      api
        ? createWorkspaceApi(api.connection, {
            teamId: api.teamId,
            accountKey: api.accountKey,
            actorId: api.actorId,
            modelProjectId: api.modelProjectId,
            projectId:
              setup.reviewRoute?.projectId === undefined
                ? api.projectId
                : setup.reviewRoute.projectId,
            executionLocation: setup.reviewRoute?.executionLocation ?? api.location,
          })
        : null,
    [api, setup.reviewRoute?.executionLocation, setup.reviewRoute?.projectId],
  );
  const loadingSetup = Boolean(setup.draft || setup.advancedTarget);
  const projects = useQuery({
    queryKey: ["evaluation-workspace", hostedApi?.key, "projects"],
    enabled: Boolean(hostedApi && !deviceApi && !resolvingDevice && (route.projectId || loadingSetup)),
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => hostedApi!.request<Inventory["projects"]>("projects", {}, signal),
  });
  const datasetCollection = route.page === "datasets" && !route.resourceId;
  const catalogCursor = datasetCollection && route.after?.startsWith("catalog:") ? route.after.slice(8) : undefined;
  const authoredCursor = datasetCollection && !catalogCursor ? route.after?.replace(/^workspace:/, "") : undefined;
  const datasetSort = datasetCollection ? route.sort ?? "name" : "name";
  const datasetSearch = datasetCollection ? route.query : "";
  const datasets = useQuery({
    queryKey: ["evaluation-workspace", hostedApi?.key, "datasets", authoredCursor, datasetSearch, datasetSort],
    enabled: Boolean(hostedApi && datasetCollection),
    retry: false,
    queryFn: ({ signal }) => hostedApi!.request<Inventory["datasets"]>("datasets", {
      cursor: authoredCursor, search: datasetSearch || undefined, sort: datasetSort,
    }, signal),
  });
  const catalogApi = datasetCollection ? hostedApi : setupApi;
  const releasedDatasets = useQuery({
    queryKey: ["evaluation-workspace", catalogApi?.key, "catalogDatasets", catalogCursor, datasetSearch, datasetSort],
    enabled: Boolean(catalogApi && (datasetCollection || loadingSetup)),
    retry: false,
    queryFn: ({ signal }) => catalogApi!.request<Inventory["releasedDatasets"]>("catalogDatasets", {
      limit: 100, afterId: catalogCursor, search: datasetSearch || undefined, sort: datasetSort,
    }, signal),
  });
  const inventory: Inventory | null = api ? {
    teamId: api.teamId,
    apiOrigin: apiBaseUrl && URL.canParse(apiBaseUrl) ? new URL(apiBaseUrl).origin : "",
    projects: projects.data ?? { projects: [], nextCursor: null },
    datasets: datasets.data ?? { teamId: api.teamId, datasets: [], nextCursor: null },
    releasedDatasets: releasedDatasets.data ?? { items: [], nextCursor: null },
    experiments: { items: [], nextCursor: null },
  } : null;
  if (resolvingDevice) {
    return deviceOwner.error ? (
      <ErrorToast error={deviceOwner.error}>
        <button className="training-button secondary" onClick={() => void deviceOwner.refetch()}>Retry Benchmark</button>
      </ErrorToast>
    ) : <p role="status">Loading Benchmark…</p>;
  }
  if (deviceApi) {
    return (
      <WorkspaceResourceName.Provider value={onResourceName}>
        <ExperimentWorkspaceFrame>
          <LocalExperimentsPage key={`${deviceApi.key}:${route.resourceId}`} api={deviceApi}
            route={route} navigate={onNavigate} installationRead />
        </ExperimentWorkspaceFrame>
      </WorkspaceResourceName.Provider>
    );
  }
  if (!api)
    return (
      <div className="labs-table-empty" role="status">
        Connect an OpenPond account and choose a workspace to open datasets, graders and
        benchmarks.
      </div>
    );
  return (
    <WorkspaceResourceName.Provider value={onResourceName}>
      <ExperimentWorkspaceFrame>
        {projects.error && route.projectId ? (
          <ErrorToast error={projects.error} prefix="Projects">
            <button className="training-button secondary" onClick={() => void projects.refetch()}>
              Retry projects
            </button>
          </ErrorToast>
        ) : null}
        {route.page === "graders" ? (
          route.resourceId && api.location === "local" ? (
            <LocalGraderPage api={api} route={route} navigate={onNavigate} />
          ) : (
            <HostedGradersPage
              key={`${api.key}:${route.resourceId ?? "collection"}`}
              api={hostedApi!}
              inventory={inventory}
              route={route}
              navigate={onNavigate}
            />
          )
        ) : route.page === "datasets" ? (
          route.resourceId && api.location === "local" ? (
            route.resourceId.startsWith("local-profile-") ? (
              <LocalProfileDatasetPage api={api} route={route} navigate={onNavigate} />
            ) : (
              <LocalSavedDatasetPage api={api} route={route} navigate={onNavigate} />
            )
          ) : (
            <HostedDatasetsPage
              key={`${hostedApi!.key}:${route.resourceId ?? "collection"}`}
              api={hostedApi!}
              inventory={inventory}
              inventoryLoading={datasetCollection && (datasets.isPending || releasedDatasets.isPending)}
              inventoryError={datasets.error?.message}
              route={{ ...route, executionLocation: "hosted" }}
              navigate={onNavigate}
              onLocalDatasets={onLocalDatasets}
              onRefresh={() => {
                if (!datasetCollection) return;
                void datasets.refetch();
                void releasedDatasets.refetch();
              }}
              releaseError={releasedDatasets.error?.message}
              onRetryReleases={() => void releasedDatasets.refetch()}
            />
          )
        ) : route.resourceId?.startsWith("managed-alphaedit:") ? (
          <ManagedAlphaEditDetail
            key={`${api.key}:${route.resourceId}`}
            api={workspaceApiForLocation(api, "hosted")}
            id={route.resourceId.slice("managed-alphaedit:".length)}
          />
        ) : route.resourceId?.startsWith("managed-weight-space:") ? (
          <WeightSpaceDetail key={`${api.key}:${route.resourceId}`} api={workspaceApiForLocation(api,"hosted")} id={route.resourceId.slice("managed-weight-space:".length)}/>
        ) : route.resourceId?.startsWith("managed-neuron-training:") ? (
          <ManagedNeuronTrainingDetail
            key={`${api.key}:${route.resourceId}`}
            api={workspaceApiForLocation(api, "hosted")}
            id={route.resourceId.slice("managed-neuron-training:".length)}
          />
        ) : route.resourceId?.startsWith("managed-decision:") ? (
          <ManagedDecisionDetail
            key={`${api.key}:${route.resourceId}`}
            api={workspaceApiForLocation(api, "hosted")}
            id={route.resourceId.slice("managed-decision:".length)}
          />
        ) : route.resourceId?.startsWith("managed-engram:") ? (
          <ManagedEngramDetail
            key={`${api.key}:${route.resourceId}`}
            api={workspaceApiForLocation(api, "hosted")}
            id={route.resourceId.slice("managed-engram:".length)}
          />
        ) : route.resourceId?.startsWith("managed-modification:") ? (
          <ManagedModificationDetail
            key={`${api.key}:${route.resourceId}`}
            api={workspaceApiForLocation(api, "hosted")}
            id={route.resourceId.slice("managed-modification:".length)}
            route={route}
          />
        ) : route.resourceId?.startsWith("modification-recording:") ? (
          <ModificationRecordingDetail
            key={`${api.key}:${route.resourceId}`}
            api={workspaceApiForLocation(api, "local")}
            id={route.resourceId.slice("modification-recording:".length)}
          />
        ) : storedDraft ? (
          <StoredExperimentDraftEntry api={api} route={route} webBaseUrl={webBaseUrl} />
        ) : !route.resourceId ? (
          <UnifiedExperimentsPage api={api} route={route} navigate={onNavigate} />
        ) : api.location === "local" ? (
          <LocalExperimentsPage
            key={`${api.key}:${route.resourceId}`}
            api={api}
            route={route}
            navigate={onNavigate}
            onOpenWork={onOpenWork}
          />
        ) : (
          <HostedExperimentsPage
            key={`${api.key}:${route.resourceId}`}
            api={api}
            inventory={inventory}
            route={route}
            navigate={onNavigate}
            onOpenWork={onOpenWork}
            refresh={() => void projects.refetch()}
          />
        )}

        {setup.draft || setup.advancedTarget ? (
          <InlineWorkspaceAction.Provider value={storedDraft ? "experiment" : null}><Suspense fallback={<p role="status">Loading Benchmark setup…</p>}><ExperimentSetupPanel
            key={setup.initialExperiment?.id ?? "advanced"}
            api={setupApi!}
            inventory={inventory}
            route={route}
            navigate={onNavigate}
            onClose={() => {
              if (route.collection === "drafts")
                onNavigate(
                  modelsLocation("experiments", null, {
                    area: route.area,
                    projectId: api.projectId,
                  }),
                );
            }}
            onAdvancedRun={(id) => {
              onNavigate(
                modelsLocation("runs", null, {
                  resourceId: `model-run:${id}`,
                  detailTab: "details",
                }),
              );
            }}
            onSaved={(value) => {
              onNavigate({
                ...route,
                page: "experiments",
                collection: "default",
                datasetKind: undefined,
                revision: undefined,
                contentHash: undefined,
                resourceId: value.id,
                executionLocation: setupApi!.location,
                detailTab: "overview",
                executionId: null,
                passId: null,
              });
            }}
          /></Suspense></InlineWorkspaceAction.Provider>
        ) : null}
      </ExperimentWorkspaceFrame>
    </WorkspaceResourceName.Provider>
  );
}

export function HostedEvaluationWorkspace(
  props: Parameters<typeof HostedEvaluationWorkspaceContent>[0],
) {
  return (
    <EvaluationSetupProvider
      key={JSON.stringify([
        props.accountKey,
        props.actorId ?? null,
        props.connection?.serverUrl ?? null,
        props.teamId,
        props.route.projectId ?? null,
        props.route.collection === "drafts" ? props.route.resourceId : null,
      ])}
    >
      <WorkspacePanelControls onControl={props.onSidebarControl}>
        <Suspense fallback={<p role="status">Loading workspace…</p>}>
          <HostedEvaluationWorkspaceContent {...props} />
        </Suspense>
      </WorkspacePanelControls>
    </EvaluationSetupProvider>
  );
}
