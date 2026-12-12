import { useEffect, useRef, useState, type Dispatch } from "react";
import type { Session } from "@openpond/contracts";
import type { AppAction } from "../app/app-state";
import type { AppToast, ShowAppToast, ThreadToastTarget } from "../lib/app-toasts";
import type { RuntimeEventStore } from "../lib/runtime-event-store";
import type { RuntimeIndexes } from "../lib/runtime-indexes";
import { ThreadNotificationProjector } from "../lib/thread-notifications";

const THREAD_PANE = ".main-pane, .right-chat-pane";
const THREAD_PANE_WITH_SESSION = ".main-pane[data-thread-session], .right-chat-pane[data-thread-session]";
const MODAL = 'dialog[open], [role="dialog"][aria-modal="true"]';
const VISIBILITY_ROOT = `${THREAD_PANE_WITH_SESSION}, ${MODAL}`;

export function useThreadNotifications(input: {
  scope: string;
  afterSequence: number | null;
  store: RuntimeEventStore;
  indexes: RuntimeIndexes;
  sessions: readonly Session[];
  visibleSessionIds: ReadonlySet<string>;
  toasts: readonly AppToast[];
  showToast: ShowAppToast;
  dispatch: Dispatch<AppAction>;
  openThread: (target: ThreadToastTarget, isCurrent: () => boolean) => Promise<boolean>;
}) {
  const latest = useRef(input);
  latest.current = input;
  const engine = useRef<{ scope: string; projector: ThreadNotificationProjector } | null>(null);
  const groups = useRef(new Set<string>());
  const [revision, setRevision] = useState(0);
  const [visibleDomIds, setVisibleDomIds] = useState<string[]>([]);
  const [focused, setFocused] = useState(() => document.hasFocus() && document.visibilityState !== "hidden");

  useEffect(() => {
    const panes = new Map<HTMLElement, boolean>();
    let obscured = false;
    const publish = () => {
      const ids: string[] = [];
      if (!obscured) {
        for (const [pane, hasSize] of panes) {
          if (hasSize && !pane.closest("[inert], [hidden]")) ids.push(pane.dataset.threadSession!);
        }
        ids.sort();
      }
      setVisibleDomIds(previous => previous.length === ids.length && previous.every((id, index) => id === ids[index]) ? previous : ids);
    };
    const resized = new ResizeObserver(entries => {
      let changed = false;
      for (const { target, borderBoxSize } of entries) {
        if (!(target instanceof HTMLElement) || !panes.has(target)) continue;
        const hasSize = borderBoxSize.some(box => box.inlineSize > 0 || box.blockSize > 0);
        if (panes.get(target) === hasSize) continue;
        panes.set(target, hasSize);
        changed = true;
      }
      if (changed) publish();
    });
    const update = () => {
      const current = new Set(document.querySelectorAll<HTMLElement>(THREAD_PANE_WITH_SESSION));
      for (const pane of panes.keys()) {
        if (current.has(pane)) continue;
        resized.unobserve(pane);
        panes.delete(pane);
      }
      for (const pane of current) {
        if (panes.has(pane)) continue;
        panes.set(pane, false);
        resized.observe(pane, { box: "border-box" });
      }
      obscured = Boolean(document.querySelector(MODAL));
      publish();
    };
    const changesVisibility = (record: MutationRecord): boolean => {
      if (!(record.target instanceof HTMLElement)) return false;
      const target = record.target;
      if (record.type === "childList") {
        // Chat content can update without adding or removing a pane or modal.
        for (const nodes of [record.addedNodes, record.removedNodes]) {
          for (const node of nodes) {
            if (node instanceof HTMLElement && (node.matches(VISIBILITY_ROOT) || node.querySelector(VISIBILITY_ROOT))) return true;
          }
        }
        return false;
      }
      switch (record.attributeName) {
        case "data-thread-session": return target.matches(THREAD_PANE);
        case "open": return target.matches("dialog");
        case "aria-modal": return target.matches('[role="dialog"]');
        case "role": return target.matches('[aria-modal="true"]');
        case "hidden":
        case "inert":
          for (const pane of panes.keys()) if (target.contains(pane)) return true;
      }
      return false;
    };
    const observer = new MutationObserver(records => {
      if (records.some(changesVisibility)) update();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["data-thread-session", "open", "aria-modal", "role", "hidden", "inert"] });
    update();
    return () => {
      observer.disconnect();
      resized.disconnect();
    };
  }, []);

  useEffect(() => {
    const update = () => setFocused(document.hasFocus() && document.visibilityState !== "hidden");
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    input.dispatch({ type: "clearToasts" });
    groups.current.clear();
    engine.current = null;
    return input.store.subscribeLive(events => {
      const current = latest.current;
      if (current.scope !== input.scope || current.afterSequence === null) return;
      if (!engine.current) engine.current = { scope: current.scope, projector: new ThreadNotificationProjector(current.afterSequence) };
      engine.current.projector.ingest(events, Date.now());
      setRevision(value => value + 1);
    });
  }, [input.scope, input.store, input.dispatch]);

  useEffect(() => {
    if (input.afterSequence === null) return;
    if (!engine.current || engine.current.scope !== input.scope) {
      engine.current = { scope: input.scope, projector: new ThreadNotificationProjector(input.afterSequence) };
    }
    const visible = focused ? new Set(visibleDomIds.filter(id => input.visibleSessionIds.has(id))) : new Set<string>();
    const result = engine.current.projector.reconcile({ sessions: input.sessions, indexes: input.indexes,
      visibleSessionIds: visible, now: Date.now() });
    for (const groupKey of groups.current) {
      const sessionId = groupKey.slice("thread-attention:".length);
      if ((!result.activeAttentionGroups.has(groupKey) || visible.has(sessionId))
        && latest.current.toasts.some(toast => toast.groupKey === groupKey)) input.dispatch({ type: "clearToastGroup", groupKey });
    }
    groups.current = result.activeAttentionGroups;
    for (const notification of result.notifications) {
      const existing = latest.current.toasts.find(toast => toast.groupKey === notification.groupKey);
      if ((notification.updateOnly && !existing) || existing?.dedupeKey === notification.key) continue;
      const scope = input.scope;
      input.showToast(notification.message, notification.kind === "completion" ? "success" : "info", {
        title: notification.title, detail: notification.detail, kind: notification.kind,
        groupKey: notification.groupKey, dedupeKey: notification.key, actionLabel: "Open thread",
        onAction: async () => latest.current.scope === scope
          ? latest.current.openThread(notification.target, () => latest.current.scope === scope) : false,
      });
    }
    if (result.nextDeadline === null) return;
    const timer = window.setTimeout(() => setRevision(value => value + 1), Math.max(0, result.nextDeadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [input.scope, input.afterSequence, input.indexes, input.sessions, input.visibleSessionIds,
    input.showToast, input.dispatch, focused, visibleDomIds, revision]);
}
