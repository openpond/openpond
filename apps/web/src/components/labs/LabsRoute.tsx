import { ErrorToast } from "../common/ErrorToast";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { HostedEvaluationWorkspace } from "./workspace/HostedEvaluationWorkspace";
import { resultsHistoryMemory, ResultsHistoryMemory } from "./workspace/results-history-memory";
import { LabComparisonSeriesCreateDialog } from "./LabComparisonSeriesCreateDialog";
import { lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LearnedPreferenceRewardBinding, TasksetDraft } from "@openpond/contracts";
import { appendTaskIntake, taskIntakeSourceFiles } from "openpond-sdk/taskset-drafts";
import { learningRef, type TaskBatch } from "openpond-sdk/learning";
import { api } from "../../api";
import { apiFetch } from "../../api/api-client";
import { parseModelNativeRunPage } from "openpond-sdk/model-projects";
import { useCreateImproveRuns } from "../../hooks/useCreateImproveRuns";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { useProjectResourceLink } from "../../hooks/useProjectResourceLink";
import { projectScopedTrainingState, projectTasksetLearningRefs } from "./project-training-scope";
import { useErrorToast } from "../../app/AppToastContext";
import { RegisteredProjectFolders } from "../projects/RegisteredProjectFolders";
import { hostedModelScope } from "../../lib/hosted-model-scope";
import { connectionQueryScope } from "../../lib/query-scope";
import { buildHostedTrainingModelChatHandoff, buildTrainingModelChatHandoff } from "../../lib/training-model-chat-handoff";
import { CreationDialog } from "../dialogs/CreationDialog";
import { DropdownSelect } from "../DropdownSelect";
import { DatasetSourcePickerDialog, type DatasetCreateSource } from "../datasets/DatasetSourcePickerDialog";
import { HuggingFaceDatasetImportDialog } from "../datasets/HuggingFaceDatasetImportDialog";
import { TaskIntakeForm } from "./learning/TaskIntakeForm";
import type { TasksetDetailTab } from "./LabDatasetsPage";
import { LabTasksPage } from "./LabTasksPage";
import type { EvaluationDetailTab } from "./LabEvaluationsPage";
import { LabScoringPage } from "./LabScoringPage";
import type { LabScorerCreateInput } from "./LabScorerCreateDialog";
import { LabModelCreateDialog, type LabModelCreateInput } from "./LabModelCreateDialog";
import { ModelStarterCatalog } from "./ModelStarterCatalog";
import { LabModelsPage } from "./LabModelsPage";
import { useHostedModelRefresh } from "./use-hosted-model-refresh";
import { LabServingPage } from "./LabServingPage";
import { LabsView } from "./LabsView";
import { WorkspaceInventoryRoute } from "./WorkspaceInventoryRoute";
import { ModelsAggregatePage } from "./ModelsAggregatePage";
import { ModelTrainingWorkspace } from "./ModelTrainingWorkspace";
import { isEvaluationInventoryPage, isNativeTrainingResource } from "./models-route";
import { LearningRewardsPage } from "./learning/LearningRewardsPage";
import { LearningCombinedRewardsPage } from "./learning/LearningCombinedRewardsPage";
import { LearningBatchesPage } from "./learning/LearningBatchesPage";
import { useLearningClient } from "./learning/useLearningResources";
import { modelResourceOwner, modelScopedResources } from "./models-resource-scope";
import { labModelTasksets, labModelVersions } from "./lab-models";
import { labWorkproductProjection } from "./lab-workproducts";
import { newProject, nextModelName } from "./model-run-editor-helpers";
import { computeProfileAgentRunSyncKey, trainingModelRunSyncKey } from "./LabsRouteSections";
import { modelsLocation, modelsPath, modelsResourceLocation, MODELS_PAGE_LABELS, navigateModelsRoute, useModelsRoute, type ModelsRoute } from "./lab-primary-tab-state";
import type { LabsRouteProps } from "./labs-route-types";
import type { ModelStarterPreview } from "../../hooks/useTraining";
export type { LabsRouteProps } from "./labs-route-types";

// The collection route should not wait for the Inbox, training runs or editors to load.
const ConnectedOverview = lazy(() =>
  import("./workspace/ConnectedOverview").then((module) => ({ default: module.ConnectedOverview }))
);
const HostedTrainingRunRoute = lazy(() =>
  import("./HostedTrainingRunRoute").then((module) => ({ default: module.HostedTrainingRunRoute }))
);
const InboxRoute = lazy(() =>
  import("../human-review/InboxRoute").then((module) => ({ default: module.InboxRoute }))
);
const HostedTrainingPolicyRoute = lazy(() =>
  import("./HostedTrainingPolicyRoute").then((module) => ({ default: module.HostedTrainingPolicyRoute }))
);
const TasksetDraftEditor = lazy(() =>
  import("../datasets/TasksetDraftEditor").then((module) => ({ default: module.TasksetDraftEditor }))
);
const LabDatasetsPage = lazy(() =>
  import("./LabDatasetsPage").then((module) => ({ default: module.LabDatasetsPage }))
);
const LabEvaluationsPage = lazy(() =>
  import("./LabEvaluationsPage").then((module) => ({ default: module.LabEvaluationsPage }))
);
const LabHumanReviewsPage = lazy(() =>
  import("./LabHumanReviewsPage").then((module) => ({ default: module.LabHumanReviewsPage }))
);
const LabModelComparisonsPage = lazy(() =>
  import("./LabModelComparisonsPage").then((module) => ({ default: module.LabModelComparisonsPage }))
);
const LearningTaskFormatsPage = lazy(() =>
  import("./learning/LearningTaskFormatsPage").then((module) => ({ default: module.LearningTaskFormatsPage }))
);
const LearningReviewPage = lazy(() =>
  import("./learning/LearningReviewPage").then((module) => ({ default: module.LearningReviewPage }))
);

const ModelRunEditorPage = lazy(() =>
  import("./ModelRunEditorPage").then((module) => ({ default: module.ModelRunEditorPage }))
);
const ModelsResourceDetail = lazy(() =>
  import("./ModelsResourceDetail").then((module) => ({ default: module.ModelsResourceDetail }))
);

export function LabsRoute(props: LabsRouteProps) {
  const { profileView, training } = props;
  const projectScope = useProjectLearningScope();
  const linkProjectResource = useProjectResourceLink();
  const [comparisonCreateOpen, setComparisonCreateOpen] = useState(false);
  const profile = profileView.payload?.profile ?? null;
  const profileId = profile?.activeProfile ?? "default";
  const location = useModelsRoute();
  const route = props.dockedRoute ?? location;
  const active = props.dockedActive ?? true;
  const usesWorkspaceInventory = isEvaluationInventoryPage(route);
  const modelConnection = usesWorkspaceInventory || route?.page === "serving" || route?.page === "home" || route?.page === "inbox"
    ? null : profileView.connection;
  const learningClient = useLearningClient(modelConnection, profileId);
  const createImprove = useCreateImproveRuns({ connection: modelConnection, profileId });
  const state = useMemo(() => projectScopedTrainingState(training.training.payload, projectScope),
    [training.training.payload, projectScope]);
  const projectRefs = useMemo(() => projectScope.projectKey ? projectTasksetLearningRefs(state) : null, [projectScope.projectKey, state]);
  const [modelCreateOpen, setModelCreateOpen] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [starterPreview, setStarterPreview] = useState<ModelStarterPreview | null>(null);
  const savedModelId = useRef<string | null>(null);
  const [importSource, setImportSource] = useState<"source" | DatasetCreateSource | null>(null);
  const { setFullStateRequired } = training.training;
  const needsFullState = modelCreateOpen || comparisonCreateOpen || importSource === "huggingface";
  useEffect(() => {
    if (!active) return;
    setFullStateRequired(needsFullState);
    return () => setFullStateRequired(false);
  }, [active, needsFullState, setFullStateRequired]);
  const intakeBusy = useRef(false);
  const intakeDraft = useRef<{ previewHash: string; draft: TasksetDraft } | null>(null);
  const [runTarget, setRunTarget] = useState<{ tasksetId?: string; reward?: LearnedPreferenceRewardBinding | null } | null>(null);
  const [selectedRunTarget, setSelectedRunTarget] = useState("");
  const [startingRun, setStartingRun] = useState(false);
  const [runSetupError, setRunSetupError] = useState<unknown>(null);
  useErrorToast(runSetupError);
  const workspaceKey = JSON.stringify([profileView.connection?.serverUrl ?? null, profileId, training.workspaceTeamId ?? null, props.account?.apiBaseUrl ?? null, props.account?.activeProfile?.handle ?? null]);
  const modelCatalogScope = JSON.stringify([workspaceKey, props.account?.profile?.id ?? null]);
  const resultsScope = JSON.stringify([workspaceKey, connectionQueryScope(profileView.connection), props.account?.profile?.id, route?.projectId ?? null, projectScope.projectKey]);
  const resultsMemory = useMemo(() => resultsHistoryMemory(resultsScope), [resultsScope]);
  const launchScope = JSON.stringify([workspaceKey, route ? modelsPath(route) : null, Boolean(runTarget), runTarget ? selectedRunTarget : null]);
  const liveLaunchScope = useRef(launchScope);
  liveLaunchScope.current = launchScope;
  useEffect(() => {
    liveLaunchScope.current = launchScope;
    return () => { liveLaunchScope.current = ""; };
  }, [launchScope]);
  // Packaged Desktop chooses a new local API port at launch. Catalog authority
  // is the hosted account/workspace, so its persisted key must survive that port.
  const starterCacheScope = props.account?.state === "signed_in" ? JSON.stringify([props.account.apiBaseUrl, props.account.activeProfile?.handle ?? null, profileId, training.workspaceTeamId ?? null]) : null;
  const hostedResourceKey = JSON.stringify([workspaceKey, route?.area, route?.page, route?.resourceId]);
  const [hostedResourceTitle, setHostedResourceTitle] = useState<{ key: string; name: string | null } | null>(null);
  const reportHostedResourceName = useCallback((name: string | null) => setHostedResourceTitle(current => current?.key === hostedResourceKey && current.name === name ? current : { key: hostedResourceKey, name }), [hostedResourceKey]);
  const priorWorkspace = useRef(workspaceKey);
  const workspaceEstablished = useRef(false);
  const workspaceReady = Boolean(profileView.connection && profileView.payload && (state || usesWorkspaceInventory || route?.page === "serving" && !route.modelId));
  const workspaceChanged = workspaceEstablished.current && priorWorkspace.current !== workspaceKey;
  useErrorToast(createImprove.error);
  useErrorToast(training.training.error);
  const workproducts = useMemo(() => labWorkproductProjection({ profile, training: state, runs: createImprove.runs }), [profile, state, createImprove.runs]);
  const models = useMemo(() => {
    const workspace = hostedModelScope(props.account, training.workspaceTeamId);
    const ids = new Set((state?.modelProjects ?? []).filter((project) => project.profileId === profileId &&
      (project.hosted === null || (workspace && project.hosted.teamId === workspace.teamId && project.hosted.apiOrigin === workspace.apiOrigin))).map(project => project.id));
    return workproducts.filter((item) => item.kind === "model" && ids.has(item.id));
  }, [state, profileId, training.workspaceTeamId, props.account, workproducts]);
  const selected = models.find((model) => model.id === route?.modelId) ?? null;
  // A restored model can precede the current inventory, or belong to a former
  // workspace. Revalidate once before discarding that exact detail reference.
  const missingModel = route?.page === "models" && route.modelId && state && !selected &&
    !training.training.loading && !projectScope.loading && !projectScope.evidencePending
    ? JSON.stringify([modelCatalogScope, projectScope.projectKey, route.modelId]) : null;
  const [checkedModel, setCheckedModel] = useState<{ key: string; ok: boolean } | null>(null);
  const refreshInventory = training.training.refresh;
  useEffect(() => {
    setCheckedModel(null);
    if (!missingModel) return;
    let current = true;
    void refreshInventory().then(result => {
      if (current) setCheckedModel({ key: missingModel, ok: Boolean(result) });
    });
    return () => { current = false; };
  }, [missingModel, refreshInventory]);
  useEffect(() => {
    if (!missingModel || checkedModel?.key !== missingModel || !checkedModel.ok) return;
    if (active) void navigateModelsRoute(modelsLocation(), "replace");
    else props.forgetModelRoute?.();
  }, [missingModel, checkedModel, active, props.forgetModelRoute]);
  const refreshModel = route?.resourceId
    ? models.find(model => model.id === modelResourceOwner(route, state)) ?? null
    : selected;
  const hostedRefreshError = useHostedModelRefresh(state?.modelProjects.find(model => model.id === refreshModel?.id) ?? null,
    training.workspaceTeamId ?? null, props.account?.apiBaseUrl ?? null, training.training);
  const modelRunSyncKey = useMemo(() => trainingModelRunSyncKey(state), [state]);
  const agentRunSyncKey = useMemo(() => computeProfileAgentRunSyncKey(createImprove.runs), [createImprove.runs]);
  const agentRunSync = useRef({ workspaceKey, agentRunSyncKey });
  useEffect(() => {
    const previous = agentRunSync.current;
    agentRunSync.current = { workspaceKey, agentRunSyncKey };
    if (!modelConnection || previous.workspaceKey !== workspaceKey || previous.agentRunSyncKey === agentRunSyncKey) return;
    let active = true;
    void api.bootstrap(modelConnection).then((payload) => { if (active) profileView.onPayload(payload); }).catch((error: unknown) => { if (active) profileView.onError(error instanceof Error ? error.message : String(error)); });
    return () => { active = false; };
  }, [modelConnection, profileView.onPayload, profileView.onError, agentRunSyncKey, workspaceKey]);
  useEffect(() => { if (modelRunSyncKey) void createImprove.refresh(); }, [modelRunSyncKey, createImprove.refresh]);
  useEffect(() => {
    if (!workspaceReady) return;
    if (!workspaceEstablished.current) { workspaceEstablished.current = true; priorWorkspace.current = workspaceKey; return; }
    if (!workspaceChanged) return;
    priorWorkspace.current = workspaceKey;
    setModelCreateOpen(false);
    setStarterPreview(null);
    setComparisonCreateOpen(false);
    setImportSource(null);
    intakeDraft.current = null;
    intakeBusy.current = false;
    setRunTarget(null);
  }, [workspaceChanged, workspaceKey, workspaceReady]);
  useEffect(() => {
    if (!active) return;
    props.onSkillSelectionChange(null);
    return () => props.onDetailOpenChange(null);
  }, [active, props.onSkillSelectionChange, props.onDetailOpenChange]);
  const lastCloseRequest = useRef(props.closeDetailRequestId);
  useEffect(() => {
    if (!active || lastCloseRequest.current === props.closeDetailRequestId) return;
    lastCloseRequest.current = props.closeDetailRequestId;
    if (route) void navigateModelsRoute(modelsLocation(route.page, route.modelId, { area: route.area, projectId: route.projectId, collection: ["new", "drafts"].includes(route.collection) ? "default" : route.collection }));
  }, [active, props.closeDetailRequestId, route]);
  useEffect(() => {
    if (!active) return;
    if (!route) { props.onDetailOpenChange(null); return; }
    const label = MODELS_PAGE_LABELS[route.page];
    const hostedPage = ["datasets", "graders", "experiments"].includes(route.page) || isNativeTrainingResource(route.resourceId);
    const kind = ["datasets", "tasksets", "tasks"].includes(route.page) ? "dataset" : ["graders", "rewards"].includes(route.page) ? "scoring" : ["experiments", "evaluations", "labeling"].includes(route.page) ? "evaluation" : "model";
    props.onDetailOpenChange({ rootLabel: route.area === "console" ? "Console" : "Models", kind, kindLabel: label, kindOnSelect: () => { void navigateModelsRoute(modelsLocation(route.page, route.modelId, { area: route.area, projectId: route.projectId })); }, workproductLabel: selected?.name ?? (route.modelId ? "Unavailable model" : null), segments: route.resourceId ? [{ label: hostedPage ? hostedResourceTitle?.key === hostedResourceKey ? hostedResourceTitle.name ?? "Loading resource…" : "Loading resource…" : route.resourceId }, ...(route.detailTab ? [{ label: route.detailTab }] : [])] : [] });
  }, [active, route, selected?.name, hostedResourceKey, hostedResourceTitle, props.onDetailOpenChange]);

  const open = (next: ModelsRoute) => { void navigateModelsRoute(next); };
  const toast = (message: string, tone: "success" | "info" | "error" = "info") => profileView.onToast?.(message, tone) ?? 0;
  const openTaskset = (id: string | null) => open(modelsLocation("tasks", route?.modelId ?? null, { resourceId: id }));
  async function openPublishedTaskset(id: string) {
    if (await linkProjectResource({ kind: "dataset", location: "local", id })) openTaskset(id);
  }
  function openTasksetChat(taskset?: { id: string; name: string; objective: string } | null) {
    const returnTo = route ? modelsPath(route) : "/models/tasks";
    profileView.onSkillCommand?.(`$openpond-taskset-authoring ${taskset ? `Improve the ${taskset.name} Taskset (${taskset.id}).` : "Create a Taskset."} Save through the Taskset draft/publication operations and return to ${returnTo}.`, "openpond");
  }
  function modelConfiguration(input: LabModelCreateInput) {
    const existing = state?.modelProjects.find((project) => project.id === input.id);
    const project = existing ?? newProject(profileId, input.description, input.id, input.name);
    const previousTaskset = project.trainingSetup.tasksetRef;
    const sameTaskset = previousTaskset?.id === input.tasksetRef?.id && previousTaskset?.revision === input.tasksetRef?.revision && previousTaskset?.contentHash === input.tasksetRef?.contentHash;
    return { ...project, name: input.name, objective: input.description, defaultBaseModel: input.defaultBaseModel, trainingSetup: { ...project.trainingSetup, harnessRelease: input.harnessRelease, profileSource: input.harnessRelease?.contentHash === project.trainingSetup.harnessRelease?.contentHash ? project.trainingSetup.profileSource : null, recipe: input.recipe, baseModel: input.defaultBaseModel, rewardBindingRef: input.rewardBindingRef, tasksetRef: input.tasksetRef, tasksetRelease: sameTaskset ? project.trainingSetup.tasksetRelease : null, ...(!sameTaskset ? { recipe: null, method: null } : {}) } };
  }
  async function createModel(input: LabModelCreateInput): Promise<boolean> {
    const saved = input.starterRequest ? await training.training.actions.createModelFromStarter(input.starterRequest) : await training.training.actions.saveModelProject(modelConfiguration(input), input.expectedRevision);
    if (!saved) return false;
    const linked = input.expectedRevision > 0 || await linkProjectResource({
      kind: "model", id: saved.hosted?.projectId ?? saved.id, location: saved.hosted ? "hosted" : "local",
    });
    savedModelId.current = linked ? saved.id : null;
    toast(`${saved.name} ${input.expectedRevision ? "updated" : "created"}.`, "success");
    return true;
  }
  async function createScorer(input: LabScorerCreateInput): Promise<boolean> {
    const result = await training.training.actions.createScorer(input.grader, input.tasksetId, route?.modelId ?? null);
    if (!result) return false;
    toast(result.hostedSync.state === "sync_failed" ? `${input.grader.label} saved locally; hosted sync needs attention.` : `${input.grader.label} saved.`, result.hostedSync.state === "sync_failed" ? "info" : "success");
    return true;
  }
  function useModel(id: string) {
    const model = models.find((model) => model.id === id);
    if (!model) return;
    const versions = labModelVersions(model, createImprove.runs, state);
    const version = versions.find((version) => version.current) ?? versions.find((version) => version.lineage.promotable);
    if (!version) return;
    if (version.taskset) training.onChatWithModel(buildTrainingModelChatHandoff({ modelId: version.lineage.id, taskset: version.taskset }));
    else if (version.current && version.lineage.managedServing) training.onChatWithModel(buildHostedTrainingModelChatHandoff({
      modelId: version.lineage.id, tasksetId: version.lineage.tasksetId, modelName: model.name,
    }));
  }
  async function attachBatch(batch: TaskBatch) {
    const project = state?.modelProjects.find(project => project.id === route?.modelId);
    if (!project) throw new Error("The selected Model is unavailable.");
    const taskset = await training.training.actions.prepareLearningBatch(batch.id);
    if (!taskset) throw new Error("The reviewed batch could not be prepared.");
    const saved = await training.training.actions.saveModelProject({ ...project, trainingSetup: { ...project.trainingSetup,
      tasksetRef: learningRef(taskset), rewardBindingRef: null, tasksetRelease: null, recipe: null, method: null,
    } }, project.revision);
    if (!saved) throw new Error("The Model could not be updated. Refresh it before retrying.");
    toast("Reviewed batch selected for this Model.", "success");
    openTaskset(taskset.id);
  }
  async function startRun(tasksetId?: string, reward?: LearnedPreferenceRewardBinding | null, modelId = route?.modelId) {
    if (!modelId) {
      setSelectedRunTarget("");
      setRunTarget({ tasksetId, reward });
      return;
    }
    if (startingRun) return;
    const project = state?.modelProjects.find(model => model.id === modelId);
    if (!project || !models.some(model => model.id === modelId) || !profileView.connection) return;
    setStartingRun(true);
    setRunSetupError(null);
    try {
      // The standard editor must not reinterpret a native module's method as SFT.
      // A fresh read also covers launch from the all-models picker.
      if (project.hosted && !project.trainingSetup.method) {
        const hosted = project.hosted;
        const page = parseModelNativeRunPage(await apiFetch(profileView.connection, "/v1/training/evaluation-workspace", {
          method: "POST", body: JSON.stringify({ teamId: hosted.teamId, projectId: null, operation: "modelNativeRuns", value: { modelProjectId: hosted.projectId } }),
        }), { teamId: hosted.teamId, modelProjectId: hosted.projectId });
        if (page.total > 0) throw new Error("This Model uses a native modification method. New training for that method must use its supported OpenPond CLI workflow; the standard training editor cannot continue its saved module.");
      }
      if (liveLaunchScope.current !== launchScope) return;
      props.onNewModel(tasksetId, reward, modelId);
      setRunTarget(null);
      open(modelsLocation("runs", modelId, { collection: "new", resourceId: modelId }));
    } catch (error) {
      if (liveLaunchScope.current === launchScope) setRunSetupError(error);
    } finally { setStartingRun(false); }
  }
  function finishRunEditor() {
    if (training.launchRequest) training.onLaunchHandled(training.launchRequest.id);
    open(modelsLocation("runs", route?.modelId ?? null));
  }
  const scopedState = useMemo(() => modelScopedResources(state, route?.modelId ?? null), [state, route?.modelId]);
  const newRun = route?.page === "runs" && route.collection === "new";
  const runModel = newRun ? models.find((model) => model.id === route.resourceId) : null;
  const unavailable = (message: string, back = () => open(modelsLocation(route?.page ?? "models"))) => <div className="labs-table-empty" role="status"><p>{message}</p><button className="training-button secondary" type="button" onClick={back}>Return to {route ? MODELS_PAGE_LABELS[route.page] : "Models"}</button></div>;
  let page: ReactNode;
  // These collections use the active workspace account directly. Training state belongs to the Models console.
  if (projectScope.loading || (workspaceChanged && !usesWorkspaceInventory)) page = <p role="status">Loading workspace…</p>;
  else if (route && ["runs", "versions"].includes(route.page) && route.resourceId && (!props.account || !profileView.payload || (!route.resourceId.startsWith("hosted-run:") && training.training.loading))) page = <p role="status">Loading training run…</p>;
  else if (!route) page = unavailable("This Models location is unavailable.");
  else if (route.page === "home") {
    const teamId = training.workspaceTeamId, actorId = props.account?.profile?.id;
    page = profileView.connection && teamId && actorId && props.account?.apiBaseUrl ? <ConnectedOverview key={resultsScope} connection={profileView.connection} teamId={teamId} actorId={actorId} accountKey={workspaceKey} apiOrigin={props.account.apiBaseUrl} profileId={profileId} projectId={route.projectId ?? null}
      training={training.training} onNavigate={open} /> : (
      <main className="evaluation-workspace connected-overview">
        <div className="connected-overview-content">
          <ModelProjectPageHeader title="Overview" description="Create drafts and work with resources on this device." />
          <div className="model-build-actions">
            <button type="button" className="training-button secondary" onClick={() => open(modelsLocation("models"))}>Models</button>
            <button type="button" className="training-button secondary" onClick={() => open(modelsLocation("tasksets"))}>Local datasets</button>
          </div>
          <RegisteredProjectFolders />
        </div>
      </main>
    );
  }
  else if (route.page === "inbox") page = <InboxRoute connection={profileView.connection} teamId={training.workspaceTeamId ?? null} actorId={props.account?.profile?.id ?? null} route={route} onNavigate={open} onSidebarControl={active ? props.onEvaluationSidebarControl : undefined} />;
  else if (["datasets", "graders", "experiments"].includes(route.page)) {
    page = <WorkspaceInventoryRoute
      account={props.account}
      resourceSessions={props.resourceSessions}
      onOpenResourceChat={props.onOpenResourceChat}
      onOpenRunConversation={props.onOpenRunConversation}
      onEvaluationSidebarControl={active ? props.onEvaluationSidebarControl : undefined}
      profileView={profileView}
      workspaceId={training.workspaceTeamId ?? null}
      workspaceKey={workspaceKey}
      route={route}
      navigate={open}
      onResourceName={reportHostedResourceName}
    />;
  }
  else if (route.page === "runs" && isNativeTrainingResource(route.resourceId)) page = <HostedEvaluationWorkspace key={`${workspaceKey}:${route.modelId}`} connection={profileView.connection} teamId={training.workspaceTeamId ?? null} actorId={props.account?.profile?.id ?? null} accountKey={`${props.account?.apiBaseUrl ?? ""}:${props.account?.activeProfile?.handle ?? ""}`}
    apiBaseUrl={props.account?.apiBaseUrl}
    modelProjectId={state?.modelProjects.find(model => model.id === route.modelId)?.hosted?.projectId ?? null}
    route={{ ...route, page: "experiments", modelId: null, area: "console" }}
    onNavigate={next => open(next.page === "experiments" && (!next.resourceId || isNativeTrainingResource(next.resourceId)) ? { ...next, page: "runs", modelId: route.modelId, executionLocation: undefined } : next)}
    onResourceName={reportHostedResourceName} onSidebarControl={active ? props.onEvaluationSidebarControl : undefined} onLocalDatasets={() => open(modelsLocation("tasksets"))} onOpenWork={props.onOpenRunConversation} />;
  else if (route.page === "runs" && route.resourceId?.startsWith("hosted-policy:") && projectScope.projectKey) {
    page = unavailable("This policy is unavailable in the selected project.");
  }
  else if (route.page === "runs" && route.resourceId?.startsWith("hosted-policy:")) {
    const teamId=training.workspaceTeamId,actorId=props.account?.profile?.id;
    page=profileView.connection&&teamId&&actorId?<HostedTrainingPolicyRoute key={`${workspaceKey}:${route.resourceId}`} connection={profileView.connection} teamId={teamId} actorId={actorId} projectId={route.projectId??null} policyId={route.resourceId.slice(14)}
      onOpenJob={id=>open(modelsLocation("runs",null,{resourceId:`hosted-run:${id}`,projectId:route.projectId}))} onOpenExperiment={id=>open(modelsLocation("experiments",null,{resourceId:id,projectId:route.projectId}))}/>:unavailable("Sign in and select a workspace to open this policy.");
  }
  else if (route.page === "runs" && route.resourceId?.startsWith("hosted-run:")) {
    const teamId = training.workspaceTeamId, actorId=props.account?.profile?.id;
    const selectedTrainingProject = projectScope.projectKey?.startsWith("training:") ? projectScope.projectKey.slice("training:".length) : null;
    const projectId = selectedTrainingProject ?? route.projectId ?? null;
    page = projectScope.projectKey && (!selectedTrainingProject || route.projectId && route.projectId !== selectedTrainingProject)
      ? unavailable("This training run is unavailable in the selected project.")
      : profileView.connection && teamId && actorId ? <HostedTrainingRunRoute key={`${workspaceKey}:${projectId}:${route.resourceId}`} connection={profileView.connection} teamId={teamId} actorId={actorId} projectId={projectId} jobId={route.resourceId.slice(11)} accountKey={workspaceKey} loadModel={async id => (await training.training.actions.pullHostedModelProject(id))?.project.id ?? null} diagnostics={route.detailTab==="diagnostics"} onDiagnostics={value=>open({...route,detailTab:value?"diagnostics":"details"})} onOpenExperiment={id => open(modelsLocation("experiments",null,{resourceId:id,projectId}))} /> : unavailable("Sign in and select a workspace to open this training run.");
  }
  else if (route.modelId && !state) page = <p role="status">Loading model…</p>;
  else if (route.modelId && !selected && training.training.loading) page = <p role="status">Loading model…</p>;
  else if (route.page === "models" && route.modelId && !selected) page =
    missingModel && checkedModel?.key === missingModel && !checkedModel.ok
      ? <button type="button" className="training-button secondary" onClick={() => void refreshInventory().then(result => setCheckedModel({ key: missingModel, ok: Boolean(result) }))}>Retry loading models</button>
      : <p role="status">Loading models…</p>;
  else if (route.modelId && !selected) page = projectScope.loading ? <p role="status">Loading project models…</p>
    : unavailable(projectScope.projectKey
      ? "This model is unavailable in this project. Choose Manage project to link a model, or Home to browse the workspace."
      : "This model is not available in the active profile and team.");
  else if (projectScope.projectKey && route.collection === "drafts" && route.resourceId &&
      (route.page === "tasksets" || route.page === "tasks") && !state?.tasksetDrafts.some(draft => draft.id === route.resourceId)) {
    page = unavailable("This draft is unavailable in the selected project.");
  }
  else if (route.page === "get-started") {
    page = <div className="labs-flat-body"><ModelStarterCatalog key={workspaceKey} cacheScope={starterCacheScope} actions={training.training.actions} onSelect={(preview) => { setStarterPreview(preview); setEditingModelId(null); setModelCreateOpen(true); }} onImport={setImportSource} onCreate={() => { setStarterPreview(null); setEditingModelId(null); setModelCreateOpen(true); }} /></div>;
  } else if (newRun && !runModel) {
    page = unavailable("The target model for this run setup is unavailable.");
  } else if (route.page === "tasks") {
    page = route.collection === "drafts" ? <TasksetDraftEditor key={`${workspaceKey}:${route.resourceId}`} draftId={route.resourceId} defaultModel={training.defaultModel} modelProjectId={route.modelId} training={training.training} onBack={() => openTaskset(null)} onOpenChat={openTasksetChat} onPublished={openPublishedTaskset} />
      : <LabTasksPage key={`${workspaceKey}:${route.modelId ?? "all"}`} state={state} training={training.training} modelId={route.modelId} collectionId={route.resourceId} query={route.query} after={route.after}
        onSearch={query => open({ ...route, query, after: null })} onPage={after => open({ ...route, after })} onCollection={resourceId => open({ ...route, resourceId, after: null })} onAdd={() => setImportSource("source")} onOpenDraft={id => open(modelsLocation("tasks", route.modelId, { collection: "drafts", resourceId: id }))} />;
  } else if (route.page === "labeling") {
    page = <LearningReviewPage key={workspaceKey} client={learningClient} allowsId={projectRefs ? id => projectRefs.evidence.has(id) : undefined} selectedId={route.resourceId} after={route.after} sourceId={route.sourceId} onClearSource={() => open({ ...route, sourceId: null, resourceId: null, after: null })} onSelect={id => open(modelsResourceLocation(route, id))} onPage={after => open({ ...route, after })} onBatches={() => open(modelsLocation("tasksets", route.modelId, { collection: "batches" }))} />;
  } else if (route.page === "tasksets") {
    page = <><ModelsLocalViews route={route} views={[["default", "Tasksets"], ["formats", "Task formats"], ["batches", "Approved batches"]]} />{route.collection === "formats" ? <LearningTaskFormatsPage key={workspaceKey} client={learningClient} allowsId={projectRefs ? id => projectRefs.definitions.has(id) : undefined} selectedId={route.resourceId} after={route.after} onSelect={(id) => open(modelsResourceLocation(route, id))} onPage={(after) => open({ ...route, after })} onReview={(id) => open(modelsLocation("evaluations", route.modelId, { collection: "review", resourceId: id }))} /> : route.collection === "batches" ? <LearningBatchesPage key={workspaceKey} client={learningClient} allowsId={projectRefs ? id => projectRefs.batches.has(id) : undefined} selectedId={route.resourceId} after={route.after} onSelect={(id) => open(modelsResourceLocation(route, id))} onPage={(after) => open({ ...route, after })} onAttach={route.modelId ? attachBatch : undefined} onTrain={async (batch) => { const taskset = await training.training.actions.prepareLearningBatch(batch.id); if (!taskset) throw new Error("The batch could not be prepared. Check the training error for details."); startRun(taskset.id); }} /> : route.collection === "drafts" ? <TasksetDraftEditor
      key={`${workspaceKey}:${route.resourceId}`} draftId={route.resourceId} defaultModel={training.defaultModel} modelProjectId={route.modelId}
      training={training.training} onBack={() => openTaskset(null)} onOpenChat={openTasksetChat} onPublished={openPublishedTaskset}
    /> : <LabDatasetsPage
      defaultModel={training.defaultModel} detailTab={route.detailTab as TasksetDetailTab | null} modelProjectId={route.modelId}
      runs={createImprove.runs} selectedId={route.resourceId} state={state} training={training.training}
      onDetailTabChange={(tab) => open(modelsResourceLocation(route, route.resourceId, tab))} onSelectedIdChange={openTaskset}
      onImproveInChat={openTasksetChat} onCreateTaskset={() => setImportSource("source")}
      onReviewBatch={(id) => open(modelsLocation("evaluations", route.modelId, { collection: "review", resourceId: id }))}
      onOpenDraft={(id) => open(modelsLocation("tasksets", route.modelId, { collection: "drafts", resourceId: id }))}
      onOpenFiles={(id) => { training.onSelectedTasksetIdChange(id); training.onOpenTasksetFiles(); }} onToast={toast} onTrainModel={startRun}
    />}</>;
  } else if (route.page === "rewards") {
    page = <><ModelsLocalViews route={route} views={[["default", "Reusable Rewards"], ["combined", "Combined Rewards"], ["scorers", "Taskset graders"]]} />{route.collection === "scorers" ? <LabScoringPage busy={training.training.busyAction === "create-scorer"} defaultModel={training.defaultModel} onOpenTaskset={openTaskset} onCreateScorer={createScorer} onSelectedScorerIdChange={(id) => open(modelsResourceLocation(route, id))} selectedScorerId={route.resourceId} providerSettings={training.providerSettings} state={scopedState} /> : route.collection === "combined" ? <LearningCombinedRewardsPage key={workspaceKey} client={learningClient} allowsId={projectRefs ? id => projectRefs.bindings.has(id) : undefined} selectedId={route.resourceId} after={route.after} onSelect={(id) => open(modelsResourceLocation(route, id))} onPage={(after) => open({ ...route, after })} /> : <LearningRewardsPage key={workspaceKey} client={learningClient} selectedId={route.resourceId} after={route.after} onSelect={(id) => open(modelsResourceLocation(route, id))} onPage={(after) => open({ ...route, after })} />}</>;
  } else if (route.page === "evaluations") {
    page = <>
      {route.collection === "review" ? <LearningReviewPage key={workspaceKey} client={learningClient} allowsId={projectRefs ? id => projectRefs.evidence.has(id) : undefined} selectedId={route.resourceId} after={route.after} sourceId={route.sourceId} onClearSource={() => open({ ...route, sourceId: null, resourceId: null, after: null })} onSelect={(id) => open(modelsResourceLocation(route, id))} onPage={(after) => open({ ...route, after })} onBatches={() => open(modelsLocation("tasksets", route.modelId, { collection: "batches" }))} /> : route.collection === "comparisons" ? <LabHumanReviewsPage key={`${workspaceKey}:${route.modelId ?? "all"}`} defaultModel={training.defaultModel} onOpenSeries={(id) => open(modelsLocation("runs", route.modelId, { collection: "series", resourceId: id }))} onToast={toast} onSelectedTasksetIdChange={(id) => open(modelsResourceLocation(route, id))} selectedTasksetId={route.resourceId} state={scopedState} training={training.training} /> : <LabEvaluationsPage
        detailTab={route.detailTab as EvaluationDetailTab | null} modelProjectId={route.modelId}
        onDetailTabChange={(tab) => open(modelsResourceLocation(route, route.resourceId, tab))} onSelectedEvaluationIdChange={(id) => open(modelsResourceLocation(route, id))}
        selectedEvaluationId={route.resourceId} state={state} training={training.training} onToast={toast}
      />}
    </>;
  } else if (route.page === "serving") {
    page = route.projectId && projectScope.projectKey !== `training:${route.projectId}`
      ? unavailable("This project is unavailable for Serving.")
      : <LabServingPage connection={profileView.connection} teamId={training.workspaceTeamId ?? null} actorId={props.account?.profile?.id ?? null} accountKey={modelCatalogScope} profileId={profileId} modelProjectId={route.modelId} />;
  } else if (route.page === "runs" && route.collection === "series") {
    page = <>
      <LabModelComparisonsPage connection={profileView.connection} state={scopedState} training={training.training} selectedSeriesId={route.resourceId} selectedEntryId={route.detailTab}
        onSelectedSeriesIdChange={(id) => open(modelsResourceLocation(route, id))} onSelectedEntryIdChange={(id, entryId) => open(modelsResourceLocation(route, id, entryId))}
        onOpenEvaluation={(id) => open(modelsLocation("evaluations", route.modelId, { resourceId: id }))} onOpenProject={(id) => open(modelsLocation("models", id))}
        onOpenTaskset={openTaskset} onOpenRun={(_modelId, id) => open(modelsLocation("runs", route.modelId, { resourceId: `model-run:${id}` }))}
        onOpenVersion={(_modelId, id) => open(modelsLocation("versions", route.modelId, { resourceId: `version:${id}` }))} onToast={toast}
      />
    </>;
  } else if (route.page === "models" && !route.modelId) {
    page = <LabModelsPage activeProfileId={profileId} expectedTeamId={training.workspaceTeamId ?? null} hostedScope={props.account?.state === "signed_in" ? modelCatalogScope : null} hostedApiOrigin={props.account?.apiBaseUrl ?? null} items={models} loading={training.training.loading && !models.length} runs={createImprove.runs} state={state} training={training.training}
      connection={profileView.connection} actorId={props.account?.profile?.id ?? null}
      query={route.query} onSearch={query => { void navigateModelsRoute({ ...route, query, after: null }, "replace"); }}
      onCompare={() => open(modelsLocation("runs", null, { collection: "series" }))} onPulled={name => toast(`${name} pulled.`, "success")}
      onOpened={(id) => open(modelsLocation("models", id))}
      onOpenRun={(id, runKey) => open(modelsLocation("runs", id, { area: "console", resourceId: runKey }))}
      onSelect={(key) => { const model = models.find((model) => model.key === key); if (model) open(modelsLocation("models", model.id)); }} onUseModel={useModel} onConfigure={(id) => { props.onResearchSetup?.(); setStarterPreview(null); setEditingModelId(id); setModelCreateOpen(true); }}
    />;
  } else if ((route.page === "runs" || (route.page === "versions" && !route.modelId)) && (!route.resourceId || newRun)) {
    const runs = <>
      <ModelsAggregatePage embedded={route.page === "runs" && Boolean(route.modelId)} modelId={route.modelId} page={route.page} state={scopedState} models={route.modelId ? models.filter((model) => model.id === route.modelId) : models} runs={createImprove.runs} query={route.query} after={route.after}
        onOpenModel={id => open(modelsLocation("runs", id, { area: "console" }))}
        onSearch={(query) => open({ ...route, query, after: null })} onPage={(after) => open({ ...route, after })}
        onOpen={(row) => open(row.ref.startsWith("series:") ? modelsLocation("runs", route.modelId, { collection: "series", resourceId: row.ref.slice(7) }) : modelsResourceLocation(route, row.ref))} onNewRun={() => startRun()} onNewComparison={() => setComparisonCreateOpen(true)}
      />
    </>;
    const project = state?.modelProjects.find(model => model.id === route.modelId);
    page = route.page === "runs" && project && profileView.connection
      ? <ModelTrainingWorkspace key={`${workspaceKey}:${project.id}`} model={project} connection={profileView.connection} accountKey={workspaceKey} onNavigate={open} startingRun={startingRun} onNewRun={() => void startRun()}>{runs}</ModelTrainingWorkspace>
      : runs;
  } else {
    const ownerId = modelResourceOwner(route, state);
    const owner = models.find((model) => model.id === ownerId) ?? null;
    page = !owner && training.training.loading ? <p role="status">Loading training run…</p> : owner ? <>
      <ModelsResourceDetail key={`${workspaceKey}:${owner.id}:${route.page}`} accountKey={workspaceKey} props={props} model={owner} profile={profile} runs={createImprove.runs} route={route} />
    </> : unavailable("This resource is unavailable in the active workspace.", () => open(modelsLocation(route.page, route.modelId)));
  }
  return <LabsView>
    {route && (route.page === "runs" || route.page === "evaluations" || (route.page === "experiments" && route.resourceId && route.collection !== "drafts" && !["overview","configuration","versions"].includes(route.detailTab ?? ""))) &&
      <div className="inspection-actions results-return"><button onClick={() => open(modelsLocation("experiments", null, { area: route.area, projectId: route.projectId, collection: "results", query: route.query }))}>← All runs</button></div>}
    {hostedRefreshError ? <ErrorToast error={hostedRefreshError} /> : null}
    {route && !route.modelId && (route.page === "runs" || route.page === "evaluations") ? <ModelsRunViews route={route} /> : null}
    <ResultsHistoryMemory.Provider value={resultsMemory}>
      {page}
    </ResultsHistoryMemory.Provider>
    {active && newRun && runModel ? <ModelRunEditorPage
      key={`${workspaceKey}:${runModel.id}`} connection={profileView.connection} initialModelId={runModel.id} initialName={runModel.name}
      initialObjective={training.launchRequest?.initialModelId === runModel.id ? training.launchRequest.objective ?? runModel.description : runModel.description}
      initialTasksetId={training.launchRequest?.initialModelId === runModel.id ? training.launchRequest.initialTasksetId : undefined}
      initialLearnedPreferenceReward={training.launchRequest?.initialModelId === runModel.id ? training.launchRequest.learnedPreferenceReward : null} profileId={profileId} training={training.training}
      onCancel={finishRunEditor} onSaved={finishRunEditor}
      onFinished={async (modelId) => { if (training.launchRequest) training.onLaunchHandled(training.launchRequest.id); await createImprove.refresh(); open(modelsLocation("runs", modelId)); }}
      onOpenProviderSettings={training.onOpenProviderSettings}
      renderDatasetBuilder={(onCreated, onUseExisting, closeRef) => <TasksetDraftEditor closeRef={closeRef} defaultModel={training.defaultModel} modelProjectId={runModel.id} training={training.training} onBack={onUseExisting} onOpenChat={openTasksetChat} onPublished={onCreated} onUseExistingTaskset={onUseExisting} />}
    /> : null}
    {needsFullState && (!state || state.projection === "models") ? <CreationDialog ariaLabel="Loading model setup" className="labs-creation-status-dialog" onClose={() => { setModelCreateOpen(false); setComparisonCreateOpen(false); setImportSource(null); }}><p role="status">Loading model setup…</p><button className="training-button secondary" type="button" onClick={() => void training.training.refresh()}>Retry</button></CreationDialog> : null}
    {comparisonCreateOpen && scopedState && scopedState.projection !== "models" ? <LabComparisonSeriesCreateDialog busy={Boolean(training.training.busyAction)} profileId={scopedState.profileId} state={scopedState} onClose={() => setComparisonCreateOpen(false)} onCreate={async (series) => { const saved = await training.training.actions.saveComparisonSeries(series); if (!saved) return false; setComparisonCreateOpen(false); open(modelsLocation("runs", route?.modelId ?? null, { collection: "series", resourceId: saved.id })); return true; }} /> : null}
    {modelCreateOpen && state && state.projection !== "models" ? <LabModelCreateDialog connection={profileView.connection} key={`${workspaceKey}:${editingModelId ?? starterPreview?.starter.contentHash ?? "new"}`} starter={starterPreview ? { preview: starterPreview, profileId } : null} project={state?.modelProjects.find((project) => project.id === editingModelId) ?? null} tasksets={labModelTasksets(state).filter((taskset) => taskset.profileId === profileId)} learningClient={learningClient} baseModelCandidates={state?.baseModelCandidates ?? []} busy={training.training.busyAction === "save-model-project" || training.training.busyAction === "create-model-from-starter"} initialName={nextModelName(state?.modelProjects ?? [])} onClose={() => setModelCreateOpen(false)} onCheck={(input) => input.starterRequest ? training.training.actions.checkModelStarter(input.starterRequest) : training.training.actions.checkModelProject(modelConfiguration(input), input.expectedRevision)} onCreate={createModel} onSaved={() => { setModelCreateOpen(false); setEditingModelId(null); setStarterPreview(null); if (savedModelId.current) open(modelsLocation("runs", savedModelId.current, { area: "console" })); }} onManageModels={training.onOpenTrainingSettings} renderTasksetBuilder={(onPublished, onClose, closeRef) => <TasksetDraftEditor closeRef={closeRef} defaultModel={training.defaultModel} training={training.training} onBack={onClose} onPublished={onPublished} />} /> : null}
    {importSource === "source" ? <DatasetSourcePickerDialog onClose={() => setImportSource(null)} onSelect={async (source) => {
      if (source === "build") { const draft = await training.training.actions.createTasksetDraft("", route?.modelId); if (!draft) return; setImportSource(null); if (await linkProjectResource({ kind: "dataset", location: "local", id: draft.id })) open(modelsLocation("tasks", route?.modelId ?? null, { collection: "drafts", resourceId: draft.id })); }
      else setImportSource(source);
    }} /> : null}
    {importSource === "huggingface" && state && state.projection !== "models" ? <HuggingFaceDatasetImportDialog onBack={() => setImportSource("source")} onClose={() => setImportSource(null)} onImported={async (id) => { setImportSource(null); await training.training.refresh(); if (await linkProjectResource({ kind: "dataset", location: "local", id })) openTaskset(id); }} onOpenDatasetStorageSettings={training.onOpenDatasetStorageSettings} training={training.training} /> : null}
    {importSource === "upload" || importSource === "hermes" || importSource === "openclaw" ? <CreationDialog ariaLabel="Import tasks" className="labs-rename-dialog labs-model-create-dialog" onClose={() => { if (!intakeBusy.current) setImportSource(null); }}>
      <TaskIntakeForm client={learningClient} initialFormat={importSource === "upload" ? "json" : importSource} onBusyChange={busy => { intakeBusy.current = busy; }} onBack={() => setImportSource("source")}
        onImported={sourceId => { if (priorWorkspace.current !== workspaceKey) return; setImportSource(null); open(modelsLocation("labeling", route?.modelId ?? null, { sourceId })); }}
        onTasks={async ({ preview, files, recordIds, name, signal }) => {
          const retainedFiles = taskIntakeSourceFiles(preview, files);
          let draft = (intakeDraft.current?.previewHash === preview.contentHash ? intakeDraft.current.draft : null) ?? await training.training.actions.createTasksetDraft(name, route?.modelId);
          if (!draft) throw new Error("Could not create the imported task draft.");
          signal.throwIfAborted();
          if (priorWorkspace.current !== workspaceKey) throw new Error("The active workspace changed. Reopen the import in the intended workspace.");
          intakeDraft.current = { previewHash: preview.contentHash, draft };
          const inventory = await training.training.actions.tasksetDraftFiles(draft.id);
          if (!inventory) throw new Error("Could not inspect the imported draft files.");
          for (const file of retainedFiles) {
            signal.throwIfAborted();
            if (inventory.files.some(existing => existing.path === file.path)) {
              const existing = await training.training.actions.tasksetDraftFile(draft.id, file.path);
              if (!existing || existing.file.contentHash !== file.contentHash) throw new Error("A retained import file changed. Import will not overwrite it.");
              continue;
            }
            const updated = await training.training.actions.saveTasksetDraftFile({ draftId: draft.id, expectedDraftRevision: draft.revision,
              path: file.path, expectedFileHash: null, content: file.content });
            if (!updated) throw new Error("Could not retain an import source file. Retry to continue this draft.");
            draft = updated; intakeDraft.current = { previewHash: preview.contentHash, draft: updated };
          }
          signal.throwIfAborted();
          const saved = await training.training.actions.saveTasksetDraft(appendTaskIntake(draft, preview, recordIds));
          if (!saved) throw new Error("The task draft could not be saved. Retry to continue this draft.");
          signal.throwIfAborted();
          if (priorWorkspace.current !== workspaceKey) return;
          intakeDraft.current = { previewHash: preview.contentHash, draft: saved };
          if (!await linkProjectResource({ kind: "dataset", location: "local", id: saved.id, label: saved.name })) return;
          signal.throwIfAborted();
          intakeDraft.current = null;
          setImportSource(null);
          open(modelsLocation("tasks", route?.modelId ?? null, { collection: "drafts", resourceId: saved.id }));
        }} />
    </CreationDialog> : null}
    {runTarget ? <CreationDialog ariaLabel="Choose model for training" className="labs-creation-status-dialog" dismissDisabled={startingRun} onClose={() => setRunTarget(null)}>
      <h2>Train an existing model</h2><p>Choose the model this run will improve.</p>
      <label>Model<DropdownSelect label="Model for training" value={selectedRunTarget} onChange={setSelectedRunTarget} options={[{ value: "", label: "Choose model" }, ...models.map(model => ({ value: model.id, label: model.name }))]} /></label>
      {!models.length ? <p>Create a model from Models before starting a run.</p> : null}
      <div className="model-build-actions"><button className="training-button secondary" type="button" disabled={startingRun} onClick={() => setRunTarget(null)}>Cancel</button><button className="training-button" type="button" disabled={!selectedRunTarget || startingRun} onClick={() => void startRun(runTarget.tasksetId, runTarget.reward, selectedRunTarget)}>Continue</button></div>
    </CreationDialog> : null}
  </LabsView>;
}

function ModelsLocalViews({ route, views }: { route: ModelsRoute; views: Array<[ModelsRoute["collection"], string]> }) {
  return <nav className="taskset-draft-tabs" aria-label={`${MODELS_PAGE_LABELS[route.page]} views`}>{views.map(([collection, label]) => <button type="button" key={collection} aria-current={route.collection === collection ? "page" : undefined} className={route.collection === collection ? "active" : undefined} onClick={() => { void navigateModelsRoute(modelsLocation(route.page, route.modelId, { collection })); }}>{label}</button>)}</nav>;
}

function ModelsRunViews({ route }: { route: ModelsRoute }) {
  const views = [["runs", "default", "Training"], ["evaluations", "results", "Evaluations"], ["runs", "series", "Experiments"], ["evaluations", "comparisons", "Comparison review"]] as const;
  return <nav className="taskset-draft-tabs" aria-label="Run views">{views.map(([page, collection, label]) => <button type="button" key={label} className={route.page === page && route.collection === collection ? "active" : undefined} aria-current={route.page === page && route.collection === collection ? "page" : undefined} onClick={() => { void navigateModelsRoute(modelsLocation(page, route.modelId, { collection })); }}>{label}</button>)}</nav>;
}
