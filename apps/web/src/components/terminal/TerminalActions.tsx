import "../../styles/training/training.css";
import "../../styles/terminal/python.css";
import { usePythonWorkspace, type PythonSelection } from "./PythonWorkspace";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Code, List, RotateCcw } from "../icons";
import { AppDialog } from "../dialogs/AppDialog";
import type { TerminalTab } from "./terminal-overlay-types";

type Action = "restart" | "run";

export default function TerminalActions({
  active,
  visible,
  available,
  connected,
  start,
  close,
  run,
  share,
  inspect,
}: {
  active?: TerminalTab | null;
  visible: boolean;
  available: boolean;
  connected: boolean;
  start: (interpreter?: string, restartOf?: TerminalTab) => void;
  close: (id: string) => void;
  run: (id: string, source: string, origin?: { path: string; line: number }) => boolean;
  share: (tab: TerminalTab) => void;
  inspect: (tab: TerminalTab) => void;
}) {
  const workspace = usePythonWorkspace();
  const [action, setAction] = useState<Action | null>(null);
  const [code, setCode] = useState("");
  const [origin, setOrigin] = useState<PythonSelection>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const running = connected && active?.status === "running";
  const pythonReady = running && active?.python?.ready;
  const staleOrigin = Boolean(origin && workspace?.selection !== origin);
  const title = action === "restart" ? "Restart Python" : "Run Python selection";
  function submit() {
    if (action === "restart" && active?.interpreter) {
      if (!connected) return;
      close(active.id);
      start(active.interpreter, active);
    } else if (action === "run" && active?.interpreter && pythonReady && editor.current) {
      const { selectionStart, selectionEnd } = editor.current;
      const start = selectionStart === selectionEnd ? 0 : selectionStart;
      const source =
        selectionStart === selectionEnd ? code : code.slice(selectionStart, selectionEnd);
      const unchanged = origin?.code === code;
      const sourceOrigin =
        unchanged &&
        origin &&
        workspace &&
        active.appId === workspace.appId &&
        active.cwd === workspace.root
          ? { path: origin.path, line: origin.line + code.slice(0, start).split("\n").length - 1 }
          : undefined;
      if (
        staleOrigin ||
        (unchanged && !sourceOrigin) ||
        !source.trim() ||
        !run(active.id, source, sourceOrigin)
      )
        return;
      if (unchanged) workspace?.stage();
    } else return;
    setAction(null);
  }
  return (
    <>
      {active?.interpreter && active.scope.kind === "session" && running && (
        <button
          className="terminal-python"
          aria-pressed={!!active.shared}
          title="Every agent request needs your approval"
          onClick={() => share(active)}
        >
          {active.shared ? "Stop sharing" : "Share with agent"}
        </button>
      )}
      {workspace?.selection && !workspace.selection.mode && (
        <button
          className="terminal-python"
          title={workspace.selection.path}
          onClick={() => {
            if (
              !active?.interpreter ||
              active.appId !== workspace.appId ||
              active.cwd !== workspace.root
            ) {
              workspace.configure(true);
              return;
            }
            setCode(workspace.selection!.code);
            setOrigin(workspace.selection);
            setAction("run");
          }}
          disabled={
            !available ||
            Boolean(
              active?.interpreter &&
              active.appId === workspace.appId &&
              active.cwd === workspace.root &&
              !pythonReady,
            )
          }
        >
          Review selection
        </button>
      )}
      {active?.interpreter && (
        <>
          <button
            className="guake-terminal-icon-button"
            title="Review and run Python"
            aria-label="Run Python selection"
            disabled={!pythonReady}
            onClick={() => {
              setOrigin(undefined);
              setCode("");
              setAction("run");
            }}
          >
            <Code size={15} />
          </button>
          <button
            className="guake-terminal-icon-button"
            title="Inspect Python variables"
            aria-label="Inspect Python variables"
            onClick={() => inspect(active)}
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
      {visible &&
        action &&
        createPortal(
          <AppDialog
            ariaLabel={title}
            className="terminal-action-dialog"
            onClose={() => setAction(null)}
          >
            <h2>{title}</h2>
            <>
              <p>
                {active?.python?.executable ?? active?.interpreter} in{" "}
                {active?.cwd ?? "the active workspace"}
              </p>
              {action === "restart" ? (
                <p>
                  This ends the current process and clears its variables. Previous commands will not
                  run again.
                </p>
              ) : (
                <label>
                  Paste code and select the lines to run. With no selection the entire snippet runs.
                  Use a fresh Python prompt.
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
            <footer>
              <button className="training-button secondary" onClick={() => setAction(null)}>
                Cancel
              </button>
              <button
                className="training-button"
                disabled={
                  action === "run"
                    ? staleOrigin || !pythonReady || !code.trim() || code.length > 2_000_000
                    : !connected
                }
                onClick={submit}
              >
                {action === "run" ? "Run" : "Restart"}
              </button>
            </footer>
          </AppDialog>,
          document.body,
        )}
    </>
  );
}
