// Keep optional history and retained evidence from occupying all browser
// connections when several cards become visible together.
function limitReads(limit: number) {
  const active = new Set<Promise<unknown>>();
  return async function read<T>(load: () => Promise<T>, signal: AbortSignal): Promise<T> {
    while (active.size >= limit) {
      signal.throwIfAborted();
      await Promise.race(active).catch(() => undefined);
    }
    signal.throwIfAborted();
    const pending = load();
    active.add(pending);
    try {
      return await pending;
    } finally {
      active.delete(pending);
    }
  };
}

export const readFeedbackSummary = limitReads(2);
export const readOptionalHistory = limitReads(2);
export const readLogPreview = limitReads(3);
