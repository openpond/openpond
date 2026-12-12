import { useErrorToast } from "../../app/AppToastContext";
import { isRegisteredAcpProvider } from "@openpond/contracts/providers";
import "./native-agent-controls.css";
import { useEffect, useState } from "react";
import { ANTIGRAVITY_PROVIDER_ID, type ProviderConfigPatch, type ProviderSettings } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { acquireNativeAgentCatalog, cachedNativeAgentCatalog, geminiEffortOption, nativeAgentCatalogKey, saveNativeAgentCatalog, type NativeAgentCatalog } from "./native-agent-catalog";
import { DropdownSelect } from "../DropdownSelect";
import { PermissionShield } from "./PermissionShield";
import { useConnectionStatus } from "../../hooks/useConnectionStatus";

const geminiPermissionOptions = [
  { value: "default", label: "Ask when needed", description: "Use Antigravity’s standard permission prompts." },
  { value: "full-access", label: "Full access", description: "Approve Gemini’s tool requests automatically." },
];

/** Vendor-advertised controls are defaults for this configured installation. */
export function NativeAgentControls({ connection, provider, providerSettings, disabled, placement = "top", onSettings, onSetup }: { connection: ClientConnection | null; provider: string; providerSettings?: ProviderSettings | null; disabled: boolean; placement?: "top" | "bottom"; onSettings(value: { provider: string; settings: ProviderSettings }): void; onSetup?(): void }) {
  const config = providerSettings?.providers[provider];
  const [loaded, setLoaded] = useState<{ connection: ClientConnection; provider: string; instance: string; value: NativeAgentCatalog } | null>(null);
  const instance = nativeAgentCatalogKey(provider, config);
  const retained = connection ? cachedNativeAgentCatalog(connection, provider, config) : null;
  const setup = loaded?.connection === connection && loaded.provider === provider && loaded.instance === instance ? loaded.value : retained;
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { recovery } = useConnectionStatus(connection);
  const attention = error ?? setup?.error;
  useErrorToast(attention);
  const supported = (isRegisteredAcpProvider(provider) || ["opencode", "grok-build", "claude-code"].includes(provider));
  useEffect(() => {
    setError(null);
    if (!connection || !supported) return;
    const catalog = acquireNativeAgentCatalog(connection, provider, config);
    let active = true;
    void catalog.promise
      .then((value) => { if (active) {
        if (value.error) setError(value.error);
        else {
          setLoaded({ connection, provider, instance, value });
          onSettings({ provider, settings: value.settings });
        }
      } })
      .catch((error: Error) => { if (active) setError(error.message); });
    return () => { active = false; catalog.release(); };
  }, [connection, provider, supported, onSettings, instance, recovery]);
  if (!supported || !connection) return null;
  const effortId = geminiEffortOption(provider, setup)?.id;
  const gemini = provider === ANTIGRAVITY_PROVIDER_ID;
  const claude = provider === "claude-code";
  const nativeMode = gemini ? (config?.nativeMode === "full-access" ? "full-access" : "default")
    : config?.nativeMode ?? setup?.session?.modes?.currentModeId ?? "";
  const permissionMode = claude && nativeMode === "default" ? "manual" : nativeMode;
  const permissionOptions = gemini ? geminiPermissionOptions : (setup?.session?.modes?.availableModes ?? []).map(mode => ({
    value: mode.id,
    label: claude && mode.id === "manual" ? "Ask" : mode.name,
    ...(claude ? { description: mode.id === "plan"
      ? "Inspect and plan before making changes."
      : mode.id === "bypassPermissions"
      ? "Run tools and commands without permission prompts."
      : "Ask before actions that require permission." } : {}),
  }));
  async function save(patch: ProviderConfigPatch) {
    if (!connection) return;
    setSaving(true);
    try {
      const settings = await apiFetch<ProviderSettings>(connection, "/v1/providers", { method: "PATCH", body: JSON.stringify({ providers: { [provider]: patch } }) });
      if (setup) {
        const value = { ...setup, settings };
        saveNativeAgentCatalog(connection, provider, value, config);
        setLoaded({ connection, provider, instance, value });
      }
      onSettings({ provider, settings }); setError(null);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save agent settings."); }
    finally { setSaving(false); }
  }
  return <>
    {config && !config.enabled ? <button type="button" disabled={disabled || saving} onClick={() => void save({ enabled: true })}>Enable agent</button> : null}
    {(gemini && config?.enabled || setup?.session?.modes) ? <DropdownSelect
      compact
      className="permission-select"
      icon={<PermissionShield provider={provider} mode={permissionMode} />}
      placement={placement}
      label={gemini ? "Gemini permissions" : claude ? "Claude permissions" : "Agent mode"}
      disabled={disabled || saving}
      value={permissionMode}
      options={gemini || claude ? permissionOptions.map(option => ({
        ...option, leadingIcon: <PermissionShield provider={provider} mode={option.value} />,
      })) : permissionOptions}
      onChange={(value) => void save({ nativeMode: value })}
    /> : null}
    {setup?.session?.configOptions?.filter((option) => option.type === "select" && option.category !== "model" && option.category !== "mode" && option.id !== effortId).map((option) => <label className="composer-native-option" key={option.id}><span>{option.name}</span><select title={`Default ${option.name.toLowerCase()} for this agent installation`} disabled={disabled || saving} value={config?.nativeOptions?.[option.id] ?? option.currentValue} onChange={(event) => void save({ nativeOptions: { ...config?.nativeOptions, [option.id]: event.target.value } })}>{option.options?.flatMap((item) => "options" in item ? item.options : [item]).map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}</select></label>)}
    {attention ? <span role="status" title="Open agent setup">Agent needs attention{onSetup ? <button type="button" onClick={onSetup}>Open setup</button> : null}</span> : null}
  </>;
}
