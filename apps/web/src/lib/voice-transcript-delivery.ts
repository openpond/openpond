import type { ComposerDraftStore } from "./composer-draft-store";
import { insertVoiceTranscript } from "./voice-text";

export type VoiceTranscriptDelivery = "drafted" | "submitted" | "retained";

// Read the original chat again after an asynchronous send, even if the active tab changed.
export function voiceDraftReader(
  store: ComposerDraftStore | undefined,
  scope: string | undefined,
  readInput: () => string,
): () => string {
  if (!store || !scope) return readInput;
  return () => {
    if (store.getScopeKey() === scope) return store.getSnapshot();
    const stored = store.getDrafts()[scope];
    return typeof stored === "string" ? stored : stored?.prompt ?? "";
  };
}

export async function deliverVoiceTranscript({
  appendToEnd = false,
  currentScopeKey,
  cursorIndex,
  originScopeKey,
  prompt,
  updateOriginDraft,
  submit = false,
  submitFromOrigin,
  transcript,
}: {
  appendToEnd?: boolean;
  currentScopeKey: string;
  cursorIndex: number;
  originScopeKey: string;
  prompt: string;
  updateOriginDraft: (update: (current: string) => string) => void;
  submit?: boolean;
  submitFromOrigin: (prompt: string) => Promise<boolean>;
  transcript: string;
}): Promise<VoiceTranscriptDelivery> {
  const next = insertVoiceTranscript(
    prompt,
    transcript,
    appendToEnd ? prompt.length : cursorIndex,
  );
  if (currentScopeKey === originScopeKey && !submit) {
    updateOriginDraft(() => next.value);
    return "drafted";
  }

  let sent = false;
  try {
    sent = await submitFromOrigin(next.value);
    return sent ? "submitted" : "retained";
  } finally {
    updateOriginDraft((current) => {
      if (sent) return current === prompt ? "" : current;
      if (current === prompt) return next.value;
      return insertVoiceTranscript(current, transcript, current.length).value;
    });
  }
}
