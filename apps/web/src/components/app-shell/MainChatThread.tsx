import { lazy, Suspense, useCallback, useMemo, useRef, useLayoutEffect, type ComponentProps, type Ref, type UIEvent, type ReactNode } from "react";
import type { TaskCreationSnapshot } from "@openpond/contracts";
import type { ClientConnection } from "../../api";
import { useNewMessageIds } from "../../hooks/useNewMessageIds";
import { useSessionTurnCache } from "../../hooks/useSessionTurnCache";
import { buildChatTimelineRows, chatTimelineMessages, type ChatTimelineMessageRow } from "../../lib/chat-timeline-rows";
import { WindowedChatEntry } from "../chat/WindowedChatEntry";
import { RenderCommitBoundary } from "../../lib/render-commit-metrics";
import { ChatTimelineEntry } from "../chat/ChatTimelineEntry";
import { MessageRow } from "../chat/Messages";
import { reusableInstructions } from "../../lib/automation-draft-intent";
import { ChatTrainingStack } from "../chat/ChatTrainingStack";

const ConversationFormalReview = lazy(() =>
  import("../human-review/ConversationFormalReview").then(module => ({ default: module.ConversationFormalReview })),
);

const TrainingStatusReceipt = lazy(() =>
  import("../training/TrainingCreationPanel").then((module) => ({
    default: module.TrainingStatusReceipt,
  })),
);

type MessageRowProps = ComponentProps<typeof MessageRow>;

export function MainChatThread({
  formalReviewTeamId,
  formalReviewActorId,
  formalReviewScopeKey,
  onFormalReviewOpen,
  accountBaseUrl = null,
  activeWorkspaceAppId = null,
  billingOrganizationSlug = null,
  billingTeamId = null,
  connection = null,
  conversationKey,
  creation = null,
  onOpenBrowserLink,
  onOpenAttachmentInSidebar,
  onOpenFileInSidebar,
  onOpenProfileSettings,
  onResolveUserQuestion,
  onOpenSession,
  onOpenPonder,
  onScroll,
  rows,
  sessionId,
  turnRunning,
  userAttachmentDisplay = "full",
  threadRef,
  workspaceRootPath = null,
  beforeMessages,
  afterMessages,
  loading = false,
  label = "Conversation",
  renderMessage,
  usageSessionId = sessionId,
}: {
  formalReviewTeamId?: string | null;
  formalReviewActorId?: string | null;
  formalReviewScopeKey?: string;
  onFormalReviewOpen?: () => void;
  accountBaseUrl?: string | null;
  activeWorkspaceAppId?: string | null;
  billingOrganizationSlug?: string | null;
  billingTeamId?: string | null;
  connection?: ClientConnection | null;
  conversationKey: string;
  creation?: TaskCreationSnapshot | null;
  onOpenBrowserLink?: MessageRowProps["onOpenBrowserLink"];
  onOpenAttachmentInSidebar?: MessageRowProps["onOpenAttachmentInSidebar"];
  onOpenFileInSidebar?: MessageRowProps["onOpenFileInSidebar"];
  onOpenProfileSettings?: MessageRowProps["onOpenProfileSettings"];
  onResolveUserQuestion?: MessageRowProps["onResolveUserQuestion"];
  onOpenSession?: MessageRowProps["onOpenSession"];
  onOpenPonder?: MessageRowProps["onOpenPonder"];
  onScroll: (event: UIEvent<HTMLElement>) => void;
  rows: ReturnType<typeof buildChatTimelineRows>;
  sessionId: string | null;
  turnRunning: boolean;
  userAttachmentDisplay?: NonNullable<MessageRowProps["userAttachmentDisplay"]>;
  threadRef: Ref<HTMLElement>;
  workspaceRootPath?: string | null;
  beforeMessages?: ReactNode;
  afterMessages?: ReactNode;
  loading?: boolean;
  label?: string;
  renderMessage?: (row: ChatTimelineMessageRow) => ReactNode;
  usageSessionId?: string | null;
}) {
  const messages = useMemo(() => chatTimelineMessages(rows), [rows]);
  const previousPrompts = useRef<Map<string, string> | null>(null);
  const prompts = useMemo(() => {
    const previous = previousPrompts.current;
    const next = reusableInstructions(messages);
    if (!previous || previous.size !== next.size) return next;
    for (const [id, prompt] of next) if (previous.get(id) !== prompt) return next;
    return previous;
  }, [messages]);
  useLayoutEffect(() => { previousPrompts.current = prompts; }, [prompts]);
  const newMessageIds = useNewMessageIds(messages, conversationKey);
  const latestTurnId = latestMessageTurnId(messages);
  const turnCache = useSessionTurnCache({
    connection,
    latestTurnId,
    sessionId: usageSessionId,
    turnRunning,
  });

  const renderRow = useCallback((row: ChatTimelineMessageRow) => renderMessage?.(row) ?? (
    <MessageRow
      activeWorkspaceAppId={activeWorkspaceAppId}
      accountBaseUrl={accountBaseUrl}
      billingOrganizationSlug={billingOrganizationSlug}
      billingTeamId={billingTeamId}
      connection={connection}
      animateInitialContent={
        row.message.role === "assistant" && newMessageIds.has(row.message.id)
      }
      key={row.id}
      kvCacheSummary={
        row.message.footerCacheSummary ?? (row.showFooter && row.message.turnId
          ? (turnCache.get(row.message.turnId) ?? null)
          : null)
      }
      message={row.message}
      schedulePrompt={connection && sessionId && row.message.turnId ? prompts.get(row.message.turnId) : undefined}
      scheduleSessionId={sessionId}
      codexRecoveryEnabled={row.message.turnId === latestTurnId}
      onOpenAttachmentInSidebar={onOpenAttachmentInSidebar}
      onOpenFileInSidebar={onOpenFileInSidebar}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenProfileSettings={onOpenProfileSettings}
      onResolveUserQuestion={onResolveUserQuestion}
      onOpenSession={onOpenSession}
      onOpenPonder={onOpenPonder}
      userAttachmentDisplay={userAttachmentDisplay}
      workspaceRootPath={workspaceRootPath}
      showFooter={row.showFooter}
    />
  ), [renderMessage, activeWorkspaceAppId, accountBaseUrl, billingOrganizationSlug, billingTeamId,
    connection, newMessageIds, turnCache, latestTurnId, onOpenAttachmentInSidebar, onOpenFileInSidebar,
    onOpenBrowserLink, onOpenProfileSettings, onResolveUserQuestion, onOpenSession, onOpenPonder,
    userAttachmentDisplay, workspaceRootPath, prompts, sessionId]);

  return (
    <RenderCommitBoundary id="chat-thread">
      <section
        className="chat-thread"
        aria-label={label}
        aria-busy={loading}
        ref={threadRef}
        onScroll={onScroll}
      >
        {beforeMessages}
        {rows.map((row, index) => {
          // Keep user anchors, interactive surfaces and custom renderers mounted.
          const windowable = !renderMessage && (row.type === "work" || (row.type === "message" &&
            !row.message.userQuestion && !row.message.createImproveRun &&
            ["assistant", "task_message", "activity_group"].includes(row.message.role)));
          return windowable
            ? <WindowedChatEntry key={conversationKey + ":" + row.id} row={row} renderMessage={renderRow}
                offscreenAllowed={index < rows.length - 12} />
            : <ChatTimelineEntry key={row.id} row={row} renderMessage={renderRow} />;
        })}
        {afterMessages}
        {connection &&
        formalReviewTeamId &&
        formalReviewActorId &&
        formalReviewScopeKey &&
        sessionId &&
        onFormalReviewOpen ? (
          <Suspense fallback={null}>
            <ConversationFormalReview
              key={formalReviewScopeKey + sessionId}
              connection={connection}
              teamId={formalReviewTeamId}
              actorId={formalReviewActorId}
              scopeKey={formalReviewScopeKey}
              sessionId={sessionId}
              running={turnRunning}
              onOpen={onFormalReviewOpen}
            />
          </Suspense>
        ) : null}
        {creation ? (
          <Suspense fallback={null}>
            <TrainingStatusReceipt creation={creation} />
          </Suspense>
        ) : null}
        <ChatTrainingStack connection={connection} sessionId={sessionId} />
      </section>
    </RenderCommitBoundary>
  );
}

function latestMessageTurnId(messages: Array<{ turnId?: string }>): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const turnId = messages[index]?.turnId;
    if (turnId) return turnId;
  }
  return null;
}
