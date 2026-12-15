import "../../styles/training/training.css";
import "../../styles/terminal/python.css";
import { useEffect, useRef, useState } from "react";
import type { PythonEnvironment, PythonEnvironmentRequest } from "@openpond/contracts";
import { useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { AppDialog } from "../dialogs/AppDialog";
import { environmentRequest } from "./python-connection";
import { usePythonWorkspace } from "./PythonWorkspace";

export default function PythonEnvironmentDialog({
  quickStart,
  start,
  close,
}: {
  quickStart: boolean;
  start?: (path: string) => void;
  close: () => void;
}) {
  const workspace = usePythonWorkspace();
  const [environment, setEnvironment] = useState<PythonEnvironment>({ choices: [] });
  const [interpreter, choose] = useState("");
  const [custom, edit] = useState(workspace?.root ? "" : "python3");
  const [specs, setSpecs] = useState("");
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState<PythonEnvironmentRequest["action"]>();
  const busy = pending !== undefined;
  const saving = pending === "create" || pending === "select";
  const [checking, setChecking] = useState(quickStart && !!workspace?.root);
  const current = useRef<AbortController | null>(null);
  const selected = environment.selected;
  const path = (interpreter === "custom" ? custom : interpreter).trim();
  const connection = workspace?.connection,
    cwd = workspace?.root;
  const ready = !!path && selected === path;
  const projectVenv = (cwd ?? "").replaceAll("\\", "/").replace(/\/$/, "") + "/.venv/";
  const hasProjectVenv = environment.choices.some((choice) =>
    choice.replaceAll("\\", "/").startsWith(projectVenv),
  );
  useErrorToast(error, { prefix: "Python" });
  async function request(
    action: PythonEnvironmentRequest["action"],
    launch = false,
    packages?: string[],
  ) {
    if (!connection || !cwd) return;
    current.current?.abort();
    const controller = (current.current = new AbortController());
    setError(undefined);
    setPending(action);
    try {
      const result = await environmentRequest(
        connection,
        { cwd, action, interpreter: action === "discover" || !path ? undefined : path, packages },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setEnvironment(result);
      workspace?.select(result.selected);
      choose(result.selected ?? result.choices[0] ?? "custom");
      setSpecs("");
      if (launch && result.selected) start?.(result.selected);
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      if (!controller.signal.aborted) {
        setPending(undefined);
        setChecking(false);
      }
    }
  }
  useEffect(() => {
    void request("discover", quickStart);
    return () => current.current?.abort();
  }, [connection?.serverUrl, connection?.token, cwd]);
  const local = Boolean(cwd && connection);
  if (checking && local) return null;
  return (
    <AppDialog
      ariaLabel="Python environment"
      className="terminal-action-dialog python-environment"
      dismissDisabled={saving}
      onClose={close}
    >
      <h2>Python environment</h2>
      <div className="python-project" title={cwd ?? ""}>
        {cwd ?? "New terminal"}
      </div>
      {local && <strong>Project interpreter</strong>}
      {local && (
        <DropdownSelect
          label="Interpreter"
          disabled={busy}
          value={interpreter}
          onChange={choose}
          options={[
            ...environment.choices.map((value) => ({
              value,
              label: value,
              shortLabel: value.length > 48 ? value.split(/[\\/]/).slice(-3).join("/") : value,
            })),
            { value: "custom", label: "Enter an executable path…" },
          ]}
        />
      )}
      {(!local || interpreter === "custom") && (
        <label>
          Interpreter executable
          <input
            value={custom}
            placeholder="python3 or absolute path"
            onChange={(e) => edit(e.target.value)}
          />
        </label>
      )}
      {local && (
        <div className="python-row">
          {!hasProjectVenv && (
            <button
              className="training-button secondary"
              disabled={busy}
              onClick={() => void request("create")}
            >
              {pending === "create" ? "Creating .venv…" : "Create .venv with uv"}
            </button>
          )}
          <button
            className="training-button secondary"
            disabled={busy || !path || ready}
            onClick={() => void request("select")}
          >
            {pending === "select" ? "Saving…" : "Use for project"}
          </button>
        </div>
      )}
      <p>
        Choose a trusted interpreter. Python and package installers run locally with your
        permissions. Existing sessions keep their interpreter.
      </p>
      {ready && (
        <section>
          <div className="python-row">
            <strong>Packages</strong>
            <button
              className="terminal-python"
              disabled={busy}
              onClick={() => void request("list")}
            >
              List installed
            </button>
          </div>
          <div className="python-row">
            <input
              aria-label="Package names"
              value={specs}
              placeholder="numpy pandas==2.3.0"
              onChange={(e) => setSpecs(e.target.value)}
            />
            <button
              className="training-button secondary"
              disabled={busy || !specs.trim()}
              onClick={() => void request("install", false, specs.trim().split(/\s+/))}
            >
              Install
            </button>
          </div>
          <div className="python-row">
            <button
              className="terminal-python"
              disabled={busy}
              onClick={() => void request("install", false, ["debugpy"])}
            >
              Install debugpy
            </button>
            <button
              className="terminal-python"
              disabled={busy}
              onClick={() => void request("requirements")}
            >
              Install requirements.txt
            </button>
          </div>
          {environment.packages && (
            <div className="python-packages">
              <table className="training-data-table">
                <tbody>
                  {environment.packages.map((pkg) => (
                    <tr key={pkg.name}>
                      <td>{pkg.name}</td>
                      <td>{pkg.version}</td>
                      <td>
                        <button
                          className="terminal-python"
                          disabled={busy}
                          onClick={() => void request("uninstall", false, [pkg.name])}
                        >
                          Uninstall
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!environment.packages.length && <p>No packages installed.</p>}
            </div>
          )}
        </section>
      )}
      <div role="status">{busy ? "Working…" : environment.message}</div>
      <footer>
        <button className="training-button secondary" disabled={saving} onClick={close}>
          Close
        </button>
        {start && (
          <button
            className="training-button"
            disabled={busy || !(local ? path : custom.trim())}
            onClick={() => (local ? void request("select", true) : start(custom.trim()))}
          >
            Start Python
          </button>
        )}
      </footer>
    </AppDialog>
  );
}
