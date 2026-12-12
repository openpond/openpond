import type { RuntimeEvent } from "@openpond/contracts";
import type { ChatMessage } from "./app-models";
import { asRecord } from "./chat-message-utils";

export type NativeAssistantMessage = { message: ChatMessage; finalized: boolean };

// Only a native row at the very end can be extended without replaying the turn.
// Track final snapshots by row identity so a late delta cannot overwrite one.
const nativeFinality = new WeakMap<ChatMessage, boolean>();

export function extendNativeTail(previous: ChatMessage, events: readonly RuntimeEvent[]): ChatMessage | null {
  const finalized = nativeFinality.get(previous);
  if (finalized === undefined || previous.finalAnswer) return null;
  const message = { ...previous };
  const byId = new Map([[message.id, { message, finalized }]]);
  const tail = [message];
  for (const event of events) {
    if (event.turnId !== message.turnId || asRecord(event.data)?.chatResource ||
        appendNativeAssistantMessage(tail, byId, event) !== message) return null;
  }
  return message;
}

/** Show native commentary as text while keeping it addressable for replacement
 * by the authoritative final answer. Actual thinking remains separate. */
export function appendNativeAssistantMessage(
  messages: ChatMessage[],
  byId: Map<string, NativeAssistantMessage>,
  item: RuntimeEvent,
): ChatMessage | null {
  const data = asRecord(item.data);
  const final = item.name === "assistant.delta" && data?.phase === "final_answer" && data.nativeMessageSnapshot === true;
  const progress = (item.name === "assistant.delta" || item.name === "assistant.reasoning.delta") && (data?.phase === "commentary" || data?.phase === "reasoning");
  if ((!final && !progress) || typeof data?.nativeMessageId !== "string" || !item.output) return null;
  const id = data.nativeMessageId;
  let entry = byId.get(id);
  if (!entry) {
    entry = { message: { id, role: "assistant", turnId: item.turnId, timestamp: item.timestamp }, finalized: false };
    byId.set(id, entry);
    messages.push(entry.message);
  }
  const { message } = entry;
  if (final) {
    entry.finalized = true;
    message.content = item.output;
    delete message.reasoningContent;
    const index = messages.indexOf(message);
    if (index !== messages.length - 1) {
      messages.splice(index, 1);
      messages.push(message);
    }
  } else if (!entry.finalized) {
    if (data.phase === "commentary") message.content = `${message.content ?? ""}${item.output}`;
    else message.reasoningContent = `${message.reasoningContent ?? ""}${item.output}`;
  }
  nativeFinality.set(message, entry.finalized);
  message.timestamp = item.timestamp;
  return message;
}
