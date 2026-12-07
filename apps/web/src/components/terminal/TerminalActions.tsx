import { usePythonWorkspace } from "./PythonWorkspace";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Code, List, RotateCcw, Square } from "lucide-react";
import { AppDialog } from "../dialogs/AppDialog";
import type { TerminalTab } from "./terminal-overlay-types";

type Action = "start" | "restart" | "run";

export function TerminalActions({
  active,
  connected,
  start,
  close,
  input,
}: {
  active?: TerminalTab | null;
  connected: boolean;
  start: (interpreter: string) => void;
  close: (id: string) => void;
  input: (id: string, data: string) => boolean;
}) {
  const workspace = usePythonWorkspace();
  const [action, setAction] = useState<Action | null>(null);
  const [path, setPath] = useState("python3");
  const [code, setCode] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const running = connected && active?.status === "running";
  const title =
    action === "restart"
      ? "Restart Python"
      : action === "run"
        ? "Run Python selection"
        : "New Python session";
  function submit() {
    if (action === "start") {
      if (!path.trim()) return;
      start(path.trim());
    } else if (action === "restart" && active?.interpreter) {
      if (!connected) return;
      close(active.id);
      start(active.interpreter);
    } else if (action === "run" && active?.interpreter && running && editor.current) {
      const { selectionStart, selectionEnd } = editor.current;
      const source =
        selectionStart === selectionEnd ? code : code.slice(selectionStart, selectionEnd);
      if (!source.trim() || !input(active.id, "exec(" + JSON.stringify(source) + ", globals())\r"))
        return;
      if (workspace?.selection?.code === code) workspace.stage();
    } else return;
    setAction(null);
  }
  return (
    <>
      <button
        type="button"
        className="terminal-python"
        title="New Python session"
        onClick={() => setAction("start")}
      >
        Python
      </button>
      {workspace?.selection && (
        <button
          className="terminal-python"
          title={workspace.selection.path}
          onClick={() => {
            if (!active?.interpreter) {
              setAction("start");
              return;
            }
            setCode(workspace.selection!.code);
            setAction("run");
          }}
          disabled={!!active?.interpreter && !running}
        >
          Review selection
        </button>
      )}
      {active && (
        <button
          className="guake-terminal-icon-button"
          title="Interrupt (Ctrl+C)"
          aria-label="Interrupt"
          disabled={!running}
          onClick={() => input(active.id, "\x03")}
        >
          <Square size={14} />
        </button>
      )}
      {active?.interpreter && (
        <>
          <button
            className="guake-terminal-icon-button"
            title="Review and run Python"
            aria-label="Run Python selection"
            disabled={!running}
            onClick={() => setAction("run")}
          >
            <Code size={15} />
          </button>
          <button
            className="guake-terminal-icon-button"
            title="List names in the Python session"
            aria-label="List Python variables"
            disabled={!running}
            onClick={() =>
              input(active.id, "print(sorted(k for k in globals() if not k.startswith('__')))\r")
            }
          >
            <List size={15} />
          </button>
          <button
            className="guake-terminal-icon-button"
            title="Restart Python"
            aria-label="Restart Python"
            disabled={!connected}
            onClick={() => setAction("restart")}
          >
            <RotateCcw size={15} />
          </button>
        </>
      )}
      {action &&
        createPortal(
          <AppDialog
            ariaLabel={title}
            className="terminal-action-dialog"
            onClose={() => setAction(null)}
          >
            <h2>{title}</h2>
            {action === "start" ? (
              <label>
                Interpreter executable
                <input
                  autoFocus
                  value={path}
                  placeholder="python3 or path to a virtual environment interpreter"
                  onChange={(e) => setPath(e.target.value)}
                />
                Enter an executable name or path without arguments. Starting it runs that program on
                this computer.
              </label>
            ) : (
              <>
                <p>
                  {active?.interpreter} in {active?.cwd ?? "the active workspace"}
                </p>
                {action === "restart" ? (
                  <p>
                    This ends the current process and clears its variables. Previous commands will
                    not run again.
                  </p>
                ) : (
                  <label>
                    Paste code and select the lines to run. With no selection the entire snippet
                    runs. Use a fresh Python prompt.
                    <textarea
                      ref={editor}
                      autoFocus
                      spellCheck={false}
                      rows={10}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            <footer>
              <button className="training-button secondary" onClick={() => setAction(null)}>
                Cancel
              </button>
              <button
                className="training-button"
                disabled={
                  action === "start"
                    ? !path.trim()
                    : action === "run"
                      ? !running || !code.trim()
                      : !connected
                }
                onClick={submit}
              >
                {action === "start" ? "Start" : action === "run" ? "Run" : "Restart"}
              </button>
            </footer>
          </AppDialog>,
          document.body,
        )}
    </>
  );
}
