import { useCallback, useEffect, useState } from "react";
import { ErrorToast } from "../common/ErrorToast";
import type { ClientConnection } from "../../api/api-client";
import { Loader2, RefreshCw } from "../icons";
import {
  checkNativeAgentUpdate,
  updateNativeAgent,
  useNativeAutoUpdatePreference,
  type NativeUpdateInfo,
  type UpdatableAgent,
} from "../../hooks/useNativeAgentAutoUpdate";

/** Version, update now, and the automatic-update switch for Claude Code and Codex. */
export function NativeUpdateControls({ connection, agent, name, disabled, onUpdated }: {
  connection: ClientConnection | null;
  agent: UpdatableAgent;
  name: string;
  disabled?: boolean;
  onUpdated(): void;
}) {
  const [info, setInfo] = useState<NativeUpdateInfo | null>(null);
  const [busy, setBusy] = useState<"check" | "update" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useNativeAutoUpdatePreference(agent);

  const check = useCallback(async (signal?: AbortSignal) => {
    if (!connection) return;
    setBusy("check"); setError(null);
    try { const next = await checkNativeAgentUpdate(connection, agent, signal); if (!signal?.aborted) setInfo(next); }
    catch (failure) { if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "Could not check for updates."); }
    finally { if (!signal?.aborted) setBusy(null); }
  }, [agent, connection]);
  useEffect(() => { const controller = new AbortController(); void check(controller.signal); return () => controller.abort(); }, [check]);

  async function update() {
    if (!connection) return;
    setBusy("update"); setError(null);
    try { const result = await updateNativeAgent(connection, agent); setInfo(result); if (result.updated) onUpdated(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The update did not finish."); }
    finally { setBusy(null); }
  }

  const status = !info || !("installed" in info) ? (busy === "check" ? "Checking for updates…" : "") :
    info.updateAvailable ? `Version ${info.latest} is available. You have ${info.installed ?? "an unknown version"}.` :
    info.installed ? `Version ${info.installed}, up to date.` : "Version unknown.";
  return <div className="native-update-controls">
    <div className="native-update-row">
      <span role="status" aria-live="polite">{busy ? <Loader2 size={14} className="settings-spin" /> : null}{busy === "update" ? `Updating ${name}…` : status}</span>
      <span className="native-update-actions">
        <button type="button" className="settings-secondary" disabled={disabled || !connection || busy !== null} onClick={() => void check()} aria-label="Check for updates" title="Check for updates"><RefreshCw size={14} /></button>
        {info?.updateAvailable ? <button type="button" className="settings-secondary" disabled={disabled || !connection || busy !== null} onClick={() => void update()}>Update now</button> : null}
      </span>
    </div>
    <label className="provider-chat-toggle native-update-auto"><span className="provider-toggle"><input type="checkbox" aria-label={`Update ${name} automatically`} checked={auto} onChange={event => setAuto(event.target.checked)} /><span aria-hidden="true" /></span><span>Update {name} automatically</span></label>
    {info && info.method === null ? <small>Automatic updates need {name} installed with npm or Homebrew. Update it the way you installed it.</small> : null}
    {error ? <ErrorToast error={error} /> : null}
  </div>;
}
