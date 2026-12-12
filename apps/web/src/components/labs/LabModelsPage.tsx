import { useCollectionWindow } from "../workspace/ui/CollectionNextPage";
import { useEventCallback } from "../../hooks/useEventCallback";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type {
  CreateImproveRun,
  TrainingStateResponse,
} from "@openpond/contracts";

import { WorkspaceCollectionSearch } from "../workspace/dock/WorkspaceCollectionSearch";
import { PanelHeaderMenu } from "../workspace/dock/PanelHeaderMenu";
import { Archive, GitCompare } from "../icons";
import { useCatalogRefreshAction } from "./workspace/CatalogRefreshButton";
import { useHostedModelCatalog } from "../../hooks/useHostedModelCatalog";
import type { ClientConnection } from "../../api";
import { createWorkspaceApi } from "./workspace/workspace-api";
import { useCatalogVisible } from "./workspace/catalog-visibility";
import { sumCosts, trainingSpend } from "./workspace/RunCosts";
import { catalogAccessDenied } from "./workspace/workspace-transport";
import { hostedTrainingFirstPageSize, useTrainingHistory } from "./workspace/training-history-catalog";
import { ResearchResultsFocus } from "./workspace/research-results-focus";
import type { useTraining } from "../../hooks/useTraining";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { isActiveRunStatus } from "./LabRunStatusBadge";
import type { HostedModelProjectCatalog } from "../../hooks/hosted-model-project-types";
import type { LabWorkproductSummary } from "./lab-workproducts";
import {
  ModelsTable,
  type HostedModelTableRun,
  type ModelTableRow,
} from "./LabsRouteSections";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { useCatalogRowOrganization } from "./CatalogRowOrganization";
import { LocalExperimentArtifactDetail, useLocalExperimentArtifacts } from "./workspace/LocalExperimentArtifacts";
import { ErrorToast } from "../common/ErrorToast";


export function LabModelsPage({
  activeProfileId, expectedTeamId,
  hostedScope,
  hostedApiOrigin,
  connection,
  actorId,
  query,
  onSearch,
  items,
  loading,
  runs,
  state,
  training,
  onCompare,
  onPulled,
  onOpened,
  onSelect,
  onOpenRun,
  onOpenHostedRun: openHostedRun,
  onUseModel,
  onConfigure,
}: {
  activeProfileId: string;
  expectedTeamId: string | null;
  hostedScope: string | null;
  hostedApiOrigin: string | null;
  connection: ClientConnection | null;
  actorId: string | null;
  query: string;
  onSearch: (query: string) => void;
  items: LabWorkproductSummary[];
  loading: boolean;
  runs: CreateImproveRun[];
  state: TrainingStateResponse | null;
  training: ReturnType<typeof useTraining>;
  onCompare: () => void;
  onPulled: (projectName: string) => void;
  onSelect: (key: string) => void;
  onOpenRun: (modelId: string, runKey: string) => void;
  onOpenHostedRun: (projectId: string, runId: string) => void;
  onOpened: (id: string) => void;
  onUseModel: (modelId: string) => void;
  onConfigure: (modelId: string) => void;
}) {
  const onOpenHostedRun = useEventCallback(openHostedRun);
  const projectScope = useProjectLearningScope();
  const research = useContext(ResearchResultsFocus);
  const visibleCatalog = useCatalogVisible();
  const opening = useRef(false);
  const liveScope = useRef(hostedScope);
  liveScope.current = hostedScope;
  useEffect(() => {
    liveScope.current = hostedScope;
    return () => { liveScope.current = null; };
  }, [hostedScope]);
  const [profileId, setProfileId] = useState("all");
  const localArtifacts = useLocalExperimentArtifacts(connection);
  const [selectedArtifact, setSelectedArtifact] = useState<{ key: string; projectKey: string | null } | null>(null);
  const { hostedCatalog, loadingHosted, failed, retryHosted } =
    useHostedModelCatalog(connection, activeProfileId, hostedScope, expectedTeamId);
  const hostedTeamId = hostedCatalog?.teamId;
  const servingApi = useMemo(() => connection && actorId && hostedTeamId && hostedScope
    ? createWorkspaceApi(connection, { teamId: hostedTeamId, actorId, accountKey: hostedScope, projectId: null })
    : null, [connection, actorId, hostedTeamId, hostedScope]);
  const hostedProjectId = projectScope.projectKey?.startsWith("training:")
    ? projectScope.projectKey.slice("training:".length) : null;
  const deviceProjectId = projectScope.deviceTraining?.projectId;
  const statusApi = useMemo(() => connection && actorId && expectedTeamId && hostedScope && hostedProjectId
    ? createWorkspaceApi(connection, { teamId: expectedTeamId, actorId, accountKey: hostedScope, projectId: hostedProjectId })
    : null, [connection, actorId, expectedTeamId, hostedScope, hostedProjectId]);
  const deviceApi = useMemo(() => connection && actorId && expectedTeamId && hostedScope && deviceProjectId && deviceProjectId !== hostedProjectId
    ? createWorkspaceApi(connection, { teamId: expectedTeamId, actorId, accountKey: hostedScope, projectId: deviceProjectId })
    : null, [connection, actorId, expectedTeamId, hostedScope, deviceProjectId, hostedProjectId]);
  const historyOptions = { active: visibleCatalog && !projectScope.loading, search: "", limit: hostedTrainingFirstPageSize, results: true };
  const historyApi = projectScope.projectKey ? statusApi : servingApi;
  const trainingHistory = useTrainingHistory(historyApi, historyOptions);
  const deviceActive = historyOptions.active && Boolean(deviceApi && projectScope.deviceTraining?.jobs.length);
  const deviceHistory = useTrainingHistory(deviceApi, { ...historyOptions, active: deviceActive });
  // Fetch the first few pages progressively using the same bounded page
  // size as Results. Larger archives stay under the user's paging control.
  useEffect(() => {
    if (!historyOptions.active) return;
    for (const source of [historyApi && trainingHistory, deviceActive && deviceHistory]) {
      if (!source) continue;
      if (source.hasNextPage && !source.isFetching && !source.error && (source.data?.pages.length ?? 0) < 4)
        void source.fetchNextPage({ cancelRefetch: false });
    }
  }, [historyOptions.active, historyApi, deviceActive, trainingHistory, deviceHistory]);
  const trainingDenied = catalogAccessDenied(trainingHistory.error ?? trainingHistory.failureReason);
  const deviceDenied = catalogAccessDenied(deviceHistory.error ?? deviceHistory.failureReason);
  const { hostedRuns, lastHostedActivity, modelCosts } = useMemo(() => {
    const seen = new Set<string>();
    const costs = new Map<string, ReturnType<typeof trainingSpend>[]>();
    const modelCosts = new Map<string, ReturnType<typeof trainingSpend>>();
    const hostedRuns = new Map<string, HostedModelTableRun>();
    const lastHostedActivity = new Map<string, string>();
    for (const page of [...(trainingDenied ? [] : trainingHistory.data?.pages ?? []),
      ...(deviceDenied ? [] : deviceHistory.data?.pages ?? [])]) {
      const executionProjectId = page.projectId;
      for (const { job, startedAt } of page.items) {
        if (projectScope.projectKey && (!executionProjectId || (executionProjectId !== hostedProjectId &&
          projectScope.deviceTrainingRunProject(job.id, job.modelProjectId) !== executionProjectId))) continue;
        if (seen.has(job.id)) continue;
        seen.add(job.id);
        const group = costs.get(job.modelProjectId) ?? [];
        group.push(trainingSpend(job));
        costs.set(job.modelProjectId, group);
        if (!executionProjectId) continue;
        if (job.updatedAt > (lastHostedActivity.get(job.modelProjectId) ?? "")) lastHostedActivity.set(job.modelProjectId, job.updatedAt);
        const previous = hostedRuns.get(job.modelProjectId);
        const active = isActiveRunStatus(job.state);
        const previousActive = previous ? isActiveRunStatus(previous.status) : false;
        if (!previous || (active && !previousActive) || (active === previousActive && job.updatedAt > previous.updatedAt)) {
          hostedRuns.set(job.modelProjectId, { status: job.state, updatedAt: job.updatedAt,
            startedAt: startedAt ?? job.createdAt, completedAt: job.completedAt,
            open: () => onOpenHostedRun(executionProjectId, job.id) });
        }
      }
    }
    for (const [id, group] of costs) {
      modelCosts.set(id, sumCosts(group, "Training charges or accrued spend for loaded runs."));
    }
    return { hostedRuns, lastHostedActivity, modelCosts };
  }, [trainingDenied, deviceDenied, trainingHistory.data?.pages, deviceHistory.data?.pages, hostedProjectId, projectScope, onOpenHostedRun]);
  const listedModelIds = new Set(hostedCatalog?.projects.map(({ project }) => project.id));
  const missingModelIds = hostedCatalog ? [...hostedRuns.entries()]
    .filter(([id]) => !listedModelIds.has(id))
    .sort(([, left], [, right]) => Number(isActiveRunStatus(right.status)) - Number(isActiveRunStatus(left.status)) ||
      right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 20).map(([id]) => id).sort() : [];
  const runModels = useHostedModelCatalog(connection, activeProfileId, hostedScope, expectedTeamId, missingModelIds);
  const comparableRunCount = state?.modelRuns.filter(
    (run) => run.receipt?.schemaVersion === "openpond.modelEvaluationReceipt.v1",
  ).length ?? 0;
  const profileIds = useMemo(
    () =>
      [...new Set(
        items.flatMap((item) =>
          item.ownerProfileId ? [item.ownerProfileId] : [],
        ),
      )].sort((left, right) => {
        if (left === activeProfileId) return -1;
        if (right === activeProfileId) return 1;
        return left.localeCompare(right);
      }),
    [activeProfileId, items],
  );
  const rows = useMemo<ModelTableRow[]>(() => {
    const catalog = new Map(hostedCatalog?.projects.map(item => [item.project.id, item] as const));
    for (const item of runModels.hostedCatalog?.projects ?? []) {
      if (hostedRuns.has(item.project.id) && !catalog.has(item.project.id)) catalog.set(item.project.id, item);
    }
    const hostedProjects = [...catalog.values()].filter(({ project }) =>
      projectScope.allows("model", "hosted", project.id) || hostedRuns.has(project.id));
    const linkedByLocalId = new Map(hostedProjects.flatMap((item) =>
      item.localProjectId && item.localState !== "local_conflict"
        ? [[item.localProjectId, item] as const] : [],
    ));
    const linkedHostedIds = new Set(items.flatMap((item) => {
      const linked = linkedByLocalId.get(item.id);
      return linked ? [linked.project.id] : [];
    }));
    return [
      ...items.map((item) => {
        const hosted = linkedByLocalId.get(item.id) ?? null;
        const hostedUpdatedAt = hosted?.project.updatedAt ?? "";
        return { key: item.key, local: item, hosted, deviceLinked: Boolean(projectScope.deviceModelName(hosted?.project.id)),
          updatedAt: hostedUpdatedAt > item.updatedAt ? hostedUpdatedAt : item.updatedAt };
      }),
      ...hostedProjects
        .filter((item) => !linkedHostedIds.has(item.project.id))
        .map((hosted) => ({
          key: `hosted:${hosted.project.id}`,
          local: null,
          hosted,
          deviceLinked: Boolean(projectScope.deviceModelName(hosted.project.id)),
          updatedAt: hosted.project.updatedAt,
        })),
    ];
  }, [hostedCatalog?.projects, runModels.hostedCatalog?.projects, hostedRuns, items, projectScope]);
  const selectedHostedRow = rows.find(row => row.hosted?.project.id === query.trim());
  const selectedHostedModel = selectedHostedRow?.hosted;
  const filtered = useMemo(() => {
    if (selectedHostedRow) return [selectedHostedRow];
    const normalized = query.trim().toLowerCase();
    const localProjects = new Map(state?.modelProjects.map(project => [project.id, project]));
    return rows
      .filter((row) => {
        if (
          profileId !== "all" &&
          row.local?.ownerProfileId !== profileId
        ) {
          return false;
        }
        const hostedProject = row.hosted?.project;
        const localProject = row.local ? localProjects.get(row.local.id) : undefined;
        return (
          !normalized
          || [
            row.local?.name,
            row.local?.description,
            row.local?.id,
            row.local?.ownerProfileId,
            localProject?.trainingSetup?.baseModel?.modelId ?? localProject?.defaultBaseModel?.modelId,
            hostedProject?.name,
            hostedProject?.objective,
            hostedProject?.id,
            hostedProject?.portableProjectId,
            hostedProject?.trainingSetup?.baseModel?.modelId ?? hostedProject?.defaultBaseModel?.modelId,
          ]
            .some((value) => value?.toLowerCase().includes(normalized))
        );
      });
  }, [profileId, query, rows, selectedHostedRow, state?.modelProjects]);
  const organization = useCatalogRowOrganization("model");
  const focusedModelIds = research?.filterModels ? research.model?.ids : null;
  const normalizedQuery = query.trim().toLowerCase();
  const artifactRows = useMemo<ModelTableRow[]>(() => selectedHostedRow || focusedModelIds || profileId !== "all" ? [] : localArtifacts.rows
    .filter(artifact => artifact.kind === "model" && `${artifact.name} ${artifact.id} ${artifact.method}`.toLowerCase().includes(normalizedQuery))
    .map(artifact => ({ key: artifact.key, local: null, hosted: null, artifact, updatedAt: artifact.updatedAt })),
    [selectedHostedRow, focusedModelIds, profileId, localArtifacts.rows, normalizedQuery]);
  const organized = useMemo(() => {
    const lastLocalActivity = new Map<string, string>();
    for (const run of state?.modelRuns ?? []) {
      if (run.updatedAt > (lastLocalActivity.get(run.modelId) ?? "")) lastLocalActivity.set(run.modelId, run.updatedAt);
    }
    return [...filtered.filter(row => !focusedModelIds ||
      Boolean(row.local && focusedModelIds.includes(row.local.id) || row.hosted && focusedModelIds.includes(row.hosted.project.id))), ...artifactRows]
      .filter(row => organization.includes(row.key))
      .map(row => {
        const localActivity = row.local && lastLocalActivity.get(row.local.id) || "";
        const hostedActivity = row.hosted && lastHostedActivity.get(row.hosted.project.id) || "";
        const activity = localActivity > hostedActivity ? localActivity : hostedActivity;
        return activity > row.updatedAt ? { ...row, updatedAt: activity } : row;
      }).sort((left, right) => organization.pinOrder(left.key, right.key) ||
        right.updatedAt.localeCompare(left.updatedAt) || left.key.localeCompare(right.key));
  }, [state?.modelRuns, filtered, focusedModelIds, artifactRows, organization, lastHostedActivity]);
  const { visible, nextPage } = useCollectionWindow(organized);
  const costModelId = useMemo(() => {
    const linkedModels = new Map(state?.modelProjects.map(project => [project.id, project.hosted?.projectId]));
    return (row: ModelTableRow) => row.hosted?.project.id ?? (row.local && linkedModels.get(row.local.id));
  }, [state?.modelProjects]);
  const emptyMessage = focusedModelIds ? "The selected model is unavailable in this list." : organization.showArchived ? "No archived models match this view." : rows.length
    ? "No Models match this Profile or search."
    : projectScope.projectKey ? "No models here yet. Open the project menu and choose Manage project to link one."
      : hostedCatalog ? "No local or hosted Model Projects were found." : "No local Models yet.";
  const waitingForHosted = projectScope.loading || (loadingHosted && !hostedCatalog);

  async function pullHostedProject(
    item: HostedModelProjectCatalog["projects"][number],
  ) {
    const result = await training.actions.pullHostedModelProject(
      item.project.id,
      { includeHistory: false },
    );
    if (!result) return;
    onPulled(result.project.name);
    if (liveScope.current === hostedScope) await retryHosted();
  }

  async function selectModel(key: string) {
    if (artifactRows.some(row => row.key === key)) {
      setSelectedArtifact({ key, projectKey: localArtifacts.projectKey });
      return;
    }
    const row = rows.find(item => item.key === key);
    if (row?.hosted && projectScope.deviceTraining?.jobs.some(job => job.modelProjectId === row.hosted?.project.id)) {
      await openHostedModel(row.hosted);
      return;
    }
    if (row?.local) { onSelect(key); return; }
    if (row?.hosted) await openHostedModel(row.hosted);
  }

  async function openHostedModel(item: HostedModelProjectCatalog["projects"][number]) {
    if (!hostedCatalog || !hostedApiOrigin || opening.current || item.project.teamId !== hostedCatalog.teamId) return;
    opening.current = true;
    try {
      const result = await training.actions.openHostedModelProject(item.project.id, hostedCatalog.teamId, hostedApiOrigin,
        { includeHistory: Boolean(projectScope.deviceTraining?.jobs.some(job => job.modelProjectId === item.project.id)) });
      if (result && liveScope.current === hostedScope) onOpened(result.project.id);
    } finally { opening.current = false; }
  }

  async function syncModel(id: string) {
    if (!hostedScope || !hostedCatalog || liveScope.current !== hostedScope) return;
    const saved = await training.actions.syncModelProject(id);
    if (saved && liveScope.current === hostedScope) await retryHosted();
  }

  const tableActions = {
    onPull: useEventCallback(pullHostedProject),
    onOpenHosted: useEventCallback(openHostedModel),
    onSyncModel: useEventCallback(syncModel),
    onSelect: useEventCallback(selectModel),
    onOpenRun: useEventCallback(onOpenRun),
    onUseModel: useEventCallback(onUseModel),
    onConfigure: useEventCallback(onConfigure),
  };
  const refreshAction = useCatalogRefreshAction({ label: "hosted models", error: failed || runModels.failed,
    fetching: loadingHosted || runModels.loadingHosted,
    snapshots: [hostedCatalog ? { ...hostedCatalog, updatedAt: hostedCatalog.generatedAt, refreshing: hostedCatalog.refreshing ?? false } : undefined],
    onRefresh: () => {
      if (statusApi || (!projectScope.projectKey && servingApi)) void trainingHistory.refetch();
      if (deviceApi && projectScope.deviceTraining?.jobs.length) void deviceHistory.refetch();
      void retryHosted();
      void runModels.retryHosted();
      if (localArtifacts.available) void localArtifacts.retry();
    } });
  const artifact = selectedArtifact && selectedArtifact.projectKey === localArtifacts.projectKey
    ? artifactRows.find(row => row.key === selectedArtifact.key)?.artifact : undefined;
  if (artifact && connection) return <div className="labs-flat-body labs-models-page">
    <LocalExperimentArtifactDetail key={artifact.key} artifact={artifact} connection={connection} onBack={() => setSelectedArtifact(null)} />
  </div>;

  return (
    <div className="labs-flat-body labs-models-page">
      <ModelProjectPageHeader
        title="Models"
      />
      <div className="workspace-collection-toolbar" role="group" aria-label="Model catalog controls">
        <WorkspaceCollectionSearch label="Search Models" value={query} modelSearch onChange={onSearch} />
      </div>
      <PanelHeaderMenu actions={[
        ...(profileIds.length || profileId !== "all" ? [
          { id: "profile-all", label: "All profiles", section: "Profile", active: profileId === "all", action: () => setProfileId("all") },
          ...profileIds.map(candidate => ({ id: `profile-${candidate}`, label: `${candidate}${candidate === activeProfileId ? " (active)" : ""}`,
            section: "Profile", active: profileId === candidate, action: () => setProfileId(candidate) })),
        ] : []),
        ...(comparableRunCount > 0 ? [{ id: "compare", label: "Compare runs", section: "Actions", icon: <GitCompare />, action: onCompare }] : []),
        ...(organization.showArchived || organization.hasArchived ? [{ id: "archived", label: organization.showArchived ? "Show active items" : "Show archived items",
          section: "Actions", icon: <Archive size={15} />, active: organization.showArchived, action: organization.toggleArchive }] : []),
        ...(selectedHostedModel ? [{ id: "open-hosted", label: "Open hosted Model", section: "Actions",
          disabled: training.busyAction === `open-hosted-model-project:${selectedHostedModel.project.id}`,
          action: () => void openHostedModel(selectedHostedModel) }] : []),
        ...(hostedScope ? [{ ...refreshAction, section: "Actions" }] : []),
      ]} />
      {localArtifacts.error ? <ErrorToast error={localArtifacts.error} prefix="Local models" /> : null}
      <ErrorToast error={trainingHistory.error ?? deviceHistory.error} prefix="Training history" />
      <ModelsTable
        modelCosts={modelCosts}
        costModelId={costModelId}
        organization={organization}
        busyAction={training.busyAction}
        emptyMessage={emptyMessage}
        rows={visible}
        nextPage={nextPage}
        loading={loading || waitingForHosted || localArtifacts.loading}
        runs={runs}
        state={state}
        servingApi={servingApi}
        hostedRuns={hostedRuns}
        {...tableActions}
      />
    </div>
  );
}
