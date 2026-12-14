import { ResearchPanelLifetime } from "../labs/DraftNavigationBoundary";
import { PanelLoading, PanelMessage } from "../common/PanelState";
import { lazy, Suspense, useCallback, useContext, useState, type ComponentProps } from "react";
import type { Session } from "@openpond/contracts";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { useTraining } from "../../hooks/useTraining";
import { useLabAgentAuthoring } from "../../hooks/useLabAgentAuthoring";
import type { normalizePreferences } from "../../lib/app-models";
import type { DesktopRoute, ModelsRoute } from "../labs/lab-primary-tab-state";
import { trainingStateProjection } from "../labs/models-route";
import { navigateModelsRoute } from "../labs/lab-primary-tab-state";
import { ResearchCardClear } from "../labs/ResearchCardBack";
import { ReportWorkspaceInspection, type WorkspaceInspection } from "../labs/workspace/workspace-relations";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useQuery } from "@tanstack/react-query";
import { learningConnectionScope } from "../../lib/query-scope";
import { CatalogVisibility } from "../labs/workspace/catalog-visibility";
import { ResultChatTarget } from "../labs/workspace/ResultTaskHandoff";
import { DismissProjectWorkspaceSelection, ProjectWorkspaceChatTarget, ProjectWorkspaceSelection } from "../labs/ProjectWorkspaceReference";
import { useOpenProjectWorkspaceReference } from "../labs/use-open-project-workspace-reference";
import { ResearchResultsFocus, type BenchmarkResultsFocus, type LocalHistoryFocus } from "../labs/workspace/research-results-focus";
import type { TrainingLaunchRequest } from "../training/training-workspace-types";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { toolForModelRoute, workspaceTool, type WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { DockedMainBody } from "./DockedMainBody";
import { LabsRoute } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

const ArchitecturePane = lazy(() => import("../labs/ArchitecturePane"));

type LabRouteProps = ComponentProps<typeof LabsRoute>;
type CandidateReview = Pick<
  LabRouteProps,
  "candidateReview" | "onCandidateReviewChange" | "onOpenCandidateFiles"
>;

type Props = {
  pane: MainPaneProps;
  dockedModelRoutes: Partial<Record<WorkspaceToolId, ModelsRoute>>;
  activeDockRoute: DesktopRoute | null;
  workspaceHidden?: boolean;
  forgetModelRoute: (tool: WorkspaceToolId, route: ModelsRoute) => void;
  onResearchSetup: (tool: "models" | "benchmarks") => void;
  liveSessionId: string | null;
  selectedNativeSession: Session | null;
  activeTrainingTasksetId: string | null;
  onSelectedTrainingTasksetIdChange: (id: string | null) => void;
  onSelectedTrainingJobIdChange: (id: string | null) => void;
  trainingPreferences: ReturnType<typeof normalizePreferences>["training"];
  onUseAgent: LabRouteProps["onUseAgent"];
  onSkillSelectionChange: LabRouteProps["onSkillSelectionChange"];
  onSkillCommand: (command: string, provider?: MainPaneProps["activeProvider"]) => void;
  candidateReview: CandidateReview;
};

export function DockedResearchPanes({
  pane,
  dockedModelRoutes,
  activeDockRoute,
  workspaceHidden,
  forgetModelRoute,
  onResearchSetup,
  liveSessionId,
  selectedNativeSession,
  activeTrainingTasksetId,
  onSelectedTrainingTasksetIdChange,
  onSelectedTrainingJobIdChange,
  trainingPreferences,
  onUseAgent,
  onSkillSelectionChange,
  onSkillCommand,
  candidateReview,
}: Props) {
  const {
    activeModel,
    activeProvider,
    answerCreateImproveQuestion,
    applyCreateImproveCandidate,
    approveCreateImproveRun,
    bootstrap,
    cancelCreateImproveRun,
    codexPermissionMode,
    codexReasoningEffort,
    connection,
    labCloseDetailKind,
    labCloseDetailRequestId,
    onBeginNewChatWithModel,
    onError,
    onEvaluationSidebarControl,
    onLabDetailOpenChange,
    onOpenBenchmarkSetup,
    onOpenDatasetStorageSettings,
    onOpenProviderSettings,
    onOpenRightChatForSession,
    onOpenSession,
    onOpenTrainingSettings,
    onPayload,
    onShowFilesPanel,
    onTrainingDetailTasksetIdChange,
    openCreateImprovePullRequest,
    pauseCreateImproveRun,
    reconcileCreateImprovePullRequest,
    rejectCreateImproveCandidate,
    resourceWorkspaceId,
    resumeCreateImproveRun,
    reviseCreateImproveRun,
    showToast,
    trainingDetailTasksetId,
    trainingSessions,
    view,
  } = pane;
  const dock = useWorkspaceDock();
  const project = useProjectLearningScope();
  const memberships = useProjectMemberships();
  const reportWorkspaceInspection = useContext(ReportWorkspaceInspection);
  const [inspection, setInspection] = useState<{ key: string; value: WorkspaceInspection } | null>(null);
  const inspectionKey = JSON.stringify([memberships.owner, project.projectKey]);
  const reportInspection = useCallback((value: WorkspaceInspection) => {
    setInspection(current => current?.key === inspectionKey && JSON.stringify(current.value) === JSON.stringify(value)
      ? current : { key: inspectionKey, value });
    reportWorkspaceInspection?.(value);
  }, [inspectionKey, reportWorkspaceInspection]);
  const [localHistoryBenchmark, selectLocalHistoryBenchmark] = useState<LocalHistoryFocus | null>(null);
  const [benchmarkName, setBenchmarkName] = useState<{ id: string; name: string } | null>(null);
  const reportBenchmarkName = useCallback((id: string, name: string) => {
    setBenchmarkName(current => current?.id === id && current.name === name ? current : { id, name });
  }, []);
  const labRoutes = (
    [
      "models",
      "architecture",
      "benchmarks",
      "datasets",
      "graders",
      "results",
      "inbox",
    ] as const
  ).map((tool) => {
    const fallback = workspaceTool(tool).route;
    return [
      tool,
      dockedModelRoutes[tool] ?? (fallback?.kind === "models" ? fallback.route : null),
    ] as const;
  });
  const visibleTraining = trainingStateProjection(...labRoutes.flatMap(([tool, route]) =>
    !workspaceHidden && dock.isVisible(tool) ? [route] : [],
  ));
  // Keep model links available to the chat without hydrating a hidden editor.
  const needsLibrary = labRoutes.some(([tool, route]) => dock.isOpen(tool) && trainingStateProjection(route));
  const dockedTraining = useTraining({
    connection,
    profileId: bootstrap?.profile.activeProfile ?? "default",
    projection: visibleTraining ?? "models",
    enabled: needsLibrary,
    visible: Boolean(visibleTraining),
  });
  const { chatTarget, clearSelection, selection, modelScope } = useOpenProjectWorkspaceReference(pane, liveSessionId, selectedNativeSession, dockedTraining);
  const [trainingLaunchRequest, setTrainingLaunchRequest] = useState<TrainingLaunchRequest | null>(
    null,
  );
  const modelId = modelScope?.modelId ?? (dock.isOpen("models") ? dockedModelRoutes.models?.modelId : null);
  const selectedModel = dockedTraining.payload?.modelProjects.find(model => model.id === modelId);
  const hostedModel = selectedModel?.hosted;
  const verifiedHostedId = hostedModel?.teamId === resourceWorkspaceId &&
    hostedModel?.apiOrigin === bootstrap?.account?.apiBaseUrl ? hostedModel?.projectId : undefined;
  const model = selectedModel && (project.directlyAllows("model", "local", selectedModel.id) ||
    project.directlyAllows("model", "hosted", verifiedHostedId)) ? selectedModel : null;
  const benchmarkRoute = dockedModelRoutes.benchmarks;
  const benchmarkId = dock.isOpen("benchmarks") ? benchmarkRoute?.resourceId : null;
  const currentBenchmark: BenchmarkResultsFocus | null = benchmarkId ? {
    id: benchmarkId, name: benchmarkName?.id === benchmarkId ? benchmarkName.name : benchmarkId,
    location: benchmarkRoute?.executionLocation ?? "hosted",
  } : dock.isOpen("benchmarks") ? localHistoryBenchmark : null;
  const modelFocus = model
    ? { ids: verifiedHostedId ? [model.id, verifiedHostedId] : [model.id], name: project.deviceModelName(verifiedHostedId) ?? model.name } : null;
  const benchmarkFocus = modelScope ? null : currentBenchmark;
  const verifiedBenchmark = benchmarkFocus && inspection?.key === inspectionKey &&
    inspection.value.route.resourceId === benchmarkFocus.id &&
    (inspection.value.route.executionLocation ?? "hosted") === benchmarkFocus.location ? inspection.value : null;
  const benchmarkLinks = verifiedBenchmark?.benchmark?.links ?? verifiedBenchmark?.links ?? [];
  const benchmarkDataset = benchmarkLinks.find(link => link.route.page === "datasets")?.dataset;
  const retainedInputs = benchmarkFocus?.location === "retained" ? memberships.retainedEvaluations?.find(run => run.panelHash === benchmarkFocus.id) : null;
  const modelSetup = modelFocus && model?.trainingSetup;
  const modelDatasets = modelSetup ? [modelSetup.tasksetRef, modelSetup.evaluationTasksetRef].flatMap(pin => pin ? [pin] : []) : [];
  const bindingRef = modelSetup ? modelSetup.rewardBindingRef : null;
  // This shell also owns chat-to-research navigation. Keep it mounted, but
  // load the learning SDK only when a visible grader needs its binding.
  const graderConnection = !workspaceHidden && dock.isVisible("graders") && project.projectKey ? connection : null;
  const scope = bootstrap?.profile.activeProfile ?? "default";
  const { data: binding } = useQuery({
    queryKey: [...learningConnectionScope(graderConnection, scope), "resource", "binding", bindingRef?.id ?? null, bindingRef?.revision ?? "latest"],
    enabled: Boolean(graderConnection && bindingRef?.id),
    queryFn: async ({ signal }) => {
      if (!graderConnection || !bindingRef) return null;
      const { createLearningClient } = await import("../labs/learning/useLearningResources");
      signal.throwIfAborted();
      return createLearningClient(graderConnection, scope).get("binding", bindingRef.id, bindingRef.revision, { signal });
    },
  });
  const modelGraders = binding && bindingRef && binding.id === bindingRef.id &&
    binding.revision === bindingRef.revision && binding.contentHash === bindingRef.contentHash
    ? binding.sources.map(source => source.reward) : [];
  const datasetPins = benchmarkDataset ? [benchmarkDataset] : retainedInputs ? [{ id: retainedInputs.tasksetId,
    revision: retainedInputs.tasksetRevision, contentHash: retainedInputs.tasksetHash }] : modelDatasets;
  const graderPins = verifiedBenchmark ? benchmarkLinks.flatMap(({ route }) => route.page === "graders" && route.resourceId && route.revision && route.contentHash
    ? [{ id: route.resourceId, revision: route.revision, contentHash: route.contentHash }] : []) : modelGraders;
  const selectedTool = selection ? toolForModelRoute(selection.route) : null;
  const activeChatModel = Boolean(modelScope || selection?.reference.kind === "model" && modelFocus?.ids.includes(selection.reference.id));
  const activeChatBenchmark = selection?.reference.kind === "benchmark" && selection.reference.id === benchmarkFocus?.id;
  const [ignored, setIgnored] = useState<Partial<Record<WorkspaceToolId | "results-model" | "results-benchmark", string>>>({});
  const filterKey = JSON.stringify([inspectionKey, modelScope?.request, modelFocus?.ids, benchmarkFocus?.location, benchmarkFocus?.id]);
  const filterModels = Boolean(modelScope && modelFocus && ignored.models !== filterKey);
  const filterDatasets = datasetPins.length > 0 && ignored.datasets !== filterKey;
  const filterGraders = Boolean(datasetPins.length || graderPins.length) && ignored.graders !== filterKey;
  const clearModel = () => setIgnored(current => ({ ...current, "results-model": filterKey }));
  const clearBenchmark = () => setIgnored(current => ({ ...current, "results-benchmark": filterKey }));
  function clearCard(tool: WorkspaceToolId, route: ModelsRoute, direct: boolean) {
    setIgnored(current => ({ ...current, [tool]: filterKey }));
    if (tool === "benchmarks") selectLocalHistoryBenchmark(null);
    if (!direct && tool !== "models" && tool !== "benchmarks") return;
    if (direct) clearSelection();
    const root = workspaceTool(tool).route;
    if (root?.kind === "models") void navigateModelsRoute({ ...root.route, area: route.area, projectId: route.projectId, query: route.query });
  }
  const { createAgentFromLab, improveAgentFromLab } = useLabAgentAuthoring({
    activeModel,
    activeProvider,
    bootstrap,
    codexPermissionMode,
    codexReasoningEffort,
    connection,
    onOpenRightChatForSession,
    onPayload,
  });
  const resultChatTarget =
    liveSessionId &&
    selectedNativeSession &&
    resourceWorkspaceId &&
    !selectedNativeSession.metadata?.nativeReadOnlyReason &&
    (!selectedNativeSession.cloudTeamId ||
      selectedNativeSession.cloudTeamId === resourceWorkspaceId)
      ? {
          sessionId: liveSessionId,
          title: selectedNativeSession.title || "current chat",
          teamId: resourceWorkspaceId,
          projectId:
            selectedNativeSession.cloudProjectId ?? selectedNativeSession.localProjectId ?? null,
          reveal: () => dock.reveal("chat"),
        }
      : null;
  const migratedRoute = activeDockRoute?.kind === "models_unavailable" ? activeDockRoute : null;
  return (
    <ResearchResultsFocus.Provider value={{
      model: modelFocus, localHistoryBenchmark, selectLocalHistoryBenchmark, reportBenchmarkName,
      benchmark: benchmarkFocus, clearModel, clearBenchmark, datasetPins, graderPins, filterDatasets, filterGraders, filterModels,
      filterResults: ignored.results !== filterKey,
      resultsModel: ignored["results-model"] !== filterKey ? modelFocus : null,
      resultsBenchmark: ignored["results-benchmark"] !== filterKey ? benchmarkFocus : null,
    }}>
    <DismissProjectWorkspaceSelection.Provider value={clearSelection}>
    <ProjectWorkspaceSelection.Provider value={selection}>
    <ProjectWorkspaceChatTarget.Provider value={chatTarget}>
    <ResultChatTarget.Provider value={resultChatTarget}>
      {labRoutes.map(([tool, route]) => {
        if (!route || !dock.visited(tool)) return null;
        if (tool === "architecture") return <DockedMainBody key={tool} tool={tool} chrome={false}>
          {dock.isOpen(tool) && connection && <Suspense fallback={<p role="status">Opening architecture…</p>}>
            <ArchitecturePane connection={connection} route={route} state={dockedTraining.payload}
              profileId={bootstrap?.profile.activeProfile ?? "default"}
              account={bootstrap?.account ?? null}
              teamId={resourceWorkspaceId} origin={bootstrap?.account?.apiBaseUrl} />
          </Suspense>}
        </DockedMainBody>;
        const selectedRoute = selection?.route;
        const direct = Boolean(selectedTool === tool && selection && selectedRoute?.modelId === route.modelId &&
          selectedRoute?.resourceId === route.resourceId && selectedRoute?.benchmarkId === route.benchmarkId);
        const related = tool === "models" ? filterModels : tool === "datasets" ? filterDatasets : tool === "graders" ? filterGraders :
          tool === "results" ? Boolean((modelFocus && ignored["results-model"] !== filterKey || benchmarkFocus &&
            ignored["results-benchmark"] !== filterKey) && ignored.results !== filterKey) : false;
        const canClear = direct || related || tool === "benchmarks" && Boolean(currentBenchmark);
        const fromChat = direct || related && Boolean(activeChatModel || activeChatBenchmark);
        const clear = () => clearCard(tool, route, direct);
        return (
          <ResearchPanelLifetime key={tool} open={dock.isOpen(tool)}>
            <DockedMainBody
            tool={tool}
            clearChatScope={fromChat ? clear : undefined}
            onInspect={tool === "benchmarks" ? reportInspection : undefined}
            chrome={
              view === "labs" &&
              activeDockRoute?.kind === "models" &&
              activeDockRoute.route === route
            }
          >
            {canClear && <ResearchCardClear fromChat={fromChat} onClear={clear} />}
            {migratedRoute && tool === "models" ? (
              <PanelMessage>This workspace view is unavailable.</PanelMessage>
            ) : (
              <CatalogVisibility.Provider value={!workspaceHidden && dock.isVisible(tool)}>
                <Suspense
                  fallback={<PanelLoading label="Loading workspace" />}
                >
                  <LabsRoute
                    onResearchSetup={() => {
                      if (tool === "models" || tool === "benchmarks") onResearchSetup(tool);
                    }}
                    dockedRoute={route}
                    inboxProjectName={tool === "inbox" ? pane.trainingProjects.catalog?.projects.find(
                      project => project.id === route.projectId && !project.archived
                    )?.name : undefined}
                    forgetModelRoute={() => forgetModelRoute(tool, route)}
                    dockedActive={
                      activeDockRoute?.kind === "models" && activeDockRoute.route === route
                    }
                    resourceSessions={trainingSessions}
                    onOpenResourceChat={onOpenBenchmarkSetup}
                    account={bootstrap?.account ?? null}
                    closeDetailRequestId={labCloseDetailRequestId}
                    closeDetailKind={labCloseDetailKind}
                    onNewModel={(initialTasksetId, learnedPreferenceReward, initialModelId) => {
                      setTrainingLaunchRequest({
                        id: Date.now(),
                        objective: null,
                        initialTasksetId,
                        learnedPreferenceReward,
                        initialModelId,
                      });
                    }}
                    onUseAgent={onUseAgent}
                    onCreateAgent={createAgentFromLab}
                    onImproveAgent={improveAgentFromLab}
                    onDetailOpenChange={onLabDetailOpenChange}
                    onEvaluationSidebarControl={onEvaluationSidebarControl}
                    onSkillSelectionChange={onSkillSelectionChange}
                    onOpenRunConversation={onOpenRightChatForSession}
                    onAnswerQuestion={answerCreateImproveQuestion}
                    onApplyCandidate={applyCreateImproveCandidate}
                    onApprove={approveCreateImproveRun}
                    onCancel={cancelCreateImproveRun}
                    {...candidateReview}
                    onOpenPullRequest={openCreateImprovePullRequest}
                    onPause={pauseCreateImproveRun}
                    onReconcilePullRequest={reconcileCreateImprovePullRequest}
                    onRejectCandidate={rejectCreateImproveCandidate}
                    onResume={resumeCreateImproveRun}
                    onRevise={reviseCreateImproveRun}
                    profileView={{
                      payload: bootstrap,
                      connection,
                      onPayload,
                      onError,
                      onToast: showToast,
                      onSkillCommand,
                    }}
                    training={{
                      training: dockedTraining,
                      sessions: trainingSessions,
                      localProjects: bootstrap?.localProjects ?? [],
                      connection,
                      defaultModel: {
                        providerId: activeProvider,
                        modelId: activeModel,
                      },
                      onError,
                      onToast: showToast,
                      onSettingsPreferences: (payload) => {
                        if (bootstrap)
                          onPayload({
                            ...bootstrap,
                            preferences: payload.preferences,
                          });
                      },
                      onOpenTrainingSettings,
                      onOpenProviderSettings,
                      onOpenDatasetStorageSettings,
                      onOpenChat: onOpenSession,
                      onChatWithModel: onBeginNewChatWithModel,
                      onOpenTasksetFiles: onShowFilesPanel,
                      launchRequest: trainingLaunchRequest,
                      onLaunchHandled: (id) => {
                        setTrainingLaunchRequest((current) =>
                          current?.id === id ? null : current,
                        );
                      },
                      preferences: trainingPreferences,
                      workspaceTeamId: resourceWorkspaceId,
                      providerSettings: bootstrap?.providers ?? null,
                      reasoningEffort: codexReasoningEffort,
                      selectedTasksetId: activeTrainingTasksetId,
                      onSelectedTasksetIdChange: onSelectedTrainingTasksetIdChange,
                      onSelectedTrainingJobIdChange,
                      detailTasksetId: trainingDetailTasksetId,
                      onDetailTasksetIdChange: onTrainingDetailTasksetIdChange,
                    }}
                  />
                </Suspense>
              </CatalogVisibility.Provider>
            )}
            </DockedMainBody>
          </ResearchPanelLifetime>
        );
      })}
    </ResultChatTarget.Provider>
    </ProjectWorkspaceChatTarget.Provider>
    </ProjectWorkspaceSelection.Provider>
    </DismissProjectWorkspaceSelection.Provider>
    </ResearchResultsFocus.Provider>
  );
}
