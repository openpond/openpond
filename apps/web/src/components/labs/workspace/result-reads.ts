// Keep optional history and retained evidence from occupying all browser
// connections when several cards become visible together.
function limitReads(limit: number, spareSlots = 0) {
  const active = new Set<Promise<unknown>>();
  return async function read<T>(load: () => Promise<T>, signal: AbortSignal, useSpareSlot = false): Promise<T> {
    const capacity = useSpareSlot ? limit + spareSlots : limit;
    while (active.size >= capacity) {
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
export const readOptionalHistory = limitReads(2, 1);
export const readLogPreview = limitReads(3);
