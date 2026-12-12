import { useLayoutEffect, useRef, type RefObject } from "react";

export function useChatContentScrollScheduler(input: {
  contentKey: string;
  threadElement?: HTMLElement | null;
  enabled?: boolean;
  onContentChange: (element: HTMLElement) => void;
  threadRef: RefObject<HTMLElement | null>;
}): void {
  const {
    contentKey,
    threadElement = null,
    enabled = true,
    onContentChange,
    threadRef,
  } = input;
  const callbackRef = useRef(onContentChange);
  const scheduleRef = useRef<(() => void) | null>(null);
  callbackRef.current = onContentChange;

  useLayoutEffect(() => {
    const element = threadElement ?? threadRef.current;
    if (!enabled || !element || typeof window === "undefined") return undefined;
    let animationFrame: number | null = null;
    const schedule = () => {
      if (animationFrame !== null) return;
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = null;
        if (threadRef.current === element) callbackRef.current(element);
      });
    };
    scheduleRef.current = schedule;
    // Text and tool progress can change repeatedly without moving any rows.
    // Observe the rendered sizes and only resubscribe when a row is added or removed.
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(element, { box: "border-box" });
    const observedChildren = new Set<HTMLElement>();
    const syncObservedChildren = () => {
      const currentChildren = new Set(
        Array.from(element.children).filter(
          (child): child is HTMLElement => child instanceof HTMLElement,
        ),
      );
      for (const child of observedChildren) {
        if (!currentChildren.has(child)) {
          resizeObserver.unobserve(child);
          observedChildren.delete(child);
        }
      }
      for (const child of currentChildren) {
        if (!observedChildren.has(child)) {
        resizeObserver.observe(child, { box: "border-box" });
          observedChildren.add(child);
        }
      }
    };
    const mutationObserver = new MutationObserver(() => {
      syncObservedChildren();
      schedule();
    });
    mutationObserver.observe(element, { childList: true });
    syncObservedChildren();
    element.addEventListener("load", schedule, true);
    return () => {
      scheduleRef.current = null;
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      element.removeEventListener("load", schedule, true);
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    };
  }, [enabled, threadElement, threadRef]);

  useLayoutEffect(() => {
    if (enabled) scheduleRef.current?.();
  }, [contentKey, enabled]);
}
