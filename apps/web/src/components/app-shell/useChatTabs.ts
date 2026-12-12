import { useEffect, useMemo, useState } from "react";
import type { Session } from "@openpond/contracts";
import type { MainPaneProps } from "./main-pane-types";

// Tabs reference the existing session and draft owners. Closing a tab must
// never cancel a turn or discard the composer's unsent text.
const draft = "";
type TabState = { open: string[]; pinned: string[]; dismissed: string[]; showDraft: boolean };

// AppControllers remounts this hook on workspace, project or account changes.
// Persist references only. Titles and availability come from the live session list.
function restoreTabs(key: string): TabState {
  const empty = { open: [], pinned: [], dismissed: [], showDraft: false };
  if (!key) return empty;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || !Array.isArray(saved.open) || !Array.isArray(saved.pinned)) return empty;
    const open = new Set<string>(saved.open.filter((id: unknown) => typeof id === "string" && id));
    const pinned = new Set<string>(saved.pinned.filter((id: string) => open.has(id)));
    return { ...empty, open: [...open], pinned: [...pinned], showDraft: saved.showDraft === true };
  } catch { return empty; }
}

export function useChatTabs({
  scope, sessions, runningChats, selectedSessionId, ponderMode, onOpenSession, onNewChat, onError,
}: Pick<MainPaneProps, "runningChats" | "selectedSessionId" | "ponderMode" | "onOpenSession" | "onError"> & {
  scope: string;
  sessions: readonly Session[];
  onNewChat: () => Promise<boolean>;
}) {
  const selected = selectedSessionId ?? draft;
  const storageKey = scope && "openpond.chat.tabs.v1:" + scope;
  const [state, setState] = useState(() => restoreTabs(storageKey));
  useEffect(() => {
    if (!storageKey) return;
    const { open, pinned, showDraft } = state;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ open, pinned, showDraft }));
    } catch { /* Continue in memory when local storage is unavailable. */ }
  }, [state, storageKey]);
  const running = useMemo(() => new Map(runningChats.map(chat => [chat.id, chat.title])), [runningChats]);
  const titles = useMemo(() => new Map(sessions.map(chat => [chat.id, chat.title])), [sessions]);

  useEffect(() => {
    setState(previous => {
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
  }, [running, selected, ponderMode]);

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
    setState(previous => ({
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
    setState(previous => ({
      ...previous,
      open: previous.open.filter(value => value !== id),
      dismissed: running.has(id) ? [...previous.dismissed, id] : previous.dismissed,
      showDraft: id !== draft && previous.showDraft,
    }));
  }

  return { tabs, selected, select, close, togglePin };
}
