import { useLayoutEffect, useRef, useState } from "react";
import type { DiagnosticEvent } from "openpond-sdk/experiments";
import { DropdownSelect } from "../../../DropdownSelect";
import { ErrorToast } from "../../../common/ErrorToast";
import { logSourceKey, logSourceLabel, type LogSource } from "./workspace-log-sources";

type Severity = "Error" | "Warning" | "Info" | "Debug" | "Unspecified";
export type LogEntry = {
  id: string;
  at: string | null;
  source: LogSource;
  severity: Severity;
  message: string;
  taskId?: string | null;
  receiptId?: string;
  attempt?: number | null;
};

export function evaluationEntry(source: LogSource, event: DiagnosticEvent): LogEntry {
  return {
    id: event.id,
    at: event.at,
    source,
    severity: event.errorCode ? "Error" : "Unspecified",
    message: [event.type, event.action, event.errorCode].filter(Boolean).join(" / "),
    taskId: event.taskId,
    receiptId: event.receiptId,
    attempt: event.attempt,
  };
}

export function trainingEntry(source: LogSource, entry: { id: string; at: string; source?: string; message: string; level: string }): LogEntry {
  const level = entry.level.toLowerCase();
  const severity = level === "error" || level === "fatal" ? "Error"
    : level === "warn" || level === "warning" ? "Warning"
    : level === "info" ? "Info" : level === "debug" ? "Debug" : "Unspecified";
  return { id: entry.id, at: entry.at, source, severity, message: entry.source === undefined ? entry.message : `${entry.source} / ${entry.message}` };
}

type LogPreferences = { search: string; severity: string; wrap: boolean; refreshing: boolean; scrollTop: number };
export type LogPreferencesStore = Map<string, LogPreferences>;

export function WorkspaceLogEntries({ entries, loading, error, note, refresh, more, open, name, memory, visible, refreshing, toggleRefresh, liveState, chronological = false }: {
  entries: LogEntry[];
  loading: boolean;
  error?: Error | null;
  note: string;
  refresh?: () => void;
  more?: { label: string; action: () => void };
  open?: (source: LogSource) => void;
  name: string;
  memory: LogPreferencesStore;
  visible: boolean;
  refreshing: boolean;
  toggleRefresh?: () => void;
  liveState?: string;
  chronological?: boolean;
}) {
  const prefs = memory.get(name);
  const [search, setSearch] = useState(prefs?.search ?? "");
  const [severity, setSeverity] = useState(prefs?.severity ?? "");
  const [wrap, setWrap] = useState(prefs?.wrap ?? true);
  const [copyError, setCopyError] = useState<string>();
  const [copyStatus, setCopyStatus] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(prefs?.scrollTop ?? 0);
  const scrollRestored = useRef(false);
  useLayoutEffect(() => {
    if (!visible || loading || scrollRestored.current || !viewport.current) return;
    viewport.current.scrollTop = savedScroll.current;
    scrollRestored.current = true;
  }, [visible, loading]);
  useLayoutEffect(() => {
    // Bound transient per-source preferences within this authenticated workspace.
    memory.delete(name);
    memory.set(name, { search, severity, wrap, refreshing, scrollTop: savedScroll.current });
    if (memory.size > 50) memory.delete(memory.keys().next().value!);
  }, [memory, name, search, severity, wrap, refreshing]);
  const unique = new Map(entries.map(entry => [JSON.stringify([logSourceKey(entry.source), entry.id]), entry]));
  const query = search.trim().toLowerCase();
  const matching = [...unique].filter(([, entry]) =>
    (!severity || entry.severity === severity) && (!query ||
      [entry.id, entry.source.label, entry.source.id, entry.at, entry.message, entry.taskId, entry.attempt, entry.receiptId]
        .join(" ").toLowerCase().includes(query)),
  ).sort(([, a], [, b]) => (chronological ? 1 : -1) * (a.at ?? "").localeCompare(b.at ?? ""));
  async function copy() {
    try {
      const includeReceipts = matching.some(([, entry]) => Boolean(entry.receiptId));
      await navigator.clipboard.writeText(matching.map(([, entry]) =>
        [entry.at, entry.source.id, entry.severity, entry.message, entry.taskId ?? "", entry.attempt ?? "",
          ...(includeReceipts ? [entry.receiptId ?? ""] : [])].join("\t"),
      ).join("\n"));
      setCopyStatus(`Copied ${matching.length} ${matching.length === 1 ? "entry" : "entries"}.`);
      setCopyError(undefined);
    } catch {
      setCopyError("Clipboard unavailable.");
    }
  }
  return (
    <>
      {error && visible ? <ErrorToast error={error} prefix="Log read failed" /> : null}
      <ErrorToast error={copyError} />
      <div className="workspace-log-controls">
        <input type="search" aria-label="Search log entries" placeholder="Search logs" value={search}
          onChange={event => { setSearch(event.target.value); setCopyStatus(""); }} />
        <DropdownSelect label="Severity" compact floating topLayer value={severity} onChange={value => { setSeverity(value); setCopyStatus(""); }}
          options={[{ value: "", label: "All severities" }, ...["Error", "Warning", "Info", "Debug", "Unspecified"].map(value => ({ value, label: value }))]} />
        <button type="button" aria-pressed={wrap} onClick={() => setWrap(value => !value)}>Wrap</button>
        <button type="button" onClick={() => void copy()} disabled={!matching.length}>Copy entries</button>
        {refresh && <button type="button" disabled={loading} onClick={refresh}>Refresh</button>}
        {toggleRefresh && <button type="button" aria-pressed={refreshing} onClick={toggleRefresh}>
          {liveState ? (refreshing ? "Pause live updates" : "Follow live") : (refreshing ? "Pause refresh" : "Auto-refresh")}
        </button>}
      </div>
      <p className="workspace-log-note" role="status">
        {loading && !entries.length ? `Loading logs… ${note}` : `${matching.length} of ${unique.size} loaded entries. ${note}`}
        {liveState ? ` ${liveState}.` : refreshing && visible ? " Refreshing every 15 seconds." : ""}
        {copyStatus ? ` ${copyStatus}` : ""}
      </p>
      <div className="workspace-log-entries" ref={viewport} tabIndex={0} aria-label="Log entries" onScroll={event => {
        if (!scrollRestored.current) return;
        savedScroll.current = event.currentTarget.scrollTop;
        const current = memory.get(name);
        if (current) current.scrollTop = savedScroll.current;
      }}>
        {matching.length ? <table className={wrap ? "wrap" : undefined}>
          <thead><tr><th className="workspace-log-wide-column">Time</th><th>Source</th>
            <th className="workspace-log-wide-column">Severity</th><th>Entry</th></tr></thead>
          <tbody>{matching.map(([key, entry]) => <tr key={key}>
            <td className="workspace-log-wide-column"><time dateTime={entry.at ?? undefined} title={entry.at ?? undefined}>{entry.at ? new Date(entry.at).toLocaleString() : "—"}</time></td>
            <td>{open ? <button type="button" onClick={() => open(entry.source)}>{entry.source.label || entry.source.id}</button> : <span>{entry.source.label || entry.source.id}</span>}
              <small>{logSourceLabel(entry.source)} / {entry.source.api.location}</small></td>
            <td className="workspace-log-wide-column">{entry.severity}</td>
            <td><code>{entry.message}</code>
              {(entry.taskId || entry.attempt != null) && <small>
                {[entry.taskId, entry.attempt != null ? `Attempt ${entry.attempt}` : null].filter(Boolean).join(" / ")}
              </small>}
              <details className="workspace-log-line-detail">
                <summary>Entry details</summary>
                <div>Entry {entry.id}</div>
                {entry.receiptId && <div>Case receipt {entry.receiptId}</div>}
                <span>{entry.severity}</span>
                {entry.at && <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>}
              </details>
            </td>
          </tr>)}</tbody>
        </table> : !loading && !error && <p className="workspace-log-note">{unique.size ? "No entries match these filters." : "No entries were found in this scope."}</p>}
        {more && <button className="workspace-log-more" type="button" disabled={loading} onClick={more.action}>{more.label}</button>}
      </div>
    </>
  );
}
