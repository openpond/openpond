import { Suspense, useCallback, useState, type ComponentProps } from "react";
import type { Session } from "@openpond/contracts";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { useTraining } from "../../hooks/useTraining";
import { useLabAgentAuthoring } from "../../hooks/useLabAgentAuthoring";
import type { normalizePreferences } from "../../lib/app-models";
import type { DesktopRoute, ModelsRoute } from "../labs/lab-primary-tab-state";
import { trainingStateProjection } from "../labs/models-route";
import { CatalogVisibility } from "../labs/workspace/catalog-visibility";
import { ResultChatTarget } from "../labs/workspace/ResultTaskHandoff";
import { ResearchResultsFocus, type BenchmarkResultsFocus } from "../labs/workspace/research-results-focus";
import { emptyResultsComparison, type ResultsComparisonSelection } from "../labs/workspace/results-history-memory";
import type { TrainingLaunchRequest } from "../training/training-workspace-types";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { workspaceTool, type WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { DockedMainBody } from "./DockedMainBody";
import { LabsRoute } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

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
  const [comparison, setComparison] = useState<ResultsComparisonSelection>(emptyResultsComparison);
  const [retainedBenchmark, selectRetainedBenchmark] = useState<BenchmarkResultsFocus | null>(null);
  const [benchmarkName, setBenchmarkName] = useState<{ id: string; name: string } | null>(null);
  const reportBenchmarkName = useCallback((id: string, name: string) => {
    setBenchmarkName(current => current?.id === id && current.name === name ? current : { id, name });
  }, []);
  const labRoutes = (
    [
      "models",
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
  const trainingProjections = labRoutes.flatMap(([tool, route]) =>
    dock.isOpen(tool) ? [trainingStateProjection(route)] : [],
  );
  const dockedTraining = useTraining({
    connection,
    profileId: bootstrap?.profile.activeProfile ?? "default",
    projection: trainingProjections.includes("full") ? "full" : "models",
    enabled: trainingProjections.some(Boolean),
  });
  const [trainingLaunchRequest, setTrainingLaunchRequest] = useState<TrainingLaunchRequest | null>(
    null,
  );
  const modelId = dock.isOpen("models") ? dockedModelRoutes.models?.modelId : null;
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
  } : dock.isOpen("benchmarks") ? retainedBenchmark : null;
  const currentBenchmarkKey = currentBenchmark ? JSON.stringify([currentBenchmark.location, currentBenchmark.id]) : null;
  const [modelClear, setModelClear] = useState<{ id: string | null; cleared: boolean }>({ id: null, cleared: false });
  const [benchmarkClear, setBenchmarkClear] = useState<{ id: string | null; cleared: boolean }>({ id: null, cleared: false });
  if (modelClear.id !== (model?.id ?? null)) setModelClear({ id: model?.id ?? null, cleared: false });
  if (benchmarkClear.id !== currentBenchmarkKey) setBenchmarkClear({ id: currentBenchmarkKey, cleared: false });
  const modelFocus = model && !(modelClear.id === model.id && modelClear.cleared)
    ? { ids: verifiedHostedId ? [model.id, verifiedHostedId] : [model.id], name: project.deviceModelName(verifiedHostedId) ?? model.name } : null;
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
      model: modelFocus, retainedBenchmark, selectRetainedBenchmark, reportBenchmarkName,
      comparison, setComparison,
      benchmark: benchmarkClear.id === currentBenchmarkKey && benchmarkClear.cleared ? null : currentBenchmark,
      clearModel: () => setModelClear({ id: model?.id ?? null, cleared: true }),
      clearBenchmark: () => setBenchmarkClear({ id: currentBenchmarkKey, cleared: true }),
    }}>
    <ResultChatTarget.Provider value={resultChatTarget}>
      {labRoutes.map(([tool, route]) => {
        if (!route || !dock.visited(tool)) return null;
        return (
          <DockedMainBody
            key={tool}
            tool={tool}
            chrome={
              view === "labs" &&
              activeDockRoute?.kind === "models" &&
              activeDockRoute.route === route
            }
          >
            {migratedRoute && tool === "models" ? (
              <p role="status">This workspace view is unavailable.</p>
            ) : (
              <CatalogVisibility.Provider value={!workspaceHidden && dock.isVisible(tool)}>
                <Suspense
                  fallback={
                    <p className="labs-table-empty" role="status">
                      Loading workspace…
                    </p>
                  }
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
        );
      })}
    </ResultChatTarget.Provider>
    </ResearchResultsFocus.Provider>
  );
}
