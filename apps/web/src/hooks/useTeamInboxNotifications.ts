import { createContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { TeamTaskBoard } from "@openpond/contracts";
import { useAppToast } from "../app/AppToastContext";

// The native bridge accepts up to 50 concurrent click targets. Questions,
// proposed sends and task reviews have independent server-side limits.
const maxPendingNotifications = 50;

export const TeamInboxAlerts = createContext<{
  enabled: boolean;
  toggle(enabled: boolean): void;
} | null>(null);

function trustedOrigin(base?: string | null) {
  if (!base || !URL.canParse(base)) return null;
  const url = new URL(base);
  return url.protocol === "https:" && !url.username && !url.password ? url.origin : null;
}

function mail(board?: TeamTaskBoard) {
  const items = new Map<string, string | null>();
  if (!board?.home?.shared) return items;
  for (const { id, revision, destination, muted } of board.home.decisions) {
    if (destination.kind !== "mail" || id !== "mail:" + destination.id ||
      !/^[a-zA-Z0-9_-]{1,191}$/.test(destination.id) || !revision) continue;
    // Remember muted items silently so unmuting never delivers a backlog.
    items.set(JSON.stringify([id, revision]), muted === false ? destination.id : null);
  }
  return items;
}

type Input = {
  owner: string;
  accountScope: string | null;
  webBase?: string | null;
  teamId?: string | null;
  actorId?: string | null;
  muted: boolean;
  board?: TeamTaskBoard;
  deferSync: boolean;
  refetch(options: { throwOnError: true }): Promise<{ data?: TeamTaskBoard; isSuccess: boolean; isFetching: boolean }>;
};

// Subscribe to the existing task board. Its authenticated stream invalidates this
// exact query on ready, chat.updated and tasks.updated, including after reconnect.
export function useTeamInboxNotifications({
  owner, accountScope, webBase, teamId, actorId, muted, board, deferSync, refetch,
}: Input) {
  const bridge = window.openpond?.teamInbox;
  const origin = trustedOrigin(webBase);
  const storageKey = bridge && accountScope && origin && teamId && actorId
    ? "openpond:team-inbox:" + JSON.stringify([accountScope, origin, teamId, actorId])
    : null;
  const toast = useAppToast();
  const reportOpenFailure = useEffectEvent(() => toast?.("Could not open the Inbox review.", "error"));
  const [choice, setChoice] = useState<{ key: string; enabled: boolean } | null>(null);
  useEffect(() => {
    if (!bridge || !storageKey) return;
    let active = true;
    void bridge.sync([]).then(supported => {
      if (!active || !supported) return;
      setChoice({ key: storageKey, enabled: localStorage.getItem(storageKey) === "on" });
    }).catch(() => { if (active) setChoice(null); });
    return () => { active = false; };
  }, [bridge, storageKey]);

  const selected = choice?.key === storageKey ? choice : null;
  const enabled = !!selected?.enabled && !muted;
  const session = useMemo(() => ({
    // The first authorized read establishes a baseline, never a backlog of alerts.
    started: false,
    seen: new Set<string>(),
    pending: new Map<string, string>(),
  }), [owner, enabled, storageKey]);
  useEffect(() => {
    if (!enabled || !bridge || !origin || !storageKey) return;
    let active = true;
    const open = async (clickId: string) => {
      const key = session.pending.get(clickId);
      if (!key) return;
      try {
        const fresh = await refetch({ throwOnError: true });
        if (!active || !fresh.isSuccess || fresh.isFetching ||
          fresh.data?.userId !== actorId || fresh.data?.teamId !== teamId ||
          session.pending.get(clickId) !== key || localStorage.getItem(storageKey) !== "on") return;
        const id = mail(fresh.data).get(key);
        if (!id) return;
        // Never accept an external URL, action or text from the notification.
        const result = await window.openpond?.browser?.openExternal({
          conversationId: "team-inbox",
          url: new URL("/review/" + encodeURIComponent(id), origin).href,
        });
        if (active && !result?.ok) reportOpenFailure();
      } catch { /* Failed authorization or a disconnected server leaves the decision untouched. */ }
    };
    const unsubscribe = bridge.onOpen(id => { void open(id); });
    return () => {
      active = false;
      unsubscribe();
      void bridge.sync([]).catch(() => {});
    };
  }, [enabled, bridge, session, actorId, teamId, origin, storageKey, refetch]);

  useEffect(() => {
    // An interrupted read says nothing about which requests are still pending.
    // Keep only opaque click targets. Clicks always require a fresh read above.
    if (!enabled || !bridge || deferSync) return;
    const currentBoard = board?.teamId === teamId && board?.userId === actorId ? board : undefined;
    const current = mail(currentBoard);
    for (const [id, key] of session.pending) {
      if (!current.get(key)) session.pending.delete(id);
    }
    if (currentBoard?.home?.shared) {
      for (const [key, id] of current) {
        if (id && session.started && !session.seen.has(key)) {
          session.pending.set(crypto.randomUUID(), key);
        }
        session.seen.delete(key);
        session.seen.add(key);
      }
      session.started = true;
      // Retire the oldest click targets without changing Inbox or replaying
      // their alerts when newer decisions are resolved.
      while (session.pending.size > maxPendingNotifications) {
        session.pending.delete(session.pending.keys().next().value!);
      }
      while (session.seen.size > 1000) session.seen.delete(session.seen.values().next().value!);
    }
    void bridge.sync([...session.pending.keys()]).catch(() => {});
  }, [enabled, bridge, session, board, deferSync, teamId, actorId]);

  if (!selected) return null;
  return {
    enabled: selected.enabled,
    toggle(next: boolean) {
      try {
        if (next) localStorage.setItem(selected.key, "on");
        else localStorage.removeItem(selected.key);
        setChoice({ key: selected.key, enabled: next });
      } catch {
        if (!next) setChoice({ key: selected.key, enabled: false });
        toast?.("Could not save this device’s Inbox preference.", "error");
      }
    },
  };
}
