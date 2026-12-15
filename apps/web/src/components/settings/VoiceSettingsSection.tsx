import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { VoiceModel, VoicePreferences } from "@openpond/persistence/schemas/client-state";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { clientChoiceStorage, useHydratedClientChoice } from "../../lib/client-choice-storage";
import { planUsageProviders } from "../../lib/provider-plan-usage";
import { connectionQueryScope } from "../../lib/query-scope";
import { readVoicePreferences, voiceLabels, voicePreferencesKey } from "../../lib/voice-preferences";
import { DropdownSelect } from "../DropdownSelect";
import { Check, Download, Mic } from "../icons";
import "../../styles/settings/voice-settings.css";

type ModelStatus = {
  name: VoiceModel;
  bytes: number;
  ready: boolean;
  received: number | null;
  error: string | null;
};
type Inventory = { configured: string; models: ModelStatus[] };
const endpoint = "/v1/audio/models";

export function VoiceSettingsSection({ connection }: { connection: ClientConnection | null }) {
  const [preferences, setPreferences] = useState(readVoicePreferences);
  useHydratedClientChoice(() => setPreferences(readVoicePreferences()));
  const inventory = useQuery({
    queryKey: ["voice-models", connectionQueryScope(connection)],
    enabled: Boolean(connection),
    queryFn: ({ signal }) => apiFetch<Inventory>(connection!, endpoint, { signal }),
    refetchInterval: query => query.state.data?.models.some(model => model.received !== null) ? 750 : false,
    refetchOnMount: "always",
    retry: false,
  });
  const transfer = useMutation({
    mutationFn: (input: { model: VoiceModel; action: "download" | "cancel" }) =>
      apiFetch<Inventory>(connection!, endpoint, { method: "POST", body: JSON.stringify(input) }),
    onSettled: () => inventory.refetch(),
  });
  const models = inventory.data?.models ?? [];
  useErrorToast(inventory.error ?? transfer.error ?? models.find(model => model.error)?.error);
  const configured = inventory.data?.configured;
  const custom = configured && configured !== "small.en-q5_1";
  const options = models.map(model => ({
    value: model.name,
    label: voiceLabels[model.name],
    disabled: model.name === "large-v3-turbo-q5_0" && !model.ready,
    description: model.name === "large-v3-turbo-q5_0" && !model.ready ? "Download below to use" : model.name,
  }));

  function picker(key: keyof VoicePreferences, label: string) {
    const isDefault = key === "default";
    const inherited = isDefault && !custom ? "small.en-q5_1" : "inherit";
    return <DropdownSelect label={label} floating topLayer
      value={preferences[key] ?? inherited}
      options={isDefault && !custom ? options : [
        { value: "inherit", label: isDefault ? `Configured (${configured})` : "Use default" },
        ...options,
      ]}
      onChange={value => {
        const next = { ...readVoicePreferences(), [key]: value === "inherit" ? undefined : value };
        clientChoiceStorage.setItem(voicePreferencesKey, JSON.stringify(next));
      }} />;
  }

  return <section className="account-settings voice-settings">
    <h1>Voice</h1>
    <div className="account-list">
      <div className="account-row">
        <Mic size={19} />
        <div className="account-details">
          <strong>Default dictation model</strong>
          <span>Speech is transcribed locally on this computer.</span>
        </div>
        {models.length ? picker("default", "Default dictation model") : null}
      </div>
      {!models.length && <div className="account-list-note">
        {inventory.isError ? <button type="button" className="settings-secondary compact" onClick={() => void inventory.refetch()}>Retry</button>
          : <span role="status">{connection ? "Checking models…" : "Connecting…"}</span>}
      </div>}
    </div>
    {models.length > 0 && <>
      <div className="account-list">
        <div className="account-list-heading">Local models</div>
        {models.map(model => {
          const downloading = model.received !== null;
          const size = Math.round(model.bytes / 1_000_000);
          const name = voiceLabels[model.name];
          return <div className="account-row" key={model.name}>
            <div className="account-details">
              <strong>{name}</strong>
              <span>{model.name} ({size} MB)</span>
              {downloading && <progress aria-label={`Downloading ${name}`} max={model.bytes} value={model.received ?? 0} />}
            </div>
            {model.ready ? <span className="voice-installed"><Check size={14} />Installed</span> :
              <button type="button" className="settings-secondary compact" disabled={transfer.isPending}
                aria-label={`${downloading ? "Cancel" : "Download"} ${name}`}
                onClick={() => transfer.mutate({ model: model.name, action: downloading ? "cancel" : "download" })}>
                {downloading ? `Cancel (${Math.floor(100 * (model.received ?? 0) / model.bytes)}%)` :
                  <><Download size={14} />{model.error ? "Retry" : "Download"}</>}
              </button>}
          </div>;
        })}
        <p className="account-list-note">{models.every(model => model.ready) ? "Both models are available offline." :
          "Small English downloads on first use. Large V3 Turbo requires a separate download."}</p>
      </div>
      <div className="account-list">
        <div className="account-list-heading">Provider overrides</div>
        {(["codex", "antigravity", "claude-code"] as const).map(key => {
          const { name, icon } = planUsageProviders[key];
          return <div className="account-row" key={key}>
            <img src={icon} width={18} height={18} alt="" />
            <div className="account-details"><strong>{name}</strong></div>
            {picker(key, `${name} dictation model`)}
          </div>;
        })}
      </div>
    </>}
  </section>;
}
