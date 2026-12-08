import { ErrorToast } from "../common/ErrorToast";
import { clientChoiceSaveIssue, retryClientChoiceSave, useHydratedClientChoice } from "../../lib/client-choice-storage";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, isApiAccessDenied, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";

type ConfigStatus = {
  path: string; text: string | null; rawRevision: string;
  issue: { code: string; message: string; path: string; line?: number; column?: number; action: string } | null;
  effective: { effectiveRevision: string; document: unknown; provenance: Record<string, { layer: string; path: string; revision: string }> } | null;
  recoverableRevisions: { revision: string; createdAt: string }[];
};

const HEALTH_CHECK_INTERVAL_MS = 30_000;
const EDITOR_CHECK_INTERVAL_MS = 3_000;

type ConfigurationSettingsProps = {
  connection: ClientConnection | null;
  bannerOnly?: boolean;
  onOpen?: () => void;
  onSaved?: () => Promise<void>;
};

function configurationStatus({ path, text, rawRevision, issue, effective, recoverableRevisions }: ConfigStatus): ConfigStatus {
  return { path, text, rawRevision, issue, effective, recoverableRevisions };
}

export function ConfigurationSettings({ connection, ...props }: ConfigurationSettingsProps) {
  if (!connection) return null;
  const scope = connectionQueryScope(connection);
  return <ConnectedConfigurationSettings key={scope} {...props} connection={connection} scope={scope} />;
}

function ConnectedConfigurationSettings({
  connection, scope, bannerOnly = false, onOpen, onSaved,
}: Omit<ConfigurationSettingsProps, "connection"> & { connection: ClientConnection; scope: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [editRevision, setEditRevision] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveIssue, setSaveIssue] = useState(clientChoiceSaveIssue);
  useHydratedClientChoice(() => setSaveIssue(clientChoiceSaveIssue()));
  const queryClient = useQueryClient();
  const queryKey = ["desktop-configuration", scope] as const;
  const configuration = useQuery({
    queryKey,
    queryFn: async ({ signal }) => configurationStatus(await apiFetch<ConfigStatus>(connection, "/v1/configuration", { signal })),
    staleTime: HEALTH_CHECK_INTERVAL_MS,
    gcTime: HEALTH_CHECK_INTERVAL_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => isApiAccessDenied(state.error)
      ? false
      : !bannerOnly && expanded ? EDITOR_CHECK_INTERVAL_MS : HEALTH_CHECK_INTERVAL_MS,
  });
  const status = isApiAccessDenied(configuration.error) ? null : configuration.data;

  async function act(action: "validate" | "replace" | "restore", revision?: string) {
    if (!status) return;
    setBusy(true);
    setMessage(null);
    setRequestError(null);
    try {
      const text = draft ?? status.text ?? "schema_version = 1\n";
      const body = action === "restore"
        ? { action, revision, expectedRevision: status.rawRevision }
        : action === "validate"
          ? { action, text }
          : { action, text, expectedRevision: editRevision ?? status.rawRevision };
      const saved = await apiFetch<ConfigStatus>(connection, "/v1/configuration", { method: "POST", body: JSON.stringify(body) });
      if (action !== "validate") {
        await queryClient.cancelQueries({ queryKey, exact: true });
        queryClient.setQueryData(queryKey, configurationStatus(saved));
        setDraft(null);
        setEditRevision(null);
        await onSaved?.();
      }
      setMessage(action === "validate" ? "Configuration is valid." : "Saved. Changes apply to the next turn.");
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  if (bannerOnly && !status?.issue && !saveIssue) return null;
  return <section className={`account-settings configuration-settings ${bannerOnly ? "configuration-banner" : ""}`} aria-label="Configuration">
    {!bannerOnly ? <header><h1>Configuration</h1><p>Manage your settings in one TOML file. The controls below save to the same file; unset an override to inherit its default.</p></header> : null}
    {saveIssue ? <ErrorToast error={saveIssue}><button type="button" onClick={retryClientChoiceSave}>Retry saving preferences</button></ErrorToast> : null}
    <ErrorToast error={requestError ?? configuration.error} />
    {status?.issue ? <ErrorToast error={`${status.issue.message} (${status.issue.path}${status.issue.line ? `:${status.issue.line}:${status.issue.column ?? 1}` : ""}). ${status.issue.action}`}>
      <button type="button" onClick={() => { if (bannerOnly) onOpen?.(); else setExpanded(true); }}>Open configuration</button>
    </ErrorToast> : null}
    {!bannerOnly ? <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Configuration file and sources</summary>
      <p><code>{status?.path ?? "Loading…"}</code></p>
      <p>Unset an override to inherit its default. Changes apply to the next turn; current turns retain their model settings.</p>
      <textarea aria-label="TOML configuration" spellCheck={false} rows={18} style={{ width: "100%", fontFamily: "monospace" }} value={draft ?? status?.text ?? "schema_version = 1\n"} onChange={(event) => { if (draft === null) setEditRevision(status?.rawRevision ?? null); setDraft(event.target.value); }} />
      {draft !== null && status?.rawRevision !== editRevision ? <ErrorToast error={"The file changed elsewhere. Reload before saving your edits."} /> : null}
      <div className="configuration-actions">
        <button type="button" disabled={busy || !status} onClick={() => void act("validate")}>Validate</button>
        <button type="button" disabled={busy || !status || draft !== null && status.rawRevision !== editRevision} onClick={() => void act("replace")}>Save config</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(null); setEditRevision(null); setRequestError(null); void configuration.refetch(); }}>Reload file</button>
      </div>
      {status?.recoverableRevisions.length ? <label>Restore a verified revision <select value="" disabled={busy} onChange={(event) => { if (event.target.value) void act("restore", event.target.value); }}><option value="">Choose a revision…</option>{status.recoverableRevisions.map((entry) => <option key={entry.revision} value={entry.revision}>{new Date(entry.createdAt).toLocaleString()}, {entry.revision.slice(0, 12)}</option>)}</select></label> : null}
      {status?.effective ? <details><summary>Effective values and sources</summary><table><thead><tr><th>Setting</th><th>Source</th><th>Location</th></tr></thead><tbody>{Object.entries(status.effective.provenance).map(([key, source]) => <tr key={key}><td>{(JSON.parse(key) as string[]).join(".")}</td><td>{source.layer === "user" ? "Set here" : `Inherited from ${source.layer}`}</td><td>{source.path}</td></tr>)}</tbody></table><pre>{JSON.stringify(status.effective.document, null, 2)}</pre></details> : null}
    </details> : null}
    {message ? <p role="status">{message}</p> : null}
  </section>;
}
