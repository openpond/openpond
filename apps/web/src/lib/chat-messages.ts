import { parseNativeTaskNotification } from "./native-task-notification";
import { decisionChatPromptForDisplay } from "./decision-chat-draft";
import { HtmlVisualReferenceSchema } from "@openpond/contracts/html-visuals";
import { attachChatResources } from "./chat-resources";
import {
  ChatAttachmentSummarySchema,
  CreateImproveRunSchema,
  SessionUserQuestionResolutionSchema,
  SessionUserQuestionSchema,
  WorkspaceDiffSummarySchema,
  type CreateImproveRun,
  type RuntimeEvent,
  type WorkspaceDiffSummary,
} from "@openpond/contracts";
import type { ChatMessage } from "./app-models";
import { appendActionRunMessage, actionRunSummaryFromEvent } from "./chat-action-runs";
import {
  appendActivityMessage,
  appendCompactionStatus,
  appendHarnessRefinementStatus,
  appendInterruptionStatus,
  codexControlMessage,
  completeActivityGroup,
  isCodexGoalContextEvent,
  isCompactionEvent,
  settleRunningActivityGroups,
} from "./chat-activities";
import { classifyChatError, displayChatErrorMessage } from "./chat-errors";
import { attachTurnDeliverables } from "./chat-deliverables";
import { asRecord, findLast } from "./chat-message-utils";
import { mergeChatSources, webSearchSourcesFromEvent } from "./chat-sources";
import { taskInputFromEvent, taskMessageFromEvent } from "./chat-task-messages";
import { projectNativeHistoryTool } from "./chat-native-history";
import { appendNativeAssistantMessage, type NativeAssistantMessage } from "./chat-native-message-stream";

export { activityGroupSummary } from "./chat-activities";

const chatMessagesCache = new WeakMap<RuntimeEvent[], ChatMessage[]>();

export function buildCachedChatMessages(items: RuntimeEvent[]): ChatMessage[] {
  const cached = chatMessagesCache.get(items);
  if (cached) return cached;
  const messages = buildChatMessages(items);
  chatMessagesCache.set(items, messages);
  return messages;
}

export function buildChatMessages(items: RuntimeEvent[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const runningGroups = new Set<ChatMessage>();
  const displayedTaskInputIds = new Set<string>();
  const peerMessages = new Map<string, ChatMessage>();
  const pendingSourcesByTurnId = new Map<string, ChatMessage["sources"]>();
  const nativeToolNames = new Map<string, string>();
  const turnStarts = new Map<string, string>();
  const nativeMessagesById = new Map<string, NativeAssistantMessage>();

  for (const original of items) {
    const item = projectNativeHistoryTool(original, nativeToolNames);
    if (item.name === "diagnostic" && item.source === "server" && item.action === "team_message_link" &&
        item.sessionId && item.turnId) {
      if (!messages.some(message => message.id === item.id)) messages.push({
        id: item.id, role: "team_reply", timestamp: item.timestamp, turnId: item.turnId,
      });
      continue;
    }
    if (item.name === "diagnostic" && item.source === "server" && asRecord(item.data)?.kind === "codex_ownership_recovery" && item.sessionId && item.turnId) {
      const failure = findLast(messages, message => message.role === "error" && message.turnId === item.turnId);
      if (failure) failure.codexRecovery = { sessionId: item.sessionId, failedTurnId: item.turnId };
      continue;
    }
    if(item.source === "server" && asRecord(item.data)?.chatResource)continue;
    if (item.name === "visual.published") {
      const parsed = HtmlVisualReferenceSchema.safeParse(asRecord(item.data)?.visual);
      if (parsed.success && parsed.data.sessionId === item.sessionId && !messages.some(message => message.id === parsed.data.publicationId)) {
        settleRunningActivityGroups(runningGroups, item);
        messages.push({ id: parsed.data.publicationId, role: "visual", visual: parsed.data, timestamp: item.timestamp, turnId: item.turnId });
      }
      continue;
    }
    if (item.name === "task.input") {
      const peer = taskMessageFromEvent(item);
      if (peer) {
        const current = peerMessages.get(peer.id);
        if (!current) { peerMessages.set(peer.id, peer); messages.push(peer); }
        else {
          const next = peer.taskMessage!.input, previous = current.taskMessage!.input;
          if (next.revision > previous.revision || (next.revision === previous.revision && next.updatedAt >= previous.updatedAt)) Object.assign(current, peer);
        }
        continue;
      }
      const parsed = taskInputFromEvent(item);
      if (parsed.success && parsed.data.senderKind === "user" && parsed.data.kind === "steer" && !displayedTaskInputIds.has(parsed.data.id)) {
        displayedTaskInputIds.add(parsed.data.id);
        messages.push({ id: `task-input:${parsed.data.id}`, role: "user", content: parsed.data.body,
          attachments: extractAttachments({ attachments: parsed.data.payload.attachmentSummaries ?? parsed.data.payload.attachments }),
          timestamp: item.timestamp, turnId: parsed.data.turnId ?? undefined, interactionKind: "steer" });
      }
      continue;
    }
    if (item.name === "turn.started") {
      if (item.turnId) turnStarts.set(item.turnId, item.timestamp);
      settleRunningActivityGroups(runningGroups, item);
      removeSupersededSteerInterruption(messages, item);
      const prompt = extractPrompt(item.args);
      if (prompt) {
        const inputId = asRecord(item.args)?.taskInputId;
        const peer = typeof inputId === "string" ? peerMessages.get(`task-input:${inputId}:received`) : null;
        if (peer?.taskMessage?.input.kind === "followup") {
          // This turn was created by the inbox; render its original message once,
          // rather than exposing the provider coordination wrapper as a user chat.
          peer.turnId = item.turnId;
          continue;
        }
        const nativeData = asRecord(item.data);
        const notification = item.source === "provider" && nativeData?.retainedHistory === true && nativeData.nativeProvider === "claude-code"
          ? parseNativeTaskNotification(prompt) : null;
        if (notification) {
          messages.push({ id: item.id, role: "assistant", nativeTaskNotification: notification, timestamp: item.timestamp, turnId: item.turnId });
          continue;
        }
        const marker = codexControlMessage(prompt);
        if (marker) {
          appendActivityMessage(messages, {
            ...item,
            name: marker.kind === "turn_aborted" ? "turn.interrupted" : "diagnostic",
            source: "provider",
            output: marker.text,
            data: {
              ...asRecord(item.data),
              kind: marker.kind,
            },
          }, runningGroups);
          continue;
        }
        messages.push({
          id: item.id,
          role: "user",
          content: prompt,
          ...(asRecord(item.args)?.interactionKind === "steer" ? { interactionKind: "steer" as const } : {}),
          attachments: extractAttachments(item.args),
          timestamp: item.timestamp,
          turnId: item.turnId,
        });
        const createImproveRun = extractCreateImproveRun(item.args);
        if (createImproveRun) {
          messages.push({
            id: `${item.id}:create-improve`,
            role: "assistant",
            timestamp: item.timestamp,
            turnId: item.turnId,
            createImproveRun,
          });
        }
      }
      continue;
    }

    if (item.name === "create_improve.updated") {
      const createImproveRun = extractCreateImproveRun(item.data);
      if (!createImproveRun) continue;
      const existing = findLast(
        messages,
        (candidate) => candidate.turnId === item.turnId && Boolean(candidate.createImproveRun),
      );
      if (existing) {
        existing.createImproveRun = createImproveRun;
        existing.timestamp = item.timestamp;
      } else {
        messages.push({
          id: `${item.id}:create-improve`,
          role: "assistant",
          timestamp: item.timestamp,
          turnId: item.turnId,
          createImproveRun,
        });
      }
      continue;
    }

    const nativeMessage = appendNativeAssistantMessage(messages, nativeMessagesById, item);
    if (nativeMessage) {
      settleRunningActivityGroups(runningGroups, item);
      nativeMessage.sources = mergeChatSources(nativeMessage.sources, takePendingSources(pendingSourcesByTurnId, item.turnId) ?? []);
      continue;
    }

    if (item.name === "assistant.delta") {
      const content = item.output ?? "";
      if (!content) continue;
      settleRunningActivityGroups(runningGroups, item);
      const retainedData = asRecord(item.data);
      if (retainedData?.retainedHistory === true && typeof retainedData.nativeMessageId === "string") {
        const nativeMessageId = retainedData.nativeMessageId;
        const retained = messages.find((message) => message.id === nativeMessageId);
        if (retained) { retained.content = content; retained.timestamp = item.timestamp; }
        else messages.push({ id: nativeMessageId, role: "assistant", content, timestamp: item.timestamp, turnId: item.turnId });
        continue;
      }
      const previous = messages[messages.length - 1];
      if (previous?.role === "assistant" && previous.turnId === item.turnId && !previous.createImproveRun) {
        previous.content = `${previous.content ?? ""}${content}`;
        previous.timestamp = item.timestamp;
        previous.sources = mergeChatSources(
          previous.sources,
          takePendingSources(pendingSourcesByTurnId, item.turnId) ?? [],
        );
      } else {
        const sources = takePendingSources(pendingSourcesByTurnId, item.turnId);
        messages.push({
          id: item.id,
          role: "assistant",
          content,
          timestamp: item.timestamp,
          turnId: item.turnId,
          ...(sources?.length ? { sources } : {}),
        });
      }
      continue;
    }

    if (item.name === "assistant.reasoning.delta") {
      const reasoningChunk = item.output ?? "";
      if (!reasoningChunk) continue;
      settleRunningActivityGroups(runningGroups, item);
      const previous = messages[messages.length - 1];
      if (
        previous?.role === "assistant" &&
        previous.turnId === item.turnId &&
        previous.reasoningContent !== undefined &&
        !previous.createImproveRun
      ) {
        previous.reasoningContent = `${previous.reasoningContent}${reasoningChunk}`;
        previous.timestamp = item.timestamp;
      } else if (
        previous?.role === "assistant" &&
        previous.turnId === item.turnId &&
        !previous.reasoningContent &&
        !previous.createImproveRun
      ) {
        previous.reasoningContent = reasoningChunk;
        previous.timestamp = item.timestamp;
      } else {
        messages.push({
          id: item.id,
          role: "assistant",
          reasoningContent: reasoningChunk,
          timestamp: item.timestamp,
          turnId: item.turnId,
        });
      }
      continue;
    }

    if (item.name === "user_question.asked") {
      const data = asRecord(item.data);
      const parsed = SessionUserQuestionSchema.safeParse(data?.question);
      if (!parsed.success) continue;
      messages.push({
        id: item.id,
        role: "assistant",
        timestamp: item.timestamp,
        turnId: item.turnId,
        userQuestion: parsed.data,
      });
      continue;
    }

    if (item.name === "user_question.answered" || item.name === "user_question.dismissed") {
      const data = asRecord(item.data);
      const parsed = SessionUserQuestionResolutionSchema.safeParse(data?.resolution);
      if (!parsed.success) continue;
      const message = findLast(
        messages,
        (candidate) => candidate.userQuestion?.id === parsed.data.questionId,
      );
      if (!message?.userQuestion || message.userQuestion.status !== "pending") continue;
      message.userQuestion = {
        ...message.userQuestion,
        status: parsed.data.action === "answer" ? "answered" : "dismissed",
        answer: parsed.data.action === "answer"
          ? { optionId: parsed.data.optionId, text: parsed.data.text }
          : null,
        answeredAt: item.timestamp,
      };
      message.timestamp = item.timestamp;
      continue;
    }

    if (item.name === "turn.completed") {
      // Completion is shared by hosted OpenPond, Codex, and native agents.
      // Keep progress/reasoning rows free of footers, even while text streams.
      const finalAnswer = findLast(messages, (candidate) =>
        candidate.role === "assistant" && candidate.turnId === item.turnId && Boolean(candidate.content?.trim()),
      );
      if (finalAnswer) {
        finalAnswer.finalAnswer = true;
        finalAnswer.turnStartedAt = item.turnId ? turnStarts.get(item.turnId) : undefined;
        finalAnswer.turnCompletedAt = item.timestamp;
      }
      completeActivityGroup(messages, item, "completed");
      continue;
    }

    if (item.name === "turn.failed") {
      completeActivityGroup(messages, item, "failed");
      const rawContent = item.error ?? "Turn failed";
      const errorKind = classifyChatError(rawContent, item.data);
      messages.push({
        id: item.id,
        role: "error",
        content: displayChatErrorMessage(rawContent),
        ...(errorKind ? { errorKind } : {}),
        timestamp: item.timestamp,
        turnId: item.turnId,
      });
      continue;
    }

    if (item.name === "turn.interrupted") {
      appendInterruptionStatus(messages, item);
      continue;
    }

    if (isCompactionEvent(item)) {
      appendCompactionStatus(messages, item);
      continue;
    }

    if (item.name.startsWith("harness.refiner.")) {
      appendHarnessRefinementStatus(messages, item);
      continue;
    }

    if (
      item.name === "tool.started" ||
      item.name === "tool.completed" ||
      item.name === "skill.selected" ||
      item.name === "skill.loaded" ||
      item.name === "skill.load_failed" ||
      item.name === "command.output" ||
      item.name === "workspace_action" ||
      item.name === "workspace_action_result" ||
      item.name === "approval.requested" ||
      item.name.startsWith("subagent.") ||
      isCodexGoalContextEvent(item)
    ) {
      if (isCreatePlanApprovalEvent(item)) {
        continue;
      }
      const actionRun = actionRunSummaryFromEvent(item);
      if (actionRun) {
        appendActionRunMessage(messages, item, actionRun);
        continue;
      }
      const webSources = webSearchSourcesFromEvent(item);
      if (webSources.length > 0) {
        appendSourcesToTurn(messages, pendingSourcesByTurnId, item.turnId, webSources);
      }
      appendActivityMessage(messages, item, runningGroups);
    }

    if (item.name === "workspace.diff") {
      const summary = parseWorkspaceDiffSummary(item.data);
      if (!summary || summary.filesChanged === 0) continue;
      const assistant = findLast(
        messages,
        (candidate) => candidate.role === "assistant" && candidate.turnId === item.turnId
      );
      if (assistant) {
        assistant.changeSummary = summary;
        assistant.timestamp = item.timestamp;
      }
    }
  }

  attachTurnDeliverables(messages);
  return attachChatResources(messages,items);
}

function removeSupersededSteerInterruption(
  messages: ChatMessage[],
  item: RuntimeEvent,
) {
  if (asRecord(item.args)?.interactionKind !== "steer") return;
  const lastMessage = messages.at(-1);
  if (
    lastMessage?.role === "status_divider" &&
    lastMessage.statusKind === "interruption" &&
    lastMessage.content === "Stopped by user"
  ) {
    messages.pop();
  }
}

function appendSourcesToTurn(
  messages: ChatMessage[],
  pendingSourcesByTurnId: Map<string, ChatMessage["sources"]>,
  turnId: string | undefined,
  sources: NonNullable<ChatMessage["sources"]>,
): void {
  if (!turnId) return;
  const assistant = messages[messages.length - 1];
  if (assistant?.role !== "assistant" || assistant.turnId !== turnId) {
    pendingSourcesByTurnId.set(turnId, mergeChatSources(pendingSourcesByTurnId.get(turnId), sources));
    return;
  }
  assistant.sources = mergeChatSources(assistant.sources, sources);
}

function takePendingSources(
  pendingSourcesByTurnId: Map<string, ChatMessage["sources"]>,
  turnId: string | undefined,
): ChatMessage["sources"] {
  if (!turnId) return undefined;
  const sources = pendingSourcesByTurnId.get(turnId);
  if (sources) pendingSourcesByTurnId.delete(turnId);
  return sources;
}

function isCreatePlanApprovalEvent(item: RuntimeEvent): boolean {
  if (item.name !== "approval.requested") return false;
  if (item.action === "create_plan") return true;
  const data = asRecord(item.data);
  const approval = asRecord(data?.approval);
  return data?.kind === "create_plan" || approval?.kind === "create_plan";
}

function parseWorkspaceDiffSummary(value: unknown): WorkspaceDiffSummary | null {
  const parsed = WorkspaceDiffSummarySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function extractPrompt(value: unknown): string {
  if (!value || typeof value !== "object" || !("prompt" in value)) return "";
  const prompt = (value as { prompt?: unknown }).prompt;
  if (typeof prompt !== "string") return "";
  const ref = asRecord(asRecord(value)?.modelRef);
  return decisionChatPromptForDisplay(typeof ref?.providerId === "string" ? ref.providerId : "",
    typeof ref?.modelId === "string" ? ref.modelId : null, prompt);
}

function extractAttachments(value: unknown): ChatMessage["attachments"] {
  if (!value || typeof value !== "object" || !("attachments" in value)) return undefined;
  const parsed = ChatAttachmentSummarySchema.array().safeParse(
    (value as { attachments?: unknown }).attachments,
  );
  return parsed.success && parsed.data.length > 0 ? parsed.data : undefined;
}

function extractCreateImproveRun(value: unknown): CreateImproveRun | null {
  const record = asRecord(value);
  if (!record) return null;
  const parsed = CreateImproveRunSchema.safeParse(record.createImproveRun);
  return parsed.success ? parsed.data : null;
}

export function relativeAge(value: string | null | undefined): string {
  if (!value) return "";
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function formatMessageTimestamp(value: string | null | undefined): string {
  const date = parseTimestamp(value);
  if (!date) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatMessageTimestampTitle(value: string | null | undefined): string {
  const date = parseTimestamp(value);
  return date ? date.toLocaleString() : "";
}

function parseTimestamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
