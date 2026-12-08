import { useCollectionWindow } from "../workspace/ui/CollectionNextPage";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CreateImproveRun,
  TrainingStateResponse,
} from "@openpond/contracts";

import { WorkspaceCollectionSearch } from "../workspace/dock/WorkspaceCollectionSearch";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { GitCompare, ListFilter } from "lucide-react";
import { CatalogRefreshButton } from "./workspace/CatalogRefreshButton";
import { useHostedModelCatalog } from "../../hooks/useHostedModelCatalog";
import type { ClientConnection } from "../../api";
import { createWorkspaceApi } from "./workspace/workspace-api";
import { DropdownSelect } from "../DropdownSelect";
import type { useTraining } from "../../hooks/useTraining";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import type { HostedModelProjectCatalog } from "../../hooks/hosted-model-project-types";
import type { LabWorkproductSummary } from "./lab-workproducts";
import {
  ModelsTable,
  type ModelTableRow,
} from "./LabsRouteSections";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";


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
  onOpened: (id: string) => void;
  onUseModel: (modelId: string) => void;
  onConfigure: (modelId: string) => void;
}) {
  const projectScope = useProjectLearningScope();
  const opening = useRef(false);
  const liveScope = useRef(hostedScope);
  liveScope.current = hostedScope;
  useEffect(() => {
    liveScope.current = hostedScope;
    return () => { liveScope.current = null; };
  }, [hostedScope]);
  const [profileId, setProfileId] = useState("all");
  const { hostedCatalog, loadingHosted, failed, retryHosted } =
    useHostedModelCatalog(connection, activeProfileId, hostedScope, expectedTeamId);
  const hostedTeamId = hostedCatalog?.teamId;
  const servingApi = useMemo(() => connection && actorId && hostedTeamId && hostedScope
    ? createWorkspaceApi(connection, { teamId: hostedTeamId, actorId, accountKey: hostedScope, projectId: null })
    : null, [connection, actorId, hostedTeamId, hostedScope]);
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
    const hostedProjects = (hostedCatalog?.projects ?? []).filter(({ project }) =>
      projectScope.allows("model", "hosted", project.id));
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
  }, [hostedCatalog?.projects, items, projectScope]);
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
      })
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }, [profileId, query, rows, selectedHostedRow, state?.modelProjects]);
  const { visible, nextPage } = useCollectionWindow(filtered);
  const emptyMessage = rows.length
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

  return (
    <div className="labs-flat-body labs-models-page">
      <ModelProjectPageHeader
        title="Models"
      />
      <div className="workspace-collection-toolbar" role="group" aria-label="Model catalog controls">
        <WorkspaceCollectionSearch label="Search Models" value={query} modelSearch onChange={onSearch} />
        {profileIds.length || profileId !== "all" ? (
          <DropdownSelect compact floating topLayer floatingMenuWidth={210}
            label="Filter Models by Profile"
            icon={<ListFilter size={14} aria-hidden />}
            value={profileId}
            options={[
              { value: "all", label: "All profiles" },
              ...profileIds.map((candidate) => ({
                value: candidate,
                label: `${candidate}${candidate === activeProfileId ? " (active)" : ""}`,
              })),
            ]}
            onChange={setProfileId}
          />
        ) : null}
        {comparableRunCount > 0 ? <WorkspaceActionButton label="Compare runs" icon={<GitCompare />} action={onCompare} /> : null}
        {selectedHostedModel ? <WorkspaceActionButton label="Open hosted Model"
          disabled={training.busyAction === `open-hosted-model-project:${selectedHostedModel.project.id}`}
          action={() => void openHostedModel(selectedHostedModel)} /> : null}
        {hostedScope ? <CatalogRefreshButton label="hosted models" error={failed}
          fetching={loadingHosted} snapshots={[hostedCatalog ? { ...hostedCatalog, updatedAt: hostedCatalog.generatedAt,
            refreshing: hostedCatalog.refreshing ?? false } : undefined]} onRefresh={() => void retryHosted()} /> : null}
      </div>
      <ModelsTable
        busyAction={training.busyAction}
        emptyMessage={emptyMessage}
        rows={visible}
        nextPage={nextPage}
        loading={loading || waitingForHosted}
        runs={runs}
        state={state}
        servingApi={servingApi}
        onPull={(item) => void pullHostedProject(item)}
        onOpenHosted={(item) => void openHostedModel(item)}
        onSyncModel={(id) => void syncModel(id)}
        onSelect={(key) => { void selectModel(key); }}
        onOpenRun={onOpenRun}
        onUseModel={onUseModel}
        onConfigure={onConfigure}
      />
    </div>
  );
}
