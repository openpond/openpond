import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Bug, Plus } from "../icons";
import { usePythonWorkspace } from "./PythonWorkspace";

const EnvironmentDialog = lazy(() => import("./PythonEnvironmentDialog"));

export function TerminalToolbar({
  available,
  visible,
  start,
}: {
  available: boolean;
  visible: boolean;
  start: (interpreter?: string) => void;
}) {
  const workspace = usePythonWorkspace();
  const [quickStart, setQuickStart] = useState(false);
  const local = !!workspace?.root && available;
  function close() {
    setQuickStart(false);
    workspace?.configure(false);
  }
  return (
    <>
      <div className="terminal-launchers" role="group" aria-label="Terminal tools">
        <button type="button" disabled={!available} onClick={() => start()} title="New shell">
          <Plus size={14} aria-hidden />
          Shell
        </button>
        <button
          type="button"
          disabled={!available || quickStart}
          onClick={() => setQuickStart(true)}
          title="New Python session"
        >
          <Plus size={14} aria-hidden />
          Python
        </button>
        <button
          type="button"
          disabled={!local}
          onClick={() => workspace?.configure(true)}
          title={
            local
              ? "Manage Python environments and packages"
              : "Open a local project to manage environments"
          }
        >
          <Box size={14} aria-hidden />
          Environments
        </button>
        <button
          type="button"
          disabled={!local}
          onClick={() => workspace?.dispatch({ command: "show" })}
          title={local ? "Open Python debugger" : "Open a local project to debug Python"}
        >
          <Bug size={14} aria-hidden />
          Debugger
        </button>
      </div>
      {visible &&
        (quickStart || workspace?.environment) &&
        createPortal(
          <Suspense fallback={null}>
            <EnvironmentDialog
              quickStart={quickStart}
              close={close}
              start={(interpreter) => {
                close();
                workspace?.select(interpreter);
                start(interpreter);
              }}
            />
          </Suspense>,
          document.body,
        )}
    </>
  );
}
