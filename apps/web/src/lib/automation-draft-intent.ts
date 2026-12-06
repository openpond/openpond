import { navigateDesktopRoute } from "../components/labs/lab-primary-tab-state";

export type DraftIntent = { id: string; markdown: string; sourceSessionId?: string };
let pending: DraftIntent | null = null;
const listeners = new Set<() => void>();

export async function openAutomationDraft(markdown: string, sourceSessionId?: string | null): Promise<boolean> {
  if (!await navigateDesktopRoute({ kind: "view", view: "scheduled" })) return false;
  pending = { id: crypto.randomUUID(), markdown, sourceSessionId: sourceSessionId ?? undefined };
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
