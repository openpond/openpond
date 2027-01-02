import { SessionReplyRow } from "./SessionReplies";
import { NativeTaskNotificationCard } from "./NativeTaskNotificationCard";
import { HtmlVisual } from "../visuals/HtmlVisual";
import { ChatResourceGroup } from "./ChatResourceGroup";
import { memo, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Globe2,
  HelpCircle,
} from "../icons";
import type {
  ChatAttachmentSummary,
  SessionUserQuestion,
  SessionUserQuestionResolution,
  UsageTurnCacheSummary,
} from "@openpond/contracts";
import type { ClientConnection } from "../../api";
import type { ChatMessage, ChatSource } from "../../lib/app-models";
import { buildOpenPondBillingUrl } from "../../lib/cloud-environment-setup";
import { userMessageDisplayContent } from "../../lib/chat-display-content";
import { MessageFooter } from "./MessageFooter";
import { TaskMessageRow } from "./TaskMessageRow";
import { UserMessageContent } from "./UserMessageContent";
import { MarkdownText } from "./MarkdownText";
import { MessageTextBody } from "./MessageTextBody";
import { ChatActivitySummary } from "./ChatActivitySummary";
import {
  ActionRunCard,
  isProfileActionRun,
  profileActionAgentLabel,
  profileActionFallbackText,
} from "./MessageActionRunCard";
import { ActivityGroup } from "./MessageActivityGroup";
import { ChangeSummaryCard } from "./MessageChangeSummary";
import { CreateImproveStatusReceipt } from "./CreatePipelineStatusReceipt";
import { MessageAttachments } from "./MessageAttachments";
import { CodexOwnershipRecovery } from "./CodexOwnershipRecovery";

export type MessageRowProps = {
  activeWorkspaceAppId?: string | null;
  animateInitialContent?: boolean;
  accountBaseUrl?: string | null;
  billingOrganizationSlug?: string | null;
  billingTeamId?: string | null;
  connection?: ClientConnection | null;
  conversationLinks?: readonly { conversationId: string; title: string }[];
  message: ChatMessage;
  schedulePrompt?: string;
  scheduleSessionId?: string | null;
  codexRecoveryEnabled?: boolean;
  kvCacheSummary?: Pick<UsageTurnCacheSummary, "cacheHitRate"> | null;
  onOpenBrowserLink?: (
    href: string,
    options?: { explicitFile?: boolean; newTab?: boolean }
  ) => void;
  onOpenAttachmentInSidebar?: (
    attachment: ChatAttachmentSummary
  ) => Promise<void>;
  onOpenFileInSidebar?: (path: string) => void;
  onOpenProfileSettings?: () => void;
  onResolveUserQuestion?: (
    question: SessionUserQuestion,
    resolution: SessionUserQuestionResolution
  ) => Promise<void>;
  onOpenSession?: (sessionId: string) => void;
  onOpenPonder?: () => void;
  showFooter?: boolean;
  userAttachmentDisplay?: "full" | "compact";
  workspaceRootPath?: string | null;
};

export const MessageRow = memo(function MessageRow({
  activeWorkspaceAppId = null,
  animateInitialContent = false,
  accountBaseUrl = null,
  billingOrganizationSlug = null,
  billingTeamId = null,
  connection = null,
  conversationLinks,
  message,
  schedulePrompt,
  scheduleSessionId,
  codexRecoveryEnabled = true,
  kvCacheSummary = null,
  onOpenBrowserLink,
  onOpenAttachmentInSidebar,
  onOpenFileInSidebar,
  onOpenProfileSettings,
  onResolveUserQuestion,
  onOpenSession,
  onOpenPonder,
  showFooter = true,
  userAttachmentDisplay = "full",
  workspaceRootPath = null,
}: MessageRowProps) {
  if (message.role === "team_reply") return <SessionReplyRow eventId={message.id} />;
  if (message.nativeTaskNotification) return <div className="message-row assistant"><NativeTaskNotificationCard notification={message.nativeTaskNotification} onOpenFile={onOpenFileInSidebar} /></div>;
  if (message.role === "resources") return <article className="message-row assistant" data-resource-response={message.turnId}><ChatResourceGroup resources={message.resources ?? []} connection={connection} context={message.resourceSessionId && message.turnId ? {sessionId:message.resourceSessionId,turnId:message.turnId} : undefined} /></article>;
  if (message.role === "visual" && message.visual) return <article className="message-row assistant" data-notification-turn={message.turnId} data-notification-final={message.finalAnswer ? "true" : undefined}><HtmlVisual key={message.visual.publicationId} visual={message.visual} connection={connection} /></article>;
  if (message.role === "task_message") return <TaskMessageRow message={message} onOpenSession={onOpenSession}
    onOpenPonder={onOpenPonder} connection={connection} />;
  if (message.role === "status_divider") {
    return <StatusDivider message={message} />;
  }

  if (message.role === "activity_group") {
    return (
      <ActivityGroup
        activeWorkspaceAppId={activeWorkspaceAppId}
        connection={connection}
        message={message}
        onOpenFileInSidebar={onOpenFileInSidebar}
        onOpenSession={onOpenSession}
        onOpenPonder={onOpenPonder}
      />
    );
  }

  if (message.role === "error") {
    if (message.errorKind === "opchat_quota_exceeded") {
      return (
        <article className="message-row assistant" data-notification-turn={message.turnId} data-notification-final={message.finalAnswer ? "true" : undefined}>
          <OpChatQuotaErrorCard
            accountBaseUrl={accountBaseUrl}
            billingOrganizationSlug={billingOrganizationSlug}
            billingTeamId={billingTeamId}
            onOpenBrowserLink={onOpenBrowserLink}
          />
        </article>
      );
    }
    return (
      <article className="message-row assistant" data-notification-turn={message.turnId} data-notification-final={message.finalAnswer ? "true" : undefined}>
        <div className="assistant-message error-message">
          {message.content ?? ""}
          {connection && message.codexRecovery && codexRecoveryEnabled ? <CodexOwnershipRecovery
            key={message.codexRecovery.failedTurnId} connection={connection} {...message.codexRecovery} /> : null}
        </div>
      </article>
    );
  }

  if (message.role === "user") {
    const displayContent = userMessageDisplayContent(message.content ?? "");
    const visibleAttachments = message.attachments ?? [];
    const compactAttachments = userAttachmentDisplay === "compact";
    const hasAttachments = visibleAttachments.length > 0;
    if (!displayContent && !hasAttachments) return null;
    return (
      <article className="message-row user">
        <div
          className={`user-message ${hasAttachments ? "has-attachments" : ""}`}
        >
          {visibleAttachments.length ? (
            <MessageAttachments
              attachments={visibleAttachments}
              compact={compactAttachments}
              connection={connection}
              onOpenAttachment={onOpenAttachmentInSidebar}
            />
          ) : null}
          {displayContent ? (
            <UserMessageContent content={displayContent} onOpenBrowserLink={onOpenBrowserLink} />
          ) : null}
        </div>
      </article>
    );
  }

  const profileActionAgentName =
    message.actionRun && isProfileActionRun(message.actionRun)
      ? profileActionAgentLabel(message.actionRun)
      : null;

  return (
    <article className="message-row assistant" data-notification-turn={message.turnId} data-notification-final={message.finalAnswer ? "true" : undefined}>
      <MessageTextBody
        activeWorkspaceAppId={activeWorkspaceAppId}
        animateInitialContent={animateInitialContent}
        connection={connection}
        content={message.content}
        reasoningContent={message.reasoningContent}
        conversationLinks={conversationLinks}
        onOpenConversation={onOpenSession}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenFileInSidebar={onOpenFileInSidebar}
        workspaceRootPath={workspaceRootPath}
        footer={showFooter && message.finalAnswer ? <MessageFooter content={message.content} timestamp={message.timestamp}
          schedulePrompt={schedulePrompt} scheduleSessionId={scheduleSessionId} kvCacheSummary={kvCacheSummary} /> : null}
      >
      {message.sources?.length ? (
        <MessageSources
          sources={message.sources}
          onOpenBrowserLink={onOpenBrowserLink}
        />
      ) : null}
      {message.actionRun && isProfileActionRun(message.actionRun) ? (
        <div
          className={`assistant-message action-run-profile-message ${message.actionRun.status}`}
        >
          <MarkdownText
            activeWorkspaceAppId={activeWorkspaceAppId}
            connection={connection}
            content={
              message.actionRun.responseText ??
              profileActionFallbackText(message.actionRun)
            }
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileInSidebar={onOpenFileInSidebar}
            workspaceRootPath={workspaceRootPath}
          />
          {profileActionAgentName ? (
            <div className="action-run-agent-label">
              {onOpenProfileSettings ? (
                <button
                  type="button"
                  className="action-run-agent-link"
                  onClick={onOpenProfileSettings}
                >
                  {profileActionAgentName}
                </button>
              ) : (
                <span>{profileActionAgentName}</span>
              )}
            </div>
          ) : null}
        </div>
      ) : message.actionRun ? (
        <ActionRunCard
          actionRun={message.actionRun}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileInSidebar={onOpenFileInSidebar}
          workspaceRootPath={workspaceRootPath}
        />
      ) : null}
      {message.changeSummary && (
        <ChangeSummaryCard
          summary={message.changeSummary}
          onOpenFileInSidebar={onOpenFileInSidebar}
        />
      )}
      {message.createImproveRun ? (
        <CreateImproveStatusReceipt run={message.createImproveRun} />
      ) : null}
      {message.userQuestion ? (
        <UserQuestionCard
          question={message.userQuestion}
          onResolve={onResolveUserQuestion}
        />
      ) : null}
      </MessageTextBody>
    </article>
  );
},
areMessageRowPropsEqual);

function areMessageRowPropsEqual(
  previous: MessageRowProps,
  next: MessageRowProps
): boolean {
  return (
    previous.activeWorkspaceAppId === next.activeWorkspaceAppId &&
    previous.animateInitialContent === next.animateInitialContent &&
    previous.accountBaseUrl === next.accountBaseUrl &&
    previous.billingOrganizationSlug === next.billingOrganizationSlug &&
    previous.billingTeamId === next.billingTeamId &&
    previous.connection === next.connection &&
    previous.kvCacheSummary === next.kvCacheSummary &&
    previous.onOpenBrowserLink === next.onOpenBrowserLink &&
    previous.onOpenAttachmentInSidebar === next.onOpenAttachmentInSidebar &&
    previous.onOpenFileInSidebar === next.onOpenFileInSidebar &&
    previous.onOpenProfileSettings === next.onOpenProfileSettings &&
    (previous.message.userQuestion?.status !== "pending" ||
      previous.onResolveUserQuestion === next.onResolveUserQuestion) &&
    previous.onOpenSession === next.onOpenSession &&
    previous.showFooter === next.showFooter &&
    previous.userAttachmentDisplay === next.userAttachmentDisplay &&
    previous.workspaceRootPath === next.workspaceRootPath &&
    chatMessageShallowEqual(previous.message, next.message)
  );
}

function chatMessageShallowEqual(
  previous: ChatMessage,
  next: ChatMessage
): boolean {
  if (previous === next) return true;
  return (
    previous.id === next.id &&
    previous.role === next.role &&
    previous.visual?.publicationId === next.visual?.publicationId &&
    previous.content === next.content &&
    previous.finalAnswer === next.finalAnswer &&
    previous.nativeTaskNotification === next.nativeTaskNotification &&
    previous.timestamp === next.timestamp &&
    previous.turnId === next.turnId &&
    previous.statusKind === next.statusKind &&
    previous.statusState === next.statusState &&
    previous.statusTone === next.statusTone &&
    previous.errorKind === next.errorKind &&
    messageAttachmentsEqual(previous.attachments, next.attachments) &&
    previous.activities === next.activities &&
    previous.resources === next.resources &&
    previous.sources === next.sources &&
    previous.actionRun === next.actionRun &&
    previous.changeSummary === next.changeSummary &&
    previous.createImproveRun === next.createImproveRun &&
    previous.userQuestion === next.userQuestion &&
    previous.reasoningContent === next.reasoningContent
    && previous.taskMessage === next.taskMessage
    && previous.taskMessagePresentation === next.taskMessagePresentation
  );
}

function UserQuestionCard({
  question,
  onResolve,
}: {
  question: SessionUserQuestion;
  onResolve?: (
    question: SessionUserQuestion,
    resolution: SessionUserQuestionResolution
  ) => Promise<void>;
}) {
  const [freeform, setFreeform] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const resolve = async (resolution: SessionUserQuestionResolution) => {
    if (!onResolve || submitting || question.status !== "pending") return;
    setSubmitting(true);
    try {
      await onResolve(question, resolution);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <section
      data-notification-question={question.id}
      className={`user-question-card ${question.status}`}
      aria-label="Question from OpenPond"
    >
      <header className="user-question-header">
        <span className="user-question-icon" aria-hidden>
          <HelpCircle size={17} />
        </span>
        <span className="user-question-heading">
          <span className="user-question-eyebrow">Question</span>
          <strong>{question.question}</strong>
        </span>
      </header>
      {question.reason ? (
        <p className="user-question-reason">{question.reason}</p>
      ) : null}
      {question.status === "pending" ? (
        <>
          {question.options.length > 0 ? (
            <div className="user-question-options">
              {question.options.map((option, index) => (
                <button
                  disabled={submitting || !onResolve}
                  key={option.id}
                  type="button"
                  onClick={() =>
                    void resolve({
                      questionId: question.id,
                      action: "answer",
                      optionId: option.id,
                      text: option.label,
                    })
                  }
                >
                  <span className="user-question-option-index" aria-hidden>
                    {index + 1}
                  </span>
                  <span className="user-question-option-copy">
                    <span>{option.label}</span>
                    {option.description ? (
                      <small>{option.description}</small>
                    ) : null}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {question.allowFreeform ? (
            <form
              className="user-question-freeform"
              onSubmit={(event) => {
                event.preventDefault();
                const text = freeform.trim();
                if (text)
                  void resolve({
                    questionId: question.id,
                    action: "answer",
                    optionId: null,
                    text,
                  });
              }}
            >
              <label htmlFor={`question-answer-${question.id}`}>
                Or write your own answer
              </label>
              <span className="user-question-freeform-controls">
                <input
                  aria-label="Answer"
                  disabled={submitting || !onResolve}
                  id={`question-answer-${question.id}`}
                  onChange={(event) => setFreeform(event.target.value)}
                  placeholder="Type an answer"
                  value={freeform}
                />
                <button
                  disabled={submitting || !onResolve || !freeform.trim()}
                  type="submit"
                >
                  {submitting ? "Sending…" : "Answer"}
                </button>
              </span>
            </form>
          ) : null}
          <button
            className="user-question-dismiss"
            disabled={submitting || !onResolve}
            type="button"
            onClick={() =>
              void resolve({
                questionId: question.id,
                action: "dismiss",
                optionId: null,
                text: "",
              })
            }
          >
            Skip for now
          </button>
        </>
      ) : (
        <span className="user-question-resolution">
          <CheckCircle2 aria-hidden size={15} />
          <small>
            {question.status === "answered"
              ? `Answered${
                  question.answer?.text ? `: ${question.answer.text}` : ""
                }`
              : "Skipped"}
          </small>
        </span>
      )}
    </section>
  );
}

function MessageSources({
  sources,
  onOpenBrowserLink,
}: {
  sources: ChatSource[];
  onOpenBrowserLink?: (
    href: string,
    options?: { explicitFile?: boolean; newTab?: boolean }
  ) => void;
}) {
  return (
    <div className="assistant-sources" aria-label="Sources">
      <div className="assistant-source-stack">
        {sources.map((source) => (
          <SourcePill
            key={`${source.id}:${source.url}`}
            source={source}
            onOpenBrowserLink={onOpenBrowserLink}
          />
        ))}
      </div>
    </div>
  );
}

function SourcePill({
  source,
  onOpenBrowserLink,
}: {
  source: ChatSource;
  onOpenBrowserLink?: (
    href: string,
    options?: { explicitFile?: boolean; newTab?: boolean }
  ) => void;
}) {
  const label = sourceLabel(source);
  const title = [source.title, hostnameFromUrl(source.url)]
    .filter(Boolean)
    .join(" - ");
  const content = (
    <>
      <SourceFavicon source={source} />
      <span>{label}</span>
    </>
  );

  if (onOpenBrowserLink) {
    return (
      <button
        type="button"
        className="assistant-source-pill"
        title={title || label}
        aria-label={`Open source ${label}`}
        onClick={() => onOpenBrowserLink(source.url, { newTab: true })}
      >
        {content}
      </button>
    );
  }

  return (
    <a
      className="assistant-source-pill"
      href={source.url}
      target="_blank"
      rel="noreferrer"
      title={title || label}
      aria-label={`Open source ${label}`}
    >
      {content}
    </a>
  );
}

function SourceFavicon({ source }: { source: ChatSource }) {
  const [failed, setFailed] = useState(false);
  if (!source.faviconUrl || failed) {
    return <Globe2 className="assistant-source-fallback-icon" size={13} />;
  }
  return (
    <img
      alt=""
      aria-hidden="true"
      className="assistant-source-favicon"
      decoding="async"
      loading="lazy"
      src={source.faviconUrl}
      onError={() => setFailed(true)}
    />
  );
}

function sourceLabel(source: ChatSource): string {
  return (
    source.sourceName?.trim() || hostnameFromUrl(source.url) || source.title
  );
}

function hostnameFromUrl(value: string): string | null {
  try {
    return new URL(value).hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

function OpChatQuotaErrorCard({
  accountBaseUrl,
  billingOrganizationSlug,
  billingTeamId,
  onOpenBrowserLink,
}: {
  accountBaseUrl?: string | null;
  billingOrganizationSlug?: string | null;
  billingTeamId?: string | null;
  onOpenBrowserLink?: (
    href: string,
    options?: { explicitFile?: boolean; newTab?: boolean }
  ) => void;
}) {
  const billingUrl = buildOpenPondBillingUrl({
    accountBaseUrl,
    organizationSlug: billingOrganizationSlug,
    teamId: billingTeamId,
  });
  const actionContent = (
    <>
      <CreditCard size={15} />
      <span>Add credits</span>
      <ExternalLink size={13} />
    </>
  );

  return (
    <div className="assistant-message quota-error-card" role="alert">
      <div className="quota-error-card-icon">
        <CreditCard size={17} />
      </div>
      <div className="quota-error-card-body">
        <strong>OpenPond Chat allowance reached</strong>
        <p>
          You have reached your OpChat token allowance for this period. Add
          credits or wait for the allowance to reset.
        </p>
        {onOpenBrowserLink ? (
          <button
            type="button"
            className="quota-error-card-action"
            onClick={() => onOpenBrowserLink(billingUrl, { newTab: true })}
          >
            {actionContent}
          </button>
        ) : (
          <a
            className="quota-error-card-action"
            href={billingUrl}
            target="_blank"
            rel="noreferrer"
          >
            {actionContent}
          </a>
        )}
      </div>
    </div>
  );
}

function messageAttachmentsEqual(
  previous: ChatAttachmentSummary[] | undefined,
  next: ChatAttachmentSummary[] | undefined
): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    const left = previous[index]!;
    const right = next[index]!;
    if (
      left.id !== right.id ||
      left.kind !== right.kind ||
      left.name !== right.name ||
      left.mediaType !== right.mediaType ||
      left.sizeBytes !== right.sizeBytes ||
      left.lineCount !== right.lineCount ||
      left.imagePreview?.sessionId !== right.imagePreview?.sessionId ||
      left.imagePreview?.turnId !== right.imagePreview?.turnId ||
      left.imagePreview?.attachmentId !== right.imagePreview?.attachmentId ||
      left.imagePreview?.storageName !== right.imagePreview?.storageName ||
      left.imagePreview?.contentType !== right.imagePreview?.contentType ||
      left.filePreview?.sessionId !== right.filePreview?.sessionId ||
      left.filePreview?.turnId !== right.filePreview?.turnId ||
      left.filePreview?.attachmentId !== right.filePreview?.attachmentId ||
      left.filePreview?.storageName !== right.filePreview?.storageName ||
      left.filePreview?.contentType !== right.filePreview?.contentType
    ) {
      return false;
    }
  }
  return true;
}

export const ThinkingIndicator = memo(function ThinkingIndicator() {
  return (
    <article className="activity-group thinking-row" aria-live="polite">
      <ChatActivitySummary running>
        Thinking…
      </ChatActivitySummary>
    </article>
  );
});

function StatusDivider({ message }: { message: ChatMessage }) {
  const tone = message.statusTone ?? "info";
  const state = message.statusState ?? "idle";
  return (
    <article
      className={`status-divider ${tone} ${state}`}
      aria-live={tone === "danger" ? "assertive" : "polite"}
    >
      <span>{message.content ?? ""}</span>
    </article>
  );
}
