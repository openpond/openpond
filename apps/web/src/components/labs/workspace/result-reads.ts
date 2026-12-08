// Keep optional history and retained evidence from occupying all browser
// connections when several cards become visible together.
async function waitForActiveRead(active: Set<Promise<unknown>>, signal: AbortSignal) {
  let abort: (() => void) | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    await Promise.race([...active, stopped]);
  } catch {
    // A failed request also frees a slot. Only cancellation belongs to this caller.
    signal.throwIfAborted();
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}

function limitReads(limit: number, spareSlots = 0) {
  const active = new Set<Promise<unknown>>();
  return async function read<T>(load: () => Promise<T>, signal: AbortSignal, useSpareSlot = false): Promise<T> {
    const capacity = useSpareSlot ? limit + spareSlots : limit;
    while (active.size >= capacity) {
      signal.throwIfAborted();
      await waitForActiveRead(active, signal);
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
