import type { RuntimeEvent } from "@openpond/contracts";
import type { ChatMessage } from "./app-models";
import { extendNativeTail } from "./chat-native-message-stream";
import { buildChatMessages } from "./chat-messages";
import { asRecord } from "./chat-message-utils";
import { attachTurnDeliverables } from "./chat-deliverables";
import { activityCallId, appendActivityMessage } from "./chat-activities";

export type IncrementalChatProjection = {
  events: RuntimeEvent[];
  messages: ChatMessage[];
};

const EMPTY_PROJECTION: IncrementalChatProjection = Object.freeze({
  events: [],
  messages: [],
});

export class IncrementalChatProjector {
  constructor(private projection: IncrementalChatProjection = EMPTY_PROJECTION) {}

  project(events: RuntimeEvent[]): ChatMessage[] {
    if (events === this.projection.events) return this.projection.messages;
    if (!isAppendOnly(this.projection.events, events)) {
      return this.replace(events);
    }
    // Context usage changes the meter, not the transcript. Its full event
    // remains in the snapshot and in the runtime indexes.
    const appendedEvents = events.slice(this.projection.events.length).filter(event =>
      event.name !== "session.context.updated" || Boolean(asRecord(event.data)?.chatResource));
    if (appendedEvents.length === 0) {
      this.projection = { events, messages: this.projection.messages };
      return this.projection.messages;
    }
    // Answers belong to the new turn but update a question in an older turn.
    // A suffix replay cannot update that retained message. This rare human
    // interaction can replay history without slowing ordinary text deltas.
    if (appendedEvents.some(event => event.name === "user_question.answered" || event.name === "user_question.dismissed"))
      return this.replace(events);

    const deltaProjection = appendTextDeltas(this.projection.messages, appendedEvents)
      ?? appendCommandDeltas(this.projection.messages, appendedEvents);
    if (deltaProjection) {
      this.projection = { events, messages: deltaProjection };
      return deltaProjection;
    }

    const boundary = incrementalReplayBoundary(events, appendedEvents[0]!, this.projection.events.length);
    if (!boundary) return this.replace(events);
    const suffixEvents = events.slice(boundary.eventIndex);
    const suffixTurnIds = new Set(
      suffixEvents.flatMap((event) => event.turnId ? [event.turnId] : []),
    );
    const suffixMessages = buildChatMessages(suffixEvents);
    const suffixIds = new Set(suffixMessages.map(message => message.id));
    const prefixMessages: ChatMessage[] = [];
    const replayedReceipts = new Set<string>();
    for (const message of this.projection.messages) {
      if (message.turnId && suffixTurnIds.has(message.turnId)) continue;
      if (!suffixIds.has(message.id)) {
        prefixMessages.push(message);
        continue;
      }
      // Sent receipts have no turn ID. A receipt created inside the replay
      // window belongs to that window, even when several revisions follow.
      if (message.turnId || message.taskMessage?.direction !== "sent") return this.replace(events);
      replayedReceipts.add(message.taskMessage.input.id);
    }
    if (replayedReceipts.size) {
      // Revisions of an older receipt must keep its original position.
      for (let i = 0; i < boundary.eventIndex; i++) {
        const event = events[i]!;
        if (event.name !== "task.input") continue;
        const id = asRecord(asRecord(event.data)?.input)?.id;
        if (typeof id === "string" && replayedReceipts.has(id)) return this.replace(events);
      }
    }
    const messages = [...prefixMessages, ...suffixMessages];
    this.projection = { events, messages };
    return messages;
  }

  reset(): void {
    this.projection = EMPTY_PROJECTION;
  }

  snapshot(): IncrementalChatProjection {
    return this.projection;
  }

  private replace(events: RuntimeEvent[]): ChatMessage[] {
    const messages = buildChatMessages(events);
    this.projection = { events, messages };
    return messages;
  }
}

function appendCommandDeltas(messages: ChatMessage[], events: readonly RuntimeEvent[]): ChatMessage[] | null {
  const previous = messages.at(-1);
  if (!previous || !previous.turnId || events.some(event => event.turnId !== previous.turnId)) return null;
  // Keep tool completions that can update earlier groups, sources or files
  // on the full projector. Ordinary command bursts only touch the active row.
  const tail = previous.role === "activity_group" ? previous : null;
  if (tail?.activities?.some(activity => activity.subagentMessage || activity.artifacts?.length)) return null;
  if (!tail && (previous.role !== "assistant" || previous.userQuestion || previous.createImproveRun ||
      events[0]?.name !== "tool.started")) return null;
  const group: ChatMessage[] = tail ? [{ ...tail, activities: tail.activities?.map(activity => ({ ...activity })) }] : [];
  for (const event of events) {
    const data = asRecord(event.data);
    if (data?.nativeBackgroundTask || data?.retainedHistory || data?.chatResource) return null;
    if (event.name === "tool.completed") {
      const id = activityCallId(event);
      if (!id || event.action === "web_search" || event.action === "web_fetch" ||
          !group[0]?.activities?.some(activity => activity.state === "running" && activity.callId === id)) return null;
    } else if (event.name !== "command.output" && event.name !== "tool.started") return null;
    appendActivityMessage(group, event);
    if (group[0]?.activities?.some(activity => activity.artifacts?.length)) return null;
  }
  if (!tail) attachTurnDeliverables(group);
  return [...(tail ? messages.slice(0, -1) : messages), ...group];
}

function appendTextDeltas(
  messages: ChatMessage[],
  events: readonly RuntimeEvent[],
): ChatMessage[] | null {
  if (events.length === 0 || messages.length === 0) return null;
  const previous = messages[messages.length - 1];
  if (previous?.role === "assistant" && asRecord(events[0]?.data)?.nativeMessageId === previous.id) {
    const tail = extendNativeTail(previous, events);
    if (tail) return [...messages.slice(0, -1), tail];
  }
  if (
    previous?.role !== "assistant" ||
    previous.createImproveRun ||
    // A question can separate a running tool from the text that settles it.
    (previous.userQuestion && messages.at(-2)?.traceState === "running") ||
    events.some((event) =>
      (event.name !== "assistant.delta" && event.name !== "assistant.reasoning.delta") ||
      // Native deltas carry message identity and final snapshots replace text.
      // Replay them through the native projector instead of concatenating them.
      typeof asRecord(event.data)?.nativeMessageId === "string" ||
      event.turnId !== previous.turnId ||
      !event.output
    )
  ) {
    return null;
  }

  let content = previous.content;
  let reasoningContent = previous.reasoningContent;
  let timestamp = previous.timestamp;
  let contentChanged = false;
  let reasoningChanged = false;
  for (const event of events) {
    if (event.name === "assistant.delta") {
      content = `${content ?? ""}${event.output}`;
      contentChanged = true;
    } else {
      reasoningContent = `${reasoningContent ?? ""}${event.output}`;
      reasoningChanged = true;
    }
    timestamp = event.timestamp;
  }
  const nextMessage: ChatMessage = {
    ...previous,
    ...(contentChanged ? { content, sources: previous.sources } : {}),
    ...(reasoningChanged ? { reasoningContent } : {}),
    timestamp,
  };
  return [...messages.slice(0, -1), nextMessage];
}

function incrementalReplayBoundary(
  events: readonly RuntimeEvent[],
  firstAppended: RuntimeEvent,
  previousLength: number,
): { eventIndex: number } | null {
  let turnId = firstAppended.turnId;
  if (!turnId && firstAppended.name === "task.input" && asRecord(asRecord(firstAppended.data)?.delivery)?.direction === "sent") {
    for (let i = previousLength - 1; i >= 0 && !turnId; i--) turnId = events[i]!.turnId;
  }
  if (!turnId) return null;
  const firstAffectedTurnIndex = events.findIndex(event => event.turnId === turnId);
  if (firstAffectedTurnIndex < 0) return null;
  return { eventIndex: firstAffectedTurnIndex };
}

function isAppendOnly(previous: readonly RuntimeEvent[], next: readonly RuntimeEvent[]): boolean {
  if (previous.length === 0) return true;
  if (previous.length > next.length) return false;
  // A reconciliation can fill an interior gap without changing either end.
  return previous.every((event, index) => event === next[index]);
}
