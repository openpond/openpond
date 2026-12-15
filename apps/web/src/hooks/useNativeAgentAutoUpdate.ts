import { useEffect, useSyncExternalStore } from "react";
import type { ProviderSettings } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../api/api-client";
import type { ShowAppToast } from "../app/app-state";

export type UpdatableAgent = "claude-code" | "codex";
export const UPDATABLE_AGENTS: readonly UpdatableAgent[] = ["claude-code", "codex"];
export type NativeUpdateInfo = { installed: string | null; latest: string | null; updateAvailable: boolean; method: "self" | "npm" | "brew" | null };
export type NativeUpdateResult = NativeUpdateInfo & { updated: boolean; before: string | null; settings?: ProviderSettings };

const PREFERENCE_KEY = "openpond.nativeAutoUpdate.v1";
const LAST_RUN_KEY = "openpond.nativeAutoUpdate.lastRun";
const CHANGED = "openpond-native-auto-update-changed";
const CHECK_EVERY_MS = 6 * 60 * 60_000;
const NAMES: Record<UpdatableAgent, string> = { "claude-code": "Claude Code", codex: "Codex" };

function readPreferences(): Partial<Record<UpdatableAgent, boolean>> {
  try { return JSON.parse(localStorage.getItem(PREFERENCE_KEY) ?? "{}") ?? {}; } catch { return {}; }
}
/** Automatic updates are on unless this device turned them off. */
export function nativeAutoUpdateEnabled(agent: UpdatableAgent): boolean { return readPreferences()[agent] !== false; }
export function setNativeAutoUpdate(agent: UpdatableAgent, enabled: boolean): void {
  try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify({ ...readPreferences(), [agent]: enabled })); } catch { /* Storage can be unavailable. */ }
  window.dispatchEvent(new Event(CHANGED));
}
export function useNativeAutoUpdatePreference(agent: UpdatableAgent): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(listener => {
    window.addEventListener(CHANGED, listener);
    window.addEventListener("storage", listener);
    return () => { window.removeEventListener(CHANGED, listener); window.removeEventListener("storage", listener); };
  }, () => nativeAutoUpdateEnabled(agent), () => true);
  return [enabled, next => setNativeAutoUpdate(agent, next)];
}

export function checkNativeAgentUpdate(connection: ClientConnection, agent: UpdatableAgent, signal?: AbortSignal) {
  return apiFetch<NativeUpdateInfo>(connection, `/v1/providers/${agent}/native-setup`, { method: "POST", body: JSON.stringify({ action: "check-update" }), signal });
}
export function updateNativeAgent(connection: ClientConnection, agent: UpdatableAgent, options: { automatic?: boolean; signal?: AbortSignal } = {}) {
  return apiFetch<NativeUpdateResult>(connection, `/v1/providers/${agent}/native-setup`, {
    method: "POST", body: JSON.stringify({ action: "update", automatic: options.automatic === true }), signal: options.signal,
  });
}

/** Keeps Claude Code and Codex current: checks shortly after launch and every few hours while the app is open. */
export function useNativeAgentAutoUpdate(connection: ClientConnection | null, providers: ProviderSettings | null, showToast: ShowAppToast): void {
  const enabledAgents = UPDATABLE_AGENTS.filter(agent => providers?.providers[agent]?.enabled).join(",");
  useEffect(() => {
    if (!connection || !enabledAgents) return;
    const controller = new AbortController();
    async function run() {
      let last = 0;
      try { last = Number(localStorage.getItem(LAST_RUN_KEY)) || 0; } catch { /* Run now when the time is unknown. */ }
      if (Date.now() - last < CHECK_EVERY_MS - 60_000) return;
      try { localStorage.setItem(LAST_RUN_KEY, String(Date.now())); } catch { /* Best effort. */ }
      for (const agent of enabledAgents.split(",") as UpdatableAgent[]) {
        if (controller.signal.aborted || !nativeAutoUpdateEnabled(agent)) continue;
        try {
          const result = await updateNativeAgent(connection!, agent, { automatic: true, signal: controller.signal });
          if (result.updated) showToast(`${NAMES[agent]} updated to ${result.installed ?? "the latest version"}.`, "info");
        } catch (error) {
          // A failed background update is retried at the next check; only report it when the user can act on it.
          if (!controller.signal.aborted && error instanceof Error && /npm or Homebrew/.test(error.message)) continue;
        }
      }
    }
    const first = setTimeout(() => void run(), 30_000);
    const repeat = setInterval(() => void run(), CHECK_EVERY_MS);
    return () => { controller.abort(); clearTimeout(first); clearInterval(repeat); };
  }, [connection, enabledAgents, showToast]);
}
