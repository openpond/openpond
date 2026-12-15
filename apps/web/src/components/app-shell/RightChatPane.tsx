import { VoiceProviderContext } from "../../lib/voice-preferences";
import { useFilePreviewRequests } from "../../hooks/useFilePreviewRequests";
import { useChatFileOpen } from "../../hooks/useChatFileOpen";
import { ChatTimelineEntry } from "../chat/ChatTimelineEntry";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  BootstrapPayload,
  AppPreferences,
  ChatAttachment,
  ChatAttachmentSummary,
  ChatProvider,
  CodexPersonalSkill,
  CodexPermissionMode,
  CodexReasoningEffort,
  OpenPondCommandAccessMode,
  OpenPondApp,
  OpenPondProfileSkill,
  ResolveApprovalRequest,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { createSessionEventSync } from "../../lib/session-event-sync";
import type { ShowAppToast } from "../../app/app-state";
import { useChatTimelineRows } from "../../hooks/useChatTimelineRows";
import { reusableInstructions } from "../../lib/automation-draft-intent";
import { useNewMessageIds } from "../../hooks/useNewMessageIds";
import { openBrowserLink } from "../../lib/browser-sidebar-links";
import { IncrementalChatProjector } from "../../lib/incremental-chat-projector";
import {
  type ChatTimelineMessageRow,
  shouldShowThinkingIndicator,
} from "../../lib/chat-timeline-rows";
import type { ConnectedAppMentionOption } from "../../lib/connected-app-mentions";
import type { ComposerSlashCommand } from "../../lib/composer-slash-commands";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import {
  latestGoalRuntimeForSession,
  latestContextUsageForSession,
  buildRuntimeIndexes,
} from "../../lib/runtime-indexes";
import { contextWindowStatusFromUsage } from "../../lib/context-window";
import { latestCreateImproveRunProjection } from "../../lib/create-pipeline-runtime";
import { appendPendingUserChatMessage } from "../../lib/pending-chat-messages";
import type { RuntimeEventStore } from "../../lib/runtime-event-store";
import { useRuntimeEventSession } from "../../hooks/useRuntimeEventSession";
import { useSessionTurnCache } from "../../hooks/useSessionTurnCache";
import { useChatContentScrollScheduler } from "../../hooks/useChatContentScrollScheduler";
import { isCloudWorkspaceKind, isHybridWorkspaceSession, type WorkspaceTargetState, type WorkspaceTargetValue } from "../../lib/workspace-location";
import { ApprovalRequestCard } from "../chat/ApprovalRequestCard";
import {
  Composer,
  type ComposerProjectTargetState,
  type ComposerSubmitOptions,
} from "../chat/Composer";
import type { ComposerProfileTargetState } from "../chat/ComposerControls";
import type { ComposerCreateImproveActions } from "../chat/ComposerCreateImproveStrip";
import { MessageRow } from "../chat/Messages";
import type { RightChatPanelView, RightChatScrollState } from "./right-chat-panel-types";
import { ChatFileResolutionDialog } from "../chat/ChatFileResolutionDialog";
import type { WorkspaceDiffOpenFileRequest } from "../workspace-diff/workspace-diff-panel-model";

export function RightChatPane({
  panel,
  runtimeEventStore,
  actionCatalog,
  createImproveActions,
  contextCompaction,
  initialScrollState,
  codexPermissionMode,
  codexReasoningEffort,
  openPondCommandAccessMode,
  connection,
  connectedAppMentions,
  mentionApps,
  codexPersonalSkills,
  profileSkills,
  profileTarget,
  projectTarget,
  providerSettings,
  accountBaseUrl,
  billingOrganizationSlug,
  billingTeamId,
  showToast,
  workspaceTarget,
  onCodexPermissionModeChange,
  onCodexReasoningEffortChange,
  onOpenPondCommandAccessModeChange,
  onModelChange,
  onOpenAttachmentInSidebar,
  onPreviewFile,
  onOpenProfileSettings,
  onOpenSession,
  onOpenPonder,
  onProviderChange,
  onProviderSetupOpen,
  onPromptChange,
  onProfileTargetChange,
  onScrollStateChange,
  onProjectTargetChange,
  onResolveApproval,
  onShowBrowserPanel,
  onStop,
  onSubmit,
  onWorkspaceTargetChange,
}: {
  panel: RightChatPanelView;
  runtimeEventStore: RuntimeEventStore;
  actionCatalog: SandboxActionCatalogEntry[];
  createImproveActions: ComposerCreateImproveActions;
  contextCompaction: AppPreferences["contextCompaction"];
  initialScrollState: RightChatScrollState | null;
  busy: boolean;
  codexPermissionMode: CodexPermissionMode;
  codexReasoningEffort: CodexReasoningEffort;
  openPondCommandAccessMode: OpenPondCommandAccessMode;
  connection: ClientConnection | null;
  connectedAppMentions: ConnectedAppMentionOption[];
  mentionApps: OpenPondApp[];
  codexPersonalSkills: CodexPersonalSkill[];
  profileSkills: OpenPondProfileSkill[];
  profileTarget: ComposerProfileTargetState | null;
  projectTarget: ComposerProjectTargetState;
  providerSettings?: BootstrapPayload["providers"] | null;
  accountBaseUrl?: string | null;
  billingOrganizationSlug?: string | null;
  billingTeamId?: string | null;
  showToast: ShowAppToast;
  workspaceTarget: WorkspaceTargetState;
  onCodexPermissionModeChange: (mode: CodexPermissionMode) => void;
  onCodexReasoningEffortChange: (effort: CodexReasoningEffort) => void;
  onOpenPondCommandAccessModeChange: (mode: OpenPondCommandAccessMode) => void;
  onModelChange: (model: string) => void;
  onOpenAttachmentInSidebar: (attachment: ChatAttachmentSummary) => Promise<void>;
  onPreviewFile: (conversationId: string, request: WorkspaceDiffOpenFileRequest) => void;
  onOpenProfileSettings: () => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenPonder?: () => void;
  onProviderChange: (provider: ChatProvider, model?: string) => void;
  onProviderSetupOpen: () => void;
  onPromptChange: (prompt: string) => void;
  onProfileTargetChange: (value: string) => void;
  onScrollStateChange: (state: RightChatScrollState) => void;
  onProjectTargetChange: (value: string) => void;
  onResolveApproval: (
    approvalId: string,
    decision: ResolveApprovalRequest["decision"],
    answers?: ResolveApprovalRequest["answers"],
  ) => Promise<void>;
  onShowBrowserPanel: (conversationId: string) => void;
  onStop: () => Promise<boolean>;
  onSubmit: (
    attachments?: ChatAttachment[],
    action?: SandboxActionCatalogEntry | null,
    command?: ComposerSlashCommand | null,
    options?: ComposerSubmitOptions,
  ) => Promise<boolean>;
  onWorkspaceTargetChange: (target: WorkspaceTargetValue) => void;
}) {
  const threadRef = useRef<HTMLDivElement | null>(null);
  const [chatProjector] = useState(() => new IncrementalChatProjector());
  const stickyToBottomRef = useRef(initialScrollState?.stickyToBottom ?? true);
  const initialScrollRestoredRef = useRef(false);
  const liveId = panel.runtimeSource === "live" ? panel.sessionId : null;
  const liveSessionSnapshot = useRuntimeEventSession(runtimeEventStore, liveId);
  useEffect(() => {
    if (!connection || !liveId) return;
    const controller = new AbortController();
    const sync = createSessionEventSync({
      sessionId: liveId,
      store: runtimeEventStore,
      fetchPage: input => api.runtimeEventsPage(connection, input, controller.signal),
      onPage: () => {},
      onError: error => showToast(error instanceof Error ? error.message : String(error), "error"),
    });
    void sync.refresh();
    return () => {
      sync.close();
      controller.abort();
    };
  }, [connection, liveId, runtimeEventStore, showToast]);
  const { events, metadataEvents } = liveSessionSnapshot;
  const liveMetadata = useMemo(() => {
    if (!liveId) return null;
    const indexes = buildRuntimeIndexes(metadataEvents, []);
    return {
      createImproveRun: latestCreateImproveRunProjection({ events: metadataEvents }),
      contextWindowStatus: contextWindowStatusFromUsage({
        provider: panel.provider,
        snapshot: latestContextUsageForSession(indexes, liveId),
        preferences: contextCompaction,
      }),
      goalRuntime: latestGoalRuntimeForSession(indexes, liveId),
    };
  }, [liveId, metadataEvents, panel.provider, contextCompaction]);
  const activePanelView = useMemo<RightChatPanelView>(() => liveMetadata ? {
    ...panel, ...liveMetadata,
    messages: appendPendingUserChatMessage(chatProjector.project(events), panel.pendingUserMessage),
  } : panel, [panel, liveMetadata, chatProjector, events]);
  const showThinking = activePanelView.running
    && !activePanelView.pendingApproval
    && shouldShowThinkingIndicator(activePanelView.messages);
  const createImproveRuntime = useMemo(
    () => activePanelView.createImproveRun
      ? { ...createImproveActions, run: activePanelView.createImproveRun }
      : null,
    [activePanelView.createImproveRun, createImproveActions],
  );
  const timelineRows = useChatTimelineRows(activePanelView.messages, showThinking);
  const prompts = useMemo(() => reusableInstructions(activePanelView.messages), [activePanelView.messages]);
  const newMessageIds = useNewMessageIds(
    activePanelView.messages,
    activePanelView.sessionId ?? `draft:${activePanelView.id}`
  );
  const latestMessage = activePanelView.messages.at(-1);
  const turnCache = useSessionTurnCache({
    connection,
    latestTurnId: latestMessage?.turnId ?? null,
    sessionId: activePanelView.sessionId,
    turnRunning: activePanelView.running,
  });
  const contentKey = [
    activePanelView.id,
    activePanelView.sessionId ?? "draft",
    timelineRows.length,
    latestMessage?.id ?? "",
    showThinking ? "thinking" : "",
  ].join(":");

  useLayoutEffect(() => {
    const element = threadRef.current;
    if (!element || initialScrollRestoredRef.current) return;
    initialScrollRestoredRef.current = true;
    element.scrollTop = initialScrollState?.stickyToBottom
      ? element.scrollHeight
      : initialScrollState?.scrollTop ?? 0;
  }, [initialScrollState]);
  useChatContentScrollScheduler({
    contentKey,
    onContentChange: (element) => {
      if (stickyToBottomRef.current) element.scrollTop = element.scrollHeight;
    },
    threadRef,
  });

  const conversationId = panel.sessionId ?? `side-chat:${panel.id}`;
  const handleOpenBrowserLink = useCallback(
    (href: string, options?: { explicitFile?: boolean; newTab?: boolean }) => {
      void openBrowserLink({
        conversationId,
        href,
        explicitFile: options?.explicitFile,
        newTab: options?.newTab,
      }).then((opened) => {
        if (opened && window.openpond?.browser) onShowBrowserPanel(conversationId);
      }).catch(error => showToast(error instanceof Error ? error.message : "Could not open browser.", "error"));
    },
    [conversationId, onShowBrowserPanel, showToast],
  );
  const sandboxSource = isCloudWorkspaceKind(panel.session?.workspaceKind) && !isHybridWorkspaceSession(panel.session);
  const previewFile = useCallback((request: WorkspaceDiffOpenFileRequest) => {
    onPreviewFile(conversationId, request);
  }, [conversationId, onPreviewFile]);
  const { handleOpenFileInSidebar, fileResolution, dismissFileResolution, selectFileResolution } = useChatFileOpen({
    conversationKey: conversationId,
    connection,
    handleOpenBrowserLink,
    activeWorkspaceAppId: sandboxSource ? null : panel.activeWorkspaceAppId,
    rightSidebarUsesSandbox: sandboxSource,
    rightSidebarSandboxId: sandboxSource ? panel.session?.workspaceId ?? null : null,
    onShowDiffPanel: useCallback(() => undefined, []),
    showToast,
    workspaceRootPath: panel.workspaceRootPath,
    setOpenDiffFileRequest: previewFile,
    loadWorkspaceFiles: true,
  });
  useFilePreviewRequests(runtimeEventStore, panel.runtimeSource === "live" ? panel.sessionId : null, handleOpenFileInSidebar);
  const handleResolveUserQuestion = useCallback<NonNullable<
    import("react").ComponentProps<typeof MessageRow>["onResolveUserQuestion"]
  >>(async (_question, resolution) => {
    const displayPrompt = resolution.action === "answer"
      ? resolution.text
      : "Dismiss this question";
    const sent = await onSubmit([], null, null, {
      preservePrompt: true,
      displayPrompt,
      promptOverride: displayPrompt,
      turnMetadata: { userQuestionResolution: resolution },
    });
    if (!sent) throw new Error("The question response could not be sent.");
  }, [onSubmit]);

  const renderRow = useCallback((row: ChatTimelineMessageRow) => (
    <MessageRow
      activeWorkspaceAppId={activePanelView.activeWorkspaceAppId}
      accountBaseUrl={accountBaseUrl}
      billingOrganizationSlug={billingOrganizationSlug}
      billingTeamId={billingTeamId}
      connection={connection}
      animateInitialContent={
        row.message.role === "assistant" &&
        newMessageIds.has(row.message.id)
      }
      key={row.id}
      kvCacheSummary={
        row.showFooter && row.message.turnId
          ? turnCache.get(row.message.turnId) ?? null
          : null
      }
      message={row.message}
      schedulePrompt={row.message.turnId ? prompts.get(row.message.turnId) : undefined}
      scheduleSessionId={activePanelView.sessionId}
      codexRecoveryEnabled={row.message.turnId === latestMessage?.turnId}
      onOpenBrowserLink={handleOpenBrowserLink}
      onOpenAttachmentInSidebar={onOpenAttachmentInSidebar}
      onOpenFileInSidebar={handleOpenFileInSidebar}
      onOpenProfileSettings={onOpenProfileSettings}
      onResolveUserQuestion={handleResolveUserQuestion}
      onOpenSession={onOpenSession}
      onOpenPonder={onOpenPonder}
      userAttachmentDisplay={
        panel.provider === "codex" ? "compact" : "full"
      }
      workspaceRootPath={activePanelView.workspaceRootPath}
      showFooter={row.showFooter}
    />
  ), [activePanelView.activeWorkspaceAppId, activePanelView.workspaceRootPath, accountBaseUrl,
    billingOrganizationSlug, billingTeamId, connection, newMessageIds, turnCache, latestMessage?.turnId,
    handleOpenBrowserLink, onOpenAttachmentInSidebar, handleOpenFileInSidebar, onOpenProfileSettings,
    handleResolveUserQuestion, onOpenSession, onOpenPonder, panel.provider, prompts, activePanelView.sessionId]);

  return (
    <section
      data-thread-session={activePanelView.sessionId ?? undefined}
      className={`right-chat-pane ${activePanelView.pendingApproval ? "has-approval" : ""}`}
      id={`right-chat-panel-${activePanelView.id}`}
      role="tabpanel"
      aria-labelledby={`right-chat-tab-${activePanelView.id}`}
    >
      {fileResolution ? <ChatFileResolutionDialog resolution={fileResolution} onClose={dismissFileResolution} onSelect={selectFileResolution} /> : null}
      <div
        className="chat-thread right-chat-thread"
        ref={threadRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          stickyToBottomRef.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <= 72;
          onScrollStateChange({
            scrollTop: element.scrollTop,
            stickyToBottom: stickyToBottomRef.current,
          });
        }}
      >
        {timelineRows.map(row => <ChatTimelineEntry key={row.id} row={row} renderMessage={renderRow} />)}
      </div>
      <div className={`composer-stack dock right-chat-composer ${activePanelView.pendingApproval ? "has-approval" : ""}`}>
        <VoiceProviderContext.Provider value={panel.provider}>
          <ApprovalRequestCard connection={connection} showToast={showToast} approval={activePanelView.pendingApproval} onResolve={onResolveApproval} />
        </VoiceProviderContext.Provider>
        <Composer
          mode="dock"
          prompt={panel.prompt}
          mentionApps={mentionApps}
          connectedAppMentions={connectedAppMentions}
          profileSkills={panel.provider === "codex" ? codexPersonalSkills : profileSkills}
          profileTarget={panel.provider === "codex" ? null : profileTarget}
          selectedMentionAppId={null}
          contextWindowStatus={activePanelView.contextWindowStatus}
          goalRuntime={activePanelView.goalRuntime}
          createImproveRuntime={createImproveRuntime}
          busy={activePanelView.running}
          running={activePanelView.running}
          taskSessionId={panel.runtimeSource === "live" ? panel.sessionId : null}
          chatTitle={activePanelView.session?.title}
          conversationId={panel.sessionId}
          goalSessionId={panel.sessionId}
          taskEvents={liveSessionSnapshot.events}
          submissionScopeKey={activePanelView.sessionId ?? activePanelView.id}
          showProjectFooter={false}
          connection={connection}
          providerSettings={providerSettings}
          provider={panel.provider}
          model={panel.model}
          projectTarget={projectTarget}
          actionCatalog={actionCatalog}
          workspaceTarget={workspaceTarget}
          codexPermissionMode={codexPermissionMode}
          codexReasoningEffort={codexReasoningEffort}
          openPondCommandAccessMode={
            panel.provider === "codex"
              ? openPondCommandAccessMode
              : activePanelView.session?.openPondCommandAccessMode ?? openPondCommandAccessMode
          }
          onProviderChange={onProviderChange}
          onProviderSetupOpen={onProviderSetupOpen}
          onProjectTargetChange={onProjectTargetChange}
          onWorkspaceTargetChange={onWorkspaceTargetChange}
          onModelChange={onModelChange}
          onCodexPermissionModeChange={onCodexPermissionModeChange}
          onCodexReasoningEffortChange={onCodexReasoningEffortChange}
          onOpenPondCommandAccessModeChange={onOpenPondCommandAccessModeChange}
          onPromptChange={onPromptChange}
          onProfileTargetChange={onProfileTargetChange}
          onMentionAppSelect={undefined}
          showToast={showToast}
          onSubmit={onSubmit}
          onStop={onStop}
        />
      </div>
    </section>
  );
}
