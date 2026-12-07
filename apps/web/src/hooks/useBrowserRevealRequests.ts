import { useLayoutEffect, useRef } from "react";
import type { ShowAppToast } from "../lib/app-toasts";
import { useWorkspaceDock } from "../components/workspace/dock/workspace-dock-context";

export type BrowserRevealDecision = {
  reveal: boolean;
  sessionIdToOpen: string | null;
};

export function browserRevealDecision(input: {
  currentConversationId: string;
  requestConversationId: string;
  sessionIds: Iterable<string>;
}): BrowserRevealDecision {
  const requestConversationId = input.requestConversationId.trim();
  if (!requestConversationId) return { reveal: false, sessionIdToOpen: null };
  if (requestConversationId === input.currentConversationId) {
    return { reveal: true, sessionIdToOpen: null };
  }
  const sessionIds = new Set(input.sessionIds);
  if (sessionIds.has(requestConversationId)) {
    return { reveal: true, sessionIdToOpen: requestConversationId };
  }
  return { reveal: false, sessionIdToOpen: null };
}

export function useBrowserRevealRequests(input: {
  owner: string;
  browserConversationId: string;
  sessions: readonly { id: string }[];
  foreground: boolean;
  available: boolean;
  visualOpen: boolean;
  onOpenSession: (sessionId: string) => void | Promise<boolean>;
  onShowBrowserPanel: () => void;
  showToast: ShowAppToast;
}) {
  const dock = useWorkspaceDock();
  const live = useRef(input);
  const seen = useRef(new Set<string>());
  const pending = useRef<{ id: string; until: number } | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => {
    seen.current.clear();
    pending.current = null;
    return () => { generation.current++; };
  }, [input.owner]);
  useLayoutEffect(() => {
    live.current = input;
    const id = input.browserConversationId;
    if (dock.isVisible("browser")) seen.current.add(id);
    if (pending.current?.id === id && pending.current.until >= Date.now() && input.available) {
      pending.current = null;
      input.onShowBrowserPanel();
    }
  });
  useLayoutEffect(() => {
    const unsubscribe = window.openpond?.browser?.onRevealRequest?.(request => {
      const id = request.conversationId.trim();
      const state = live.current;
      const epoch = generation.current;
      const decision = browserRevealDecision({
        currentConversationId: state.browserConversationId, requestConversationId: id,
        sessionIds: state.sessions.map(session => session.id),
      });
      if (!decision.reveal) return;
      const active = document.activeElement;
      const editing = active?.closest("input, textarea, [contenteditable=true], [role=textbox], .monaco-editor, .xterm");
      const occupied = document.querySelector(':modal, :popover-open, [aria-modal=true]:not([hidden])');
      if (!decision.sessionIdToOpen && state.foreground && !state.visualOpen && !seen.current.has(id)
        && document.hasFocus() && !document.hidden && !editing && !occupied && !dock.drag && !dock.focused
        && dock.ready && dock.canPlace("browser", { position: "right" })) {
        seen.current.add(id);
        state.onShowBrowserPanel();
        if (active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true });
        return;
      }
      state.showToast(decision.sessionIdToOpen ? "Another chat needs the browser." : "This chat needs the browser.", "info", {
        actionLabel: "Show", dedupeKey: JSON.stringify(["browser", state.owner, id]),
        onAction: async () => {
          if (generation.current !== epoch || live.current.owner !== state.owner) return false;
          if (live.current.browserConversationId === id && live.current.available) {
            live.current.onShowBrowserPanel();
            return true;
          }
          if (!live.current.sessions.some(session => session.id === id)) return false;
          const opened = await live.current.onOpenSession(id);
          if (!opened || generation.current !== epoch || live.current.owner !== state.owner) return false;
          if (live.current.browserConversationId === id && live.current.available) live.current.onShowBrowserPanel();
          else pending.current = { id, until: Date.now() + 5000 };
          return true;
        },
      });
    });
    return unsubscribe;
  }, [dock]);
}
