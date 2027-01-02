import { useCallback, useEffect, useRef, useState } from "react";
import type { BootstrapPayload } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { DropdownSelect } from "../DropdownSelect";
import { useOpenPondOrganizations } from "../../hooks/useOpenPondOrganizations";
import { openPondOrganizationCacheKey } from "../../lib/openpond-organization-memory";

const permissions = {
  title: "Share the current thread title",
  progress: "Include short step labels with frequent updates",
  questions: "Show questions and possible answers on request",
  answer: "Let me answer pending questions",
  view: "Show the current step on request",
  steer: "Let me send instructions to the active turn",
  stop: "Let me stop the active turn",
};
type Grant = keyof typeof permissions;
const keys = Object.keys(permissions) as Grant[];
const none = {
  title: false,
  progress: false,
  questions: false,
  answer: false,
  view: false,
  steer: false,
  stop: false,
};
type Snapshot = {
  ownerId: string;
  workspaceId: string | null;
  account: string;
  choices: { id: string; provider: string; title: string }[];
  watches: {
    watchId: string;
    sessionId: string;
    provider: string;
    independent: boolean;
    status: string;
    online: boolean;
    expiresAt: string;
    frequency: string;
    grants: typeof none;
  }[];
};
const label = (provider: string) => (provider === "codex" ? "Codex" : "Claude Code");

export function WatchSettings({
  connection,
  account,
  workspaceId,
  onError,
}: {
  connection: ClientConnection;
  account: BootstrapPayload["account"];
  workspaceId: string | null;
  onError(message: string | null): void;
}) {
  const [service, setService] = useState<{ available: boolean; installed: boolean }>();
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    let active = true;
    void window.openpond
      ?.watchService?.("status")
      .then((info) => {
        if (active) setService(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  async function changeService() {
    if (!window.openpond?.watchService || !service?.available || changing) return;
    setChanging(true);
    try {
      setService(await window.openpond.watchService(service.installed ? "remove" : "install"));
    } catch {
      onError("Check the local login service and try again.");
    } finally {
      setChanging(false);
    }
  }
  const ownerId = account?.profile?.id;
  const teams = useOpenPondOrganizations(openPondOrganizationCacheKey(account));
  const team = teams.find((value) => value.teamId === workspaceId);
  const [status, setStatus] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState("");
  const [frequency, setFrequency] = useState("important");
  const [grants, setGrants] = useState(none);
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(
    async (action?: Record<string, unknown>) => {
      if (pending.current) return;
      const request = new AbortController();
      pending.current = request;
      if (action) setBusy(true);
      const send = <T,>(data: unknown) =>
        apiFetch<T>(connection, "/v1/watch", {
          method: "POST",
          body: JSON.stringify(data),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
        });
      try {
        if (action) await send(action);
        const next = await send<Snapshot>({ action: "list" });
        if (request.signal.aborted) return;
        if (!ownerId || next.ownerId !== ownerId || next.workspaceId !== workspaceId) throw Error();
        setStatus(next);
        if (action?.action === "start") setId("");
      } catch {
        if (!request.signal.aborted) {
          setStatus(undefined);
          onError("Check your account and local thread, then refresh Watch.");
        }
      } finally {
        if (pending.current === request) {
          pending.current = null;
          setBusy(false);
        }
      }
    },
    [connection, ownerId, workspaceId, onError],
  );
  useEffect(() => {
    void refresh();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh]);
  useEffect(() => {
    if (!status?.watches.length) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [refresh, status?.watches.length]);
  const available =
    status?.choices.filter((c) => !status.watches.some((w) => !w.independent && w.sessionId === c.id)) ?? [];
  const selected = available.find((c) => c.id === id);
  const act = (input: Record<string, unknown>) => {
    if (status) void refresh({ ...input, account: status.account });
  };
  return (
    <section className="account-settings remote-access-settings">
      <h2>Watch a local thread</h2>
      <p>
        Send status changes to your private Live view in{" "}
        {workspaceId ? team?.displayName || team?.name || workspaceId : "Personal"} for 24 hours. Watching shares
        no transcript and gives no one else access.
      </p>
      {status?.watches.map((w) => (
        <div className="account-summary" key={w.watchId}>
          <div className="account-summary-main">
            <div>
              <strong>
                {label(w.provider)},{" "}
                {w.independent
                  ? w.sessionId
                  : status.choices.find((c) => c.id === w.sessionId)?.title || "Local thread"}
              </strong>
              <small>
                {w.status === "paused" ? "Paused" : w.online ? "Connected" : "Connecting"},{" "}
                {w.frequency === "frequent" ? "frequent updates" : "important changes"}, expires{" "}
                {new Date(w.expiresAt).toLocaleString()}
              </small>
              <small>
                {w.independent
                  ? "External session, alerts only"
                  : keys
                      .filter((k) => w.grants[k])
                      .map((k) => permissions[k])
                      .join(", ") || "Status only"}
              </small>
            </div>
          </div>
          <div className="account-summary-actions">
            <button
              type="button"
              className="settings-secondary"
              disabled={busy}
              onClick={() => act({ action: w.status === "paused" ? "resume" : "pause", watchId: w.watchId })}
            >
              {w.status === "paused" ? "Resume" : "Pause"}
            </button>
            <button
              type="button"
              className="settings-secondary"
              disabled={busy}
              onClick={() => act({ action: "stop", watchId: w.watchId })}
            >
              Stop watching
            </button>
          </div>
        </div>
      ))}
      <div className="provider-settings-form watch-settings-form">
        <DropdownSelect
          floating
          searchable
          label="Thread to watch"
          value={selected?.id ?? ""}
          disabled={busy || !available.length}
          options={[
            { value: "", label: available.length ? "Choose a local thread" : "No available threads" },
            ...available.map((c) => ({
              value: c.id,
              label: label(c.provider) + ", " + (c.title || "Untitled thread") + " (" + c.id.slice(-8) + ")",
            })),
          ]}
          onChange={(value) => {
            setId(value);
            setGrants(none);
            setFrequency("important");
          }}
        />
        {selected && (
          <>
            <DropdownSelect
              floating
              label="Frequency"
              value={frequency}
              disabled={busy}
              options={[
                { value: "important", label: "Important changes" },
                { value: "frequent", label: "Frequent milestones" },
              ]}
              onChange={(value) => {
                setFrequency(value);
                setGrants({ ...grants, progress: false });
              }}
            />
            <p>
              Optional permissions apply only to this thread. Stop watching to remove them. Questions and
              instructions can contain sensitive information.
            </p>
            {keys
              .filter((k) => k !== "progress" || frequency === "frequent")
              .map((k) => (
                <label className="settings-check-row" key={k}>
                  <input
                    type="checkbox"
                    disabled={busy || (k === "answer" && !grants.questions)}
                    checked={grants[k]}
                    onChange={(e) =>
                      setGrants({ ...grants, [k]: e.target.checked, ...(k === "questions" && { answer: false }) })
                    }
                  />
                  <span>
                    <strong>{permissions[k]}</strong>
                  </span>
                </label>
              ))}
          </>
        )}
        <div className="watch-settings-actions">
          <button type="button" className="settings-secondary" disabled={busy} onClick={() => void refresh()}>
            Refresh Watch
          </button>
          {selected && (
            <button
              type="button"
              className="settings-primary"
              disabled={busy}
              onClick={() => act({ action: "start", sessionId: id, frequency, grants })}
            >
              Watch for 24 hours
            </button>
          )}
        </div>
      </div>
      {service?.available ? (
        <div className="account-summary">
          <div className="account-summary-main">
            <div>
              <strong>Run OpenPond at login</strong>
              <small>
                Keep enabled schedules and watches running after closing the window. Quit from the tray or menu
                bar to stop.
              </small>
            </div>
          </div>
          <button
            type="button"
            className="settings-secondary"
            disabled={changing}
            onClick={() => void changeService()}
          >
            {service.installed ? "Remove service" : "Install service"}
          </button>
        </div>
      ) : (
        <details>
          <summary>Keep watching after closing Desktop</summary>
          <p>
            On macOS or Linux, run <code>openpond watch service install</code> with the same OpenPond home. This
            starts the local runtime at login, including enabled schedules. Quit Desktop and run{" "}
            <code>openpond watch service start</code> to start now.
          </p>
          <p>
            Use <code>openpond watch service stop</code> to stop that runtime or{" "}
            <code>openpond watch service remove</code> to remove it. Stopping the service can interrupt other
            local work. Stop individual watches above to revoke access.
          </p>
        </details>
      )}
    </section>
  );
}
