import { usePythonWorkspace } from "./PythonWorkspace";
import "../../styles/training/training.css";
import "../../styles/terminal/python.css";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import type { TerminalTab } from "./terminal-overlay-types";

export default function TerminalVariables({
  tab,
  connected,
  refresh,
}: {
  tab?: TerminalTab;
  connected: boolean;
  refresh: () => void;
}) {
  const workspace = usePythonWorkspace();
  const ready = connected && tab?.status === "running" && tab.python?.ready;
  const inspection = tab?.pythonVariables;
  return (
    <WorkspaceFrame
      panel="variables"
      className="terminal-variables-panel"
      aria-label="Python variables"
    >
      {workspace?.intent && <div ref={workspace.debugSlot} />}
      <header>
        <div>
          <strong>{tab?.title ?? "Python variables"}</strong>
          {tab?.python && <small title={tab.python.executable}>Python {tab.python.version}</small>}
        </div>
        <button
          type="button"
          className="training-button secondary"
          onClick={refresh}
          disabled={!ready || Boolean(inspection?.requestId)}
        >
          Refresh
        </button>
      </header>
      {inspection?.capturedAt ? (
        <p role="status">
          {inspection.stale ? "Stale snapshot" : "Captured"} at{" "}
          {new Date(inspection.capturedAt).toLocaleTimeString()}
          {inspection.requestId ? ". Refreshing…" : ""}
        </p>
      ) : (
        <p role="status">
          {inspection?.requestId
            ? "Reading variables…"
            : !tab
              ? "Select a Python session to inspect its variables."
              : !tab.python
                ? "This interpreter has not reported a compatible Python prompt."
                : !ready
                  ? "Variables are available at a fresh Python prompt."
                  : "Refresh to read this session’s variables."}
        </p>
      )}
      {inspection?.rows?.length ? (
        <div className="terminal-variables-scroll">
          <table className="training-data-table" aria-label="Variable summaries">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {inspection.rows.map((row) => (
                <tr key={row.name}>
                  <td>
                    <code>{row.name}</code>
                  </td>
                  <td>{row.type}</td>
                  <td>
                    <code>{row.value}</code>
                    {row.preview && <pre>{row.preview}</pre>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        inspection?.rows && <p>No user variables in this snapshot.</p>
      )}
    </WorkspaceFrame>
  );
}
