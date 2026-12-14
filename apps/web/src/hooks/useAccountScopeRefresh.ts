import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { BootstrapPayload, RuntimeEvent } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { createAccountScopeRefresh, type AccountScopeRefresh } from "../lib/account-scope-refresh";

export function useAccountScopeRefresh({ connection, events, afterSequence, refreshRef, setBootstrap, setError }: {
  connection: ClientConnection | null;
  events: readonly RuntimeEvent[];
  afterSequence: number | null;
  refreshRef: MutableRefObject<AccountScopeRefresh | null>;
  setBootstrap: Dispatch<SetStateAction<BootstrapPayload | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
}) {
  useEffect(() => {
    if (!connection) return;
    const refresh = createAccountScopeRefresh({
      fetch: () => api.accountScopeSnapshot(connection),
      apply: (payload) => setBootstrap((current) => current ? {
        ...current,
        account: payload.account,
        accountMeta: payload.accountMeta,
        preferences: payload.preferences,
        configuration: payload.configuration,
        providers: payload.providers,
        apps: payload.apps,
        appsError: payload.appsError,
        appsMeta: payload.appsMeta,
        cloudProjects: payload.cloudProjects,
      } : current),
      onError: (error) => setError(error instanceof Error ? error.message : String(error)),
    });
    refreshRef.current = refresh;
    // Electron focuses the hidden workspace as the splash closes, sometimes
    // twice. Bootstrap already owns that snapshot. Refresh on a real return
    // to the window, and keep authority-change events independent of focus.
    let needsRefresh = !window.openpond;
    const onBlur = () => { needsRefresh = true; };
    const onFocus = () => {
      if (!needsRefresh) return;
      needsRefresh = false;
      void refresh.refresh();
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      refresh.dispose();
      refreshRef.current = null;
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [connection, refreshRef, setBootstrap, setError]);

  let scopeChangeId: string | undefined;
  if (afterSequence !== null) {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]!;
      if (event.sequence !== undefined && event.sequence <= afterSequence) continue;
      if (event.name === "diagnostic" && event.status === "completed" && (
        event.action?.startsWith("openpond.account.") || event.action === "openpond.preferences.update"
      )) {
        scopeChangeId = event.id;
        break;
      }
    }
  }
  useEffect(() => {
    if (scopeChangeId) void refreshRef.current?.refresh();
  }, [connection, refreshRef, scopeChangeId]);
}
