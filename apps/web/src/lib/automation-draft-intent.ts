import { navigateDesktopRoute } from "../components/labs/lab-primary-tab-state";

import type { ChatMessage } from "./app-models";
import { userMessageDisplayContent } from "./chat-display-content";

export type DraftIntent = { id: string; markdown: string; sourceSessionId?: string; reuse?: boolean };

/** Only the visible instruction of this turn can be reused. Never capture assistant output or attachments. */
export function reusableInstructions(messages: readonly ChatMessage[]) {
  const instructions = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "user" || !message.turnId || message.interactionKind === "steer") continue;
    const text = userMessageDisplayContent(message.content ?? "").trim();
    if (text && !message.attachments?.length) instructions.set(message.turnId, text);
  }
  return instructions;
}
let pending: DraftIntent | null = null;
const listeners = new Set<() => void>();

export async function openAutomationDraft(markdown: string, sourceSessionId?: string | null, reuse = false): Promise<boolean> {
  if (!await navigateDesktopRoute({ kind: "view", view: "scheduled" })) return false;
  pending = { id: crypto.randomUUID(), markdown, sourceSessionId: sourceSessionId ?? undefined, reuse };
  for (const listener of listeners) listener();
  return true;
}

export function subscribeAutomationDraftIntent(listener: (intent: DraftIntent) => void) {
  function deliver() {
    if (!pending) return;
    const intent = pending;
    pending = null;
    listener(intent);
  }
  listeners.add(deliver);
  deliver();
  return () => { listeners.delete(deliver); };
}
