import { useMemo, useRef, useState } from "react";
import type { ProviderSettings } from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { nativeAgentCatalogKey } from "./native-agent-catalog";

const RECHECK_INTERVAL_MS = 30_000;

type CatalogScope = { connection: ClientConnection; instance: string };
type LoadedCatalog = CatalogScope & { cache: ProviderSettings["modelCaches"][string] };

export function useCodexPickerCatalog(connection: ClientConnection | null, settings?: ProviderSettings | null) {
  const instance = nativeAgentCatalogKey("codex", settings?.providers.codex);
  const [loaded, setLoaded] = useState<LoadedCatalog | null>(null);
  const lastRequest = useRef<(CatalogScope & { startedAt: number; pending: boolean }) | null>(null);
  const currentCache = settings?.modelCaches.codex;
  const freshCache = loaded?.connection === connection && loaded.instance === instance &&
    (currentCache?.source !== "provider" || (loaded.cache.fetchedAt ?? "") > (currentCache.fetchedAt ?? ""))
    ? loaded.cache : null;

  function recheckCodexCatalog() {
    const status = settings?.statuses.codex;
    if (!connection || (status?.enabled === false && !status.available)) return;
    const previous = lastRequest.current;
    const startedAt = Date.now();
    if (previous?.connection === connection && previous.instance === instance &&
      (previous.pending || startedAt - previous.startedAt < RECHECK_INTERVAL_MS)) return;

    const request = { connection, instance, startedAt, pending: true };
    lastRequest.current = request;
    void api.codexModelCatalog(connection).then(({ cache }) => {
      if (lastRequest.current === request && cache && !cache.lastError) setLoaded({ connection, instance, cache });
    }).catch(() => {
      // Keep the current choices during background refresh failures. Provider
      // settings exposes discovery errors and the transport owns outage toasts.
    }).finally(() => { request.pending = false; });
  }

  const pickerSettings = useMemo(() => settings && freshCache
    ? { ...settings, modelCaches: { ...settings.modelCaches, codex: freshCache } }
    : settings, [settings, freshCache]);
  return { pickerSettings, recheckCodexCatalog };
}
