import { useEffect, useMemo, useState } from "react";
import type { Session } from "@openpond/contracts";
import { chatTabRecord, type ChatTabRecord } from "../workspace/dock/layout-record";
import type { MainPaneProps } from "./main-pane-types";

// Tabs reference the existing session and draft owners. Closing a tab must
// never cancel a turn or discard the composer's unsent text.
const draft = "";
type TabState = ChatTabRecord & { dismissed: string[] };
const emptyTabs: TabState = { open: [], pinned: [], dismissed: [], showDraft: false };

// Only import the old origin-local record when the workspace has no saved tabs.
function restoreTabs(scope: string, saved?: ChatTabRecord): TabState {
  if (!scope) return emptyTabs;
  try {
    const tabs = saved ?? chatTabRecord.parse(JSON.parse(localStorage.getItem("openpond.chat.tabs.v1:" + scope) ?? "null"));
    const open = new Set(tabs.open);
    const pinned = new Set(tabs.pinned.filter(id => open.has(id)));
    return { open: [...open], pinned: [...pinned], dismissed: [], showDraft: tabs.showDraft };
  } catch { return emptyTabs; }
}

export function useChatTabs({
  scope, ready, saved, save, sessions, runningChats, selectedSessionId, ponderMode, onOpenSession, onNewChat, onError,
}: Pick<MainPaneProps, "runningChats" | "selectedSessionId" | "ponderMode" | "onOpenSession" | "onError"> & {
  scope: string;
  ready: boolean;
  saved?: ChatTabRecord;
  save: (tabs: ChatTabRecord) => void;
  sessions: readonly Session[];
  onNewChat: () => Promise<boolean>;
}) {
  const selected = selectedSessionId ?? draft;
  // AppControllers remounts on scope changes. Wait for the scoped read so
  // startup selection cannot replace a saved pin with an empty tab list.
  const [restored, setState] = useState<TabState | null>(null);
  const state = restored ?? emptyTabs;
  useEffect(() => {
    if (ready && !restored) setState(restoreTabs(scope, saved));
  }, [ready, restored, scope, saved]);
  useEffect(() => {
    if (!scope || !restored) return;
    const { open, pinned, showDraft } = restored;
    save({ open, pinned, showDraft });
  }, [restored, scope, save]);
  const running = useMemo(() => new Map(runningChats.map(chat => [chat.id, chat.title])), [runningChats]);
  const titles = useMemo(() => new Map(sessions.map(chat => [chat.id, chat.title])), [sessions]);

  useEffect(() => {
    setState(previous => {
      if (!previous) return previous;
      // A closed running tab stays closed for that turn, even when a third
      // chat starts or the activity list changes order.
      const dismissed = previous.dismissed.filter(id => running.has(id) && id !== selected);
      const open = new Set(previous.open);
      if (selected) open.add(selected);
      if (running.size > 1) {
        for (const id of running.keys()) if (!dismissed.includes(id)) open.add(id);
      }
      const showDraft = previous.showDraft || (!ponderMode && selected === draft && open.size > 0);
      if (open.size === previous.open.length && dismissed.length === previous.dismissed.length &&
          showDraft === previous.showDraft) return previous;
      return { ...previous, open: [...open], dismissed, showDraft };
    });
  }, [ready, running, selected, ponderMode]);

  // Show a new selection immediately and keep the shared draft at the end.
  const pins = new Set(state.pinned);
  const ids = [...state.pinned, ...state.open.filter(id => !pins.has(id))]
    .filter(id => titles.has(id) || running.has(id) || selected === id);
  if (selected && !ids.includes(selected)) ids.push(selected);
  if (state.showDraft || selected === draft) ids.push(draft);
  const tabs = ids.map(id => ({
    value: id,
    label: id === draft ? "New chat" : titles.get(id) || running.get(id) || "Untitled chat",
    running: running.has(id),
    pinned: pins.has(id),
  }));

  async function select(id: string) {
    if (id === selected && !ponderMode) return true;
    try {
      if (id === draft) return await onNewChat();
      return await onOpenSession(id) !== false;
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not open the chat.");
      return false;
    }
  }

  function togglePin(id: string) {
    if (!id) return;
    setState(previous => previous && ({
      ...previous,
      pinned: previous.pinned.includes(id) ? previous.pinned.filter(value => value !== id) : [...previous.pinned, id],
    }));
  }

  async function close(id: string) {
    if (pins.has(id)) return;
    if (id === selected) {
      const index = ids.indexOf(id);
      const next = ids[index + 1] ?? ids[index - 1];
      if (next === undefined || !await select(next)) return;
    }
    setState(previous => previous && ({
      ...previous,
      open: previous.open.filter(value => value !== id),
      dismissed: running.has(id) ? [...previous.dismissed, id] : previous.dismissed,
      showDraft: id !== draft && previous.showDraft,
    }));
  }

  return { tabs, selected, select, close, togglePin };
}
