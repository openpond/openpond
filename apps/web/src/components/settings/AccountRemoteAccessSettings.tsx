import { DropdownSelect } from "../DropdownSelect";
import { ErrorToast } from "../common/ErrorToast";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BootstrapPayload,
  RemoteAccessSettingsStatus,
  RemoteAccessSettingsAction,
} from "@openpond/contracts";
import { apiFetch, isApiAccessDenied, type ClientConnection } from "../../api/api-client";
import { useOpenPondOrganizations } from "../../hooks/useOpenPondOrganizations";
import { openPondOrganizationCacheKey } from "../../lib/openpond-organization-memory";
import { RemoteAccessDeviceRow } from "./RemoteAccessDeviceRow";

const labels: Record<RemoteAccessSettingsStatus["state"], string> = {
  signed_out: "Sign in required",
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting",
  offline: "Offline",
  off: "Off",
  update_required: "Update required",
};
const reasons: Record<string, string> = {
  protocol_unsupported:
    "Install the latest OpenPond desktop app to connect to this relay.",
  authentication_timeout:
    "The relay did not confirm authentication. Retry the connection.",
  authentication_expired: "Relay authentication expired. Retry the connection.",
  relay_backpressure: "The relay is busy. OpenPond will retry automatically.",
  connection_lost:
    "The relay connection was lost. OpenPond will retry automatically.",
  connection_failed:
    "Unable to reach the relay. Check your network connection and retry.",
};

function settingsError(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  return error.message === "remote_account_changing"
    ? "Your account settings are being updated. Try again shortly."
    : error.message;
}

export function AccountRemoteAccessSettings({
  connection,
  account,
  workspaceId,
  enabled,
  onError,
}: {
  connection: ClientConnection | null;
  account?: BootstrapPayload["account"];
  workspaceId: string | null;
  enabled: boolean;
  onError(message: string | null): void;
}) {
  const [status, setStatus] = useState<RemoteAccessSettingsStatus | null>(null);
  const organizations = useOpenPondOrganizations(openPondOrganizationCacheKey(account));
  const organization = organizations.find(candidate => candidate.teamId === status?.team?.id);
  const teamName = organization?.displayName || organization?.name || organization?.slug;
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const latestStatus = useRef(status);
  const mutationPending = useRef(false);
  const refreshRequest = useRef<AbortController | null>(null);
  const actorId = account?.state === "signed_in" ? account.profile?.id : null;
  const acceptStatus = useCallback((value: RemoteAccessSettingsStatus) => {
    if (value.account && (value.account.id !== actorId || (value.team?.id ?? null) !== workspaceId)) {
      latestStatus.current = null;
      setStatus(null);
      setLoadError("Your account settings are being updated. Try again shortly.");
      return;
    }
    latestStatus.current = value;
    setStatus(value);
    setLoadError(null);
  }, [actorId, workspaceId]);
  const refresh = useCallback(async () => {
    if (refreshRequest.current) return;
    const version = ++requestVersion.current;
    if (!connection) {
      latestStatus.current = null;
      setStatus(null);
      return;
    }
    const controller = new AbortController();
    refreshRequest.current = controller;
    setLoadError(null);
    try {
      const value = await apiFetch<RemoteAccessSettingsStatus>(
        connection,
        "/v1/account-remote-access",
        { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) },
      );
      if (!controller.signal.aborted && requestVersion.current === version) {
        acceptStatus(value);
      }
    } catch (error) {
      if (!controller.signal.aborted && requestVersion.current === version) {
        if (isApiAccessDenied(error)) {
          latestStatus.current = null;
          setStatus(null);
        }
        setLoadError(error instanceof Error && error.name === "TimeoutError"
          ? "Loading your computers timed out. Retry to load their current status."
          : settingsError(error, "Unable to load your computers."));
      }
    } finally {
      if (refreshRequest.current === controller) refreshRequest.current = null;
    }
  }, [connection, acceptStatus]);
  useEffect(() => () => { ++requestVersion.current; }, []);
  useEffect(() => {
    if (!enabled) return;
    const initial = window.setTimeout(() => {
      if (!mutationPending.current && !document.hidden) void refresh();
    }, 0);
    let lastRefresh = Date.now();
    const timer = window.setInterval(() => {
      if (mutationPending.current || document.hidden) return;
      const updating = ["connecting", "reconnecting"].includes(
        latestStatus.current?.state ?? "",
      );
      if (updating || Date.now() - lastRefresh >= 15_000) {
        lastRefresh = Date.now();
        void refresh();
      }
    }, 1_000);
    return () => {
      refreshRequest.current?.abort();
      refreshRequest.current = null;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [enabled, refresh]);
  async function act(
    action: RemoteAccessSettingsAction,
    body: Record<string, unknown> = {},
  ) {
    if (!connection || mutationPending.current) return;
    refreshRequest.current?.abort();
    refreshRequest.current = null;
    const version = ++requestVersion.current;
    mutationPending.current = true;
    setBusy(true);
    onError(null);
    try {
      const value = await apiFetch<RemoteAccessSettingsStatus>(
        connection,
        `/v1/account-remote-access/${action}`,
        { method: "POST", body: JSON.stringify(body) },
      );
      if (requestVersion.current === version) {
        acceptStatus(value);
      }
    } catch (error) {
      if (requestVersion.current === version) {
        onError(
          settingsError(error, "Unable to update remote access."),
        );
        await refresh();
      }
    } finally {
      mutationPending.current = false;
      setBusy(false);
    }
  }
  const availableAccount = !!status?.account;
  return (
    <section className="account-settings remote-access-settings">
      <h1>Remote access</h1>
      <p>
        View this computer’s tasks and send instructions from your signed-in
        OpenPond account. Tasks run on this computer.
      </p>
      {status?.account && (
        <p>
          Account: {status.account.label}, {status.team
            ? `Workspace: ${teamName ?? status.team.id}`
            : "Personal account"}
        </p>
      )}
      <div className="account-summary remote-access-summary">
        <div className="account-summary-main">
          <div>
            <strong>
              This computer
              {status?.device?.name ? `, ${status.device.name}` : ""}
            </strong>
            <small role="status">
              {status ? labels[status.state] : loadError ? "Unable to load" : "Checking connection…"}
            </small>
            {status?.device && (
              <small>
                Catalog synced{" "}
                {status.device.lastCatalogSyncAt
                  ? new Date(status.device.lastCatalogSyncAt).toLocaleString()
                  : "never"}
              </small>
            )}
          </div>
        </div>
        <div className="account-summary-actions">
          <button
            className="settings-secondary"
            type="button"
            disabled={busy || !availableAccount}
            onClick={() => void act(status?.enabled ? "disable" : "enable")}
          >
            {busy ? "Updating…" : status?.enabled ? "Turn off" : "Turn on"}
          </button>
          <button
            className="settings-secondary"
            type="button"
            disabled={busy || (status ? !availableAccount || !status.enabled : !connection || !loadError)}
            onClick={() => status ? void act("retry") : void refresh()}
          >
            {status ? "Retry connection" : "Retry loading"}
          </button>
        </div>
      </div>
      {status?.selection && status.choices && <SessionSelection
        key={status.selection.scope + "/" + status.selection.revision}
        current={status.selection} choices={status.choices} disabled={busy}
        apply={(next) => void act("selection", next)} />}
      {status?.selectionPending && status.enabled && <p role="status">
        Waiting for this computer to sync. Previously synced history may still be available until then.
      </p>}
      {loadError && <ErrorToast error={loadError} />}
      {status?.state === "signed_out" && (
        <p>Sign in from Settings → Account to connect this computer.</p>
      )}
      {status?.account && !status.team && (
        <p>
          Personal access includes tasks owned by your OpenPond account.
          To use workspace tasks, select that workspace in Settings → Account.
        </p>
      )}
      {status?.team && (
        <p>
          This connection includes tasks owned by the selected workspace.
          Choose Personal account in Settings → Account to use your personal tasks.
        </p>
      )}
      {status?.reason && reasons[status.reason] && (
        <p role="status">
          {reasons[status.reason]}
          {status.state === "update_required" &&
          status.minimumSupportedProtocolVersion
            ? ` This relay requires protocol ${status.minimumSupportedProtocolVersion}; this app uses protocol ${status.supportedProtocolVersion}.`
            : ""}
        </p>
      )}
      {status?.device?.removed && (
        <p>
          This computer was removed. Turn on remote access here to enroll it
          again.
        </p>
      )}
      <p>
        Turning off remote access applies to your personal account and its
        workspaces on this computer. It stays off after restart and sign-in until
        you turn it on here. Sleeping or closing the app makes this computer unavailable.
      </p>
      <p>
        History fetched through OpenPond may be cached for 24 hours. Turning off
        or removing a computer blocks remote history and controls; its local
        history stays on that computer.
      </p>
      <h2>Your computers</h2>
      {status?.devices.length === 0 && <p>No computers are enrolled.</p>}
      {status?.devices.map((device) => (
        <RemoteAccessDeviceRow
          key={device.id}
          device={device}
          self={device.id === status.device?.id}
          busy={busy}
          webBaseUrl={status.webBaseUrl}
          teamId={status.team?.id ?? null}
          act={act}
        />
      ))}
    </section>
  );
}

type Selection = NonNullable<RemoteAccessSettingsStatus["selection"]>;

function SessionSelection({ current, choices, disabled, apply }: {
  current: Selection;
  choices: NonNullable<RemoteAccessSettingsStatus["choices"]>;
  disabled: boolean;
  apply(next: Selection): void;
}) {
  const [draft, setDraft] = useState(current);
  function sessions(field: "sessionIds" | "tracking", label: string) {
    const ids = draft[field];
    const available = choices.filter(choice => !ids.includes(choice.id));
    return <>
      <DropdownSelect floating searchable label={label} value="" disabled={disabled || !available.length || ids.length >= 500}
        options={[{value:"", label: available.length ? label : "No other sessions available"},
          ...available.map(choice => ({value:choice.id, label:choice.title || "Untitled session"}))]}
        onChange={id => id && setDraft({...draft,[field]:[...ids,id]})} />
      {ids.map(id => <div className="account-summary" key={id}>
        <span>{choices.find(choice => choice.id === id)?.title || "Unavailable session"}</span>
        <button type="button" className="settings-secondary" disabled={disabled}
          onClick={() => setDraft({...draft,[field]:ids.filter(item => item !== id)})}>Remove</button>
      </div>)}
    </>;
  }
  return <>
    <h2>Sessions on this computer</h2>
    <p>Choose which conversations you can open and control remotely. Removing one keeps its local history.</p>
    <DropdownSelect floating label="Remote sessions" value={draft.mode} disabled={disabled}
      options={[{value:"selected",label:"Selected sessions only"},{value:"all",label:"All eligible sessions, including new ones"}]}
      onChange={value => setDraft({...draft,mode:value === "all" ? "all" : "selected"})} />
    {draft.mode === "selected" && sessions("sessionIds","Add a remote session")}
    <h2>Track my work</h2>
    <p>Allow private task updates from selected sessions independently of remote access. This does not share the conversation with teammates.</p>
    {sessions("tracking","Add a tracked session")}
    <button className="settings-secondary" type="button" disabled={disabled || JSON.stringify(current) === JSON.stringify(draft)}
      onClick={() => apply(draft)}>Apply selection</button>
  </>;
}
