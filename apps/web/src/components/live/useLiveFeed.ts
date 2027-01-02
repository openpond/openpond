import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveCommand, LiveDetail, LiveEvent, LiveInspection, LivePage, LiveReceipt } from "openpond-sdk";
import { ApiRequestError } from "../../api/api-client";
import { useAppToast } from "../../app/AppToastContext";
import type { FeedQuery, Workspace } from "./LiveWorkspace";

type Phase = "loading" | "ready" | "offline" | "locked";
const denied = (error: unknown) => error instanceof ApiRequestError && [401, 403, 404, 410].includes(error.status);

export function useLiveFeed(workspace: Workspace, visible: boolean, query: FeedQuery) {
  const [snapshot, setSnapshot] = useState<{ query: FeedQuery; items: LiveEvent[] }>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [busy, setBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const toast = useAppToast();
  const latest = useRef(workspace);
  latest.current = workspace;
  const lock = useRef(false);
  const active = useRef<AbortController | null>(null);
  const running = useRef<AbortController | null>(null);
  const refresh = useRef<() => void>(() => {});

  const clear = useCallback((phase: Phase) => {
    if (phase === "locked") lock.current = true;
    active.current?.abort();
    active.current = null;
    running.current?.abort();
    running.current = null;
    setBusy(false);
    setSnapshot(undefined);
    setPhase(phase);
    setGeneration(n => n + 1);
  }, []);

  useEffect(() => {
    if (!visible) {
      clear("loading");
      return;
    }
    let timer: number;
    lock.current = false;
    let pending = false;
    let delay = 800;
    const reset = (next: Phase) => {
      window.clearTimeout(timer);
      pending = false;

      clear(next);
    };
    const load = async () => {
      if (lock.current || document.hidden || active.current) return;
      pending = false;
      const request = new AbortController();
      active.current = request;
      try {
        const page = await latest.current.request<LivePage>(
          AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]), { query });
        if (request.signal.aborted) return;
        setSnapshot({ query, items: page.records.map(r => r.event).reverse() });
        setPhase("ready");
        delay = 800;
      } catch (error) {
        if (request.signal.aborted) return;
        if (denied(error)) {
          reset("locked");
          return;
        }
        reset("offline");
        timer = window.setTimeout(load, delay);
        delay = Math.min(15_000, delay * 2);
        return;
      } finally {
        if (active.current === request) active.current = null;
      }
      timer = window.setTimeout(load, pending ? 140 : 18_000);
    };
    const wake = () => {
      if (active.current) { pending = true; return; }
      if (pending || lock.current || document.hidden) return;
      pending = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 140);
    };
    const offline = () => reset("offline");
    const change = () => document.hidden ? reset("loading") : wake();
    const matches = (event: Event) => (event as CustomEvent).detail === workspace.teamId;
    const update = (event: Event) => { if (matches(event)) wake(); };
    const disconnect = (event: Event) => {
      if (!lock.current && matches(event)) {
        offline();
        timer = window.setTimeout(load, 1_000);
      }
    };
    refresh.current = wake;
    void load();
    window.addEventListener("openpond:team-replies-updated", update);
    window.addEventListener("openpond:team-replies-offline", disconnect);
    window.addEventListener("openpond:tasks-updated", update);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", change);
    return () => {
      window.clearTimeout(timer);
      active.current?.abort();
      running.current?.abort();
      active.current = null;
      running.current = null;
      window.removeEventListener("openpond:team-replies-updated", update);
      window.removeEventListener("openpond:team-replies-offline", disconnect);
      window.removeEventListener("openpond:tasks-updated", update);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", change);
    };
  }, [visible, workspace.teamId, clear, attempt, query]);

  const act = useCallback(async (command: LiveInspection | LiveCommand) => {
    if (running.current || phase !== "ready" || document.hidden || !visible) return;
    const request = new AbortController();
    running.current = request;
    setBusy(true);
    try {
      const response = await latest.current.request<LiveDetail | LiveReceipt>(request.signal, { command });
      if (request.signal.aborted) return;
      if ("receipt" in response) {
        toast?.(response.status === "sent" ? "Reply sent" : "Action confirmed", "success");
        refresh.current();
      }
      return response;
    } catch (error) {
      if (request.signal.aborted) return;
      if (denied(error)) clear("locked");
      else refresh.current();
      if (error instanceof ApiRequestError) toast?.(error.message, "error");
    } finally {
      if (running.current === request) {
        running.current = null;
        setBusy(false);
      }
    }
  }, [phase, visible, toast, clear]);

  // Keep the prior selection out of view while its replacement is loading.
  const current = snapshot?.query === query;
  return {
    items: current ? snapshot.items : [],
    phase: phase === "ready" && !current ? "loading" : phase,
    act, busy, generation, retry: () => setAttempt(n => n + 1),
  };
}
