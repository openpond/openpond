import { useEffect, useRef, useState } from "react";
import type { usePythonDebugger } from "./usePythonDebugger";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { usePythonWorkspace } from "./PythonWorkspace";

export function PythonDebugPanel({ debug }: { debug: ReturnType<typeof usePythonDebugger> }) {
  const workspace = usePythonWorkspace()!;
  const dock = useWorkspaceDock();
  const [watch, editWatch] = useState("");
  const [command, editCommand] = useState("");
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [debug?.output]);
  if (!debug.file || !debug.state) {
    const editor = workspace.editor;
    return (
      <section className="python-debug" aria-label="Python debugger">
        <strong>Python debugger</strong>
        <p>{editor ? editor.path : "Open a local .py file to debug it."}</p>
        <p>
          Save your file and click beside a line number to set a breakpoint. Install debugpy in the
          selected environment before starting.
        </p>
        <div className="python-row python-controls">
          {editor ? (
            <button
              disabled={!workspace.interpreter}
              onClick={() => debug.launch({ path: editor.path, code: editor.source() })}
            >
              Debug file
            </button>
          ) : (
            <button onClick={() => dock.reveal("files")}>Open Files</button>
          )}
          <button onClick={() => workspace.configure(true)}>Environments</button>
        </div>
      </section>
    );
  }
  const { state, send, file } = debug;
  const paused = state.status === "paused";
  return (
    <section className="python-debug" aria-label="Python debugger">
      <div className="python-row">
        <strong>Debugging {file.path}</strong>
        <span>{state.status}</span>
      </div>
      <div className="python-row python-controls">
        <button
          disabled={!paused && state.status !== "running"}
          onClick={() => send({ command: paused ? "continue" : "pause" })}
        >
          {paused ? "Continue" : "Pause"}
        </button>
        <button disabled={!paused} onClick={() => send({ command: "next" })}>
          Step over
        </button>
        <button disabled={!paused} onClick={() => send({ command: "stepIn" })}>
          Step in
        </button>
        <button disabled={!paused} onClick={() => send({ command: "stepOut" })}>
          Step out
        </button>
        <button onClick={() => debug.launch(file)}>Restart</button>
        {state.status === "ended" ? (
          <button onClick={debug.dismiss}>Close</button>
        ) : (
          <button onClick={() => send({ command: "stop" })}>Stop</button>
        )}
      </div>
      <label>
        <input
          type="checkbox"
          checked={debug.raised}
          disabled={state.status === "starting"}
          onChange={(e) => debug.exceptions(e.target.checked)}
        />{" "}
        Pause on caught exceptions too
      </label>
      {state.reason && <pre>{state.reason}</pre>}
      {paused && (
        <>
          <h4>Call stack</h4>
          {state.frames.map((f) => (
            <button
              className="python-frame"
              key={f.id}
              aria-pressed={f.id === state.frame}
              onClick={() => send({ command: "frame", id: f.id })}
            >
              {f.name} {f.path} ({f.line})
            </button>
          ))}
          <h4>Locals</h4>
          <table className="training-data-table">
            <tbody>
              {state.locals.map((v) => (
                <tr key={v.name}>
                  <td>{v.name}</td>
                  <td>
                    <code>{v.value}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h4>Watch</h4>
      {debug.watches.map((name) => (
        <div key={name} className="python-row">
          <code>
            {name} = {state.watches.find((v) => v.name === name)?.value ?? "…"}
          </code>
          <button
            aria-label={"Remove " + name}
            onClick={() => debug.watch(debug.watches.filter((n) => n !== name))}
          >
            ×
          </button>
        </div>
      ))}
      <form
        className="python-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (watch.trim() && !debug.watches.includes(watch.trim()))
            debug.watch([...debug.watches, watch.trim()]);
          editWatch("");
        }}
      >
        <input
          aria-label="Watch expression"
          maxLength={512}
          placeholder="Expression"
          value={watch}
          onChange={(e) => editWatch(e.target.value)}
        />
        <button disabled={!watch.trim() || debug.watches.length >= 20}>Add</button>
      </form>
      <h4>Debug console</h4>
      <pre ref={log} className="python-output">
        {debug.output}
      </pre>
      <form
        className="python-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (paused && command.trim()) {
            debug.evaluate(command);
            editCommand("");
          }
        }}
      >
        <input
          aria-label="Debug console"
          disabled={!paused}
          value={command}
          maxLength={4096}
          onChange={(e) => editCommand(e.target.value)}
          placeholder={paused ? "Evaluate in selected frame" : "Pause to evaluate"}
        />
        <button disabled={!paused || !command.trim()}>Run</button>
      </form>
    </section>
  );
}
