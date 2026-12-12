import type { ChatProvider, ProviderSettings } from "@openpond/contracts";
import { CHAT_SESSION_SELECTION_LIMIT, ClientChoicesSchema } from "@openpond/persistence/schemas/client-state";
import { normalizeChatModel } from "./app-models";
import { clientChoiceStorage } from "./client-choice-storage";

export const CHAT_SELECTION_KEY = "openpond:last-chat-selection";

export function readChatSelectionPreference(saved = clientChoiceStorage.getItem(CHAT_SELECTION_KEY)) {
  if (!saved) return null;
  try {
    return ClientChoicesSchema.parse({ chatSelection: JSON.parse(saved) }).chatSelection ?? null;
  } catch {
    return null;
  }
}

export function preferredChatModel(provider: ChatProvider, settings?: ProviderSettings | null): string {
  const saved = readChatSelectionPreference();
  const model = saved?.modelsByProvider?.[provider] ?? (saved?.provider === provider ? saved.model : undefined);
  return normalizeChatModel(provider, model, settings);
}

export function rememberChatSelection(provider: ChatProvider, model: string, sessionId?: string | null): void {
  const saved = readChatSelectionPreference();
  const modelsByProvider = {
    ...(saved ? { [saved.provider]: saved.model } : {}),
    ...saved?.modelsByProvider,
    [provider]: model,
  };
  const bySession = saved?.bySession;
  const chatSelections = sessionId
    ? Object.fromEntries([
      ...Object.entries(bySession ?? {}).filter(([id]) => id !== sessionId),
      [sessionId, { provider, model }],
    ].slice(-CHAT_SESSION_SELECTION_LIMIT))
    : bySession;
  clientChoiceStorage.setItem(CHAT_SELECTION_KEY, JSON.stringify({
    provider, model, modelsByProvider, bySession: chatSelections,
  }));
}
