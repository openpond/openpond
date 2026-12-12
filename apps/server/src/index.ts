#!/usr/bin/env node
import { loadAuthenticatedOpenPondAccountContext } from "@openpond/runtime";
import { createPonderHostedService } from "./openpond/ponder-hosted-service.js";
import { createCapturedOpenPondPublicApiClient } from "./openpond/account-public-api-client.js";
import { createLocalPonderService } from "./openpond/local-ponder-service.js";
import { createProjectAgents } from "./openpond/project-agents.js";
import { createSessionGoalPayload } from "./api/session-goal-payload.js";
import { createSessionCodexRecovery } from "./api/session-codex-recovery.js";
import { createLocalAgentSchedulePayloads } from "./api/local-agent-schedule-payloads.js";
import { createDesktopVisualRuntime } from "./visuals/visual-runtime.js";
import { withUrlModels } from "./enclave/provider.js";
import { ponderProviderCredential, ponderHostedCredential } from "./openpond/ponder-provider-credential.js";
import { createLocalByokChatStream } from "./openpond/local-byok-chat-stream.js";
import { createModelUsagePersistence } from "./runtime/model-usage-persistence.js";
import { createAccountAuthorityChange, type AccountAuthorityChange } from "./runtime/account-authority-change.js";
import { createAccountRemoteRelayManager } from "./remote-relay/account-services.js";
import { createServerPonderActivity } from "./openpond/ponder-desktop-activity-service.js";
import { readPonderLocalProjects } from "./openpond/ponder-project-snapshot.js";
import {createAdvancedRefinerEvaluationSource} from "./training/advanced-refiner-evaluation-source.js";
import {createAdvancedRefinerReviewQuality} from "./training/advanced-refiner-review-quality.js";
import {createAdvancedRefinerPaidBoundary} from "./training/advanced-refiner-paid-boundary.js";
import { createManagedTrainingComposition } from "./training/managed-training-composition.js";
import { trainingCatalogInvalidation } from "./training/desktop-evaluation-catalog.js";
import {closeCoordinatedEvaluations,createCoordinatedQualificationRuntime} from "./evaluations/coordinated-qualification-runtime.js";
import { createCoordinatedEvaluationRuntime } from "./evaluations/coordinated-evaluation-runtime.js";
import { createLocalModificationRecordings } from "./evaluations/modification-recordings.js";
import {createCurrentWorkspaceIdentity} from "./human-review/current-workspace-identity.js";
import { loadChatProfilePackage } from "./evaluations/chat-profile-package.js";
import { createChatProfileExperiments } from "./evaluations/chat-profile-experiments.js";
import { createProfileEvaluationRuntime } from "./harness/profile-evaluation-runtime.js";
import { createConfigurationPayloads } from "./api/configuration-payloads.js";
import { reconcileInterruptedScheduledWork } from "./runtime/scheduled-work-recovery.js";
import { createRefinerProfileRoutePayloads, initializeRefinerProfile } from "./refiner/refiner-profile-service.js";
import { initializeHome, readConfig, resolveEffectiveConfig, captureConfigRun, assertConfigRunCurrent } from "@openpond/persistence";
import { onStartupFailure, ownHomeRuntime, publishRuntimeEndpoint } from "./runtime/home-runtime-owner.js";
import path from "node:path"; import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import {
  CompactSessionRequestSchema,
  RunSessionCommandRequestSchema,
  normalizeSidebarFilePath,
  type Approval,
  type ChatProvider,
  type RuntimeEvent,
} from "@openpond/contracts";
import { detectCodexStatus } from "@openpond/codex-provider"; import { runAgentCompaction } from "@openpond/agent-runtime"; import { createAppServer } from "@openpond/app-server";
import {
  installAgentPackageIntoActiveProfile,
  loadOpenPondProfileLibrary,
  loadOpenPondProfileState,
  loadOpenPondProfileStateForRef,
  readProfileSkill,
} from "@openpond/cloud";
import {
  getBundledRuntimeVersion,
  streamOpenPondHostedChatTurn as defaultStreamOpenPondHostedChatTurn,
} from "@openpond/runtime";
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  VERSION,
} from "./constants.js";
import { runOpenPondServerCliEntrypoint } from "./server-cli-entrypoint.js";
import { createOpenPondAppServer } from "./app-server-runtime.js";
import { loadLocalHarnessRuntimeForSession } from "./harness/local-profile-workflow-runtime.js";
import { createProfileEvaluationComparisonService } from "./harness/profile-evaluation-comparison-service.js";
import { profileTrainingSource } from "./harness/profile-training-source.js";
import { buildProfileEvaluationReport } from "./harness/profile-evaluation-report-service.js";
import { createHostedTurnHelpers } from "./openpond/hosted-turn-helpers.js";
import { createManualCompactionRecorder } from "./runtime/manual-compaction-usage.js";
import { resolveContextCompactionAdapter } from "./openpond/context-adapter.js";
import { trustedProviderContextLimit } from "./openpond/context-usage.js";
import { createLogger } from "@openpond/logging";
import {
  appDataDir,
  ensureCapabilityToken,
  providersConfigPath,
  providerSecretsConfigPath,
  providerSecretsKeyPath,
} from "./paths.js";
import { loadPersonalizationSettings } from "./openpond/personalization.js";
import { createRuntimeEventBus } from "./runtime/runtime-event-bus.js";
import { SqliteStore } from "./store/store.js";
import {
  ensureSelectedLocalHarnessWorkspace,
  resolveSelectedLocalHarnessRelease,
} from "./harness/local-harness-selection.js";
import {
  ensureLocalHarnessRunOverlay,
} from "./harness/local-harness-run-overlay.js";
import { createLocalHarnessImprovementRuntime } from "./harness/local-harness-improvement-runtime.js";
import { createLocalHarnessModelToolDefinitions } from "./harness/local-harness-model-tools.js";
import { createLocalHarnessSettingsRoutePayloads } from "./harness/local-harness-history.js";
import type {
  OpenPondServerInstance,
  OpenPondServerOptions,
  RuntimeCodexSession,
} from "./types.js";
import { event, isCliEntrypoint, now } from "./utils.js";
import {
  checkWorkspaceGitAvailability,
  startMacOSCommandLineToolsInstall,
} from "./workspace/workspaces.js";
import { createImproveCandidateDiffPayload } from "./api/create-improve-candidate-diff.js";
import { createCodexBridge } from "./runtime/codex-bridge.js";
import { createCodexRuntimeManager } from "./runtime/codex-runtime.js";
import { createServerPayloads } from "./api/server-payloads.js";
import { createProjectActionRunPayload } from "./project-actions/project-action-payload.js";
import { findLocalProject, listLocalProjects } from "./workspace/local-projects.js";
import { createRuntimeEventPagePayload } from "./api/event-page.js";
import {
  usageRecordsPayload,
  usageSummaryPayload,
  usageTurnCachePayload,
} from "./api/usage-payloads.js";
import { readProvidersFile } from "./openpond/provider-settings.js";
import { buildProviderSettings } from "./openpond/provider-registry.js";
import { cachedProviderCatalog } from "./openpond/provider-catalog.js";
import {
  readProviderSecrets,
} from "./openpond/provider-secrets.js";
import { createWebSearchExecutorFromEnv } from "./openpond/web-search.js";
import {
  createWebFetchModelToolDefinition,
  createWebSearchModelToolDefinition,
} from "./openpond/model-tool-registry.js";
import { createCloudConnectedAppToolExecutor } from "./openpond/connected-app-executor.js";
import { createOpenPondCommandAccessService } from "./openpond/command-access.js";
import { createChatCliInvocation } from "./training/chat-cli-invocation.js";
import { bundledChatCliEnvironment } from "./training/chat-cli-environment.js";
import { runOpenPondDirectCommand } from "./openpond/direct-command.js";
import {
  isCodexHistorySessionId,
  readCodexHistoryThreadPayload,
  readCodexHistoryThreadRevision,
} from "./codex-history.js";
import { createCodexStatusService } from "./codex-status-service.js";
import { createSessionFileIndex } from "./workspace/session-file-index.js";
import { createNativeHistoryWorkspace } from "./runtime/native-agents/history-workspace.js";
import { createSessionStore } from "./store/session-store.js";
import { createDesktopProjectMemberships } from "./workspace/project-memberships.js";
import { createSessionResourceDraft, renameResourceDraft } from "./training/session-resource-draft.js";
import { createSessionTitleService } from "./session-title-service.js";
import { createOpenPondHttpSurface, listenOpenPondHttpServer } from "./api/server-http.js";
import { createServerWorkQueues } from "./runtime/background-worker-queue.js";
import { createServerShutdown } from "./runtime/server-shutdown.js";
import { experimentSessionStreamResolver } from "./runtime/experiment-session-stream.js";
import { createTurnRunner } from "./runtime/turn-runner.js";
import { createAgentRuntimePorts } from "./runtime/agent-runtime-host.js";
import { reviewSelectedLocalHarnessEvaluation } from "./harness/local-harness-evaluation-review.js";
import { createLocalHarnessEvaluationReviewModelStream } from "./harness/local-harness-evaluation-review-model.js";
import { createLocalHarnessEvaluationReviewScheduler } from "./harness/local-harness-evaluation-review-scheduler.js";
import { createWorkspaceToolExecutor } from "./workspace-tools/workspace-tool-executor.js";
import { createWorkOutputService } from "./work/work-output-service.js";
import { workOutputCatalog } from "./work/output-references.js";
import { createWorkSandboxLifecycleService } from "./work/work-sandbox-lifecycle-service.js";
import { createDesktopWorkEvidenceApi } from "./work/work-evidence-api.js";
import { createWorkAgentPackageService } from "./work/work-agent-package-service.js";
import { createWorkAgentSdkArchiveLoader } from "./work/work-agent-sdk-archive.js";
import {createCandidateAgentRuntimeLoader} from "./harness/candidate-agent-runtime.js";
import { createServerWorkspaceWorkflows } from "./workspace/server-workspace-workflows.js";
import { organizationRequestPayload } from "./openpond/organizations.js";
import {
  listSandboxIntegrationConnections,
  sandboxRequestPayload,
} from "./openpond/sandboxes.js";
import { createHostedSavedWork } from "./openpond/saved-work.js";
import { createHostedSavedWorkRoutePayloads } from "./openpond/saved-work-route-payloads.js";
import { createDesktopManagedAgentRoutes } from "./runtime/task-inbox/desktop-agent-services.js";
import { loadPonderInstallation } from "./openpond/ponder-installation.js";
import { createPonderDesktopManager } from "./openpond/ponder-desktop-manager.js";
import { createDeviceUserSessionOwner } from "./remote-relay/session-owner.js";
import { createRemoteAccessManager } from "./remote-access/tailscale.js";
import { createVoiceTranscriptionService } from "./voice-transcription.js";
import { createLocalAgentScheduleLoop } from "./agents/local-agent-scheduler.js";
import { createChatWorkflowRuntime } from "./workflows/chat-workflow-runtime.js";
import {
  createScriptedOpenPondChatStream,
  scriptedOpenPondModelsEnabled,
} from "./openpond/scripted-chat-provider.js";
import { createTeamChatAiExecutionService } from "./openpond/team-chat-executor.js";
import { teamChatRequestPayload } from "./openpond/team-chat-client.js";
import { communityRequestPayload } from "./openpond/community-client.js";
import { contentHash } from "@openpond/taskset-sdk";
import { createTaskCreatorService } from "./training/task-creator.js";
import { authorTaskDesignWithModel } from "./training/task-authoring-model.js";
import {
  loadTasksetAuthoringProfileSkill,
  loadTasksetAuthoringSkillArtifact,
  readTasksetAuthoringProfileSkill,
} from "./training/task-authoring-skill.js";
import {
  isBundledAuthoringSkillName,
  loadBundledAuthoringSkills,
  readBundledAuthoringProfileSkill,
} from "./runtime/bundled-authoring-skills.js";
import { createTaskMinerService } from "./training/task-miner.js";
import { createTaskMinerBackgroundLoop } from "./training/task-miner-background-loop.js";
import { createTaskEvaluationService } from "./training/evaluation-service.js";
import {
  createImproveLimit,
  createImproveTargetKind,
  findRecentCodexCompactionCompleted,
  resolveMaxHostedWorkspaceToolRounds,
} from "./server-entry-helpers.js";
import { requireReleasedTaskset } from "./training/local-taskset-release.js";
import { createModelStarterRuntime } from "./training/model-starter-runtime.js";
import { createTrainingApi } from "./training/training-api.js";
import { runLocalHarnessEvaluationBaseline } from "./harness/local-harness-taskset-review.js";
import { createTrainingChatSearchService } from "./training/training-chat-search.js";
import { createDatasetArtifactService } from "./training/dataset-artifact-service.js";
import { createDatasetImportService } from "./training/dataset-imports/import-service.js";
import { createChatResourceRuntime } from "./training/chat-resource-runtime.js";
import { createHarnessRefinerBenchmarkService } from "./training/harness-refiner-benchmark-service.js";
import { createTaskAttemptModelJudge } from "./training/task-attempt-grader-evidence.js";
import { createPreferenceComparisonService } from "./training/preference-comparison-service.js";
import { createPreferenceComparisonModelJudge } from "./training/preference-comparison-model-judge.js";
import { createPreferenceComparisonVisualLoader } from "./training/preference-comparison-visuals.js";
import { createHarnessRefinerBenchmarkModelStream } from "./training/harness-refiner-benchmark-model.js";
import { createTrainingModelRuntime, resolveBenchmarkUpstreamModel } from "./training/training-model-runtime.js";
import { createBenchmarkRuntimeComposition } from "./training/benchmark-runtime-composition.js";
import { createMediaPayloads } from "./api/media-payloads.js";
import { createProfileTurnDependencies } from "./runtime/profile-turn-dependencies.js";
import { resolveHostedApiAccess } from "./openpond/hosted-api-access.js";
import { createLearningHostedJudgeProvider } from "./training/learning-hosted-judge-provider.js";
import {
  listManagedAdapterProviderModels,
  withManagedAdapterProviderModels,
} from "./training/managed-adapter-models.js";

export type { OpenPondServerInstance, OpenPondServerOptions } from "./types.js";
export async function createOpenPondServer(options: OpenPondServerOptions = {}): Promise<OpenPondServerInstance> {
  const storeDir = path.resolve(options.storeDir ?? appDataDir());
  return ownHomeRuntime(storeDir, () => createOwnedOpenPondServer({ ...options, storeDir }));
}
async function createOwnedOpenPondServer(options: OpenPondServerOptions): Promise<OpenPondServerInstance> {
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  const storeDir = path.resolve(options.storeDir ?? appDataDir());
  await initializeHome(storeDir, { sourceBrowserState: options.sourceBrowserState });
  await resolveEffectiveConfig(storeDir);
  await initializeRefinerProfile(storeDir);
  const version = options.version ?? VERSION;
  const runtimeVersion = getBundledRuntimeVersion();
  const maxHostedWorkspaceToolRounds = resolveMaxHostedWorkspaceToolRounds(
    options.maxHostedWorkspaceToolRounds
  );
  const streamOpenPondHostedChatTurn = createScriptedOpenPondChatStream(
    options.streamOpenPondHostedChatTurn ?? defaultStreamOpenPondHostedChatTurn,
    { enabled: scriptedOpenPondModelsEnabled() }
  );
  const harnessEvaluationReviewStream =
    createLocalHarnessEvaluationReviewModelStream(streamOpenPondHostedChatTurn);
  const executeWebSearch = createWebSearchExecutorFromEnv();
  const executeConnectedAppTool = createCloudConnectedAppToolExecutor();
  const attachmentRootDir = path.join(storeDir, "attachments");
  const logger = createLogger({
    channel: "server",
    logDir: path.join(storeDir, "logs"),
    metadata: {
      version,
      runtimeVersion,
    },
  });
  onStartupFailure(() => logger.flush());
  const providersFilePath = providersConfigPath(storeDir);
  const providerSecretPaths = {
    secretsFilePath: providerSecretsConfigPath(storeDir),
    keyFilePath: providerSecretsKeyPath(storeDir),
  };
  const { token, tokenFile } = await ensureCapabilityToken(storeDir);
  const store = new SqliteStore(storeDir, { logger, onMigrationProgress: options.onStorageProgress });
  onStartupFailure(() => store.close());
  await store.recentTurns(1);
  // A previous process's lease cannot authorize admission in this process.
  await store.clearPonderDesktopAuthority();
  let changeAccountAuthority: AccountAuthorityChange = async mutation => {
    await store.clearPonderDesktopAuthority();
    return mutation();
  };
  // A native permission request belongs to the process that issued it. Restart never approves it.
  for (const approval of await store.pendingApprovals()) {
    if (typeof approval.providerRequestId === "string" && approval.providerRequestId.startsWith("native-agent:")) await store.upsertApproval({ ...approval, status: "cancelled" });
  }
  const scheduleRecovery = reconcileInterruptedScheduledWork(storeDir);
  if (scheduleRecovery.recovered || scheduleRecovery.needsReview) logger.warn("Scheduled work requires review after restart", scheduleRecovery);
  await ensureSelectedLocalHarnessWorkspace({
    store,
    storeDir,
    loadProfileState: loadOpenPondProfileState,
    now,
  }).catch((error) => {
    logger.warn("local Harness workspace initialization failed; temporary Profile adapter remains active", {
      error,
    });
  });
  const workEvidenceApi = createDesktopWorkEvidenceApi({ store, storeDir });
  const startedAt = now();
  const serverId = randomUUID();
  const workOutputService = createWorkOutputService({
    deviceId: serverId,
    storeDir,
    runtimeEventsForSession: (sessionId) =>
      store.runtimeEventsForSession(sessionId),
  });
  const workAgentPackageService = createWorkAgentPackageService({
    deviceId: serverId,
    storeDir,
    runtimeEventsForSession: (sessionId) =>
      store.runtimeEventsForSession(sessionId),
    loadAgentSdkArchive: createWorkAgentSdkArchiveLoader({ storeDir }),
    installAgentPackage: installAgentPackageIntoActiveProfile,
  });
  const {
    appendRuntimeEvent,
    closeEventSubscribers,
    openEventSubscriber,
    subscribeRuntimeEvents,
    truncateLogValue,
  } = createRuntimeEventBus({
    logger,
    store,
  });
  const safeUpsertModelUsageRecord = createModelUsagePersistence({ store, appendRuntimeEvent });
  const ponderInstallation = await loadPonderInstallation(storeDir);
  const ponderActivityBridge = createServerPonderActivity({ storeDir, installation: ponderInstallation, store,
    subscribe: subscribeRuntimeEvents, loadAppPreferences: () => loadAppPreferences(), warn: message => logger.warn(message) });
  onStartupFailure(() => ponderActivityBridge.close());
  const workQueues = createServerWorkQueues(logger);
  const { browserControlQueue, htmlVisuals, http: desktopVisualHttp } = await createDesktopVisualRuntime({ home: storeDir, store, appendRuntimeEvent });
  const codexSessions = new Map<string, RuntimeCodexSession>();
  const workspaceLocks = new Map<string, Promise<unknown>>();
  let actualPort = port;
  let closing = false;
  const codexStatusService = createCodexStatusService({
    detect: () => detectCodexStatus(process.env.CODEX_BINARY || "codex"),
  });

  logger.info("server starting", { host, port, storeDir, serverId });

  const refreshCodexStatus = (force = false) => codexStatusService.refresh(force);

  void refreshCodexStatus();

  async function upsertApproval(approval: Approval): Promise<void> {
    await store.upsertApproval(approval);
  }

  async function withWorkspaceLock<T>(
    appId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const existing = workspaceLocks.get(appId);
    if (existing) throw new Error("Workspace is busy");
    const lock = fn();
    workspaceLocks.set(appId, lock);
    try {
      return await lock;
    } finally {
      if (workspaceLocks.get(appId) === lock) workspaceLocks.delete(appId);
    }
  }

  const {
    openPondCacheScope,
    upsertScaffoldApp,
    loadAppPreferences,
    updateAppPreferencesPayload,
    enclavePayload,
    providerSettingsPayload,
    desktopProviderSnapshotPayload,
    codexModelCatalogPayload,
    providerPlanUsagePayload,
    acpRegistryPayload,
    antigravityPayload,
    closeAntigravity,
    nativeAgentSetupPayload,
    nativeHistoryPayload,
    updateProviderSettingsPayload,
    listProviderModelsPayload,
    refreshProviderModelsPayload,
    writeProviderCredentialPayload,
    deleteProviderCredentialPayload,
    startOpenAiSubscriptionAuthPayload,
    validateProviderCredentialPayload,
    providerDiagnosticsPayload,
    recordClientDiagnosticPayload,
    updatePersonalizationPayload,
    bootstrapPayload,
    skillSourceFilePayload,
    subscribeCodexHistoryChanges,
    codexHistoryThreadPayload,
    activeCodexHistoryClient, patchCodexHistorySessionPayload,
    sendCodexHistoryTurnPayload,
    interruptCodexHistoryTurnPayload,
    findOpenPondApp,
    gitBaseUrlFromContext,
    findLocalWorkspace,
    refreshLocalProjectWorkspace,
    linkLocalProjectOpenPondApp,
    workspaceStatePayload,
    workspaceTemplateConfigPayload,
    resolveSessionWorkspaceCwd,
    defaultSessionCwd,
    createWorkspaceBranchPayload,
    checkoutWorkspaceBranchPayload,
    workspaceDiffPayload, workspaceDiffResource, workspaceLocalRunsPayload, workspaceLocalExperimentArtifactsPayload,
    workspaceFilePayload,
    workspaceFileVersionPayload,
    resolveWorkspaceFilePayload,
    workspaceHtmlPreviewPayload,
    htmlContentPreviewPayload,
    sandboxHtmlPreviewPayload,
    saveWorkspaceFilePayload,
    workspaceImagePayload,
    workspaceLspTouchPayload,
    workspaceLspActionPayload,
    workspaceLspSettingsStatusPayload,
    workspaceLspRuntimeStatusPayload,
    restartWorkspaceLspPayload,
    closeWorkspaceLsp,
    createLocalProjectPayload,
    changeLocalProjectFolderPayload,
    deleteLocalProjectPayload,
    updateLocalProjectAgentSetupPayload,
    previewLocalProjectCloudSourcePayload,
    uploadLocalProjectCloudSourcePayload,
    localProjectActionCatalogPayload,
    patchSidebarAppPreference,
    listSidebarFileBookmarksPayload,
    patchSidebarFileBookmarkPayload,
    reorderSidebarApps,
    refreshOpenPondPayload,
    loadMoreOpenPondAppsPayload,
    switchOpenPondPayload,
    saveOpenPondAccountPayload,
    removeOpenPondAccountPayload,
    signOutOpenPondAccountPayload,
    updateOpenPondAccountConfigPayload,
    profileCurrentPayload,
    profileCatalogPayload,
    profileWorkflowsPayload,
    profileEvaluationsPayload,
    profileEvaluationPreparePayload,
    prepareProfileEvaluationRun,
    resolveProfileExternalDataset,
    profileEvaluationComparePayload,
    profileEvaluationSaveReportPayload,
    profileSelectPayload,
    profileRemovePayload,
    profilePublicationPreviewPayload,
    profilePublicationPublishPayload,
    profileInstallPayload,
    profileUpdatePayload,
    profileInitPayload,
    profileLoadPayload,
    profileCheckPayload,
    profileRenameAgentPayload,
    profileCommitPayload,
    profilePushPayload,
    profileRunPayload,
    extensionCatalogPayload,
    extensionPreviewPayload,
    extensionAddPayload,
    extensionUpdatePayload,
    extensionUpdateAllPayload,
    extensionRemovePayload,
    loadExtensionCatalog,
    readExtensionSkill,
    recordPreflightTurnFailure,
    waitForOpenPondRefresh,
  } = createServerPayloads({
    attachmentRootDir,
    store,
    storeDir,
    providersFilePath,
    serverId,
    host,
    getActualPort: () => actualPort,
    startedAt,
    version,
    runtimeVersion,
    getCodexStatus: codexStatusService.get,
    refreshCodexStatus,
    appendRuntimeEvent,
    isClosing: () => closing,
    changeAccountAuthority: mutation => changeAccountAuthority(mutation),
  });
  onStartupFailure(closeAntigravity);
  const projectActionRunPayload = createProjectActionRunPayload({
    appendRuntimeEvent,
    resolveProjectRoot: async (projectId) =>
      (await findLocalProject(store, projectId))?.workspacePath ?? null,
  });

  const captureAutomationOwner = createDeviceUserSessionOwner({
    installationId: ponderInstallation.installationId, getSession: id => store.getSession(id), loadAppPreferences,
  });
  const {
    createSession,
    createUserSession,
    createReservedSession,
    patchSession,
    getSession,
    updateSession,
    completeTurn,
    failTurn,
    interruptTurn,
  } = createSessionStore({
    store,
    qualifyNativeWorkspace: (native, cwd) => createNativeHistoryWorkspace(providersFilePath).qualifyWorkspace({ ...native, cwd }),
    defaultSessionCwd,
    createManagedLocalWorkCwd: async (sessionId) => {
      const workspacePath = path.join(storeDir, "work", "tasks", sessionId);
      await fs.mkdir(workspacePath, { recursive: true, mode: 0o700 });
      return workspacePath;
    },
    loadAppPreferences,
    captureUserOwner: captureAutomationOwner,
    appendRuntimeEvent,
    loadLastUsedProfile: async () =>
      (await loadOpenPondProfileLibrary()).lastUsed,
  });
  const sessionTitleService = createSessionTitleService({
    appendRuntimeEvent,
    store,
    logger,
    stream: streamOpenPondHostedChatTurn,
  });
  const createSessionWithAutoTitle = sessionTitleService.wrapCreateSession(createSession);
  const createUserSessionWithAutoTitle = sessionTitleService.wrapCreateSession(createUserSession);

  const {
    activeWorkspace,
    appendWorkspaceDiffEvent,
    workspaceDiffBaseline,
    runPostEditChecks,
    runPostEditWorkflow,
  } = createServerWorkspaceWorkflows({
    appendRuntimeEvent,
    checkpointDiffQueue: workQueues.checkpointDiff,
    findLocalWorkspace,
    findOpenPondApp,
    storeDir,
    workspaceDiffPayload,
  });
  // Workspace checks only need the team selection. Reading the full preference
  // model here would also open the layout database on every authority check.
  const readDefaultTeam = async () => (await readConfig(storeDir)).document.defaults?.team_id ?? null;
  const reviewIdentity = createCurrentWorkspaceIdentity({ defaultTeam: readDefaultTeam });
  const projectMemberships = createDesktopProjectMemberships({
    home: storeDir, store, appendEvent: appendRuntimeEvent, warn: message => logger.warn(message),
    defaultTeam: readDefaultTeam,
    readHostedModels: () => modelProjectHosting.listProjects({ latest: true }),
  });
  let candidateWorkspaceTool: ReturnType<typeof createCoordinatedEvaluationRuntime>["executeCandidateWorkspaceTool"] | undefined;
  const {
    closeCloudWorkspaceReadiness,
    executeWorkspaceTool,
    ensureCloudWorkspaceReady,
  } = createWorkspaceToolExecutor({
    executeCandidateWorkspaceTool: input => candidateWorkspaceTool?.(input) ?? Promise.resolve(null),
    logger,
    truncateLogValue,
    appendRuntimeEvent,
    appendWorkspaceDiffEvent,
    getSession,
    updateSession,
    findLocalWorkspace,
    refreshLocalProjectWorkspace,
    linkLocalProjectOpenPondApp,
    activeWorkspace,
    withWorkspaceLock,
    runPostEditChecks,
    runPostEditWorkflow,
    openPondCacheScope,
    upsertScaffoldApp,
    gitBaseUrlFromContext,
    sandboxRequest: sandboxRequestPayload,
    deleteWorkOutput: workOutputService.deleteWorkOutput,
    readWorkOutput: workOutputService.readWorkOutput,
    prepareWorkAgent: workAgentPackageService.prepareWorkAgent,
    promoteWorkAgentPackage: workAgentPackageService.promoteWorkAgentPackage,
    saveWorkAgentPackage: workAgentPackageService.saveWorkAgentPackage,
    saveWorkOutput: workOutputService.saveWorkOutput,
  });
  const cliInvocations = createChatCliInvocation(store);
  const openPondCommandAccess = createOpenPondCommandAccessService({
    upsertApproval,
    appendRuntimeEvent,
    managedChatCwd:path.join(storeDir,"workspace","chat-cli"),
    executionEnvironment:async input=>input.session.systemKind ? {} : ({...await bundledChatCliEnvironment(),OPENPOND_HOME:storeDir,OPENPOND_LOCAL_API_URL:`http://127.0.0.1:${actualPort}`,
      ...input.turnId ? {OPENPOND_CHAT_INVOCATION:await cliInvocations.issue(input.session.id,input.turnId)} : {OPENPOND_CHAT_INVOCATION:undefined}}),
  });
  const workSandboxLifecycle = createWorkSandboxLifecycleService({
    storeDir,
    saveAllWorkOutputs: workOutputService.saveAllWorkOutputs,
    sandboxRequest: sandboxRequestPayload,
    updateSession,
    appendRuntimeEvent,
  });
  onStartupFailure(() => workSandboxLifecycle.close());
  const {
    maybeCreateScaffoldForTurn,
    hostedSystemPrompt,
    appendAssistantText,
    appendHostedContextUsage,
  } = createHostedTurnHelpers({
    appendRuntimeEvent,
    findLocalProject: (projectId) => findLocalProject(store, projectId),
    onRepositoryInstructionDiagnostic: (diagnostic, session) => {
      logger.warn("repository instruction file skipped", {
        diagnostic,
        sessionId: session.id,
      });
    },
  });

  async function localByokRuntimeState() {
    const [file, secrets, managedAdapterModels] = await Promise.all([
      readProvidersFile(providersFilePath),
      readProviderSecrets(providerSecretPaths),
      loadAppPreferences().then((preferences) => listManagedAdapterProviderModels(store, preferences.defaultTeamId)),
    ]);
    return {
      secrets,
      settings: await withUrlModels(store.home, withManagedAdapterProviderModels(
        buildProviderSettings({
          file,
          secrets,
          codex: codexStatusService.get(),
          catalog: cachedProviderCatalog(file),
        }),
        managedAdapterModels
      )),
    };
  }
  const { trainingModelText, trainingModelStream } =
    createTrainingModelRuntime({
      loadLocalByokRuntimeState: localByokRuntimeState,
      getManagedAdapterChatRuntime: () => managedAdapterChatRuntime,
      streamOpenPondHostedChatTurn,
    });

  const tasksetAuthoringSkillArtifact = await loadTasksetAuthoringSkillArtifact();
  const tasksetAuthoringSkillText = tasksetAuthoringSkillArtifact.bundle;
  const taskCreatorService = createTaskCreatorService({
    store,
    tasksetRootDir: path.join(storeDir, "training", "tasksets"),
    authoringSkillHash: contentHash(tasksetAuthoringSkillText),
    loadCodexHistoryThread: (sessionId) =>
      readCodexHistoryThreadPayload(sessionId, {
        attachmentRootDir,
        storageHome: store.home,
        maxEvents: 100_000,
      }),
    authorProposal: (input) =>
      authorTaskDesignWithModel({
        ...input,
        skillText: tasksetAuthoringSkillText,
        stream: async function* ({ model, reasoningEffort, messages, signal }) {
          yield {
            text: await trainingModelText({
              model,
              reasoningEffort,
              messages,
              signal,
              requestId: `task-authoring:${contentHash(input.id).slice(0, 40)}`,
            }),
          };
        },
      }),
  });
  await taskCreatorService.reconcileInterruptedCreations();
  const taskMinerService = createTaskMinerService({
    store,
    addSessionSource: (input) => taskCreatorService.addSessionSource(input),
  });
  onStartupFailure(() => taskMinerService.close());
  const datasetArtifactService = createDatasetArtifactService({
    store,
    workerProjectDir: path.resolve(process.cwd(), "python", "openpond-datasets"),
  });
  const {
    benchmarkTasksets,
    localTasksetWorkRuntime,
    resolveReleasedHarness,
    tasksetWorkRuntime,
  } = createBenchmarkRuntimeComposition({
    store,
    storeDir,
    deviceId: serverId,
    createSession,
    getSession,
    executeWorkspaceTool,
  });
  const taskEvaluationModelJudge = createTaskAttemptModelJudge({
    store,
    modelText: trainingModelText,
  });
  const preferenceComparisonModelJudge = createPreferenceComparisonModelJudge({
    modelText: trainingModelText,
    loadVisualCandidates: createPreferenceComparisonVisualLoader({ store }).loadVisualCandidates,
  });
  const preferenceComparisonService = createPreferenceComparisonService({
    store,
    storeDir,
    // The local server is already protected by its bearer boundary. Hosted
    // deployments replace this with organization-scoped authorization.
    authorize: ({ reviewerKey }) => Boolean(reviewerKey.trim()),
    modelJudge: preferenceComparisonModelJudge,
  });
  const taskEvaluationService = createTaskEvaluationService({
    store,
    storeDir,
    modelText: trainingModelText,
    modelStream: trainingModelStream,
    workRuntime: tasksetWorkRuntime,
    additionalWorkToolDefinitions: () => [
      createWebFetchModelToolDefinition(),
      createWebSearchModelToolDefinition({ executeWebSearch }),
    ],
    resolveTasksetRelease: (taskset) =>
      benchmarkTasksets.releaseForTaskset(taskset),
    resolveReleasedHarness,
    resolveTask: ({ tasksetId, taskId, split }) =>
      datasetArtifactService.task(tasksetId, taskId, split),
    modelJudge: taskEvaluationModelJudge,
  });
  onStartupFailure(() => taskEvaluationService.close());
  const localBenchmarkEvaluationService = createTaskEvaluationService({
    store,
    storeDir,
    modelText: trainingModelText,
    modelStream: trainingModelStream,
    workRuntime: localTasksetWorkRuntime,
    additionalWorkToolDefinitions: () => [
      createWebFetchModelToolDefinition(),
      createWebSearchModelToolDefinition({ executeWebSearch }),
    ],
    resolveTasksetRelease: (taskset) =>
      benchmarkTasksets.releaseForTaskset(taskset),
    resolveReleasedHarness,
    resolveTask: ({ tasksetId, taskId, split }) =>
      datasetArtifactService.task(tasksetId, taskId, split),
    modelJudge: taskEvaluationModelJudge,
  });
  const { datasetStorageService, datasetStoragePayload, modelProjectHosting, localAdapterPublication, catalogCache,
    trainingService, conversationServingOwner, managedAdapterSyncService, managedAdapterChatRuntime,
    streamSelectedOpenPondChatTurn } = createManagedTrainingComposition({
      store, storeDir, resolveAccess: resolveHostedApiAccess,
      resolveWorkspaceAccess: reviewIdentity.access,
      resolveModelTrainingProject: async id => projectMemberships.hostedDestination(await store.getSession(`resource-draft-${id}`)),
      resolveCatalogAccess: reviewIdentity.catalogAccess,
      resolveWorkspaceActor: reviewIdentity.actorId,
      account: async () => (await bootstrapPayload()).account,
      defaultTeam: readDefaultTeam,
      resolveReleasedHarness,
      resolveTasksetRelease: taskset => requireReleasedTaskset(benchmarkTasksets, taskset, store),
      gradeTaskAttempt: taskEvaluationService.grade,
      projectDatasetArtifact: datasetArtifactService.project,
      resolveDatasetTask: ({ tasksetId, taskId, split }) => datasetArtifactService.task(tasksetId, taskId, split),
      tasksetWorkRuntime, streamHosted: streamOpenPondHostedChatTurn, onStartupFailure,
      notifyCatalogChange: ({ kind, snapshotId }) => { void appendRuntimeEvent(event({ name: "diagnostic", source: "server",
        action: `desktop.catalog.${kind}`, status: "completed", data: snapshotId ? { snapshotId } : undefined })).catch(() => logger.warn("Desktop catalog notification failed")); },
      warnCatalogStorage: () => logger.warn("Desktop catalog storage is unavailable"),
    });
  const trainingChatSearchService = createTrainingChatSearchService({ store });
  const datasetImportService = createDatasetImportService({
    store,
    workerProjectDir: path.resolve(
      process.cwd(),
      "python",
      "openpond-datasets"
    ),
    datasetStorageRoot: async () =>
      (await datasetStorageService.settings()).datasetStorePath,
  });
  await datasetImportService.reconcile();
  let advancedSource: ReturnType<typeof createAdvancedRefinerEvaluationSource> | undefined;
  const advancedBoundary = createAdvancedRefinerPaidBoundary({storeDir, authorize:async pin => {
    if (!advancedSource) throw new Error("Advanced evaluation source authority is not ready.");
    await advancedSource.authorize(pin);
  },packageForPin:async pin=>{
    if(!advancedSource)throw new Error("Advanced evaluation source authority is not ready.");
    return (await advancedSource.read(pin)).packageValue;
  }});
  onStartupFailure(() => advancedBoundary.close());
  let reviewQuality: ReturnType<typeof createAdvancedRefinerReviewQuality> | undefined;
  const benchmarkDependencies = {
    advancedBoundary,
    store,
    storeDir,
    evaluation: localBenchmarkEvaluationService,
    benchmarkTasksets,
    loadProfileState: loadOpenPondProfileState,
    refinerStream: createHarnessRefinerBenchmarkModelStream(
      streamOpenPondHostedChatTurn,
    ),
    resolveUpstreamModel: resolveBenchmarkUpstreamModel,
  };
  const harnessRefinerBenchmarks = createHarnessRefinerBenchmarkService({...benchmarkDependencies,
    reviewQuality: context => {
      if (!reviewQuality) throw new Error("Advanced review source authority is not ready.");
      return reviewQuality(context);
    },
  });
  onStartupFailure(() => harnessRefinerBenchmarks.close());
  await harnessRefinerBenchmarks.reconcileInterrupted();
  const trainingApi = createTrainingApi({
    store,
    storeDir,
    taskCreator: taskCreatorService,
    taskMiner: taskMinerService,
    evaluation: taskEvaluationService,
    training: trainingService,
    conversationServingOwner,
    chatSearch: trainingChatSearchService,
    datasetArtifacts: datasetArtifactService,
    datasetImports: datasetImportService,
    benchmarkTasksets,
    harnessRefinerBenchmarks,
    preferenceComparisons: preferenceComparisonService,
    modelProjectHosting,
    localAdapterPublication,
    modelStarters: createModelStarterRuntime({ store, home: storeDir, resolveAccess: reviewIdentity.access }),
    modelStream: trainingModelStream,
    judgeProvider: createLearningHostedJudgeProvider({ stream: streamOpenPondHostedChatTurn }),
  });
  const {localExperiments,localNativeOwner,localProfileOwner,improvements,trainingPayload: readTrainingPayload,experimentImprovementPayload,turnTools,executeCandidateWorkspaceTool}=createCoordinatedEvaluationRuntime({store,storeDir,ownerId:serverId,localInferenceState:localByokRuntimeState,codexStatus:()=>refreshCodexStatus(true),
    resolveAccess:resolveHostedApiAccess,prepare:prepareProfileEvaluationRun,workflows:profileWorkflowsPayload,
    ...reviewIdentity,trainingRequest:trainingApi.request,loadAgentRuntime:createCandidateAgentRuntimeLoader({storeDir,loadArchive:createWorkAgentSdkArchiveLoader({storeDir})}),
    createSession,saveOutput:workOutputService.saveOwnedOutputBytes,
    recordOutput:async(sessionId,turnId,data)=>{await appendRuntimeEvent({id:randomUUID(),timestamp:now(),name:"workspace_action_result",source:"server",sessionId,turnId,action:"work_output_save",status:"completed",output:`Saved ${data.outputRef.title} as immutable case output.`,data});},
    sendTurn:(...args)=>turnRunner.sendTurn(...args),interruptSessionTurn:(...args)=>turnRunner.interruptSessionTurn(...args)});
  advancedSource=createAdvancedRefinerEvaluationSource({store,storeDir,
    resolveAccess:resolveHostedApiAccess,
    identity:async()=>({actorId:await reviewIdentity.actorId(),teamId:await reviewIdentity.teamId()}),
    loadEvidence:improvements.loadEvidence, localExperiments:()=>localExperiments,
  });
  reviewQuality=createAdvancedRefinerReviewQuality({source:advancedSource,boundary:advancedBoundary,
    benchmark:benchmarkDependencies,createSession});
  const {schedules,experimentEvaluationSchedulePayload,advancedRefinerEvaluationPayload}=createCoordinatedQualificationRuntime({
    store,storeDir,runtime:improvements,...reviewIdentity,resolveAccess:resolveHostedApiAccess,
    localExperiments:()=>localExperiments,source:advancedSource,benchmarks:harnessRefinerBenchmarks,benchmarkTasksets,
  });
  onStartupFailure(()=>schedules.close());
  candidateWorkspaceTool=executeCandidateWorkspaceTool;
  onStartupFailure(()=>localExperiments.close());
  onStartupFailure(()=>improvements.close());
  onStartupFailure(()=>schedules.stop());
  await localExperiments.recover();
  const trainingPayload: typeof readTrainingPayload = async (...args) => {
    const affected = trainingCatalogInvalidation(args[0]);
    const invalidate = affected ? catalogCache.captureInvalidation(affected) : undefined;
    const response = await readTrainingPayload(...args);
    await invalidate?.().catch(() => undefined);
    return response;
  };
  const chatResources = await createChatResourceRuntime({store,home:storeDir,ownerId:serverId,state:localByokRuntimeState,codexStatus:()=>refreshCodexStatus(true),imports:datasetImportService,visuals:htmlVisuals,improve:experimentImprovementPayload,append:appendRuntimeEvent,resolveInvocation:cliInvocations.resolve,teamExperiments:localExperiments,
    prepareProjectDraftLink: projectMemberships.prepareDraftLink, prepareProjectLink: projectMemberships.prepareLink, captureProjectCatalogInvalidation: catalogCache.captureInvalidation,
    hostedProjectDestination: projectMemberships.hostedDestination,
    resolveHostedOrigin: projectMemberships.resolveHostedOrigin,
    access: reviewIdentity.access });
  onStartupFailure(()=>chatResources.close());
  trainingApi.learning.start();
  onStartupFailure(() => trainingApi.learning.close());
  const teamChatAiExecutions = createTeamChatAiExecutionService({
    loadProviderRuntime: localByokRuntimeState,
    version,
  });
  onStartupFailure(() => teamChatAiExecutions.close());

  const {
    resolveApproval: resolveCodexApproval,
    handleCodexServerRequest,
    mapCodexNotification,
  } = createCodexBridge({
    store,
    upsertApproval,
    appendRuntimeEvent,
    providerRuntimeIngestionQueue: workQueues.providerRuntimeIngestion,
  });

  const { ensureCodexRuntime, flushCodexRuntimeEvents, stopCodexRuntime, closeCoordination } = createCodexRuntimeManager({
    appendRuntimeEvent,
    codexSessions,
    getCodexStatus: codexStatusService.get,
    handleCodexServerRequest,
    mapCodexNotification,
    optionsVersion: options.version,
    setCodexStatus: (status) => {
      codexStatusService.set(status);
    },
    store,
    storeDir,
    updateSession,
  });
  onStartupFailure(closeCoordination);
  const processLocalHarnessImprovementBoundary =
    createLocalHarnessImprovementRuntime({
      store,
      storeDir,
      queue: workQueues.harnessRefiner,
      streamOpenPondHostedChatTurn,
      appendRuntimeEvent,
      upsertModelUsageRecord: safeUpsertModelUsageRecord,
    });
  await processLocalHarnessImprovementBoundary.reconcilePending();
  const chatWorkflows = createChatWorkflowRuntime({
    store,
    stream: streamOpenPondHostedChatTurn,
    appendRuntimeEvent,
    queue: workQueues.chatWorkflow,
    getSession,
    createHostedSavedWork,
    isClosing: () => closing,
    logger,
    automation: {
      createReservedSession,
      executeConnectedAppTool,
      captureOwner: () => captureAutomationOwner(null),
    },
  });
  onStartupFailure(() => chatWorkflows.stop());
  const hostedPonder=createPonderHostedService({store,notifyCompletion:job=>turnRunner.notifyHostedPonderCompletion!(job),projects:async()=> (await listLocalProjects(store)).map(project=>({id:project.id,workspacePath:project.workspacePath})),access:async()=>{
    const context=await loadAuthenticatedOpenPondAccountContext();const id=context.accountState.profile?.id;
    if(context.accountState.state!=="signed_in"||!id)return null;
    const teamId=(await loadAppPreferences()).defaultTeamId ?? null;
    const client=createCapturedOpenPondPublicApiClient(context,teamId ?? undefined);
    return {client,account:{id,apiBaseUrl:client.audience,teamId}};
  }});
  const projectAgents = createProjectAgents({
    store, projects: projectMemberships, installationId: ponderInstallation.installationId,
    captureOwner: () => captureAutomationOwner(null), reserve: createReservedSession, resolveApproval,
    admit: (input): Promise<import("@openpond/contracts").TaskInput> => turnRunner.admitUserLocalMessage(input),
  });
  const turnRunner = createTurnRunner({
    lookupProjectWorkspaceResources: projectMemberships.chatWorkspaceResources,
    localPonderHosted:hostedPonder,
    requireProjectAgentTurn: projectAgents.requireTurn,
    isRemoteAgentModel: async (providerId, modelId) => providerId === "custom-openai-compatible" && modelId.startsWith("url:") &&
      (await (await import("./enclave/connection.js")).resolveUrlModel(storeDir, modelId)).protocol === "tvc",
    enclaveChat: async (modelId, prompt, signal) => (await import("@openpond/contracts/enclave")).EnclaveReplySchema.parse(await enclavePayload("chat", { id: modelId, prompt }, signal)),
    ...turnTools,
    isolatedProfileEvaluationForTurn:session=>localProfileOwner.isolatedProfileEvaluationForTurn(session),
    resolveModelTools:async context=>await localProfileOwner.resolveModelTools(context)??context.tools,
    executeProfileEvaluationAction:action=>localProfileOwner.executeProfileEvaluationAction(action),
    storageHome: storeDir,
    attachmentRootDir,
    store,
    loadSelectedHarnessRuntime: (session) =>
      loadLocalHarnessRuntimeForSession(store, session),
    ensureHarnessRunOverlay: (input) =>
      ensureLocalHarnessRunOverlay({ store, ...input }),
    harnessModelTools: createLocalHarnessModelToolDefinitions({ store, storeDir }),
    processHarnessImprovementBoundary: processLocalHarnessImprovementBoundary,
    resolveCreateImproveTaskset: (
      tasksetId: string,
      revision: number,
      contentHash: string
    ) => store.getTasksetRevision(tasksetId, revision, contentHash),
    gradeCreateImproveTaskAttempt: taskEvaluationService.grade,
    createSession,
    createReservedSession,
    localPonderProjects:()=>listLocalProjects(store),
    localPonderProviderSettings:()=>providerSettingsPayload({refreshCatalog:false}),
    upsertApproval,
    getSession,
    updateSession,
    completeTurn,
    failTurn,
    interruptTurn,
    defaultSessionCwd,
    findOpenPondApp,
    resolveSessionWorkspaceCwd,
    ensureCodexRuntime,
    flushCodexRuntimeEvents,
    stopCodexRuntime,
    appendWorkspaceDiffEvent,
    workspaceDiffBaseline,
    appendRuntimeEvent,
    executeWorkspaceTool,
    forkSandboxForSubagent: async ({ sandboxId, payload }) =>
      sandboxRequestPayload({ type: "fork", sandboxId, payload }),
    cleanupSandboxForSubagent: async ({ sandboxId }) =>
      sandboxRequestPayload({ type: "delete", sandboxId }),
    finalizeWorkTurn: workSandboxLifecycle.finalizeTurn,
    workInputsForSession: workOutputService.workInputsForSession,
    executeOpenPondCommand: openPondCommandAccess.executeCommand,
    executeProfileAction: profileRunPayload,
    executeProjectAction: projectActionRunPayload,
    executeChatResourceAction:chatResources.execute,
    assertChatTrainingWatch: chatResources.assertTrainingWatch,
    executeDatasetBuilderAction: async ({
      session,
      provider,
      model,
      action,
      payload,
    }) => {
      const profile = session.currentProfile
        ? await loadOpenPondProfileStateForRef(session.currentProfile)
        : await loadOpenPondProfileState();
      const profileId =
        session.currentProfile?.profileId ?? profile.activeProfile ?? "default";
      const creationId =
        typeof payload.creationId === "string" ? payload.creationId : null;
      const tasksetId =
        typeof payload.tasksetId === "string" ? payload.tasksetId : null;
      if (action === "start") {
        return trainingApi.request("start_creation", {
          profileId,
          sourceIds: Array.isArray(payload.sourceIds) ? payload.sourceIds : [],
          surface: "training_page",
          mode: payload.mode === "customize" ? "customize" : "defaults",
          entryMode: "manual",
          resourceIntent: "dataset",
          buildIntent: payload.buildIntent,
          buildSpecification: payload.buildSpecification,
          objective: payload.objective,
          methodHint: payload.methodHint,
          analysisModel: { providerId: provider, modelId: model },
          targetIntent: {
            kind: null,
            id: null,
            displayName: null,
            operation: "create",
          },
        });
      }
      if (action === "status")
        return trainingApi.request("state", { profileId });
      if (
        !creationId &&
        [
          "revise",
          "answer_questions",
          "approve_disclosure",
          "materialize",
          "cancel",
        ].includes(action)
      ) {
        throw new Error(
          "creationId is required for this Dataset Builder action."
        );
      }
      if (action === "revise") {
        return trainingApi.request("chat_creation", {
          creationId,
          message: payload.message,
        });
      }
      if (action === "answer_questions") {
        return trainingApi.request("answer_questions", {
          creationId,
          answers: payload.answers,
        });
      }
      if (action === "approve_disclosure") {
        return trainingApi.request("approve_disclosure", {
          creationId,
          approved: payload.approved === true,
        });
      }
      if (action === "materialize") {
        return trainingApi.request("approve_materialization", {
          creationId,
          approved: payload.approved === true,
        });
      }
      if (action === "cancel") {
        return trainingApi.request("cancel_creation", { creationId });
      }
      if (!tasksetId)
        throw new Error("tasksetId is required for Dataset testing.");
      if (action === "audit_graders") {
        return trainingApi.request("audit_graders", { tasksetId });
      }
      if (action === "calibrate_judges") {
        return trainingApi.request("calibrate_judges", { tasksetId });
      }
      if (action === "readiness") {
        return trainingApi.request("readiness", { tasksetId });
      }
      return trainingApi.request("baseline", {
        tasksetId,
        models: [{ providerId: provider, modelId: model }],
        seeds: [17],
        attemptsPerTask:
          typeof payload.attemptsPerTask === "number"
            ? payload.attemptsPerTask
            : 4,
        taskLimit:
          typeof payload.taskLimit === "number" ? payload.taskLimit : 8,
        split: payload.split ?? "train",
        selectionStrategy: "rft_easy_curriculum_v1",
      });
    },
    loadOpenPondProfileState,
    ...createProfileTurnDependencies(),
    loadOpenPondProfileLibrary,
    readOpenPondProfileSkill: readProfileSkill,
    loadBuiltInOpenPondSkills: async () => [
      await loadTasksetAuthoringProfileSkill(),
      ...(await loadBundledAuthoringSkills()),
    ],
    readBuiltInOpenPondSkill: async (name) => {
      if (name === "openpond-taskset-authoring")
        return readTasksetAuthoringProfileSkill();
      if (isBundledAuthoringSkillName(name))
        return readBundledAuthoringProfileSkill(name);
      throw new Error(`Built-in OpenPond skill not found: ${name}`);
    },
    loadOpenPondExtensionCatalog: loadExtensionCatalog,
    readOpenPondExtensionSkill: readExtensionSkill,
    executeWebSearch: executeWebSearch ?? undefined,
    createScheduledWork: chatWorkflows.createScheduledWork,
    executeConnectedAppTool,
    htmlVisuals,
    browserToolExecutor: browserControlQueue.executor,
    manageSidebarFile: async ({ session, action, path: requestedPath }) => {
      if (action === "list") {
        const response = await listSidebarFileBookmarksPayload();
        return {
          ...response,
          changed: null,
          nextStep:
            response.items.length === 0
              ? "There are no pinned or saved files."
              : `Listed ${response.items.length} sidebar file${
                  response.items.length === 1 ? "" : "s"
                }.`,
        };
      }
      const path = normalizeSidebarFilePath(requestedPath ?? "");
      const workspaceId =
        session.workspaceId ?? session.localProjectId ?? session.appId;
      if (!workspaceId) {
        throw new Error(
          "This chat is not attached to a workspace, so it cannot manage a workspace file."
        );
      }
      const workspaceKind =
        session.workspaceKind === "local_project" ? "local" : "sandbox";
      const workspaceName =
        session.workspaceName ??
        session.appName ??
        session.title ??
        workspaceId;
      const response = await patchSidebarFileBookmarkPayload({
        workspaceKind,
        workspaceId,
        workspaceName,
        path,
        status:
          action === "pin"
            ? "pinned"
            : action === "save_for_later"
            ? "saved_for_later"
            : "none",
        sourceSessionId: session.id,
      });
      const changed =
        response.items.find(
          (item) =>
            item.workspaceKind === workspaceKind &&
            item.workspaceId === workspaceId &&
            item.path === path
        ) ?? null;
      const verb =
        action === "pin"
          ? "Pinned"
          : action === "save_for_later"
          ? "Saved"
          : "Removed";
      return {
        ...response,
        changed,
        nextStep: `${verb} ${path}${
          action === "save_for_later" ? " for later" : ""
        }.`,
      };
    },
    listIntegrationConnections: listSandboxIntegrationConnections,
    loadPersonalizationSoul: async () =>
      (await loadPersonalizationSettings(store, storeDir)).soul,
    loadAppPreferences,
    loadProviderSettings: async () => (await localByokRuntimeState()).settings,
    loadSubagentProviderSettings: () => providerSettingsPayload({ refreshCatalog: false }),
    maybeCreateScaffoldForTurn,
    hostedSystemPrompt,
    appendAssistantText,
    appendHostedContextUsage,
    getPonderHistoryCredential:async providerId=> providerId === "openpond"
      ? ponderHostedCredential(await resolveHostedApiAccess())
      : ponderProviderCredential({providerId,...await localByokRuntimeState()}),
    streamLocalByokChatTurn: createLocalByokChatStream({
      home: store.home, managedAdapterChatRuntime, localByokRuntimeState, providerSecretPaths, now,
    }),
    streamOpenPondHostedChatTurn: streamSelectedOpenPondChatTurn,
    resolveSessionModelStream:experimentSessionStreamResolver(async(session,turn)=>
      await improvements.resolveSessionModelStream(session,turn)??await localNativeOwner.resolveSessionModelStream(session,turn)??await localProfileOwner.resolveSessionModelStream(session,turn)??await options.resolveSessionModelStream?.(session,turn)??null),
    subagentQueue: workQueues.subagent,
    turnFollowUpQueue: workQueues.turnFollowUp,
    maxHostedWorkspaceToolRounds,
    maxRepeatedInvalidToolRequests: 3,
  });
  onStartupFailure(() => turnRunner.close());
  const chatTrainingWatcher = chatResources.createTrainingWatcher(turnRunner.queueChatTrainingFollowup, message => logger.warn(message));
  const {
    sendTurn,
    interruptSessionTurn,
    applyCreateImproveAction,
    getCreateImproveRun,
    listCreateImproveRuns,
    resolveCreateImproveApproval,
    resolveSubagentPatchApplyApproval,
    runSubagentLifecycleAction,
  } = turnRunner;
  chatWorkflows.bindTurnRuntime(turnRunner);
  const taskMinerBackgroundLoop = createTaskMinerBackgroundLoop({
    service: taskMinerService,
    loadProfileState: loadOpenPondProfileState,
    isClosing: () => closing,
    logger,
  });
  onStartupFailure(() => taskMinerBackgroundLoop.stop());
  const localAgentScheduleLoop = createLocalAgentScheduleLoop({
    store,
    queue: workQueues.localAgentSchedule,
    isClosing: () => closing,
    loadProfileState: loadOpenPondProfileState,
    loadProfileLibrary: loadOpenPondProfileLibrary,
    appendRuntimeEvent,
    logger,
  });
  onStartupFailure(() => localAgentScheduleLoop.stop());
  async function resolveApproval(
    approvalId: string,
    payload: unknown
  ): Promise<Approval> {
    const nativeApproval = await turnRunner.resolveNativeAgentApproval(approvalId, payload);
    if (nativeApproval) return nativeApproval;
    const commandApproval = await openPondCommandAccess.resolveApproval(
      approvalId,
      payload
    );
    if (commandApproval) return commandApproval;
    const createImproveApproval = await resolveCreateImproveApproval(
      approvalId,
      payload
    );
    if (createImproveApproval) return createImproveApproval;
    const subagentPatchApplyApproval = await resolveSubagentPatchApplyApproval(
      approvalId,
      payload
    );
    if (subagentPatchApplyApproval) return subagentPatchApplyApproval;
    return resolveCodexApproval(approvalId, payload);
  }

  async function appendCodexCompactionCompletedIfNeeded(
    session: Awaited<ReturnType<typeof getSession>>,
    codexThreadId: string,
    reason: "manual",
    model: string | null
  ): Promise<RuntimeEvent> {
    const existing = findRecentCodexCompactionCompleted(
      await store.runtimeEventsForSession(session.id, {
        names: ["session.compaction.completed"],
        limit: 100,
      }),
      session.id,
      codexThreadId
    );
    if (existing) return existing;
    const completedEvent = event({
      sessionId: session.id,
      name: "session.compaction.completed",
      source: "server",
      appId: session.appId,
      status: "completed",
      output: "Compacted conversation context",
      data: {
        version: 1,
        provider: "codex",
        model,
        reason,
        mode: "native",
        codexThreadId,
      },
    });
    await appendRuntimeEvent(completedEvent);
    return completedEvent;
  }

  async function appendCompactionFailed(
    session: Awaited<ReturnType<typeof getSession>>,
    provider: ChatProvider,
    model: string | null,
    reason: "manual",
    error: unknown
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        name: "session.compaction.failed",
        source: "server",
        appId: session.appId,
        status: "failed",
        output: "Context compaction failed",
        error: message,
        data: {
          version: 1,
          provider,
          model,
          reason,
          error: message,
        },
      })
    );
  }


  const runRecordedManualHostedContextCompaction = createManualCompactionRecorder({ home: storeDir, safeUpsertModelUsageRecord, streamOpenPondHostedChatTurn: streamSelectedOpenPondChatTurn, localByokRuntimeState, providerSecretPaths });
  const desktopManagedAgentRoutes = createDesktopManagedAgentRoutes({
    store,
    getSession,
    turnRunner,
    localByokRuntimeState,
    refreshCodexStatus,
    loadAppPreferences,
    loadProfile: loadOpenPondProfileStateForRef,
    loadHarness: session => loadLocalHarnessRuntimeForSession(store, session),
  });
  const ponderDesktopManager = createPonderDesktopManager({ storeDir, installation: ponderInstallation, store,
    sessions: { createReservedSession }, runner: turnRunner, loadAppPreferences,
    providerSettings: () => providerSettingsPayload({ refreshCatalog: false }),
    profileLibrary: loadOpenPondProfileLibrary,
    localProjects: async () => readPonderLocalProjects(store.home),
    readOutput: workOutputService.readWorkOutput,
    outputs: async (sessionId, turnId) => (await workOutputService.listWorkOutputs([await getSession(sessionId)])).outputs
      .filter(output => output.sourceTurnId === turnId),
    relayRequest: payload => remoteRelayManager.callerRequest(payload), relayWake: () => remoteRelayManager.wake(),
    inspect: desktopManagedAgentRoutes.localManagedMessaging.inspect, warn: message => logger.warn(message) });
  const remoteRelayManager = createAccountRemoteRelayManager({ storeDir, installation: ponderInstallation, store,
    loadAppPreferences,
    inspect: desktopManagedAgentRoutes.localManagedMessaging.inspect,
    prepareOwnerAttachment: desktopManagedAgentRoutes.prepareOwnerAttachment,
    commands: {
      admit: input => turnRunner.admitUserLocalMessage(input), interrupt: (...args) => turnRunner.interruptSessionTurn(...args),
      createReserved: createReservedSession,
      resolveApproval },
    readQualifiedOutput: workOutputService.readQualifiedWorkOutput,
    caller: { needsConnection: ponderDesktopManager.needsRelay, requestAuthority: ponderDesktopManager.relayAuthority,
      receiveOffers: payload => {
        const offer = payload as { caller: string; operations: unknown; hasObligations: boolean };
        if (offer.caller !== "ponder" || typeof offer.hasObligations !== "boolean") throw new Error("ponder_relay_offer_invalid");
        ponderDesktopManager.receiveOperations(offer.operations, offer.hasObligations);
      } },
    listen: subscribeRuntimeEvents, warn: message => logger.warn(message) });
  changeAccountAuthority = createAccountAuthorityChange({
    before: async () => {
      projectMemberships.beforeAuthorityChange();
      await Promise.all([remoteRelayManager.beforeAuthorityChange(), ponderDesktopManager.beforeAuthorityChange(), catalogCache.beforeAuthorityChange()]);
    },
    after: () => {
      projectMemberships.afterAuthorityChange();
      remoteRelayManager.afterAuthorityChange();
      ponderDesktopManager.afterAuthorityChange();
      catalogCache.afterAuthorityChange();
    },
  });
  desktopManagedAgentRoutes.ponderRequestPayload = ponderDesktopManager.request;
  onStartupFailure(() => ponderDesktopManager.close());
  onStartupFailure(() => remoteRelayManager.close());
  async function compactSession(
    sessionId: string,
    payload: unknown
  ): Promise<unknown> {
    const input = CompactSessionRequestSchema.parse(payload ?? {});
    const session = await getSession(sessionId);
    if (session.status === "active")
      throw new Error("Cannot compact context while a turn is running.");
    if (session.status === "closed")
      throw new Error("Cannot compact a closed session.");
    const requestedModel = input.model ?? session.modelRef?.modelId ?? null;
    const configurationId = `manual-compaction:${randomUUID()}`;
    const configuration = await captureConfigRun(storeDir, configurationId, { task: { schema_version: 1, ...(requestedModel ? { chat: { model: { provider_id: session.provider, model_id: requestedModel } } } : {}) } });

    const priorEvents = await store.runtimeEventsForSession(sessionId);
    const startedEvent = event({
      sessionId,
      name: "session.compaction.started",
      source: "server",
      appId: session.appId,
      status: "started",
      output: "Compacting conversation context",
      data: {
        configurationId, effectiveRevision: configuration.effectiveRevision,
        version: 1,
        provider: session.provider,
        model: requestedModel,
        reason: input.reason,
      },
    });
    return runAgentCompaction({
      started: async () => { await appendRuntimeEvent(startedEvent); },
      compact: async () => {
      await assertConfigRunCurrent(storeDir, configuration);
      if (session.provider === "codex") {
        const runtime = await ensureCodexRuntime(session, {
          approvalPolicy: "on-request",
          sandbox: "workspace-write",
          model: requestedModel,
          codexPermissionMode: "default",
        });
        const compacted = await runtime.client.compactThread({
          threadId: runtime.threadId,
        });
        const completedEvent =
          compacted.completion === "response"
            ? await appendCodexCompactionCompletedIfNeeded(
                session,
                runtime.threadId,
                input.reason,
                requestedModel
              )
            : null;
        return {
          ok: true,
          mode: "native",
          method: compacted.method,
          summaryEventId: completedEvent?.id ?? null,
          response: compacted.response,
        };
      }

      const adapter = resolveContextCompactionAdapter(session.provider);
      if (adapter.kind !== "app_summary") throw new Error(adapter.reason);
      const state =
        adapter.route === "local_byok" ? await localByokRuntimeState() : null;
      const maxContextTokens =
        adapter.route === "local_byok"
          ? trustedProviderContextLimit({
              provider: session.provider,
              model: requestedModel,
              settings: state?.settings ?? null,
            })
          : null;
      if (adapter.route === "local_byok" && !maxContextTokens) {
        throw new Error(
          `Context compaction for ${session.provider} requires a selected model with a trusted context window.`
        );
      }
      const result = await runRecordedManualHostedContextCompaction({
        session,
        events: priorEvents,
        provider: adapter.provider,
        model: requestedModel,
        maxContextTokens,
        route: adapter.route,
        requestId: `${session.id}:context-compaction:${startedEvent.id}`,
        configuration,
      });
      const completedEvent = event({
        sessionId,
        name: "session.compaction.completed",
        source: "server",
        appId: session.appId,
        status: "completed",
        output: "Compacted conversation context",
        data: {
          version: 1,
          provider: adapter.provider,
          model: result.model,
          reason: input.reason,
          mode: "summary",
          summary: result.summary,
          compactedThroughEventId: result.compactedThroughEventId,
          compactedThroughTurnId: result.compactedThroughTurnId,
          preservedFromEventId: result.preservedFromEventId,
          preservedEventIds: result.preservedEventIds,
          preservedResourceRefs: result.preservedResourceRefs,
          sourceEventCount: result.sourceEventCount,
          preservedEventCount: result.preservedEventCount,
          fileLedger: result.fileLedger,
          continuationCapsule: result.continuationCapsule,
          inputTokensBefore: result.inputTokensBefore,
          inputTokensAfter: result.inputTokensAfter,
          maxContextTokens: result.maxContextTokens,
          tokenSource: result.tokenSource,
          metrics: result.metrics,
        },
      });
      await appendRuntimeEvent(completedEvent);
      return {
        ok: true,
        mode: "summary",
        summaryEventId: completedEvent.id,
        inputTokensBefore: result.inputTokensBefore,
        inputTokensAfter: result.inputTokensAfter,
        maxContextTokens: result.maxContextTokens,
        tokenSource: result.tokenSource,
      };
      },
      failed: async (error) => {
        await appendCompactionFailed(
          session,
          session.provider,
          requestedModel,
          input.reason,
          error
        );
      },
    });
  }
  const eventPagePayload = createRuntimeEventPagePayload(request => store.runtimeEventPageRows({ ...request, publicOnly: true }));
  const {
    listLocalAgentSchedulesPayload,
    syncLocalAgentSchedulesPayload,
    patchLocalAgentSchedulePayload,
    runLocalAgentSchedulePayload,
    listLocalAgentScheduleRunsPayload,
  } = createLocalAgentSchedulePayloads(localAgentScheduleLoop);
  async function patchSessionPayload(
    sessionId: string,
    payload: unknown
  ): Promise<unknown> {
    return isCodexHistorySessionId(sessionId)
      ? patchCodexHistorySessionPayload(sessionId, payload)
      : patchSession(sessionId, payload);
  }

  async function runSessionCommandPayload(
    sessionId: string,
    payload: unknown
  ): Promise<unknown> {
    const input = RunSessionCommandRequestSchema.parse(payload);
    const session = await getSession(sessionId);
    if (session.provider === "codex" || isCodexHistorySessionId(session.id)) {
      throw new Error(
        "OpenPond command access is not available for Codex sessions."
      );
    }
    return runOpenPondDirectCommand(
      {
        appendRuntimeEvent,
        executeLocalCommand: openPondCommandAccess.executeCommand,
        executeWorkspaceTool,
        getSession,
        runtimeEventsForSession: (targetSessionId) =>
          store.runtimeEventsForSession(targetSessionId),
      },
      {
        session,
        command: input.command,
        cwd: input.cwd ?? null,
        timeoutSeconds: input.timeoutSeconds ?? null,
      }
    );
  }

  async function startGitInstallPayload(): Promise<unknown> {
    const result = startMacOSCommandLineToolsInstall();
    if (result.ok) return result;
    throw new Error(result.error);
  }

  const harnessSettingsRoutes = createLocalHarnessSettingsRoutePayloads({ store, storeDir, evaluationReviewStream: harnessEvaluationReviewStream });
  const refinerSettingsRoutes = createRefinerProfileRoutePayloads(storeDir);
  const harnessEvaluationReviewScheduler = createLocalHarnessEvaluationReviewScheduler({
    store,
    storeDir,
    stream: harnessEvaluationReviewStream,
    isClosing: () => closing,
    logger,
  });
  onStartupFailure(() => harnessEvaluationReviewScheduler.stop());

  const {selectedEvaluationProfile,executeProfileEvaluationCase,executeProfileEvaluationRun,
    profileEvaluationRunPayload,profileEvaluationRunSuitePayload}=createProfileEvaluationRuntime({
    store,storeDir,workflows:profileWorkflowsPayload,prepare:prepareProfileEvaluationRun,
    resolveExternalDataset:resolveProfileExternalDataset,
    createSession:createSessionWithAutoTitle,
    sendTurn:(sessionId,payload,executionLimits)=>turnRunner.sendTurn(sessionId,payload,undefined,undefined,executionLimits),
    interruptSessionTurn:turnRunner.interruptSessionTurn,
  });

  const chatProfileExperiments=createChatProfileExperiments({store,loadPackage:run=>loadChatProfilePackage({store,home:storeDir,resolveExternalDataset:resolveProfileExternalDataset},run),selectedProfile:selectedEvaluationProfile,
    selectedProfileRef:async()=>(await loadOpenPondProfileLibrary()).lastUsed,
    execute:profileEvaluationRunPayload,discover:profileEvaluationsPayload,prepare:profileEvaluationPreparePayload,resolveInvocation:cliInvocations.resolve,attach:chatResources.associate});
  chatResources.setProfileOwner(chatProfileExperiments);

  const sessionFilesPayload = createSessionFileIndex({
    getSession,
    latestSequence: async id => (await store.threadDetailProjection(id))?.latestEventSequence ?? 0,
    events: id => store.runtimeEventsForSession(id, { names: ["session.started", "session.updated", "tool.completed", "workspace_action_result", "assistant.delta"] }),
  });

  const agentRuntime = createAppServer({
    ports: createAgentRuntimePorts({
      steerSessionTurn: turnRunner.steerSessionTurn,
      readTaskInbox: turnRunner.readTaskInbox,
      queueTaskInput: turnRunner.queueTaskInput,
      updateTaskInput: turnRunner.updateTaskInput,
      createSession: createUserSessionWithAutoTitle,
      getSession,
      turnsForSession: (sessionId) => store.turnsForSession(sessionId, 1_000),
      runtimeEventsForSession: (sessionId) =>
        store.runtimeEventsForSession(sessionId),
      sendTurn,
      isSessionTurnActive: turnRunner.isSessionTurnActive,
      waitForSessionTurnSettlement: turnRunner.waitForSessionTurnSettlement,
      interruptSessionTurn,
      resolveApproval: projectAgents.resolvePublicApproval,
      listProfileWorkflows: profileWorkflowsPayload,
      listProfileEvaluations: profileEvaluationsPayload,
      loadProfileTrainingSource: async () => {
        const workflows = await profileWorkflowsPayload();
        const release = await store.getHarnessReleaseRecord(workflows.harnessRelease.contentHash);
        if (!release || release.harnessRelease.id !== workflows.harnessRelease.id) {
          throw new Error("The selected Profile Harness release is unavailable.");
        }
        return profileTrainingSource({ release, storeDir });
      },
      prepareProfileEvaluationRun: profileEvaluationPreparePayload,
      runPreparedProfileEvaluation: profileEvaluationRunPayload,
      runProfileEvaluationSuite: profileEvaluationRunSuitePayload,
      executeProfileEvaluationCase,
      executeProfileEvaluationRun,
      compareProfileEvaluationRuns: createProfileEvaluationComparisonService({
        store, selectedProfile: selectedEvaluationProfile,
      }),
      buildProfileEvaluationReport: async (request) => {
        const selected = await selectedEvaluationProfile();
        return buildProfileEvaluationReport({ store, profileRef: selected.ref, request });
      },
      inspectHarness: harnessSettingsRoutes.harnessHistoryPayload,
      reviewHarnessProposal: harnessSettingsRoutes.reviewHarnessProposalPayload,
      reviewHarness: (request) => reviewSelectedLocalHarnessEvaluation({
        store,
        request,
        stream: harnessEvaluationReviewStream,
        continuation: { storeDir, stream: harnessEvaluationReviewStream },
      }),
      acceptHarnessEvaluationReview: async (request) => {
        const profile = await loadOpenPondProfileState();
        return trainingApi.request("accept_harness_review", {
          ...(request && typeof request === "object" && !Array.isArray(request)
            ? request
            : {}),
          profileId: profile.activeProfile ?? "default",
        });
      },
      materializeHarnessEvaluationTaskset: async (request) => {
        const input = request && typeof request === "object" && !Array.isArray(request)
          ? request as Record<string, unknown>
          : {};
        return trainingApi.request("approve_materialization", {
          creationId: input.creationId,
          approved: true,
        });
      },
      runHarnessEvaluationBaseline: (request) => runLocalHarnessEvaluationBaseline({ store, evaluation: taskEvaluationService, request }),
      validateHarness: async () => {
        const release = await resolveSelectedLocalHarnessRelease(store);
        return release
          ? {
              valid: true,
              workspaceId: release.workspaceId,
              harnessRelease: release.harnessRelease,
              agentSnapshot: release.agentSnapshot,
            }
          : { valid: false, reason: "No Local Harness release is selected." };
      },
      updateHarnessBackgroundReview:
        harnessSettingsRoutes.updateHarnessBackgroundReviewPayload,
      diffHarness: harnessSettingsRoutes.harnessDiffPayload,
      rollbackHarness: harnessSettingsRoutes.rollbackHarnessPayload,
      ...refinerSettingsRoutes,
      subscribeRuntimeEvents,
      observeRuntimeOperation: (runtimeEvent) => {
        logger.info("agent runtime operation", runtimeEvent);
      },
    }),
  }).runtime;

  const remoteAccess = createRemoteAccessManager({
    getActualPort: () => actualPort,
    logger,
    token,
    webRoot: options.webRoot ?? null,
    webTargetUrl: process.env.OPENPOND_REMOTE_ACCESS_TARGET,
  });
  const voiceTranscription = createVoiceTranscriptionService({
    storeDir,
    logger,
  });
  onStartupFailure(() => voiceTranscription.close());
  const { httpServer, terminalWebSockets } = createOpenPondHttpSurface({
    routeOptions: {
      configuration: createConfigurationPayloads(storeDir, changeAccountAuthority),
      host,
      getActualPort: () => actualPort,
      token,
      version,
      runtimeVersion,
      logger,
      openEventSubscriber,
      refreshCodexStatus,
      bootstrapPayload,
      projectMemberships,
      createSessionResourceDraft: createSessionResourceDraft({ storeDir, store, createReservedSession, access: reviewIdentity.access,
        prepareProjectLink: projectMemberships.prepareLink,
        readHistorySourceSession: async (id) => isCodexHistorySessionId(id) ? (await readCodexHistoryThreadRevision(id)).thread.session : null,
        readHostedVersion: ({ teamId, modelProjectId, versionHash }) =>
          trainingPayload("hosted_training_saved_version", { teamId, modelProjectId, versionHash }) }),
      renameResourceDraft: (sessionId, payload) => renameResourceDraft(store, sessionId, payload, reviewIdentity.access),
      localProjectActionCatalogPayload,
      skillSourceFilePayload,
      extensionCatalogPayload,
      extensionPreviewPayload,
      extensionAddPayload,
      extensionUpdatePayload,
      extensionUpdateAllPayload,
      extensionRemovePayload,
      eventPagePayload,
      sessionFilesPayload,
      listWorkOutputsPayload: async () => workOutputCatalog(await store.workOutputEvents()),
      captureWorkEvidencePayload: workEvidenceApi.capture,
      getWorkEvidencePayload: workEvidenceApi.get,
      recordWorkEvidenceFeedbackPayload: workEvidenceApi.recordFeedback,
      listWorkEvidenceFeedbackPayload: workEvidenceApi.listFeedback,
      classifyWorkEvidencePayload: workEvidenceApi.eligibility,
      ...harnessSettingsRoutes,
      ...refinerSettingsRoutes,
      ...createHostedSavedWorkRoutePayloads(async () => (await loadAppPreferences()).defaultTeamId),
      ...chatWorkflows.routePayloads,
      usageSummaryPayload: requestUrl => usageSummaryPayload({ requestUrl, store }),
      usageRecordsPayload: requestUrl => usageRecordsPayload({ requestUrl, store }),
      usageTurnCachePayload: requestUrl => usageTurnCachePayload({ requestUrl, store }),
      trainingPayload,
      localExperimentPayload:chatResources.teamRequest,
      modificationRecordings:createLocalModificationRecordings({store,...reviewIdentity,resolveAccess:resolveHostedApiAccess}),
      chatResourcePayload:chatResources.request,
      experimentImprovementPayload,experimentEvaluationSchedulePayload,advancedRefinerEvaluationPayload,
      learningProducerPayload: (endpoint, apiKey, payload) => trainingApi.learning.producerRequest(endpoint, apiKey, payload),
      datasetStoragePayload,
      listLocalAgentSchedulesPayload,
      syncLocalAgentSchedulesPayload,
      patchLocalAgentSchedulePayload,
      runLocalAgentSchedulePayload,
      listLocalAgentScheduleRunsPayload,
      subscribeCodexHistoryChanges,
      codexHistoryThreadPayload,
      sendCodexHistoryTurnPayload,
      interruptCodexHistoryTurnPayload,
      loadMoreOpenPondAppsPayload,
      workspaceTemplateConfigPayload,
      refreshOpenPondPayload,
      switchOpenPondPayload,
      saveOpenPondAccountPayload,
      removeOpenPondAccountPayload,
      signOutOpenPondAccountPayload,
      updateOpenPondAccountConfigPayload,
      profileCurrentPayload,
      profileCatalogPayload,
      profileWorkflowsPayload,
      profileEvaluationsPayload:chatProfileExperiments.discover,
      profileEvaluationPreparePayload:chatProfileExperiments.prepare,
      profileEvaluationRunPayload:chatProfileExperiments.request,
      profileEvaluationRunSuitePayload,
      profileEvaluationComparePayload,
      profileEvaluationSaveReportPayload,
      profileSelectPayload,
      profileRemovePayload,
      profilePublicationPreviewPayload,
      profilePublicationPublishPayload,
      profileInstallPayload,
      profileUpdatePayload,
      profileInitPayload,
      profileLoadPayload,
      profileCheckPayload,
      profileRenameAgentPayload,
      profileCommitPayload,
      profilePushPayload,
      profileRunPayload,
      updateAppPreferencesPayload,
      enclavePayload,
      providerSettingsPayload,
      desktopProviderSnapshotPayload,
      codexModelCatalogPayload,
      providerPlanUsagePayload,
      acpRegistryPayload,
      antigravityPayload,
      nativeAgentSetupPayload,
      nativeHistoryPayload,
      updateProviderSettingsPayload,
      listProviderModelsPayload,
      refreshProviderModelsPayload,
      writeProviderCredentialPayload,
      deleteProviderCredentialPayload,
      startOpenAiSubscriptionAuthPayload,
      validateProviderCredentialPayload,
      providerDiagnosticsPayload,
      recordClientDiagnosticPayload,
      updatePersonalizationPayload,
      reorderSidebarApps,
      patchSidebarAppPreference,
      listSidebarFileBookmarksPayload,
      patchSidebarFileBookmarkPayload,
      workspaceStatePayload,
      createWorkspaceBranchPayload,
      checkoutWorkspaceBranchPayload,
      workspaceDiffResource, workspaceLocalRunsPayload, workspaceLocalExperimentArtifactsPayload,
      workspaceFilePayload,
      workspaceFileVersionPayload,
      resolveWorkspaceFilePayload,
      workspaceHtmlPreviewPayload,
      htmlContentPreviewPayload,
      sandboxHtmlPreviewPayload,
      saveWorkspaceFilePayload,
      workspaceImagePayload,
      ...createMediaPayloads(attachmentRootDir, storeDir),
      workspaceLspTouchPayload,
      workspaceLspActionPayload,
      workspaceLspSettingsStatusPayload,
      workspaceLspRuntimeStatusPayload,
      restartWorkspaceLspPayload,
      createLocalProjectPayload,
      changeLocalProjectFolderPayload,
      deleteLocalProjectPayload,
      updateLocalProjectAgentSetupPayload,
      previewLocalProjectCloudSourcePayload,
      uploadLocalProjectCloudSourcePayload,
      organizationPayload: organizationRequestPayload,
      sandboxPayload: sandboxRequestPayload,
      teamChatPayload: teamChatRequestPayload,
      communityPayload: communityRequestPayload,
      executeTeamChatAiTurn: teamChatAiExecutions.execute,
      cancelTeamChatAiTurnExecution: teamChatAiExecutions.cancel,
      gitAvailabilityPayload: async () => checkWorkspaceGitAvailability(storeDir),
      startGitInstallPayload,
      remoteAccessPayload: remoteAccess.status,
      accountRemoteAccessPayload: (action, payload) => remoteRelayManager.settings(action, payload),
      enableRemoteAccessPayload: remoteAccess.enable,
      disableRemoteAccessPayload: remoteAccess.disable,
      voiceTranscriptionStatusPayload: voiceTranscription.status,
      transcribeVoicePayload: voiceTranscription.transcribe,
      ...desktopVisualHttp,
      agentRuntime,
      ...desktopManagedAgentRoutes,
      localPonder: createLocalPonderService({hosted:hostedPonder,store,createSession:createSessionWithAutoTitle,createReservedSession,
        notifyControl:relationship=>turnRunner.notifyLocalPonderControl!(relationship),
        providerSettings:() => providerSettingsPayload({refreshCatalog:false}),appendRuntimeEvent}),
      projectAgents,
      ponderDesktopConnectionPayload: ponderDesktopManager.connection,
      ponderDesktopAttachSessionPayload: ponderDesktopManager.attachSession,
      ponderDesktopProjectsPayload: ponderDesktopManager.projects,
      ponderDesktopShareProjectPayload: ponderDesktopManager.shareProject,
      createSession: createSessionWithAutoTitle,
      patchSession: patchSessionPayload,
      sendTurn,
      runSessionCommand: runSessionCommandPayload,
      patchSessionGoal: createSessionGoalPayload({ getSession, appendRuntimeEvent, activeClient: session => { const runtime = codexSessions.get(session.id); return runtime?.threadId === session.codexThreadId && runtime.client.isRunning() ? runtime.client : activeCodexHistoryClient(session.id); } }),
      recoverCodexSession: createSessionCodexRecovery({ getSession, getTurn: id => store.getTurn(id),
        latestTurn: id => store.latestTurnForSession(id), getInput: id => store.getTaskInput(id),
        activeTurnId: async id => turnRunner.isSessionTurnActive(id) ? (await store.latestTurnForSession(id, "in_progress"))?.id ?? null : null,
        ownsWriter: session => { const runtime = codexSessions.get(session.id); return runtime?.threadId === session.codexThreadId && runtime.client.isRunning(); },
        interrupt: (id, expected) => turnRunner.interruptSessionTurn(id, "Stopped to resume the saved message in OpenPond.", expected),
        waitForSettlement: id => turnRunner.waitForSessionTurnSettlement(id),
        resume: (id, input) => turnRunner.updateTaskInput(id, input.id, { action: "resume", expectedRevision: input.revision }),
        append: appendRuntimeEvent,
      }),
      ensureCloudWorkspaceReady,
      recordPreflightTurnFailure,
      listCreateImproveRunsPayload: async (requestUrl) => ({
        schemaVersion: "openpond.createImprove.runList.v1",
        runs: await listCreateImproveRuns({
          profileId: requestUrl.searchParams.get("profileId"),
          conversationId: requestUrl.searchParams.get("conversationId"),
          targetKind: createImproveTargetKind(
            requestUrl.searchParams.get("targetKind")
          ),
          targetId: requestUrl.searchParams.get("targetId"),
          limit: createImproveLimit(requestUrl.searchParams.get("limit")),
        }),
        generatedAt: new Date().toISOString(),
      }),
      getCreateImproveRunPayload: getCreateImproveRun,
      getCreateImproveCandidateDiffPayload: createImproveCandidateDiffPayload(getCreateImproveRun),
      applyCreateImproveAction,
      interruptSessionTurn,
      compactSession,
      executeWorkspaceTool,
      runSubagentLifecycleAction,
      resolveApproval,
    },
    terminalOptions: {
      host,
      getActualPort: () => actualPort,
      token,
      logger,
      defaultCwdForApp: defaultSessionCwd,
    },
    webRoot: options.webRoot ?? null,
  });
  const closeServer = createServerShutdown({
    serverId,
    logger,
    httpServer,
    store,
    workQueues,
    codexSessions: codexSessions.values(),
    markClosing: () => {
      closing = true;
    },
    backgroundLoops: [
      { stop: ponderActivityBridge.close },
      { stop: ponderDesktopManager.close },
      { stop: remoteRelayManager.close },
      { stop: conversationServingOwner.close },
      taskMinerBackgroundLoop,
      localAgentScheduleLoop,
      chatWorkflows, harnessEvaluationReviewScheduler, { stop: chatTrainingWatcher.close },
    ],
    browserControlQueue,
    closeEventSubscribers,
    terminalWebSockets,
    runtimeClosers: [
      closeAntigravity,
      sessionTitleService.close,
      chatResources.close,
      ()=>closeCoordinatedEvaluations({schedules,localExperiments,benchmarks:harnessRefinerBenchmarks,improvements,advancedBoundary,drainWork:async()=>{await hostedPonder.close();await turnRunner.close();}}),
      trainingApi.learning.close,
      waitForOpenPondRefresh,
      closeCoordination,
      teamChatAiExecutions.close,
      managedAdapterSyncService.close,
      taskMinerService.close,
      taskEvaluationService.close,
      trainingService.close,
      closeCloudWorkspaceReadiness,
      closeWorkspaceLsp,
      voiceTranscription.close,
      workSandboxLifecycle.close,
    ],
  });
  onStartupFailure(closeServer, true);
  if (options.httpEnabled !== false) {
    actualPort = await listenOpenPondHttpServer({
      host,
      httpServer,
      logger,
      port,
      serverId,
    });
  } else {
    actualPort = 0;
  }
  if (options.httpEnabled !== false) await publishRuntimeEndpoint(storeDir, `http://${host}:${actualPort}`, serverId);
  await turnRunner.recoverPendingSubagentCompletions();
  await turnRunner.recoverTaskInbox();
  hostedPonder.startMonitoring();
  workSandboxLifecycle.start();
  void ponderDesktopManager.start().catch(error => logger.warn("Pal desktop initialization failed", { error: String(error) }));
  void remoteRelayManager.start().catch(error => logger.warn("Remote relay initialization failed", { error: String(error) }));
  if (options.httpEnabled !== false) {
    schedules.start();
    localAgentScheduleLoop.start();
    await chatWorkflows.start();
    harnessEvaluationReviewScheduler.start(); chatTrainingWatcher.start();
  }

  return {
    agentRuntime,
    url: `http://${host}:${actualPort}`,
    token,
    tokenFile,
    storePath: store.storePath,
    status: {
      id: serverId,
      host,
      port: actualPort,
      startedAt,
      storePath: store.storePath,
      version,
      runtimeVersion,
    },
    close: closeServer,
    testHooks: {
      drainWorkQueues: workQueues.drain,
      workQueueReceipts: workQueues.receipts,
    },
  };
}
if (isCliEntrypoint(import.meta.url)) {
  runOpenPondServerCliEntrypoint({ createOpenPondServer, createOpenPondAppServer });
}
