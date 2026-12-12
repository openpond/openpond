import { memo, useCallback, useState, type ComponentProps } from "react";
import { ChatTimelineEntry } from "./ChatTimelineEntry";

type Listener = (entry: IntersectionObserverEntry) => void;
const observers = new WeakMap<Element, {
  observer: IntersectionObserver;
  listeners: Map<Element, Listener>;
}>();

// Share one observer per scroll viewport. Use its layout measurements, never
// estimates, so replacing a row leaves the scroll anchor in the same place.
function observeRow(node: HTMLElement, listener: Listener) {
  const root = node.parentElement;
  if (!root || typeof IntersectionObserver === "undefined") return;
  let group = observers.get(root);
  if (!group) {
    const listeners = new Map<Element, Listener>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) listeners.get(entry.target)?.(entry);
    }, { root, rootMargin: "1000px 0px" });
    group = { observer, listeners };
    observers.set(root, group);
  }
  const { observer, listeners } = group;
  listeners.set(node, listener);
  observer.observe(node);
  return () => {
    observer.unobserve(node);
    listeners.delete(node);
    if (!listeners.size) {
      observer.disconnect();
      observers.delete(root);
    }
  };
}

export const WindowedChatEntry = memo(function WindowedChatEntry({
  row, renderMessage, offscreenAllowed,
}: ComponentProps<typeof ChatTimelineEntry> & { offscreenAllowed: boolean }) {
  const [height, setHeight] = useState<number | null>(null);
  const observe = useCallback((node: HTMLDivElement | null) => {
    if (!node || !offscreenAllowed) return;
    return observeRow(node, entry => {
      if (entry.isIntersecting) {
        setHeight(null);
        return;
      }
      const selection = node.ownerDocument.getSelection();
      if (!entry.boundingClientRect.height || node.contains(node.ownerDocument.activeElement) ||
          (selection && !selection.isCollapsed && selection.containsNode(node, true)) ||
          node.querySelector('details[open], [aria-expanded="true"], textarea, input, [contenteditable="true"], [data-notification-run], [data-notification-approval]')) return;
      setHeight(entry.boundingClientRect.height);
    });
  }, [offscreenAllowed]);
  const hidden = offscreenAllowed && height !== null;
  const final = hidden && row.type === "message" && row.message.finalAnswer ? row.message : null;
  return (
    <div ref={observe} className={hidden ? "chat-row-placeholder" : "chat-row-container"}
      style={{ flex: "0 0 auto", minWidth: 0, display: "flow-root", height: hidden ? height : undefined }}
      data-notification-turn={final?.turnId} data-notification-final={final ? "true" : undefined}>
      {!hidden && <ChatTimelineEntry row={row} renderMessage={renderMessage} />}
    </div>
  );
});
