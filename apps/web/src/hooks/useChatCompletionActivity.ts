import { useEffect, useRef, useState } from "react";
import type { Session } from "@openpond/contracts";

type Chat = Pick<Session, "id" | "title">;

function readFinishedChats(key: string): Chat[] {
  try {
    const rows: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(rows)) return rows.filter(row => row && typeof row.id === "string" && typeof row.title === "string");
  } catch { /* The current window can still track completed chats. */ }
  return [];
}

export function useChatCompletionActivity(owner: string, running: readonly Chat[], viewedId: string | null) {
  const key = `openpond.chat-completions.v1:${owner}`;
  const [saved, setSaved] = useState(() => ({ key, chats: readFinishedChats(key) }));
  const previous = useRef<{ key: string; running: readonly Chat[] } | null>(null);

  useEffect(() => {
    const last = previous.current;
    previous.current = { key, running };
    const runningIds = new Set(running.map(chat => chat.id));
    const finished = last?.key === key ? last.running.filter(chat => !runningIds.has(chat.id)) : [];
    setSaved(current => {
      const currentChats = current.key === key ? current.chats : readFinishedChats(key);
      if (current.key === key && !finished.length && !currentChats.some(chat => chat.id === viewedId || runningIds.has(chat.id)))
        return current;
      const next = new Map([...currentChats, ...finished].map(chat => [chat.id, chat]));
      if (viewedId) next.delete(viewedId);
      for (const id of runningIds) next.delete(id);
      return { key, chats: [...next.values()] };
    });
  }, [key, running, viewedId]);

  useEffect(() => {
    if (saved.key !== key) return;
    try { window.localStorage.setItem(key, JSON.stringify(saved.chats)); } catch { /* Keep the current window's state. */ }
  }, [key, saved]);

  const runningIds = new Set(running.map(chat => chat.id));
  const finished = saved.key === key ? saved.chats.filter(chat => chat.id !== viewedId && !runningIds.has(chat.id)) : [];
  return { finished, runningIds };
}
