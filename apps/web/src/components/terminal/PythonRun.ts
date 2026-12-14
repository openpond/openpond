import { useEffect, useRef, useState } from "react";
import { environmentRequest } from "./python-connection";
import { usePythonWorkspace, type PythonSelection } from "./PythonWorkspace";
import type { TerminalTab, TerminalClientMessage } from "./terminal-overlay-types";

type Runner = {
  tabs: TerminalTab[];
  activeId: string | null;
  open: boolean;
  start: (interpreter: string) => string;
  activate: (id: string) => void;
  send: (message: TerminalClientMessage) => boolean;
  report: (message: string | null) => void;
};

// Resolve once per explicit editor gesture. Terminal output and tab updates
// must never repeat the command or move it to a different interpreter.
export default function PythonRun(runner: Runner) {
  const workspace = usePythonWorkspace();
  const selected = workspace?.selection;
  const current = useRef({ runner, workspace });
  current.current = { runner, workspace };
  const [pending, setPending] = useState<{ selection: PythonSelection; id: string }>();
  const connection = workspace?.connection;
  const cwd = workspace?.root;
  useEffect(() => {
    if (!selected?.mode || !connection || !cwd || !runner.open) return;
    const controller = new AbortController();
    const { report } = current.current.runner;
    report(null);
    function cancel(message: string) {
      if (controller.signal.aborted) return;
      current.current.workspace?.stage();
      report(message);
    }
    if (selected.code.length > 2_000_000) {
      cancel("Python editor commands are limited to two million characters.");
      return;
    }
    void environmentRequest(connection, { action: "discover", cwd }, controller.signal)
      .then(({ selected: interpreter }) => {
        const { workspace, runner } = current.current;
        if (controller.signal.aborted || workspace?.selection !== selected) return;
        if (!interpreter) {
          cancel("Select an interpreter, then run the code again.");
          workspace.configure(true);
          return;
        }
        workspace.select(interpreter);
        const matches = runner.tabs.filter(
          (t) =>
            t.interpreter === interpreter &&
            t.appId === workspace.appId &&
            t.cwd === cwd &&
            (t.status === "running" || t.status === "connecting"),
        );
        const tab = matches.find((t) => t.id === runner.activeId) ?? matches[0];
        if (tab) runner.activate(tab.id);
        setPending({ selection: selected, id: tab?.id ?? runner.start(interpreter) });
      })
      .catch((error) => cancel(error.message));
    const timer = setTimeout(
      () => cancel("Python did not start in time. Check the selected interpreter."),
      30000,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selected, cwd, connection?.serverUrl, connection?.token, runner.open]);

  useEffect(() => {
    if (!pending || pending.selection !== selected || !workspace || !runner.open) return;
    const tab = runner.tabs.find((t) => t.id === pending.id);
    if (tab?.status === "connecting" || (tab?.status === "running" && !tab.python)) return;
    setPending(undefined);
    workspace.stage();
    if (
      !tab ||
      tab.cwd !== cwd ||
      tab.appId !== workspace.appId ||
      tab.status !== "running" ||
      !tab.python?.ready ||
      !runner.send({
        type: "python_run",
        terminalId: tab.id,
        requestId: crypto.randomUUID(),
        code: selected.code,
        source: { path: selected.path, line: selected.line },
        file: selected.mode === "file",
      })
    )
      runner.report("Wait for a fresh Python prompt before running code.");
  }, [selected, pending, runner, workspace, cwd]);
  return null;
}
