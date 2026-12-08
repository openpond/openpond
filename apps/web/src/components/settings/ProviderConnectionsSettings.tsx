import { useCallback, useMemo } from "react";
import type { BootstrapPayload, ProviderSettings } from "@openpond/contracts";
import type { ClientConnection, PreferencesPayload } from "../../api";
import { normalizePreferences } from "../../lib/app-models";
import { ProviderSettingsSection } from "./ProviderSettingsSection";
import { useProviderSettings } from "./useProviderSettings";
import "../../styles/settings/settings-layout.css";
import "../../styles/settings/settings-forms.css";
import "../../styles/settings/settings-lists.css";
import "../../styles/settings/docked-settings.css";

export function ProviderConnectionsSettings({ payload, connection, embedded, visible, onPayload, onError, onOpenApps }: {
  payload: BootstrapPayload | null;
  connection: ClientConnection | null;
  embedded?: boolean;
  visible?: boolean;
  onPayload(payload: BootstrapPayload): void;
  onError(message: string | null): void;
  onOpenApps?(): void;
}) {
  const preferences = useMemo(() => normalizePreferences(payload?.preferences), [payload?.preferences]);
  const onProviders = useCallback((providers: ProviderSettings) => {
    if (payload) onPayload({ ...payload, providers });
  }, [onPayload, payload]);
  const onPreferences = useCallback(({ preferences }: PreferencesPayload) => {
    if (payload) onPayload({ ...payload, preferences });
  }, [onPayload, payload]);
  const actions = useProviderSettings({ connection, onError, onPayload, onPreferences, onProviders, preferences, providers: payload?.providers ?? null });
  return <ProviderSettingsSection {...actions} embedded={embedded} visible={visible} connection={connection}
    account={payload?.account ?? null} codex={payload?.codex ?? null} providers={payload?.providers ?? null}
    onProvidersChanged={onProviders} onOpenApps={onOpenApps} />;
}
