import { useCallback, useLayoutEffect, useRef } from "react";

// Keep event handlers stable for memoized lists. Only dispatch from events,
// so a suspended render cannot expose an uncommitted workspace or selection.
export function useEventCallback<Args extends unknown[]>(handler: (...args: Args) => void) {
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; }, [handler]);
  return useCallback((...args: Args) => latest.current(...args), []);
}
