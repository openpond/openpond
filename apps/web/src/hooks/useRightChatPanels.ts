import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type {
  AppPreferences,
  Approval,
  ChatAttachment,
  OpenPondCommandAccessMode,
  ProviderSettings,
  RuntimeEvent,
  Session,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import type { RightChatPanel, RightPanelMode, ShowAppToast } from "../app/app-state";
import type { ComposerSubmitOptions } from "../components/chat/Composer";
import type { WorkspaceDiffTabRequest } from "../components/workspace-diff/workspace-diff-panel-model";
import { parseComposerSlashCommandPrompt, type ComposerSlashCommand } from "../lib/composer-slash-commands";
import { openAutomationDraft } from "../lib/automation-draft-intent";
import type { AppView, SidebarProjectItem } from "../lib/app-models";
import { preferredChatModel, rememberChatSelection } from "../lib/chat-selection-preference";
import type { PendingChatUserMessage } from "../lib/pending-chat-messages";
import {
  activateRightChatSessionPanel,
  activateRightChatPanel,
  appendSubagentRightChatPanels,
  createRightChatPanel,
  newlyObservedSubagentSessions,
} from "../lib/right-chat-panels";
import { loadCodexHistoryThreadPayload } from "../lib/codex-history-thread-cache";
import { buildRuntimeIndexes } from "../lib/runtime-indexes";
import { buildCachedChatMessages } from "../lib/chat-messages";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import { hasGitHubIssueSubmitConnection } from "../lib/submit-issue-command";
import type { SandboxActionCatalogEntry } from "../lib/sandbox-types";
import type { ConnectedAppMentionOption } from "../lib/connected-app-mentions";
import { mergeRuntimeEventLists } from "../lib/runtime-event-lists";
import { rightChatCommandPolicy } from "../lib/right-chat-command-policy";
import type { RuntimeEventStore } from "../lib/runtime-event-store";
import type { useChatActions } from "./useChatActions";
import { useRightChatPanelViews } from "./useRightChatPanelViews";
import { useRightChatHistorySubscriptions } from "./useRightChatHistorySubscriptions";

const EMPTY_RUNTIME_EVENTS: RuntimeEvent[] = [];

export function useRightChatPanels(input: {
  activeModel: string;
  activeProvider: RightChatPanel["provider"];
  approvals: Approval[];
  applyRightCodexHistoryPayload: (
    payload: Awaited<ReturnType<typeof loadCodexHistoryThreadPayload>>,
  ) => void;
  codexHistoryEvents: RuntimeEvent[];
  connectedAppMentions: ConnectedAppMentionOption[];
  connection: ClientConnection | null;
  contextCompaction: AppPreferences["contextCompaction"];
  locallyActiveCodexHistorySessionIds: ReadonlySet<string>;
  openPondCommandAccessMode: OpenPondCommandAccessMode;
  pendingChatUserMessages: Record<string, PendingChatUserMessage>;
  providerSettings: ProviderSettings | null;
  rightChatHistoryEvents: Record<string, RuntimeEvent[]>;
  rightChatPanels: RightChatPanel[];
  rightPanelMode: RightPanelMode;
  runtimeIndexes: ReturnType<typeof buildRuntimeIndexes>;
  runtimeEventStore: RuntimeEventStore;
  runningSessionIds: ReadonlySet<string>;
  selectedSession: Session | null;
  selectedSessionId: string | null;
  sendPrompt: ReturnType<typeof useChatActions>["sendPrompt"];
  setDiffPanelOpen: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setRightChatHistoryEvents: Dispatch<SetStateAction<Record<string, RuntimeEvent[]>>>;
  setRightChatPanels: Dispatch<SetStateAction<RightChatPanel[]>>;
  setRightPanelMode: Dispatch<SetStateAction<RightPanelMode>>;
  setRightPanelTabRequest: Dispatch<SetStateAction<WorkspaceDiffTabRequest | null>>;
  setView: Dispatch<SetStateAction<AppView>>;
  showChangesPanel: () => void;
  showToast: ShowAppToast;
  sidebarSessions: Session[];
  startupReady: boolean;
}) {
  const {
    activeModel,
    activeProvider,
    approvals,
    applyRightCodexHistoryPayload,
    codexHistoryEvents,
    connectedAppMentions,
    connection,
    contextCompaction,
    locallyActiveCodexHistorySessionIds,
    openPondCommandAccessMode,
    pendingChatUserMessages,
    providerSettings,
    rightChatHistoryEvents,
    rightChatPanels,
    rightPanelMode,
    runtimeIndexes,
    runtimeEventStore,
    runningSessionIds,
    selectedSession,
    selectedSessionId,
    sendPrompt,
    setDiffPanelOpen,
    setError,
    setRightChatHistoryEvents,
    setRightChatPanels,
    setRightPanelMode,
    setRightPanelTabRequest,
    setView,
    showChangesPanel,
    showToast,
    sidebarSessions,
    startupReady,
  } = input;
  const knownSubagentChildSessionIdsRef = useRef<Set<string> | null>(null);
  const pendingAutoDockSubagentSessionsRef = useRef<Map<string, Session>>(new Map());
  const loadingSessionHistoryIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!connection) return undefined;
    const sessionIds = rightChatPanels.flatMap((panel) =>
      panel.sessionId && !isCodexHistorySessionId(panel.sessionId)
        ? [panel.sessionId]
        : []
    );
    for (const sessionId of sessionIds) {
      if (
        Object.hasOwn(rightChatHistoryEvents, sessionId)
        || loadingSessionHistoryIdsRef.current.has(sessionId)
      ) continue;
      loadingSessionHistoryIdsRef.current.add(sessionId);
      void api.runtimeEventsPage(connection, {
        sessionId,
        beforeSequence: Number.MAX_SAFE_INTEGER,
        limit: 500,
      }).then((page) => {
        const events = page.events.map((entry) => entry.event);
        setRightChatHistoryEvents((current) => ({
          ...current,
          [sessionId]: mergeRuntimeEventLists(
            current[sessionId] ?? EMPTY_RUNTIME_EVENTS,
            events,
          ),
        }));
      }).catch((historyError) => {
        setError(historyError instanceof Error ? historyError.message : String(historyError));
      }).finally(() => {
        loadingSessionHistoryIdsRef.current.delete(sessionId);
      });
    }
    return undefined;
  }, [
    connection,
    rightChatHistoryEvents,
    rightChatPanels,
    setError,
    setRightChatHistoryEvents,
  ]);

  const showRightPanelDiffTab = useCallback(
    (tab: WorkspaceDiffTabRequest["tab"], overview?: WorkspaceDiffTabRequest["overview"]) => {
      setRightPanelTabRequest((current) => ({ id: (current?.id ?? 0) + 1, tab, overview }));
      showChangesPanel();
    },
    [showChangesPanel],
  );
  const openRightChatPanel = useCallback(
    (
      session: Session | null = null,
      options: { preserveView?: boolean; prompt?: string; draftProjectKey?: string | null } = {},
    ) => {
      const existingPanel = session?.id
        ? rightChatPanels.find((panel) => panel.sessionId === session.id) ?? null
        : null;
      if (existingPanel) {
        setRightChatPanels((current) => activateRightChatSessionPanel(current, {
          sessionId: session!.id,
          prompt: options.prompt,
        }));
        setDiffPanelOpen(true);
        setRightPanelMode("chat");
        if (!options.preserveView) setView("chat");
        return existingPanel.id;
      }
      const nextPanel = createRightChatPanel({
        sessionId: session?.id ?? null,
        draftProjectKey: options.draftProjectKey,
        provider: session?.provider ?? activeProvider,
        model: session?.modelRef?.modelId ?? activeModel,
        prompt: options.prompt,
      });
      setRightChatPanels((current) => [...current, nextPanel]);
      setDiffPanelOpen(true);
      setRightPanelMode("chat");
      if (!options.preserveView) setView("chat");
      return nextPanel.id;
    },
    [activeModel, activeProvider, rightChatPanels, setDiffPanelOpen, setRightChatPanels, setRightPanelMode, setView],
  );
  useEffect(() => {
    if (!startupReady) return;

    const knownSessionIds = knownSubagentChildSessionIdsRef.current;
    if (!knownSessionIds) {
      knownSubagentChildSessionIdsRef.current = new Set(
        sidebarSessions
          .filter((session) => Boolean(session.parentSessionId && session.subagentRunId))
          .map((session) => session.id),
      );
      return;
    }

    const observed = newlyObservedSubagentSessions({
      sessions: sidebarSessions,
      knownSessionIds,
    });
    knownSubagentChildSessionIdsRef.current = observed.knownSessionIds;
    for (const session of observed.newSessions) {
      pendingAutoDockSubagentSessionsRef.current.set(session.id, session);
    }

    const activeParentSessionId = selectedSession?.parentSessionId ?? selectedSession?.id ?? null;
    if (!activeParentSessionId) return;
    const pendingForParent = [...pendingAutoDockSubagentSessionsRef.current.values()].filter(
      (session) => session.parentSessionId === activeParentSessionId,
    );
    if (pendingForParent.length === 0) return;

    for (const session of pendingForParent) {
      pendingAutoDockSubagentSessionsRef.current.delete(session.id);
    }
    setRightChatPanels((current) => appendSubagentRightChatPanels(current, pendingForParent));
    setDiffPanelOpen(true);
    setRightPanelMode("chat");
  }, [
    selectedSession?.id,
    selectedSession?.parentSessionId,
    setDiffPanelOpen,
    setRightChatPanels,
    setRightPanelMode,
    sidebarSessions,
    startupReady,
  ]);
  const showRightChatPanel = useCallback(() => {
    if (rightChatPanels.length === 0) {
      openRightChatPanel(null);
      return;
    }
    setDiffPanelOpen(true);
    setRightPanelMode("chat");
    setView("chat");
  }, [openRightChatPanel, rightChatPanels.length, setDiffPanelOpen, setRightPanelMode, setView]);
  const closeRightChatPanel = useCallback(
    (panelId: string) => {
      const closesLastPanel =
        rightChatPanels.length <= 1 && rightChatPanels.some((panel) => panel.id === panelId);
      const removePanel = () => {
        setRightChatPanels((current) => current.filter((panel) => panel.id !== panelId));
      };
      if (closesLastPanel && rightPanelMode === "chat") {
        showRightPanelDiffTab("files");
        if (typeof window === "undefined") {
          removePanel();
          return;
        }
        window.requestAnimationFrame(removePanel);
        return;
      }
      removePanel();
    },
    [rightChatPanels, rightPanelMode, setRightChatPanels, showRightPanelDiffTab],
  );
  const updateRightChatPrompt = useCallback(
    (panelId: string, nextPrompt: string) => {
      setRightChatPanels((current) =>
        current.map((panel) => (panel.id === panelId ? { ...panel, prompt: nextPrompt } : panel)),
      );
    },
    [setRightChatPanels],
  );
  const activateRightChatPanelById = useCallback(
    (panelId: string) => {
      setRightChatPanels((current) => activateRightChatPanel(current, panelId));
    },
    [setRightChatPanels],
  );
  const updateRightChatScrollState = useCallback(
    (panelId: string, state: { scrollTop: number; stickyToBottom: boolean }) => {
      setRightChatPanels((current) => current.map((panel) =>
        panel.id === panelId ? { ...panel, ...state } : panel));
    },
    [setRightChatPanels],
  );
  const updateRightChatModel = useCallback(
    (panelId: string, model: string) => {
      const panel = rightChatPanels.find((entry) => entry.id === panelId);
      if (panel) rememberChatSelection(panel.provider, model);
      setRightChatPanels((current) =>
        current.map((panel) => (panel.id === panelId ? { ...panel, model } : panel)),
      );
    },
    [rightChatPanels, setRightChatPanels],
  );
  const updateRightChatProvider = useCallback(
    (panelId: string, provider: RightChatPanel["provider"], selectedModel?: string) => {
      const model = selectedModel ?? preferredChatModel(provider, providerSettings);
      rememberChatSelection(provider, model);
      setRightChatPanels((current) =>
        current.map((panel) =>
          panel.id === panelId
            ? {
                ...panel,
                provider,
                model,
              }
            : panel,
        ),
      );
    },
    [providerSettings, setRightChatPanels],
  );
  useRightChatHistorySubscriptions({
    applyPayload: applyRightCodexHistoryPayload,
    connection,
    locallyActiveSessionIds: locallyActiveCodexHistorySessionIds,
    panels: rightChatPanels,
    sessions: sidebarSessions,
    setError,
  });

  const rightChatPanelViews = useRightChatPanelViews({
    approvals,
    codexHistoryEvents,
    contextCompaction,
    pendingChatUserMessages,
    rightChatHistoryEvents,
    rightChatPanels,
    runningSessionIds,
    selectedSessionId,
    sidebarSessions,
  });
  const submitRightChatPrompt = useCallback(
    async (
      panelId: string,
      attachments: ChatAttachment[] = [],
      action: SandboxActionCatalogEntry | null = null,
      command: ComposerSlashCommand | null = null,
      options: ComposerSubmitOptions = {},
      openChatTrainingSetup: (objective: string | null, sourceSessionId: string | null) => Promise<boolean>,
      projects: readonly SidebarProjectItem[],
    ) => {
      const panel = rightChatPanels.find((candidate) => candidate.id === panelId);
      if (!panel) return false;
      const session = panel.sessionId ? sidebarSessions.find(candidate => candidate.id === panel.sessionId) : null;
      if (panel.sessionId && !session) {
        showToast("This conversation is unavailable. Reopen it before sending.", "error");
        return false;
      }
      const draftProject = !session && panel.draftProjectKey ? projects.find(project => project.id === panel.draftProjectKey) : null;
      if (!session && panel.draftProjectKey && !draftProject) {
        showToast("This draft’s project is unavailable. Reopen it before sending.", "error");
        return false;
      }
      const panelPromptForSubmit = options.promptOverride ?? panel.prompt;
      const typedCommand = action || command ? null : parseComposerSlashCommandPrompt(panelPromptForSubmit);
      if (command?.id === "workflow" || typedCommand?.command === "workflow") {
        if (attachments.length > 0) {
          showToast("Open the automation draft before importing a Markdown prompt.", "error");
          return false;
        }
        const opened = await openAutomationDraft(typedCommand?.args ?? panelPromptForSubmit, panel.sessionId);
        if (opened && !options.preservePrompt) updateRightChatPrompt(panelId, "");
        return opened;
      }
      const commandPolicy = command
        ? rightChatCommandPolicy(command, panelPromptForSubmit)
        : typedCommand?.command === "train" ? rightChatCommandPolicy({ id: "train" }, typedCommand.args) : null;
      if (commandPolicy?.kind === "open_training") {
        if (attachments.length > 0) {
          showToast("/train uses the selected chat without attachments.", "error");
          return false;
        }
        const opened = await openChatTrainingSetup(commandPolicy.objective, panel.sessionId);
        if (opened && !options.preservePrompt) updateRightChatPrompt(panelId, "");
        return opened;
      }
      if (
        command
        && commandPolicy?.kind === "send_prompt"
        && commandPolicy.requiresInstructions
        && !panelPromptForSubmit.trim()
      ) {
        showToast(`Add instructions after ${command.command}.`, "info");
        return false;
      }
      if (command && attachments.length > 0) {
        showToast(
          `${command.command} tasks do not accept attachments yet. Add file context in the task thread.`,
          "error",
        );
        return false;
      }
      if (command?.id === "submit-issue" && !hasGitHubIssueSubmitConnection(connectedAppMentions)) {
        showToast("Connect the GitHub app before using /submit-issue.", "error");
        return false;
      }
      const panelOpenPondCommandAccessMode =
        panel.provider === "codex"
          ? openPondCommandAccessMode
          : (session?.openPondCommandAccessMode ?? openPondCommandAccessMode);
      const promptForTurn = commandPolicy?.kind === "send_prompt"
        ? commandPolicy.prompt
        : panelPromptForSubmit;
      const sessionEvents = isCodexHistorySessionId(panel.sessionId)
        ? ((panel.sessionId ? rightChatHistoryEvents[panel.sessionId] : undefined) ??
          (panel.sessionId === selectedSessionId ? codexHistoryEvents : EMPTY_RUNTIME_EVENTS))
        : runtimeEventStore.getSessionEvents(panel.sessionId);
      const appendRightCodexHistoryEvent =
        isCodexHistorySessionId(panel.sessionId) && panel.sessionId
          ? (event: RuntimeEvent) => {
              const historySessionId = panel.sessionId!;
              setRightChatHistoryEvents((current) => ({
                ...current,
                [historySessionId]: mergeRuntimeEventLists(
                  current[historySessionId] ?? sessionEvents,
                  [event],
                ),
              }));
            }
          : undefined;
      return sendPrompt(attachments, action, promptForTurn, {
        session: session ?? null,
        draftProject: draftProject ?? null,
        selectSession: false,
        provider: panel.provider,
        model: panel.model,
        openPondCommandAccessMode: panelOpenPondCommandAccessMode,
        chatMessages: buildCachedChatMessages(sessionEvents),
        displayPrompt: options.displayPrompt,
        turnMetadata: options.turnMetadata,
        usageAttribution:
          command?.id === "submit-issue"
            ? {
                surface: "chat",
                workflowKind: "slash_command",
                commandName: command.command,
                commandSource: "composer_selection",
              }
            : undefined,
        onCodexHistoryOptimisticEvent: appendRightCodexHistoryEvent,
        clearPrompt: options.preservePrompt
          ? () => undefined
          : () => updateRightChatPrompt(panelId, ""),
        onSessionCreated: (createdSession) => {
          setRightChatPanels((current) =>
            current.map((candidate) =>
              candidate.id === panelId
                ? {
                    ...candidate,
                    sessionId: createdSession.id,
                    provider: createdSession.provider,
                    model: createdSession.modelRef?.modelId ?? candidate.model,
                  }
                : candidate,
            ),
          );
        },
      });
    },
    [
      codexHistoryEvents,
      connectedAppMentions,
      rightChatHistoryEvents,
      rightChatPanels,
      runtimeIndexes,
      runtimeEventStore,
      selectedSessionId,
      openPondCommandAccessMode,
      sendPrompt,
      setRightChatPanels,
      setView,
      sidebarSessions,
      showToast,
      updateRightChatPrompt,
    ],
  );

  return {
    activateRightChatPanel: activateRightChatPanelById,
    closeRightChatPanel,
    openRightChatPanel,
    rightChatPanelViews,
    showRightChatPanel,
    showRightPanelDiffTab,
    submitRightChatPrompt,
    updateRightChatModel,
    updateRightChatPrompt,
    updateRightChatProvider,
    updateRightChatScrollState,
  };
}
