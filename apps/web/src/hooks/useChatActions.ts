import { remoteMcpForTurn } from "../lib/remote-mcp-selection";
import { accountForTurn } from "../lib/personal-google-selection";
import { openPondAccountScopeKey } from "../lib/account-scope";
import { preferredChatModel, rememberChatSelection } from "../lib/chat-selection-preference";
import { decisionChatPromptForDisplay } from "../lib/decision-chat-draft";
import { openAutomationDraft } from "../lib/automation-draft-intent";
import { useRef, type Dispatch, type SetStateAction } from "react";
import type {
  BootstrapPayload,
  ChatAttachment,
  ChatProvider,
  CloudProject,
  CodexPermissionMode,
  CodexReasoningEffort,
  Experience,
  CreateImproveRun,
  LocalProject,
  LocalProjectOpenPondLink,
  OpenPondCommandAccessMode,
  OpenPondApp,
  ProviderSettings,
  RuntimeEvent,
  Session,
  SubagentDelegationMode,
  UsageRequestAttribution,
  WorkspaceState,
} from "@openpond/contracts";
import { desktopExperience } from "../lib/experience-options";
import { DEFAULT_OPENPOND_CHAT_MODEL } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import {
  codexPermissionTurnInput,
  effectiveReasoningEffortForModel,
  modelForTurn,
  modelRefForTurn,
  providerModelSupportsReasoning,
  projectSelectionKey,
  type ChatMessage,
  type AppView,
  type SidebarProjectItem,
} from "../lib/app-models";
import {
  promptContainsChatAppMention,
  resolveMentionedChatApp as resolveMentionedSandboxChatApp,
  sandboxMentionApps,
} from "../lib/chat-app-mentions";
import {
  resolveMentionedConnectedApps,
  type ConnectedAppMentionOption,
} from "../lib/connected-app-mentions";
import { resolveMentionedAction } from "../lib/action-mentions";
import {
  composerSlashCommandAllowedInExperience,
  parseComposerDirectCommandPrompt,
  parseComposerSlashCommandPrompt,
} from "../lib/composer-slash-commands";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import {
  buildOpenPondAgentRunInput,
  buildOpenPondAppActionRunInput,
  buildOpenPondProfileActionRunInput,
  openPondAgentSlashCommandInfo,
  openPondProfileActionInfo,
  supportsDirectAgentMention,
  unsupportedAgentMention,
} from "../lib/openpond-action-run";
import {
  buildHybridWorkspaceSessionRequest,
  resolveHybridWorkspaceTarget,
} from "../lib/hybrid-workspace-session";
import { openPondActionProjectTarget } from "../lib/openpond-action-project";
import {
  type OpenPondOrganization,
} from "../lib/organization-types";
import { requireProjectWorkspaceAccess } from "../lib/project-workspace";
import { mergeLiveRuntimeEventLists } from "../lib/runtime-event-lists";
import type {
  SandboxActionCatalogEntry,
  SandboxAgent,
  SandboxAgentRunResponse,
} from "../lib/sandbox-types";
import {
  preloadSandboxAgents,
  readSandboxAgentsFromMemory,
} from "../lib/sandbox-agent-memory";
import {
  createPendingUserChatMessage,
  type PendingChatUserMessage,
} from "../lib/pending-chat-messages";
import { upsertSessionPreservingLocalSidebarState } from "../lib/session-state";
import {
  isCloudWorkspaceKind,
  isHybridWorkspaceSession,
  localWorkspaceSessionMetadata,
  type WorkspaceTargetValue,
} from "../lib/workspace-location";
import { confirmedLinkedCloudProject } from "../lib/cloud-link-trust";

type UseChatActionsInput = {
  applyBootstrapPayload: (payload: BootstrapPayload) => void;
  connection: ClientConnection | null;
  codexPermissionMode: CodexPermissionMode;
  codexReasoningEffort: CodexReasoningEffort;
  openPondCommandAccessMode: OpenPondCommandAccessMode;
  draftModel: string;
  draftProvider: ChatProvider;
  experience: Experience;
  expandProject: (projectId: string) => void;
  ensureCloudSessionReady?: (session: Session) => Promise<Session>;
  getPrompt: () => string;
  bootstrap: BootstrapPayload | null;
  chatMessages: ChatMessage[];
  apps: OpenPondApp[];
  connectedAppMentions: ConnectedAppMentionOption[];
  mentionedAppId: string | null;
  refreshWorkspace: (
    appId: string | null | undefined,
    ensure?: boolean
  ) => Promise<WorkspaceState | null>;
  refreshWorkspaceDiff: (appId?: string | null | undefined) => Promise<unknown>;
  selectedApp: OpenPondApp | null;
  selectedActionCatalog: SandboxActionCatalogEntry[];
  openPondActionCatalog: SandboxActionCatalogEntry[];
  cloudProjects: CloudProject[];
  accountScopeKey?: string | null;
  projectOrganization: OpenPondOrganization | null;
  projectScopeKey: string;
  confirmProjectAction: (input: { title: string; body: string; confirmLabel: string }) => Promise<boolean>;
  selectedCloudProject: CloudProject | null;
  selectedProject: LocalProject | null;
  selectedProjectLinkedOpenPondApp: LocalProjectOpenPondLink | null;
  selectedSession: Session | null;
  sessions: Session[];
  workspaceTarget: WorkspaceTargetValue;
  subagentDelegationMode: SubagentDelegationMode | null;
  setDraftModel: Dispatch<SetStateAction<string>>;
  setDraftProvider: Dispatch<SetStateAction<ChatProvider>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setPrompt: Dispatch<SetStateAction<string>>;
  setMentionedAppId: Dispatch<SetStateAction<string | null>>;
  setCodexHistoryEvents: Dispatch<SetStateAction<RuntimeEvent[]>>;
  setCodexHistorySessions: Dispatch<SetStateAction<Session[]>>;
  onCodexHistoryTurnActivityChange?: (
    sessionId: string,
    active: boolean
  ) => void;
  onCodexHistoryTurnPayload?: (payload: CodexHistoryTurnPayload) => void;
  onPendingUserMessage?: (message: PendingChatUserMessage) => void;
  mergeSessionEvents: (events: readonly RuntimeEvent[]) => void;
  setSelectedAppId: Dispatch<SetStateAction<string | null>>;
  setSelectedProjectId: Dispatch<SetStateAction<string | null>>;
  setSelectedSessionId: Dispatch<SetStateAction<string | null>>;
  setSessions: Dispatch<SetStateAction<Session[]>>;
  setView: Dispatch<SetStateAction<AppView>>;
  setWorkspaceBusy: Dispatch<SetStateAction<boolean>>;
};

type CodexHistoryTurnPayload = {
  session: Session;
  events: RuntimeEvent[];
};

const sessionAutoTitlePrompt = (prompt: string) => prompt.slice(0, 20_000);

type SendPromptOptions = {
  session?: Session | null;
  draftProject?: SidebarProjectItem | null;
  selectSession?: boolean;
  experience?: Experience;
  onSessionCreated?: (session: Session) => void;
  onCodexHistoryOptimisticEvent?: (event: RuntimeEvent) => void;
  clearPrompt?: () => void;
  provider?: ChatProvider;
  model?: string;
  chatMessages?: ChatMessage[];
  displayPrompt?: string;
  usageAttribution?: UsageRequestAttribution;
  openPondCommandAccessMode?: OpenPondCommandAccessMode;
  turnMetadata?: Record<string, unknown>;
  sessionMetadata?: Record<string, unknown>;
};

export function sendTurnModelSelectionPayload({
  model,
  provider,
  providerSettings,
}: {
  model: string;
  provider: ChatProvider;
  providerSettings?: ProviderSettings | null;
}) {
  return {
    model: modelForTurn(provider, model, providerSettings),
    modelRef: modelRefForTurn(provider, model, providerSettings),
  };
}

function appendRuntimeEventIfMissing(
  events: RuntimeEvent[],
  event: RuntimeEvent
): RuntimeEvent[] {
  return events.some((candidate) => candidate.id === event.id)
    ? events
    : [...events, event];
}

function optimisticCodexHistoryTurnStartedEvent(
  sessionId: string,
  prompt: string
): RuntimeEvent {
  const timestamp = new Date().toISOString();
  const localId = `codex_history_optimistic_${timestamp}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  return {
    id: localId,
    sessionId,
    turnId: `${localId}_turn`,
    name: "turn.started",
    timestamp,
    source: "chat_action",
    args: { prompt },
    status: "started",
  };
}

function optimisticCodexHistoryTurnFailedEvent(
  startedEvent: RuntimeEvent,
  error: unknown
): RuntimeEvent {
  return {
    id: `${startedEvent.id}_failed`,
    sessionId: startedEvent.sessionId,
    turnId: startedEvent.turnId,
    name: "turn.failed",
    timestamp: new Date().toISOString(),
    source: "server",
    status: "failed",
    error: error instanceof Error ? error.message : String(error),
  };
}

function directActionRunEvents({
  action,
  prompt,
  runPayload,
  sessionId,
}: {
  action: SandboxActionCatalogEntry;
  prompt: string;
  runPayload: SandboxAgentRunResponse;
  sessionId: string;
}): RuntimeEvent[] {
  const timestamp = new Date().toISOString();
  const turnId = `openpond_action_${runPayload.run.id}`;
  const status =
    runPayload.run.status === "failed"
      ? "failed"
      : runPayload.run.status === "succeeded"
      ? "completed"
      : "started";
  return [
    {
      id: `${turnId}_user`,
      sessionId,
      turnId,
      name: "turn.started",
      timestamp,
      source: "chat_action",
      args: { prompt },
    },
    {
      id: `${turnId}_result`,
      sessionId,
      turnId,
      name: "workspace_action_result",
      timestamp: runPayload.run.updatedAt ?? timestamp,
      source: "chat_action",
      action: "sandbox_run_action",
      appId: null,
      status,
      output:
        status === "completed"
          ? `Ran ${action.label ?? action.name ?? action.id}`
          : `Started ${action.label ?? action.name ?? action.id}`,
      data: {
        openPondActionRun: true,
        action: {
          name: action.id,
          label: action.label ?? action.name ?? action.id,
          implementation: action.implementation,
        },
        agent: runPayload.agent,
        run: runPayload.run,
        sandbox: runPayload.sandbox ?? null,
        actionSummary: runPayload.run.actionSummary ?? null,
        responseSummary: runPayload.run.responseSummary ?? null,
        traceSummary: runPayload.run.traceSummary ?? null,
        evalSummary: runPayload.run.evalSummary ?? null,
        sourceSummary: runPayload.run.sourceSummary ?? null,
      },
    },
  ];
}

export function useChatActions({
  applyBootstrapPayload,
  connection,
  codexPermissionMode,
  codexReasoningEffort,
  openPondCommandAccessMode,
  draftModel,
  draftProvider,
  experience,
  expandProject,
  ensureCloudSessionReady,
  getPrompt,
  bootstrap,
  chatMessages,
  apps,
  connectedAppMentions,
  mentionedAppId,
  refreshWorkspace,
  refreshWorkspaceDiff,
  selectedApp,
  selectedActionCatalog,
  openPondActionCatalog,
  cloudProjects,
  accountScopeKey,
  projectOrganization,
  projectScopeKey,
  confirmProjectAction,
  selectedCloudProject,
  selectedProject,
  selectedProjectLinkedOpenPondApp,
  selectedSession,
  workspaceTarget,
  subagentDelegationMode,
  setDraftModel,
  setDraftProvider,
  setError,
  setPrompt,
  setMentionedAppId,
  setCodexHistoryEvents,
  setCodexHistorySessions,
  onCodexHistoryTurnActivityChange,
  onCodexHistoryTurnPayload,
  onPendingUserMessage,
  mergeSessionEvents,
  setSelectedAppId,
  setSelectedProjectId,
  setSelectedSessionId,
  setSessions,
  setView,
  setWorkspaceBusy,
}: UseChatActionsInput) {
  function refreshBootstrapAfterAcceptedTurn(
    connectionForTurn: ClientConnection,
  ): void {
    void api
      .bootstrap(connectionForTurn)
      .then(applyBootstrapPayload)
      .catch((refreshError) => {
        console.warn(
          "[chat] Message was accepted, but the post-send bootstrap refresh failed.",
          refreshError,
        );
        const detail =
          refreshError instanceof Error
            ? refreshError.message
            : String(refreshError);
        setError(`Message sent, but the chat list could not refresh: ${detail}`);
      });
  }

  const currentProjectOwner = useRef("");
  const projectOwnerPrefix = JSON.stringify([projectScopeKey, projectOrganization?.teamId]) + ":";
  const projectOwner = projectOwnerPrefix + JSON.stringify([selectedProject?.id, selectedSession?.id]);
  currentProjectOwner.current = projectOwner;
  const activeTurnSessionIdsRef = useRef<Set<string>>(new Set());
  const providerSettings = bootstrap?.providers ?? null;

  function commandAccessModeForProvider(
    provider: ChatProvider,
    mode: OpenPondCommandAccessMode
  ) {
    return provider === "codex" ? undefined : mode;
  }

  function isDirectCommandSession(
    session: Session | null | undefined
  ): session is Session {
    return Boolean(
      session &&
        session.provider !== "codex" &&
        ((session.workspaceKind === "local_project" && session.cwd?.trim()) ||
          ((session.workspaceKind === "sandbox" ||
            session.workspaceKind === "sandbox_template" ||
            session.workspaceKind === "sandbox_app") &&
            session.workspaceId))
    );
  }

  function changeDraftProvider(provider: ChatProvider, selectedModel?: string, sessionId?: string | null) {
    const model = selectedModel ?? preferredChatModel(provider, providerSettings);
    rememberChatSelection(provider, model, sessionId);
    setDraftProvider(provider);
    setDraftModel(model);
    setView("chat");
  }

  async function sandboxAgentForProject(
    projectId: string,
    teamId: string
  ): Promise<SandboxAgent | null> {
    const cachedAgents = readSandboxAgentsFromMemory(teamId, accountScopeKey);
    const agents =
      cachedAgents ??
      (await preloadSandboxAgents({
        teamId,
        accountKey: accountScopeKey,
        fetchAgents: async (nextTeamId) => {
          const agentsPayload = await api.listSandboxAgents(connection!, {
            teamId: nextTeamId,
          });
          return agentsPayload.agents;
        },
      }));
    return agents.find((agent) => agent.projectId === projectId) ?? null;
  }

  async function runSyncCloudCommand(input: {
    clearPromptForTurn: () => void;
    displayPrompt: string;
    onSessionCreated?: (session: Session) => void;
    selectSession: boolean;
  }): Promise<boolean> {
    if (!connection) return false;
    const project = selectedProject;
    if (!project) {
      throw new Error("Select a local Project before using /sync-cloud.");
    }
    if (!projectOrganization) throw new Error("Select a workspace before using /sync-cloud.");
    const teamId = projectOrganization.teamId;
    const organization = await requireProjectWorkspaceAccess(connection, teamId);
    if (currentProjectOwner.current !== projectOwner) return false;
    const projectKey = projectSelectionKey("local", project.id);
    const confirmedCloudProject = confirmedLinkedCloudProject(
      project,
      cloudProjects
    );
    if (project.linkedSandboxProject?.teamId === organization.teamId && !confirmedCloudProject) {
      throw new Error("The linked cloud project could not be verified.");
    }
    const { preview } = await api.previewLocalProjectCloudSource(connection, project.id, { teamId });
    if (currentProjectOwner.current !== projectOwner) return false;
    if (preview.targetProjectId !== (confirmedCloudProject?.teamId === teamId ? confirmedCloudProject.id : null))
      throw new Error("The cloud project link changed. Review the current destination before uploading.");
    const count = `${preview.fileCount} ${preview.fileCount === 1 ? "file" : "files"}`;
    if (!await confirmProjectAction({
      title: "Sync project to Cloud",
      body: `Upload ${count} from ${project.name} to ${projectOrganization.displayName} / ${preview.targetProjectName} (${preview.branch})?`,
      confirmLabel: "Upload source",
    })) return false;
    if (currentProjectOwner.current !== projectOwner) return false;
    const session = await api.createSession(connection, {
      provider: "openpond",
      modelRef: modelRefForTurn(
        "openpond",
        DEFAULT_OPENPOND_CHAT_MODEL,
        providerSettings
      ),
      openPondCommandAccessMode: commandAccessModeForProvider(
        "openpond",
        openPondCommandAccessMode
      ),
      appId: null,
      appName: null,
      workspaceKind: "local_project",
      workspaceId: project.id,
      workspaceName: project.name,
      localProjectId: project.id,
      cloudProjectId: confirmedCloudProject?.teamId === organization.teamId ? confirmedCloudProject.id : null,
      cloudTeamId: confirmedCloudProject?.teamId === organization.teamId ? organization.teamId : null,
      cwd: project.workspacePath,
      title: `Sync ${project.name} to Cloud`,
    });
    if (currentProjectOwner.current !== projectOwner) return false;
    const ownerUnchanged = () => currentProjectOwner.current.startsWith(projectOwnerPrefix);
    setSessions((current) => [session, ...current]);
    input.onSessionCreated?.(session);
    if (input.selectSession) {
      setSelectedSessionId(session.id);
      setSelectedProjectId(projectKey);
      setSelectedAppId(null);
      setView("chat");
      expandProject(projectKey);
    }
    input.clearPromptForTurn();
    setWorkspaceBusy(true);
    try {
      const upload = await api.uploadLocalProjectCloudSource(
        connection,
        project.id,
        {
          teamId: organization.teamId,
          projectName: preview.targetProjectName,
          branch: preview.branch,
          expectedTargetProjectId: preview.targetProjectId,
          expectedReviewHash: preview.reviewHash,
          chatSessionId: session.id,
          displayPrompt: input.displayPrompt,
        }
      );
      if (!ownerUnchanged()) return true;
      applyBootstrapPayload(upload.bootstrap);
      expandProject(projectKey);
      expandProject(projectSelectionKey("cloud", upload.project.id));
      return true;
    } catch (syncError) {
      const payload = await api.bootstrap(connection).catch(() => null);
      if (payload && ownerUnchanged()) applyBootstrapPayload(payload);
      throw syncError;
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function runDirectCommand(input: {
    command: string;
    clearPromptForTurn: () => void;
    project: LocalProject | null;
    cloudProject: CloudProject | null;
    modelForTurnValue: string;
    onSessionCreated?: (session: Session) => void;
    openPondCommandAccessModeForTurn: OpenPondCommandAccessMode;
    providerForTurn: ChatProvider;
    selectedSessionForTurn: Session | null;
    selectSession: boolean;
  }): Promise<boolean> {
    if (!connection) return false;
    if (
      input.providerForTurn === "codex" ||
      input.selectedSessionForTurn?.provider === "codex"
    ) {
      return false;
    }

    let session = isDirectCommandSession(input.selectedSessionForTurn)
      ? input.selectedSessionForTurn
      : null;
    if (!session && input.selectedSessionForTurn) {
      throw new Error("Select a project to use this.");
    }
    if (!session) {
      const cloudProject = input.cloudProject;
      if (cloudProject) {
        const projectKey = projectSelectionKey(
          "cloud",
          cloudProject.id
        );
        const sessionProvider = input.providerForTurn;
        session = await api.createSession(connection, {
          provider: sessionProvider,
          modelRef: modelRefForTurn(
            sessionProvider,
            input.modelForTurnValue,
            providerSettings
          ),
          openPondCommandAccessMode: commandAccessModeForProvider(
            sessionProvider,
            input.openPondCommandAccessModeForTurn
          ),
          appId: null,
          appName: null,
          workspaceKind: "sandbox",
          workspaceId: cloudProject.id,
          workspaceName: cloudProject.name,
          localProjectId: null,
          cloudProjectId: cloudProject.id,
          cloudTeamId: cloudProject.teamId,
          cwd: null,
          autoTitlePrompt: sessionAutoTitlePrompt(input.command),
        });
        setSessions((current) => [session!, ...current]);
        input.onSessionCreated?.(session);
        if (input.selectSession) {
          setSelectedSessionId(session.id);
          setSelectedProjectId(projectKey);
          setSelectedAppId(null);
          setView("chat");
          expandProject(projectKey);
        }
      } else {
        const project = input.project;
        if (!project) {
          throw new Error("Select a project to use this.");
        }
        const confirmedCloudProject = confirmedLinkedCloudProject(
          project,
          cloudProjects
        );
        const projectKey = projectSelectionKey("local", project.id);
        const sessionProvider = input.providerForTurn;
        session = await api.createSession(connection, {
          provider: sessionProvider,
          modelRef: modelRefForTurn(
            sessionProvider,
            input.modelForTurnValue,
            providerSettings
          ),
          openPondCommandAccessMode: commandAccessModeForProvider(
            sessionProvider,
            input.openPondCommandAccessModeForTurn
          ),
          appId: null,
          appName: null,
          workspaceKind: "local_project",
          workspaceId: project.id,
          workspaceName: project.name,
          localProjectId: project.id,
          cloudProjectId: confirmedCloudProject?.id ?? null,
          cloudTeamId: confirmedCloudProject?.teamId ?? null,
          cwd: project.workspacePath,
          autoTitlePrompt: sessionAutoTitlePrompt(input.command),
        });
        setSessions((current) => [session!, ...current]);
        input.onSessionCreated?.(session);
        if (input.selectSession) {
          setSelectedSessionId(session.id);
          setSelectedProjectId(projectKey);
          setSelectedAppId(null);
          setView("chat");
          expandProject(projectKey);
        }
      }
    }
    if (!session) {
      throw new Error("Select a project to use this.");
    }

    input.clearPromptForTurn();
    const payload = await api.runSessionCommand(connection, session.id, {
      command: input.command,
      cwd: session.cwd,
    });
    setSessions((current) =>
      upsertSessionPreservingLocalSidebarState(current, payload.session)
    );
    mergeSessionEvents(payload.events);
    return true;
  }

  async function sendPrompt(
    attachments: ChatAttachment[] = [],
    selectedAction: SandboxActionCatalogEntry | null = null,
    promptOverride?: string,
    options: SendPromptOptions = {}
  ): Promise<boolean> {
    const promptForTurn = promptOverride ?? getPrompt();
    let value =
      promptForTurn.trim() ||
      (attachments.length > 0 ? "Please review the attached files." : "");
    if (!connection || !value) return false;
    const displayPromptForTurn = options.displayPrompt?.trim() || value;
    const providerForTurn = options.provider ?? draftProvider;
    const modelForTurnValue = options.model ?? draftModel;
    const openPondCommandAccessModeForTurn =
      options.openPondCommandAccessMode ?? openPondCommandAccessMode;
    const explicitTurnContext = options.session !== undefined;
    const selectedSessionForTurn = explicitTurnContext
      ? options.session ?? null
      : selectedSession;
    const draftProject = explicitTurnContext && !selectedSessionForTurn ? options.draftProject : null;
    const experienceForTurn =
      desktopExperience(options.experience ?? selectedSessionForTurn?.experience ?? experience);
    const repositoryWorkTurn =
      experienceForTurn === "development" ||
      (experienceForTurn === "work" && (
        selectedSessionForTurn?.workspaceKind === "local_project" ||
        Boolean(selectedSessionForTurn?.localProjectId) ||
        Boolean(selectedSessionForTurn?.cloudProjectId) ||
        Boolean(draftProject) ||
        (!explicitTurnContext && Boolean(
          selectedProject ||
            selectedCloudProject ||
            selectedApp ||
            workspaceTarget === "hybrid" ||
            workspaceTarget === "local"
        ))
      ));
    const selectedAppForTurn =
      explicitTurnContext || !repositoryWorkTurn ? null : selectedApp;
    const selectedProjectForTurn =
      draftProject?.kind === "local" ? draftProject.project : explicitTurnContext || !repositoryWorkTurn ? null : selectedProject;
    const selectedCloudProjectForTurn =
      draftProject?.kind === "cloud" ? draftProject.project : explicitTurnContext || !repositoryWorkTurn ? null : selectedCloudProject;
    const selectedProjectLinkedOpenPondAppForTurn =
      explicitTurnContext || !repositoryWorkTurn
        ? null
        : selectedProjectLinkedOpenPondApp;
    const hybridTargetForTurn =
      !explicitTurnContext && repositoryWorkTurn && workspaceTarget === "hybrid";
    const shouldSelectSession = options.selectSession ?? true;
    const turnChatMessages = options.chatMessages ?? chatMessages;
    const mentionedAppIdForTurn =
      options.session !== undefined ? null : mentionedAppId;
    const clearPromptForTurn =
      options.clearPrompt === undefined
        ? () => {
            setPrompt("");
            setMentionedAppId(null);
          }
        : options.clearPrompt;
    const workflowCommand = selectedAction ? null : parseComposerSlashCommandPrompt(value);
    if (workflowCommand?.command === "workflow") {
      if (attachments.length > 0) {
        setError("Open the automation draft before importing a Markdown prompt.");
        return false;
      }
      const opened = await openAutomationDraft(workflowCommand.args, selectedSessionForTurn?.id);
      if (opened) clearPromptForTurn();
      return opened;
    }
    const actionMentionResolution = selectedAction
      ? null
      : resolveMentionedAction(value, selectedActionCatalog);
    if (actionMentionResolution && !supportsDirectAgentMention(actionMentionResolution.action)) {
      setError(unsupportedAgentMention);
      return false;
    }
    const selectedActionForTurn =
      selectedAction ?? actionMentionResolution?.action ?? null;
    const actionPromptForRun = actionMentionResolution?.prompt || value;
    const directCommandForTurn =
      repositoryWorkTurn && !selectedActionForTurn
        ? parseComposerDirectCommandPrompt(value)
        : null;
    const parsedSlashCommandForTurn =
      selectedActionForTurn || directCommandForTurn
        ? null
        : parseComposerSlashCommandPrompt(value);
    const disallowedExperienceSlashCommand =
      parsedSlashCommandForTurn &&
      !composerSlashCommandAllowedInExperience(
        { id: parsedSlashCommandForTurn.command },
        experienceForTurn,
      )
        ? parsedSlashCommandForTurn
        : null;
    const usageAttributionForTurn =
      options.usageAttribution ??
      (parsedSlashCommandForTurn
        ? {
            surface: "chat" as const,
            workflowKind: "slash_command" as const,
            commandName: `/${parsedSlashCommandForTurn.command}`,
            commandSource: "prompt_parse" as const,
          }
        : undefined);
    setError(null);
    let turnSessionId: string | null = null;
    let turnAccepted = false;
    let pendingUserMessage: PendingChatUserMessage | null = null;
    try {
      if (!repositoryWorkTurn && providerForTurn === "codex" && parsedSlashCommandForTurn?.command !== "goal") {
        throw new Error("Select a local workspace to use the Codex provider.");
      }
      if (disallowedExperienceSlashCommand) {
        throw new Error(
          `/${disallowedExperienceSlashCommand.command} isn't available in ${experienceForTurn}.`
        );
      }
      if (
        directCommandForTurn &&
        providerForTurn !== "codex" &&
        selectedSessionForTurn?.provider !== "codex"
      ) {
        if (attachments.length > 0) {
          throw new Error("Direct commands do not accept attachments.");
        }
        return await runDirectCommand({
          command: directCommandForTurn.command,
          clearPromptForTurn,
          project: selectedProjectForTurn,
          cloudProject: selectedCloudProjectForTurn,
          modelForTurnValue,
          onSessionCreated: options.onSessionCreated,
          openPondCommandAccessModeForTurn,
          providerForTurn,
          selectedSessionForTurn,
          selectSession: shouldSelectSession,
        });
      }
      if (
        !explicitTurnContext &&
        parsedSlashCommandForTurn?.command === "sync-cloud"
      ) {
        return await runSyncCloudCommand({
          clearPromptForTurn,
          displayPrompt: displayPromptForTurn,
          onSessionCreated: options.onSessionCreated,
          selectSession: shouldSelectSession,
        });
      }
      if (selectedActionForTurn) {
        const selectedAgent = openPondAgentSlashCommandInfo(
          selectedActionForTurn
        );
        if (selectedAgent) {
          let session = selectedSessionForTurn;
          if (!session || session.cloudProjectId !== selectedAgent.projectId) {
            session = await api.createSession(connection, {
              provider: "openpond",
              modelRef: modelRefForTurn(
                "openpond",
                modelForTurnValue,
                providerSettings
              ),
              openPondCommandAccessMode: commandAccessModeForProvider(
                "openpond",
                openPondCommandAccessModeForTurn
              ),
              appId: null,
              appName: null,
              workspaceKind: "sandbox",
              workspaceId: selectedAgent.projectId,
              workspaceName:
                selectedAgent.projectName ?? selectedAgent.agentName,
              localProjectId: null,
              cloudProjectId: selectedAgent.projectId,
              cloudTeamId: selectedAgent.teamId,
              cwd: null,
              autoTitlePrompt: sessionAutoTitlePrompt(displayPromptForTurn),
            });
            setSessions((current) => [session!, ...current]);
            options.onSessionCreated?.(session);
            if (shouldSelectSession) setSelectedSessionId(session.id);
            const projectKey = projectSelectionKey(
              "cloud",
              selectedAgent.projectId
            );
            if (shouldSelectSession) setSelectedProjectId(projectKey);
            if (shouldSelectSession) expandProject(projectKey);
          }
          const runPayload = await api.runSandboxAgent(
            connection,
            selectedAgent.agentId,
            buildOpenPondAgentRunInput({
              agent: selectedAgent,
              attachments,
              displayPrompt: displayPromptForTurn,
              prompt: actionPromptForRun,
            })
          );
          const payload = await api.bootstrap(connection);
          applyBootstrapPayload(payload);
          clearPromptForTurn();
          mergeSessionEvents(directActionRunEvents({
            action: selectedActionForTurn,
            prompt: displayPromptForTurn,
            runPayload,
            sessionId: session!.id,
          }));
          return true;
        }

        const selectedProfileAction = openPondProfileActionInfo(
          selectedActionForTurn
        );
        if (selectedProfileAction) {
          let session = selectedSessionForTurn;
          if (!session || session.provider !== "openpond") {
            // A checked SDK chat handler answers locally. Keep its thread in
            // the originating project without asking a hosted model to title it.
            const localChat = selectedProfileAction.supportsDirectChat;
            const project = !localChat ? null : session
              ? bootstrap?.localProjects.find(item => item.id === session?.localProjectId)
              : selectedProjectForTurn;
            session = await api.createSession(connection, {
              provider: "openpond",
              modelRef: localChat && (providerForTurn !== "openpond" || !modelForTurnValue.trim())
                ? undefined
                : modelRefForTurn("openpond", modelForTurnValue, providerSettings),
              openPondCommandAccessMode: commandAccessModeForProvider(
                "openpond",
                openPondCommandAccessModeForTurn
              ),
              appId: null,
              appName: null,
              workspaceKind: project ? "local_project" : undefined,
              workspaceId: project?.id ?? null,
              workspaceName: project?.name ?? "OpenPond profile",
              localProjectId: project?.id ?? null,
              cloudProjectId: null,
              cloudTeamId: null,
              cwd: project?.workspacePath ?? null,
              ...(localChat
                ? { title: selectedProfileAction.actionLabel.slice(0, 64) }
                : { autoTitlePrompt: sessionAutoTitlePrompt(displayPromptForTurn) }),
            });
            setSessions((current) => [session!, ...current]);
            options.onSessionCreated?.(session);
            if (shouldSelectSession) setSelectedSessionId(session.id);
          }
          await api.runProfileAction(
            connection,
            buildOpenPondProfileActionRunInput({
              action: selectedProfileAction,
              selectedBy: actionMentionResolution || options.turnMetadata?.actionMention === true ? "mention" : "slash",
              attachments,
              displayPrompt: displayPromptForTurn,
              prompt: actionPromptForRun,
              sessionId: session.id,
            })
          );
          const payload = await api.bootstrap(connection);
          applyBootstrapPayload(payload);
          clearPromptForTurn();
          return true;
        }

        const actionProjectTarget = openPondActionProjectTarget({
          cloudProjects,
          selectedCloudProject: explicitTurnContext && selectedSessionForTurn
            ? cloudProjects.find(project => project.id === selectedSessionForTurn.cloudProjectId &&
                project.teamId === selectedSessionForTurn.cloudTeamId) ?? null
            : explicitTurnContext ? selectedCloudProjectForTurn : selectedCloudProject,
          selectedProject: explicitTurnContext && selectedSessionForTurn
            ? bootstrap?.localProjects.find(project => project.id === selectedSessionForTurn.localProjectId) ?? null
            : explicitTurnContext ? selectedProjectForTurn : selectedProject,
        });
        if (!actionProjectTarget) {
          throw new Error(
            "Select a Project linked to an OpenPond Cloud Project before running an action."
          );
        }
        let session = selectedSessionForTurn;
        if (!session || session.cloudProjectId !== actionProjectTarget.id) {
          session = await api.createSession(connection, {
            provider: "openpond",
            modelRef: modelRefForTurn(
              "openpond",
              modelForTurnValue,
              providerSettings
            ),
            openPondCommandAccessMode: commandAccessModeForProvider(
              "openpond",
              openPondCommandAccessModeForTurn
            ),
            appId: null,
            appName: null,
            workspaceKind: "sandbox",
            workspaceId: actionProjectTarget.id,
            workspaceName: actionProjectTarget.name,
            localProjectId: actionProjectTarget.localProjectId,
            cloudProjectId: actionProjectTarget.id,
            cloudTeamId: actionProjectTarget.teamId,
            cwd: null,
            autoTitlePrompt: sessionAutoTitlePrompt(displayPromptForTurn),
          });
          setSessions((current) => [session!, ...current]);
          options.onSessionCreated?.(session);
          if (shouldSelectSession) {
            setSelectedSessionId(session.id);
            setSelectedProjectId(actionProjectTarget.selectionKey);
            expandProject(actionProjectTarget.selectionKey);
          }
        }
        const agent = await sandboxAgentForProject(
          actionProjectTarget.id,
          actionProjectTarget.teamId
        );
        if (!agent) {
          throw new Error("No OpenPond Agent is available for this Project.");
        }
        clearPromptForTurn();
        const runPayload = await api.runSandboxAgent(
          connection,
          agent.id,
          buildOpenPondAppActionRunInput({
            action: selectedActionForTurn,
            attachments,
            displayPrompt: displayPromptForTurn,
            prompt: actionPromptForRun,
            teamId: actionProjectTarget.teamId,
          })
        );
        const payload = await api.bootstrap(connection);
        applyBootstrapPayload(payload);
        mergeSessionEvents(directActionRunEvents({
          action: selectedActionForTurn,
          prompt: displayPromptForTurn,
          runPayload,
          sessionId: session!.id,
        }));
        return true;
      }
      let session = selectedSessionForTurn;
      if (session && isCodexHistorySessionId(session.id)) {
        if (providerForTurn !== "codex") {
          throw new Error("Choose Codex to continue a chat from Codex history.");
        }
        pendingUserMessage = createPendingUserChatMessage({
          afterMessageId: turnChatMessages.at(-1)?.id ?? null,
          attachments,
          content: value,
          sessionId: session.id,
        });
        clearPromptForTurn();
        turnSessionId = session.id;
        activeTurnSessionIdsRef.current.add(turnSessionId);
        onPendingUserMessage?.(pendingUserMessage);
        onCodexHistoryTurnActivityChange?.(turnSessionId, true);
        const optimisticStartedEvent = optimisticCodexHistoryTurnStartedEvent(
          session.id,
          value
        );
        const applyOptimisticEvent = (event: RuntimeEvent) => {
          if (!explicitTurnContext || selectedSession?.id === session!.id) {
            setCodexHistoryEvents((current) =>
              appendRuntimeEventIfMissing(current, event)
            );
          }
          options.onCodexHistoryOptimisticEvent?.(event);
        };
        applyOptimisticEvent(optimisticStartedEvent);
        setCodexHistorySessions((current) =>
          current.map((candidate) =>
            candidate.id === session!.id
              ? { ...candidate, status: "active" }
              : candidate
          )
        );
        const payload = await api
          .sendCodexHistoryTurn(connection, session.id, {
            prompt: value,
            attachments: attachments.length > 0 ? attachments : undefined,
            model: modelForTurn("codex", modelForTurnValue, providerSettings),
            modelRef: modelRefForTurn(
              "codex",
              modelForTurnValue,
              providerSettings
            ),
            ...codexPermissionTurnInput(codexPermissionMode),
            codexPermissionMode,
            codexReasoningEffort,
          })
          .catch((codexHistoryError) => {
            applyOptimisticEvent(
              optimisticCodexHistoryTurnFailedEvent(
                optimisticStartedEvent,
                codexHistoryError
              )
            );
            throw codexHistoryError;
          });
        if (!explicitTurnContext || selectedSession?.id === session.id) {
          setCodexHistoryEvents((current) => mergeLiveRuntimeEventLists(current, payload.events));
        }
        setCodexHistorySessions((current) =>
          upsertSessionPreservingLocalSidebarState(current, payload.session)
        );
        onCodexHistoryTurnPayload?.(payload);
        refreshBootstrapAfterAcceptedTurn(connection);
        return true;
      }
      const selectedMentionedSandboxApp = mentionedAppIdForTurn
        ? apps.find(
            (app) =>
              app.id === mentionedAppIdForTurn &&
              promptContainsChatAppMention(promptForTurn, app) &&
              app.sandbox
          ) ?? null
        : null;
      const mentionedSandboxApp =
        selectedMentionedSandboxApp ??
        resolveMentionedSandboxChatApp(promptForTurn, sandboxMentionApps(apps));
      const appMentions = resolveMentionedConnectedApps(promptForTurn, connectedAppMentions);
      const mentionedConnectedApps = appMentions.filter(option => option.provider !== "gmail" && option.provider !== "drive").map(option => option.ref);
      if (!session) {
        const sessionAppId =
          selectedProjectLinkedOpenPondAppForTurn?.appId ??
          selectedAppForTurn?.id ??
          null;
        const sessionAppName =
          selectedProjectLinkedOpenPondAppForTurn?.appName ??
          selectedAppForTurn?.name ??
          null;
        const cloudProject = selectedCloudProjectForTurn;
        const confirmedCloudProject = confirmedLinkedCloudProject(selectedProjectForTurn, cloudProjects);
        const hybridWorkspaceTarget = hybridTargetForTurn
          ? resolveHybridWorkspaceTarget({
              cloudProjects,
              selectedCloudProject: cloudProject,
              selectedProject: selectedProjectForTurn,
            })
          : null;
        if (hybridWorkspaceTarget?.kind === "missing_cloud_project") {
          throw new Error(hybridWorkspaceTarget.message);
        }
        const useHybridWorkspace = hybridWorkspaceTarget?.kind === "ready";
        const sessionProvider = useHybridWorkspace
          ? providerForTurn
          : cloudProject
          ? "openpond"
          : providerForTurn;
        const sessionModelRef = modelRefForTurn(
          sessionProvider,
          modelForTurnValue,
          providerSettings
        );
        const sessionCommandAccessMode = commandAccessModeForProvider(
          sessionProvider,
          openPondCommandAccessModeForTurn
        );
        const hybridSessionRequest = useHybridWorkspace
          ? buildHybridWorkspaceSessionRequest({
              modelRef: sessionModelRef,
              provider: sessionProvider,
              target: hybridWorkspaceTarget,
              title: value.slice(0, 64),
            })
          : null;
        session = await api.createSession(
          connection,
          hybridSessionRequest
            ? {
                ...hybridSessionRequest,
                subagentDelegationMode,
                metadata: {
                  ...hybridSessionRequest.metadata,
                  ...options.sessionMetadata,
                },
                ...(sessionCommandAccessMode
                  ? { openPondCommandAccessMode: sessionCommandAccessMode }
                  : {}),
                autoTitlePrompt: sessionAutoTitlePrompt(decisionChatPromptForDisplay(providerForTurn, modelForTurnValue, value)),
              }
            : {
                experience: experienceForTurn,
                provider: sessionProvider,
                modelRef: sessionModelRef,
                subagentDelegationMode,
                ...(sessionCommandAccessMode
                  ? { openPondCommandAccessMode: sessionCommandAccessMode }
                  : {}),
                appId: sessionAppId,
                appName: sessionAppName,
                workspaceKind: cloudProject
                  ? "sandbox"
                  : selectedProjectForTurn
                  ? "local_project"
                  : selectedAppForTurn
                  ? "sandbox_app"
                  : undefined,
                workspaceId:
                  selectedProjectForTurn?.id ??
                  (selectedAppForTurn ? sessionAppId : undefined),
                workspaceName:
                  cloudProject?.name ??
                  selectedProjectForTurn?.name ??
                  sessionAppName,
                localProjectId: selectedProjectForTurn?.id ?? null,
                cloudProjectId:
                  cloudProject?.id ?? confirmedCloudProject?.id ?? null,
                cloudTeamId:
                  cloudProject?.teamId ?? confirmedCloudProject?.teamId ?? null,
                ...(!cloudProject &&
                !selectedProjectForTurn &&
                !selectedAppForTurn &&
                !explicitTurnContext &&
                workspaceTarget === "local"
                  ? {
                      metadata: {
                        ...localWorkspaceSessionMetadata(),
                        ...options.sessionMetadata,
                      },
                    }
                  : {
                      cwd: selectedProjectForTurn
                        ? selectedProjectForTurn.workspacePath
                        : null,
                      ...(options.sessionMetadata
                        ? { metadata: options.sessionMetadata }
                        : {}),
                    }),
                autoTitlePrompt: sessionAutoTitlePrompt(decisionChatPromptForDisplay(providerForTurn, modelForTurnValue, value)),
              }
        );
        setSessions((current) => [session!, ...current]);
        options.onSessionCreated?.(session);
        if (shouldSelectSession) {
          setSelectedSessionId(session.id);
          if (cloudProject)
            setSelectedProjectId(projectSelectionKey("cloud", cloudProject.id));
          if (
            session.workspaceKind === "local_project" &&
            session.workspaceId
          ) {
            expandProject(projectSelectionKey("local", session.workspaceId));
          }
          if (cloudProject)
            expandProject(projectSelectionKey("cloud", cloudProject.id));
        }
      }
      const turnModelPayload = sendTurnModelSelectionPayload({
        provider: providerForTurn,
        model: modelForTurnValue,
        providerSettings,
      });
      if (!turnModelPayload.modelRef && providerForTurn !== (session.modelRef?.providerId ?? session.provider)) {
        throw new Error("Choose a model from the selected provider before sending a message.");
      }
      if (
        sessionUsesRepositoryWork(session) &&
        isCloudWorkspaceKind(session.workspaceKind) &&
        providerForTurn !== "openpond" &&
        !isHybridWorkspaceSession(session)
      ) {
        throw new Error(
          "Cloud workspaces use OpenPond Chat. Switch to Local to use local providers."
        );
      }
      if (
        sessionUsesRepositoryWork(session) &&
        isCloudWorkspaceKind(session.workspaceKind) &&
        ensureCloudSessionReady
      ) {
        try {
          session = await ensureCloudSessionReady(session);
        } catch (preflightError) {
          const message =
            preflightError instanceof Error
              ? preflightError.message
              : String(preflightError);
          await api
            .recordPreflightTurnFailure(connection, session.id, {
              prompt: value,
              error: message,
              target: isHybridWorkspaceSession(session)
                ? "hybrid_sandbox"
                : "cloud_workspace",
            })
            .then(applyBootstrapPayload)
            .catch(() => undefined);
          throw preflightError;
        }
      }
      pendingUserMessage = createPendingUserChatMessage({
        afterMessageId: turnChatMessages.at(-1)?.id ?? null,
        attachments,
        content: decisionChatPromptForDisplay(providerForTurn, modelForTurnValue, value),
        sessionId: session.id,
      });
      clearPromptForTurn();
      turnSessionId = session.id;
      activeTurnSessionIdsRef.current.add(turnSessionId);
      onPendingUserMessage?.(pendingUserMessage);
      setSessions((current) =>
        current.map((candidate) =>
          candidate.id === turnSessionId
            ? { ...candidate, status: "active" }
            : candidate
        )
      );
      const turnProvider = providerForTurn;
      const turnSupportsReasoningEffort = providerModelSupportsReasoning(
        turnProvider,
        turnModelPayload.model ?? modelForTurnValue,
        providerSettings
      );
      const codexTurnPermissions =
        turnProvider === "codex"
          ? codexPermissionTurnInput(codexPermissionMode)
          : {
              approvalPolicy: "on-request" as const,
              sandbox: "workspace-write" as const,
            };
      const appOwner = openPondAccountScopeKey(bootstrap?.account);
      const appTeam = session.cloudTeamId ?? bootstrap?.preferences.defaultTeamId;
      const remote = session.experience === "work" ? remoteMcpForTurn(appOwner, appTeam, turnProvider) : null;
      if (remote) mentionedConnectedApps.push(remote);
      for (const provider of ["gmail", "drive"] as const) {
        const eligible = session.experience === "work" || (provider === "gmail" && session.experience !== "chat");
        const account = eligible ? accountForTurn(provider, appOwner, appTeam, turnProvider) : null;
        if (!account && appMentions.some(option => option.provider === provider)) {
          const label = provider === "drive" ? "Google Drive" : "Gmail";
          throw new Error("To use " + label + " in Work, choose an account in Connections → Apps → " + label + ".");
        }
        if (account) mentionedConnectedApps.push(account);
      }
      if (mentionedConnectedApps.length > 8) {
        throw new Error("Choose up to eight connected apps for this turn.");
      }
      await api.sendTurn(connection, session.id, {
        prompt: value,
        metadata: options.turnMetadata,
        attachments: attachments.length > 0 ? attachments : undefined,
        mentionedAppIds: mentionedSandboxApp
          ? [mentionedSandboxApp.id]
          : undefined,
        mentionedConnectedApps:
          mentionedConnectedApps.length > 0
            ? mentionedConnectedApps
            : undefined,
        openPondActionCatalog:
          openPondActionCatalog.length > 0 ? openPondActionCatalog : undefined,
        usageAttribution: usageAttributionForTurn,
        ...turnModelPayload,
        ...codexTurnPermissions,
        codexPermissionMode:
          turnProvider === "codex" ? codexPermissionMode : "default",
        codexReasoningEffort: turnSupportsReasoningEffort
          ? effectiveReasoningEffortForModel(
              turnProvider,
              turnModelPayload.model ?? modelForTurnValue,
              codexReasoningEffort,
              providerSettings,
            )
          : undefined,
      });
      turnAccepted = true;
      refreshBootstrapAfterAcceptedTurn(connection);
      const workspaceId = session.workspaceId ?? session.appId;
      if (
        workspaceId &&
        session.workspaceKind !== "sandbox" &&
        session.workspaceKind !== "sandbox_template"
      ) {
        void refreshWorkspace(workspaceId, false).then((state) => {
          if (state?.initialized) void refreshWorkspaceDiff(workspaceId);
        });
      }
      return true;
    } catch (sendError) {
      setError(
        sendError instanceof Error ? sendError.message : String(sendError)
      );
      return false;
    } finally {
      if (turnSessionId) activeTurnSessionIdsRef.current.delete(turnSessionId);
      if (turnSessionId && isCodexHistorySessionId(turnSessionId)) {
        onCodexHistoryTurnActivityChange?.(turnSessionId, false);
      }
      if (turnSessionId) {
        if (isCodexHistorySessionId(turnSessionId)) {
          setCodexHistorySessions((current) =>
            current.map((candidate) =>
              candidate.id === turnSessionId && candidate.status === "active"
                ? { ...candidate, status: "idle" }
                : candidate
            )
          );
        } else if (!turnAccepted) {
          setSessions((current) =>
            current.map((candidate) =>
              candidate.id === turnSessionId && candidate.status === "active"
                ? { ...candidate, status: "idle" }
                : candidate
            )
          );
        }
      }
    }
  }

  async function stopTurn(
    sessionId?: string | null,
    reason?: string,
  ): Promise<boolean> {
    const fallbackActiveSessionId =
      activeTurnSessionIdsRef.current.values().next().value ?? null;
    const activeSessionId =
      sessionId ?? selectedSession?.id ?? fallbackActiveSessionId;
    if (!connection || !activeSessionId) return false;
    setError(null);
    if (isCodexHistorySessionId(activeSessionId)) {
      try {
        const result = await api.interruptCodexHistoryTurn(
          connection,
          activeSessionId
        );
        if (!result.interrupted) {
          if (result.reason === "no_active_openpond_turn") {
            const payload = await api.codexHistoryThread(
              connection,
              activeSessionId,
              { tail: true }
            );
            const session = { ...payload.session, status: "idle" as const };
            if (selectedSession?.id === activeSessionId)
              setCodexHistoryEvents((current) => mergeLiveRuntimeEventLists(current, payload.events));
            setCodexHistorySessions((current) =>
              upsertSessionPreservingLocalSidebarState(current, session)
            );
            setError(
              "OpenPond no longer has a live interrupt handle for this Codex history turn. The chat was marked idle so you can send again."
            );
            return true;
          }
          setError(
            "This Codex history turn is still starting. Try stopping it again in a moment."
          );
          return false;
        }
        const payload = await api.codexHistoryThread(
          connection,
          activeSessionId,
          { tail: true }
        );
        if (selectedSession?.id === activeSessionId)
          setCodexHistoryEvents((current) => mergeLiveRuntimeEventLists(current, payload.events));
        setCodexHistorySessions((current) =>
          upsertSessionPreservingLocalSidebarState(current, payload.session)
        );
        return true;
      } catch (stopError) {
        const message =
          stopError instanceof Error ? stopError.message : String(stopError);
        setError(
          message === "Not found"
            ? "OpenPond could not find this Codex history session, so it cannot interrupt it here."
            : message
        );
        return false;
      }
    }
    try {
      await api.interruptTurn(connection, activeSessionId, reason);
      const payload = await api.bootstrap(connection);
      applyBootstrapPayload(payload);
      return true;
    } catch (stopError) {
      setError(
        stopError instanceof Error ? stopError.message : String(stopError)
      );
      return false;
    }
  }

  async function applyCreateImproveRunAction(
    run: CreateImproveRun,
    action:
      | { type: "approve_plan" }
      | { type: "cancel"; reason: string | null }
      | { type: "revise_plan"; revision: string }
      | { type: "answer_question"; questionId: string; value: string }
      | { type: "pause" }
      | { type: "resume" }
      | { type: "open_pull_request"; candidateId: string }
      | { type: "apply_candidate"; candidateId: string }
      | { type: "reject_candidate"; candidateId: string; reason: string | null }
      | { type: "reconcile_pull_request"; candidateId: string }
  ): Promise<void> {
    if (!connection) {
      setError("OpenPond App server is not connected.");
      return;
    }
    setError(null);
    await api.applyCreateImproveAction(connection, run.id, {
      ...action,
      runId: run.id,
      expectedRevision: run.revision,
      actionId: `web:${action.type}:${crypto.randomUUID()}`,
    });
    const payload = await api.bootstrap(connection);
    applyBootstrapPayload(payload);
  }

  async function approveCreateImproveRun(input: {
    run: CreateImproveRun;
  }): Promise<void> {
    await applyCreateImproveRunAction(input.run, { type: "approve_plan" });
  }

  async function cancelCreateImproveRun(input: {
    run: CreateImproveRun;
  }): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "cancel",
      reason: null,
    });
  }

  async function reviseCreateImproveRun(
    input: { run: CreateImproveRun },
    revision: string
  ): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "revise_plan",
      revision,
    });
  }

  async function answerCreateImproveQuestion(
    input: { run: CreateImproveRun },
    questionId: string,
    answerValue: string
  ): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "answer_question",
      questionId,
      value: answerValue,
    });
  }

  async function pauseCreateImproveRun(input: {
    run: CreateImproveRun;
  }): Promise<void> {
    await applyCreateImproveRunAction(input.run, { type: "pause" });
  }

  async function resumeCreateImproveRun(input: {
    run: CreateImproveRun;
  }): Promise<void> {
    await applyCreateImproveRunAction(input.run, { type: "resume" });
  }

  async function openCreateImprovePullRequest(
    input: { run: CreateImproveRun },
    candidateId: string
  ): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "open_pull_request",
      candidateId,
    });
  }

  async function applyCreateImproveCandidate(
    input: { run: CreateImproveRun },
    candidateId: string
  ): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "apply_candidate",
      candidateId,
    });
  }

  async function rejectCreateImproveCandidate(
    input: { run: CreateImproveRun },
    candidateId: string
  ): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "reject_candidate",
      candidateId,
      reason: null,
    });
  }

  async function reconcileCreateImprovePullRequest(
    input: { run: CreateImproveRun },
    candidateId: string
  ): Promise<void> {
    await applyCreateImproveRunAction(input.run, {
      type: "reconcile_pull_request",
      candidateId,
    });
  }

  return {
    answerCreateImproveQuestion,
    approveCreateImproveRun,
    applyCreateImproveCandidate,
    cancelCreateImproveRun,
    changeDraftProvider,
    openCreateImprovePullRequest,
    pauseCreateImproveRun,
    reconcileCreateImprovePullRequest,
    rejectCreateImproveCandidate,
    resumeCreateImproveRun,
    reviseCreateImproveRun,
    sendPrompt,
    stopTurn,
  };
}

export { resolveMentionedChatApp } from "../lib/chat-app-mentions";

function sessionUsesRepositoryWork(session: Session): boolean {
  return session.experience === "development" || (
    session.experience === "work" && (
      session.workspaceKind === "local_project" ||
      Boolean(session.localProjectId) ||
      Boolean(session.cloudProjectId) ||
      session.metadata?.workspaceTarget === "local"
    )
  );
}
