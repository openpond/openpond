import { HostedModelLearning } from "./learning/HostedModelLearning";
import { ConversationServingOwner } from "./learning/ConversationServingOwner";
import { LabContinualLearningSeries } from "./LabContinualLearningSeries";
import { ModelToolLearning } from "./ModelToolLearning";
import { DesktopNewContext } from "../chat/DesktopNewMenu";
import { Plus, FlaskConical, RefreshCw, History, Repeat, MessagesSquare, SlidersHorizontal, Cloud, Monitor, Network, ChartLine } from "lucide-react";
import {
  useContext,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  type CreateImproveCandidate,
  type CreateImproveRun,
  type ChatModelRef,
  type OpenPondProfileState,
  type ProviderSettings,
  type WorkspaceDiffSummary,
} from "@openpond/contracts";

import type { ClientConnection } from "../../api";
import type { ShowAppToast } from "../../app/app-state";
import type { useTraining } from "../../hooks/useTraining";
import type { TrainingModelChatHandoff } from "../../lib/training-model-chat-handoff";
import type { CreateImproveReviewActionInput } from "../chat/create-pipeline-types";
import { DetailSection } from "../training/DetailSection";
import type { LabWorkproductSummary } from "./lab-workproducts";
import {
  labWorkproductKindLabel,
  runsForWorkproduct,
} from "./lab-workproducts";
import type { LabDetailLocation } from "./lab-detail-navigation";
import { LabAgentEvalActions } from "./LabEvalActions";
import { LabAgentChanges } from "./LabAgentChanges";
import { LabAgentChangeHistory } from "./LabAgentChangeHistory";
import { LabModelBenchmarksSection } from "./LabModelBenchmarksSection";
import {
  LabModelRunsPage,
  LabModelVersionsPage,
  modelRunEntries,
  modelRunEntriesForMode,
} from "./LabModelWorkspace";
import { LabRunDecisionSection } from "./LabRunDecisionSection";
import { LabStatusBadge } from "./LabStatusBadge";
import { LabStatusDot } from "./LabStatusDot";
import {
  labLifecycleModelRuns,
  labModelJobs,
  labModelVersions,
} from "./lab-models";
import { labWorkproductProgression } from "./lab-workproduct-progression";
import {
  ActivitySection,
  candidateFileScope,
  changeDotTone,
  changeStatusDescription,
  Config,
  detailBreadcrumbs,
  EvalSummary,
  Fact,
  latestReviewableCandidate,
  titleCase,
  VersionSummary,
  WorkproductConfiguration,
} from "./LabWorkproductDetailSections";
import { SquarePen } from "../icons";
import { LabModelProjectOverview } from "./LabModelProjectOverview";
import type { WorkspaceApi } from "./workspace/workspace-api";
import { modelOverviewRuns } from "./model-overview-runs";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { LabRunStatusBadge } from "./LabRunStatusBadge";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { projectScopedTrainingState } from "./project-training-scope";

const LabModelVersionDetailPage = lazy(() =>
  import("./LabModelVersionDetailPage").then((module) => ({
    default: module.LabModelVersionDetailPage,
  }))
);

type TrainingController = ReturnType<typeof useTraining>;
type WorkproductDetailTab =
  | "overview"
  | "runs"
  | "changes"
  | "evals"
  | "versions"
  | "configuration";

export function LabWorkproductDetail({
  workproduct,
  modelSection,
  runs,
  profile,
  training,
  connection,
  onOpenConversation,
  onOpenComparison,
  onClose,
  onLocationChange,
  onRenameAgent,
  onStartAgentChange,
  onOpenDataset,
  onToast,
  onAnswerQuestion,
  candidateReview,
  onApprove,
  onCancel,
  onChatWithModel: _onChatWithModel,
  onApplyCandidate,
  onCandidateReviewChange,
  onOpenCandidateFiles,
  onOpenPullRequest,
  onPause,
  onReconcilePullRequest,
  onRejectCandidate,
  onResume,
  onRevise,
  onNewModelRun,
  experimentOpen = false,
  benchmarkDefaultModel,
  benchmarkProviderSettings,
  initialBenchmarkModel = null,
  initialBenchmarkOpen = false,
  onInitialBenchmarkOpenConsumed,
  selectedModelEntryKey,
  onSelectedModelEntryKeyChange,
  modelDetailTab,
  onOpenVersions,
  historicalVersions,
  onModelDetailTabChange,
  hostedWebBaseUrl,
  hostedApiOrigin,
  servingApi,
}: {
  servingApi?: WorkspaceApi;
  hostedWebBaseUrl?: string | null;
  hostedApiOrigin?: string | null;
  workproduct: LabWorkproductSummary;
  modelSection: "overview" | "training" | "evals" | "versions";
  historicalVersions?: React.ReactNode;
  selectedModelEntryKey: string | null;
  onSelectedModelEntryKeyChange: (entryKey: string | null) => void;
  modelDetailTab: string | null;
  onOpenVersions: () => void;
  onModelDetailTabChange: (tab: string) => void;
  runs: CreateImproveRun[];
  profile: OpenPondProfileState | null;
  training: TrainingController;
  connection: ClientConnection | null;
  onOpenConversation: (conversationId: string) => void;
  onOpenComparison: (seriesId: string) => void;
  onClose: () => void;
  onLocationChange: (location: LabDetailLocation | null) => void;
  onRenameAgent: () => void;
  onStartAgentChange: (agentId: string, prompt?: string) => void;
  onOpenDataset: (tasksetId: string) => void;
  onToast: ShowAppToast;
  onAnswerQuestion: (
    input: CreateImproveReviewActionInput,
    questionId: string,
    answerValue: string
  ) => Promise<void>;
  onApprove: (input: CreateImproveReviewActionInput) => Promise<void>;
  onCancel: (input: CreateImproveReviewActionInput) => Promise<void>;
  onChatWithModel: (handoff: TrainingModelChatHandoff) => void;
  onApplyCandidate: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  onCandidateReviewChange: (
    input: {
      run: CreateImproveRun;
      candidate: CreateImproveCandidate;
      fileRootPath: string | null;
      initialPath: string | null;
    } | null
  ) => void;
  onOpenCandidateFiles: () => void;
  onOpenPullRequest: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  onPause: (input: CreateImproveReviewActionInput) => Promise<void>;
  onReconcilePullRequest: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  onRejectCandidate: (
    input: CreateImproveReviewActionInput,
    candidateId: string
  ) => Promise<void>;
  onResume: (input: CreateImproveReviewActionInput) => Promise<void>;
  onRevise: (
    input: CreateImproveReviewActionInput,
    revision: string
  ) => Promise<void>;
  experimentOpen?: boolean;
  onNewModelRun: (initialTasksetId: string | null) => void;
  candidateReview: {
    diff: WorkspaceDiffSummary | null;
    error: string | null;
    loading: boolean;
  };
  benchmarkDefaultModel: ChatModelRef;
  benchmarkProviderSettings: ProviderSettings | null;
  initialBenchmarkModel?: ChatModelRef | null;
  initialBenchmarkOpen?: boolean;
  onInitialBenchmarkOpenConsumed?: () => void;
}) {
  const workproductRuns = useMemo(
    () => runsForWorkproduct(workproduct, runs),
    [runs, workproduct]
  );
  const [selectedRunId, setSelectedRunId] = useState(
    workproductRuns[0]?.id ?? ""
  );
  const [selectedChangeRunId, setSelectedChangeRunId] = useState<string | null>(
    null
  );
  const [activeTab, setActiveTab] = useState<WorkproductDetailTab>(
    "overview"
  );
  const setSelectedModelEntryKey = onSelectedModelEntryKeyChange;
  const [benchmarkOpen, setBenchmarkOpen] = useState(initialBenchmarkOpen);

  useEffect(() => {
    if (!initialBenchmarkOpen) return;
    setBenchmarkOpen(true);
    onInitialBenchmarkOpenConsumed?.();
  }, [initialBenchmarkOpen, onInitialBenchmarkOpenConsumed]);
  const selectedRun =
    workproductRuns.find((run) => run.id === selectedRunId) ??
    workproductRuns[0] ??
    null;
  const selectedChangeRun = selectedChangeRunId
    ? workproductRuns.find((run) => run.id === selectedChangeRunId) ?? null
    : null;
  const selectedChangeCandidate = selectedChangeRun
    ? latestReviewableCandidate(selectedChangeRun)
    : null;
  const locationKindLabel = workproduct.kind === "model"
    ? "Model Projects"
    : labWorkproductKindLabel(workproduct.kind);
  const readOnlyModel =
    workproduct.kind === "model" &&
    Boolean(
      workproduct.ownerProfileId &&
        workproduct.ownerProfileId !== profile?.activeProfile
    );
  const modelProject =
    workproduct.kind === "model"
      ? training.payload?.modelProjects.find(
          (project) => project.id === workproduct.id,
        ) ?? null
      : null;
  const createResource = useContext(DesktopNewContext);
  const projectScope = useProjectLearningScope();
  const scopedTraining = useMemo(() => projectScopedTrainingState(training.payload, projectScope), [training.payload, projectScope]);
  const hostedModel = modelProject?.hosted && modelProject.hosted.apiOrigin === hostedApiOrigin ? modelProject : null;
  const toolLearningUrl = hostedModel?.hosted && hostedWebBaseUrl
    ? new URL(`/console/models/${encodeURIComponent(hostedModel.hosted.projectId)}`, hostedWebBaseUrl).href : null;
  const hasSeries = Boolean(modelProject && scopedTraining?.comparisonSeries.some(series => series.modelProjectId === modelProject.id));
  const modelViews = [
    ...(hostedModel ? [{ id: "continual-learning", label: "Continual learning", Icon: Repeat },
      { id: "conversation-serving", label: "Conversation serving", Icon: MessagesSquare },
      { id: "saved-modifications", label: "Saved modifications", Icon: SlidersHorizontal }] : []),
    ...(hasSeries ? [{ id: "continual-series", label: "Continual series", Icon: ChartLine }] : []),
  ];
  const modelView = modelDetailTab === "learning" ? "continual-learning" : modelDetailTab;
  const extraModelView = modelView === "tool-learning" || modelViews.some(({ id }) => id === modelView);
  const modelVersions = useMemo(
    () =>
      workproduct.kind === "model"
        ? labModelVersions(workproduct, runs, training.payload)
        : [],
    [runs, training.payload, workproduct]
  );
  const modelJobs = useMemo(
    () =>
      workproduct.kind === "model"
        ? labModelJobs(workproduct, runs, scopedTraining)
        : [],
    [runs, scopedTraining, workproduct]
  );
  const modelLifecycleRuns = useMemo(
    () =>
      workproduct.kind === "model"
        ? labLifecycleModelRuns(workproduct, scopedTraining)
        : [],
    [scopedTraining, workproduct]
  );
  const selectedModelJob = selectedModelEntryKey?.startsWith("job:")
    ? modelJobs.find(
        (job) => job.id === selectedModelEntryKey.slice("job:".length)
      ) ?? null
    : null;
  const selectedModelLifecycleRun = selectedModelEntryKey?.startsWith(
    "model-run:"
  )
    ? modelLifecycleRuns.find(
        (run) => run.id === selectedModelEntryKey.slice("model-run:".length)
      ) ?? null
    : selectedModelJob?.metadata.modelRunId
    ? modelLifecycleRuns.find(
        (run) => run.id === selectedModelJob.metadata.modelRunId
      ) ?? null
    : null;
  const selectedVersionByEntry = selectedModelEntryKey?.startsWith("version:")
    ? modelVersions.find((version) =>
        version.lineage.id === selectedModelEntryKey.slice("version:".length))
    : undefined;
  const selectedVersionByJob = selectedModelJob
    ? modelVersions.find((version) => version.job?.id === selectedModelJob.id)
    : undefined;
  const selectedVersionByLineage = selectedModelLifecycleRun?.adapterArtifactLineageId
    ? modelVersions.find((version) =>
        version.lineage.id === selectedModelLifecycleRun.adapterArtifactLineageId)
    : undefined;
  const selectedModelVersion = selectedVersionByEntry ?? selectedVersionByJob ?? selectedVersionByLineage ?? null;
  const modelRunHistory = useMemo(() => {
    const entries = modelRunEntries(
      modelJobs,
      modelVersions,
      modelLifecycleRuns,
    );
    return modelRunEntriesForMode(
      entries,
      selectedModelLifecycleRun?.kind === "evaluation" ? "evals" : "training",
    );
  }, [
    modelJobs,
    modelLifecycleRuns,
    modelVersions,
    selectedModelLifecycleRun?.kind,
  ]);
  const selectedModelRunIndex = modelRunHistory.findIndex(
    (entry) =>
      entry.key === selectedModelEntryKey ||
      (selectedModelJob !== null && entry.job?.id === selectedModelJob.id) ||
      (selectedModelLifecycleRun !== null &&
        entry.lifecycleRun?.id === selectedModelLifecycleRun.id)
  );
  const selectedModelRunNumber =
    selectedModelRunIndex < 0
      ? null
      : modelRunHistory.length - selectedModelRunIndex;
  const selectedChangeCommit = selectedChangeCandidate?.git?.headCommit ?? null;
  const locationSegments = useMemo(
    () =>
      workproduct.kind === "model"
        ? selectedModelEntryKey
          ? [
              {
                label: selectedModelEntryKey.startsWith("version:")
                  ? "Versions"
                  : selectedModelLifecycleRun?.kind === "evaluation"
                    ? "Evaluations"
                    : "Runs",
                onSelect: () => {
                  setSelectedModelEntryKey(null);
                },
              },
              {
                label:
                  selectedModelEntryKey.startsWith("version:") &&
                  selectedModelVersion
                    ? `Version ${selectedModelVersion.number}`
                    : selectedModelRunNumber
                    ? `Run ${selectedModelRunNumber}`
                    : selectedModelEntryKey.startsWith("version:")
                    ? "Version details"
                    : "Run details",
              },
            ]
          : modelSection === "training"
            ? [{ label: "Runs" }]
            : modelSection === "versions"
              ? [{ label: "Versions" }]
              : []
        : detailBreadcrumbs(
            activeTab === "runs" ? "overview" : activeTab,
            selectedChangeRunId,
            selectedChangeCommit,
            workproduct.kind === "agent"
          ).map((label) => ({ label })),
    [
      activeTab,
      modelSection,
      selectedChangeCommit,
      selectedChangeRunId,
      selectedModelEntryKey,
      selectedModelLifecycleRun?.kind,
      selectedModelRunNumber,
      selectedModelVersion,
      workproduct.kind,
    ]
  );
  const taskset = workproduct.tasksetId
    ? [
        ...(training.payload?.tasksets ?? []),
        ...(training.payload?.modelTasksets ?? []),
      ].find((item) => item.id === workproduct.tasksetId) ?? null
    : null;
  const persistedProfileAgent =
    workproduct.kind === "agent"
      ? profile?.agents.some((agent) => agent.id === workproduct.id) ?? false
      : false;
  const progression = labWorkproductProgression({
    workproduct,
    runs: workproductRuns,
    taskset,
    training: training.payload,
  });
  const currentModelVersion =
    workproduct.kind === "model"
      ? modelVersions.find((version) => version.current) ?? null
      : null;
  const headerStatus =
    workproduct.kind === "model"
      ? currentModelVersion
        ? { label: "Hosted", value: "ready" }
        : { label: "Not hosted", value: "not_run" }
      : { label: progression.statusLabel, value: progression.statusValue };
  const preferredRunId = progression.runId ?? workproductRuns[0]?.id ?? "";
  const selectedRunAvailable = workproductRuns.some(
    (run) => run.id === selectedRunId
  );
  const selectedChangeRunAvailable = selectedChangeRunId
    ? workproductRuns.some((run) => run.id === selectedChangeRunId)
    : true;
  const detailTabs = [
    ["overview", "Overview"],
    ["changes", "Changes"],
    ["evals", "Evals"],
    ["versions", "Versions"],
    ["configuration", "Configuration"],
  ] as const;
  useEffect(() => {
    onCandidateReviewChange(null);
    setSelectedRunId(preferredRunId);
    setSelectedChangeRunId(null);
    setActiveTab("overview");
  }, [workproduct.key]);

  useEffect(() => {
    if (selectedRunId && selectedRunAvailable) return;
    setSelectedRunId(preferredRunId);
  }, [preferredRunId, selectedRunAvailable, selectedRunId]);

  useEffect(() => {
    if (selectedChangeRunAvailable) return;
    setSelectedChangeRunId(null);
  }, [selectedChangeRunAvailable]);

  useEffect(() => {
    if (
      activeTab === "changes" &&
      selectedChangeRun &&
      selectedChangeCandidate
    ) {
      const scope = candidateFileScope(
        workproduct,
        profile,
        selectedChangeCandidate
      );
      onCandidateReviewChange({
        run: selectedChangeRun,
        candidate: selectedChangeCandidate,
        fileRootPath: scope.fileRootPath,
        initialPath: scope.initialPath,
      });
      return;
    }
    onCandidateReviewChange(null);
  }, [
    activeTab,
    onCandidateReviewChange,
    profile,
    selectedChangeCandidate,
    selectedChangeRun,
    workproduct,
  ]);

  useEffect(() => {
    onLocationChange({
      kind: workproduct.kind,
      kindLabel: locationKindLabel,
      kindOnSelect:
        workproduct.kind === "model"
          ? () => {
              onClose();
            }
          : undefined,
      workproductLabel: workproduct.name,
      workproductOnSelect:
        workproduct.kind === "model"
          ? () => {
              setSelectedModelEntryKey(null);
              setActiveTab("overview");
            }
          : undefined,
      segments: locationSegments,
    });
  }, [
    locationKindLabel,
    locationSegments,
    onClose,
    onLocationChange,
    workproduct.kind,
    workproduct.name,
  ]);

  useEffect(
    () => () => onCandidateReviewChange(null),
    [onCandidateReviewChange]
  );


  return (
    <div className="training-model-detail labs-workproduct-detail">
      {workproduct.kind !== "model" ? (
      <header className="training-model-detail-header labs-workproduct-detail-header">
        <div>
          <div className="labs-workproduct-name-row">
            <h1>{workproduct.name}</h1>
            <LabStatusDot
              label={headerStatus.label}
              value={headerStatus.value}
            />
          </div>
          {workproduct.description &&
          workproduct.description !== "No description" ? (
            <p className="labs-workproduct-description">
              {workproduct.description}
            </p>
          ) : null}
        </div>
        {workproduct.kind === "agent" ? (
          <div className="labs-workproduct-header-actions">
            <button
              className="training-button"
              type="button"
              onClick={() => onStartAgentChange(workproduct.id)}
            >
              Improve agent
            </button>
            {persistedProfileAgent ? (
              <button
                className="training-button secondary labs-compact-button"
                type="button"
                onClick={onRenameAgent}
              >
                <SquarePen size={14} />
                <span>Rename</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </header>
      ) : null}

      {workproduct.kind === "model" || selectedModelEntryKey ? null : (
        <div
          className="training-detail-tabs"
          role="tablist"
          aria-label="Workproduct detail"
        >
          {detailTabs.map(
            ([id, label]) => (
              <button
                className={activeTab === id ? "active" : undefined}
                aria-selected={activeTab === id}
                key={id}
                role="tab"
                type="button"
                onClick={() => {
                  setActiveTab(id);
                  if (id === "changes") setSelectedChangeRunId(null);
                }}
              >
                {label}
                {id === "changes" ? (
                  <LabStatusDot
                    decorative
                    label={changeStatusDescription(workproductRuns[0] ?? null)}
                    size="small"
                    tone={changeDotTone(workproductRuns[0] ?? null)}
                  />
                ) : null}
              </button>
            )
          )}
        </div>
      )}

      <div className="training-detail-sections">
        {workproduct.kind === "model" && selectedModelEntryKey ? (
          <Suspense
            fallback={
              <ModelProjectPageHeader
                title={selectedModelRunNumber ? `Run ${selectedModelRunNumber}` : "Run details"}
                status={selectedModelJob ? <LabRunStatusBadge status={selectedModelJob.status} /> : undefined}
              />
            }
          >
            <LabModelVersionDetailPage
              connection={connection}
              servingApi={readOnlyModel ? undefined : servingApi}
              hostedWebBaseUrl={hostedWebBaseUrl ?? null}
              detailKind={modelSection === "versions" ? "version" : "run"}
              detailTab={modelDetailTab}
              runs={runs}
              selectedEntryKey={selectedModelEntryKey}
              training={training}
              workproduct={workproduct}
              onDetailTabChange={onModelDetailTabChange}
              onOpenDataset={onOpenDataset}
              onOpenConversation={onOpenConversation}
            />
          </Suspense>
        ) : workproduct.kind === "model" ? (
          <>
            {modelSection === "overview" && (!extraModelView || modelView === "saved-modifications") ? (
              <LabModelProjectOverview
                servingApi={servingApi}
                hostedApiOrigin={hostedApiOrigin}
                connection={connection}
                showSavedModifications={modelView === "saved-modifications"}
                title={projectScope.deviceModelName(modelProject?.hosted?.projectId)}
                actions={modelProject ? (
                  <>
                  {createResource && <button type="button" className="training-button" onClick={() => createResource.create("model")}>
                    <Plus size={15} aria-hidden /> New model
                  </button>}
                  <button type="button" className="training-icon-button" title="New experiment" aria-label="New experiment"
                    disabled={readOnlyModel || experimentOpen} onClick={() => onNewModelRun(null)}><FlaskConical size={17} aria-hidden /></button>
                  <button
                    className="training-icon-button"
                    title={training.busyAction === "sync-model-project" ? "Syncing…" : modelProject.hosted ? "Sync project" : "Connect to hosted Team"}
                    aria-label={modelProject.hosted ? "Sync project" : "Connect to hosted Team"}
                    aria-busy={training.busyAction === "sync-model-project"}
                    disabled={
                      readOnlyModel ||
                      training.busyAction === "sync-model-project"
                    }
                    type="button"
                    onClick={async () => {
                      const synced = await training.actions.syncModelProject(
                        modelProject.id,
                      );
                      if (synced) {
                        onToast(
                          "Model Project synced to the active hosted Team.",
                          "success",
                        );
                      }
                    }}
                  >
                    <RefreshCw size={17} aria-hidden />
                  </button>
                  {(modelVersions.length > 0 || hostedModel) && <button type="button" className="training-icon-button" title="Versions" aria-label="Versions" onClick={onOpenVersions}><History size={17} aria-hidden /></button>}
                  {(hostedModel || modelVersions.some(version => version.localRun)) && <button type="button" className="training-icon-button" title="Architecture" aria-label="Architecture" onClick={() => onModelDetailTabChange("architecture")}><Network size={17} aria-hidden /></button>}
                  {modelViews.map(({id,label,Icon}) => <button key={id} type="button" className="training-icon-button" title={label} aria-label={label}
                    onClick={() => onModelDetailTabChange(id)}><Icon size={17} aria-hidden /></button>)}
                  </>
                ) : undefined}
                modelProject={modelProject}
                modelRuns={modelOverviewRuns(modelRunEntries(modelJobs, modelVersions, modelLifecycleRuns))}
                onOpenRun={setSelectedModelEntryKey}
                status={modelProject ? (
                    <span className="model-location-icon" role="img" aria-label={modelProject.hosted ? "Hosted" : "Local"} title={modelProject.hosted ? "Hosted" : "Local"}>
                      {modelProject.hosted ? <Cloud size={16} aria-hidden /> : <Monitor size={16} aria-hidden />}
                    </span>
                ) : undefined}
                versions={modelVersions}
              />
            ) : null}
            {modelSection === "overview" && modelView === "continual-learning" && connection && hostedModel ?
              <HostedModelLearning key={hostedModel.id} connection={connection} model={hostedModel}
                readOnly={readOnlyModel} openSettings={modelDetailTab === "learning"} /> : null}
            {modelSection === "overview" && modelView === "conversation-serving" && connection && hostedModel ?
              <ConversationServingOwner connection={connection} model={hostedModel} readOnly={readOnlyModel} /> : null}
            {modelSection === "overview" && modelView === "tool-learning" && toolLearningUrl ?
              <ModelToolLearning consoleUrl={toolLearningUrl} /> : null}
            {modelSection === "overview" && modelView === "continual-series" && hasSeries ?
              <LabContinualLearningSeries modelProjectId={modelProject?.id ?? null} state={scopedTraining}
                onOpenRun={runId => setSelectedModelEntryKey(`model-run:${runId}`)} onOpenSeries={onOpenComparison} /> : null}
            {modelSection === "training" || modelSection === "evals" ? (
              <LabModelRunsPage
                runs={runs}
                training={training}
                workproduct={workproduct}
                readOnly={readOnlyModel}
                mode={modelSection}
                onOpenDataset={onOpenDataset}
                onOpenEntry={setSelectedModelEntryKey}
                onNewRun={() => onNewModelRun(taskset?.id ?? null)}
              />
            ) : null}
            {modelSection === "versions" ? <>
              {historicalVersions}
              {modelVersions.length || !historicalVersions ? <LabModelVersionsPage
                runs={runs}
                training={training}
                workproduct={workproduct}
                readOnly={readOnlyModel}
                onOpenDataset={onOpenDataset}
                onOpenEntry={setSelectedModelEntryKey}
                onToast={onToast}
              /> : null}
            </> : null}
          </>
        ) : activeTab === "overview" ? (
          <DetailSection title="Overview">
            <dl className="labs-inline-facts">
              <Fact label="Type" value={titleCase(workproduct.kind)} />
              <Fact label="Status" value={progression.statusLabel} />
              {workproduct.kind === "agent" ? (
                <Fact label="Profile" value="Saved in your Profile" />
              ) : (
                <>
                  <Fact label="ID" value={workproduct.id} />
                  <Fact
                    label="Path"
                    value={workproduct.path ?? "Managed artifact"}
                  />
                </>
              )}
            </dl>
            <p className="labs-detail-copy">{workproduct.description}</p>
          </DetailSection>
        ) : activeTab === "changes" && !selectedChangeRun ? (
          <div className="labs-change-index">
            <LabAgentChangeHistory
              runs={workproductRuns}
              onReview={(run) => {
                setSelectedRunId(run.id);
                setSelectedChangeRunId(run.id);
              }}
            />
          </div>
        ) : activeTab === "changes" &&
          selectedChangeRun &&
          selectedChangeCandidate ? (
          <LabAgentChanges
            candidate={selectedChangeCandidate}
            diff={candidateReview.diff}
            error={candidateReview.error}
            run={selectedChangeRun}
            onApplyCandidate={(run, candidateId) =>
              onApplyCandidate({ run }, candidateId)
            }
            onOpenFiles={onOpenCandidateFiles}
            onRejectCandidate={(run, candidateId) =>
              onRejectCandidate({ run }, candidateId)
            }
          />
        ) : activeTab === "changes" && selectedChangeRun ? (
          <div className="labs-change-run-detail">
            <article className="labs-change-card">
              <header className="labs-change-card-header">
                <span className="labs-change-timeline-label">Request</span>
                <LabStatusBadge
                  label={selectedChangeRun.state.replaceAll("_", " ")}
                  value={selectedChangeRun.state}
                />
              </header>
              <div className="labs-change-card-body">
                <h3>{selectedChangeRun.objective}</h3>
              </div>
            </article>
            <LabRunDecisionSection
              run={selectedChangeRun}
              onAnswerQuestion={onAnswerQuestion}
              onApplyCandidate={onApplyCandidate}
              onApprove={onApprove}
              onCancel={onCancel}
              onOpenConversation={onOpenConversation}
              onOpenPullRequest={onOpenPullRequest}
              onPause={onPause}
              onReconcilePullRequest={onReconcilePullRequest}
              onRejectCandidate={onRejectCandidate}
              onResume={onResume}
              onRetry={() =>
                onStartAgentChange(workproduct.id, selectedChangeRun.objective)
              }
              onRevise={onRevise}
            />
          </div>
        ) : activeTab === "evals" ? (
          <DetailSection
            title="Evals"
            actions={
              workproduct.kind === "agent" ? (
                <LabAgentEvalActions
                  agentId={workproduct.id}
                  evals={profile?.evals ?? []}
                  onCreate={() =>
                    onStartAgentChange(
                      workproduct.id,
                      `Create an Eval for ${workproduct.name}. Describe the behavior this Eval should specify: `
                    )
                  }
                  onAttach={(evalRef) =>
                    onStartAgentChange(
                      workproduct.id,
                      `--eval ${JSON.stringify(evalRef)} Improve ${
                        workproduct.name
                      } using this existing Eval: `
                    )
                  }
                />
              ) : null
            }
          >
            <EvalSummary
              profileEvals={profile?.evals ?? []}
              run={selectedRun}
              workproduct={workproduct}
            />
          </DetailSection>
        ) : activeTab === "versions" ? (
          <>
            <DetailSection title="Versions">
              <VersionSummary
                runs={workproductRuns}
                selectedRun={selectedRun}
                taskset={taskset}
                training={training}
                trainingState={training.payload}
                onToast={onToast}
              />
            </DetailSection>
            <ActivitySection
              runs={workproductRuns}
              selectedRun={selectedRun}
              onSelectedRunIdChange={setSelectedRunId}
            />
          </>
        ) : (
          <>
            <DetailSection title="Connections">
              <dl className="training-configuration-list">
                <Config
                  label="Profile"
                  value={profile?.activeProfile ?? "default"}
                />
                <Config
                  label="Conversation"
                  value={selectedRun?.scope.conversationId ?? "Not linked"}
                />
                <Config
                  label="Project"
                  value={selectedRun?.scope.projectId ?? "Not linked"}
                />
                <Config
                  label="Source authority"
                  value={selectedRun?.adapter.sourceAuthority ?? "Profile"}
                />
              </dl>
            </DetailSection>
            <WorkproductConfiguration
              workproduct={workproduct}
              profile={profile}
            />
          </>
        )}
      </div>

      {workproduct.kind === "model" && benchmarkOpen ? (
        <LabModelBenchmarksSection
          workproduct={workproduct}
          training={training}
          readOnly={false}
          defaultModel={benchmarkDefaultModel}
          initialModel={initialBenchmarkModel}
          providerSettings={benchmarkProviderSettings}
          onClose={() => setBenchmarkOpen(false)}
          onOpenEntry={(entryKey) => {
            setBenchmarkOpen(false);
            setSelectedModelEntryKey(entryKey);
          }}
          onToast={onToast}
        />
      ) : null}

    </div>
  );
}
