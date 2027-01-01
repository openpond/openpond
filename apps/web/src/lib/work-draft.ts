import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { ComposerDraftStore } from "./composer-draft-store";

export const WorkDraftContext = createContext<ComposerDraftStore | null>(null);

// Share the composer's account/profile binding, save notifications and exit flush.
// Connection IDs and the renderer port can both change between launches.
export function useWorkDraft<T>(parts: unknown[]) {
  const store = useContext(WorkDraftContext);
  if (!store) throw new Error("Work drafts require a composer store.");
  const key = "setup:work:" + JSON.stringify(parts);
  const raw = useSyncExternalStore(store.subscribe, () => store.getForScope(key));
  const draft = useMemo(() => {
    if (!raw) return null;
    try { return JSON.parse(raw) as T; } catch { return null; }
  }, [raw]);
  function save(value: T | null) {
    store!.setForScope(key, value === null ? "" : JSON.stringify(value));
  }
  // A delayed response must not clear a newer draft entered after reopening.
  function clearSubmitted(submitted: T) {
    const expected = JSON.stringify(submitted);
    store!.setForScope(key, current => current === expected ? "" : current);
  }
  return [draft, save, clearSubmitted] as const;
}
