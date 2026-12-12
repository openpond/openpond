// A project can queue a read for every retained run. Hand a freed slot to
// one waiter instead of racing every waiting read against every active one.
function limitReads(limit: number, spareSlots = 0) {
  let active = 0;
  const waiting = new Set<() => void>();
  const expedited = new Set<() => void>();

  function release() {
    active--;
    const next = active < limit ? waiting.values().next().value : undefined;
    (next ?? expedited.values().next().value)?.();
  }

  return async function read<T>(load: () => Promise<T>, signal: AbortSignal, useSpareSlot = false): Promise<T> {
    signal.throwIfAborted();
    const capacity = useSpareSlot ? limit + spareSlots : limit;
    if (active < capacity) {
      active++;
    } else {
      const queue = useSpareSlot ? expedited : waiting;
      await new Promise<void>((resolve, reject) => {
        const admit = () => {
          queue.delete(admit);
          signal.removeEventListener("abort", cancel);
          active++;
          resolve();
        };
        const cancel = () => {
          queue.delete(admit);
          reject(signal.reason);
        };
        queue.add(admit);
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
    try {
      signal.throwIfAborted();
      return await load();
    } finally {
      release();
    }
  };
}

export const readFeedbackSummary = limitReads(2);
export const readOptionalHistory = limitReads(2, 1);
export const readLogPreview = limitReads(3);

// Discovering a project's linked inputs can fan out to dozens of models and
// releases. Leave one extra slot for a directly opened model.
export const readProjectEvidence = limitReads(3, 1);
