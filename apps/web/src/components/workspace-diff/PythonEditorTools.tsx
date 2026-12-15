import { lazy, Suspense, useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import { pythonActions, runPython } from "./python-editor";
import { environmentRequest } from "../terminal/python-connection";
import { usePythonWorkspace } from "../terminal/PythonWorkspace";
import { Box, Bug, CircleAlert, MoreHorizontal, Play, Square } from "../icons";
import { WorkspaceActionButton, WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import { useErrorToast } from "../../app/AppToastContext";
import "../../styles/terminal/python.css";

const EnvironmentDialog = lazy(() => import("../terminal/PythonEnvironmentDialog"));

export default function PythonEditorTools({
  editor,
  filePath,
  active,
}: {
  editor: monaco.editor.IStandaloneCodeEditor;
  filePath: string;
  active: boolean;
}) {
  const python = usePythonWorkspace();
  const pythonRef = useRef(python);
  pythonRef.current = python;
  useEffect(() => {
    return pythonActions(editor, filePath, pythonRef);
  }, [editor, filePath]);
  const [checking, setChecking] = useState(true);
  const [manage, setManage] = useState(false);
  const [error, setError] = useState<unknown>();
  useErrorToast(error, { prefix: "Python" });
  useEffect(() => {
    const workspace = pythonRef.current;
    if (!workspace?.root || !workspace.connection) return;
    const controller = new AbortController();
    setChecking(true);
    setError(undefined);
    void environmentRequest(
      workspace.connection,
      { cwd: workspace.root, action: "discover" },
      controller.signal,
    )
      .then(({ selected }) => {
        if (!controller.signal.aborted) workspace.select(selected);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason);
      })
      .finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
    return () => controller.abort();
  }, [python?.owner, python?.connection?.serverUrl, python?.connection?.token]);
  const debugFrame = python?.debug?.frame;
  const points = python?.debug?.points;
  useEffect(() => {
    const decorations: monaco.editor.IModelDeltaDecoration[] = (
      points?.find((p) => p.path === filePath)?.lines ?? []
    ).map((line) => ({
      range: new monaco.Range(line, 1, line, 1),
      options: {
        glyphMarginClassName: "python-breakpoint",
        glyphMarginHoverMessage: { value: "Remove breakpoint" },
      },
    }));
    if (debugFrame?.path === filePath)
      decorations.push({
        range: new monaco.Range(debugFrame.line, 1, debugFrame.line, 1),
        options: { isWholeLine: true, className: "python-stopped" },
      });
    const collection = editor.createDecorationsCollection(decorations);
    return () => collection.clear();
  }, [editor, filePath, points, debugFrame]);

  const register = python?.registerEditor;
  useEffect(() => {
    if (!active || !register) return;
    return register({ path: filePath, source: () => editor.getModel()?.getValue() ?? "" });
  }, [active, register, editor, filePath]);
  if (!python) return null;
  const selected = python.interpreter;
  const needsSetup = !checking && !error && !selected;
  const status = python.debug?.status;
  const running = status === "running" || status === "starting" || status === "paused";
  const debugLabel = status === "paused" ? "Continue" : running ? "Show debugger" : "Debug";
  const environmentLabel = selected?.split(/[\\/]/).at(-3) === ".venv" ? ".venv" : selected;
  const run = (mode: "file" | "cell" | "selection" | "debug") => {
    if (selected) runPython(editor, filePath, python, mode);
    else setManage(true);
  };
  return (
    <>
      <div className="python-editor-tools" role="group" aria-label="Python editor tools">
        <button
          type="button"
          className="workspace-action-button python-environment-trigger"
          title={selected ?? "Python environment"}
          aria-label="Manage Python environment"
          aria-haspopup="dialog"
          disabled={checking}
          onClick={() => setManage(true)}
        >
          <Box size={14} aria-hidden />
          <span>{environmentLabel ?? (checking ? "Checking Python…" : "Python environment")}</span>
        </button>
        <div className="python-run-tools">
          <WorkspaceActionButton
            label="Run file"
            description="Run file (Ctrl/Cmd+Shift+Enter)"
            icon={<Play className="python-launch" />}
            disabled={checking}
            action={() => run("file")}
          />
          <WorkspaceActionButton
            label={debugLabel}
            description={running && status !== "paused" ? debugLabel : debugLabel + " (F5)"}
            icon={<Bug className="python-launch" />}
            disabled={checking}
            action={() => run("debug")}
          />
          {running && (
            <WorkspaceActionButton
              label="Stop debugging"
              icon={<Square />}
              action={() => python.dispatch({ command: "stop" })}
            />
          )}
          <WorkspaceCommandMenu
            label="More Python actions"
            icon={<MoreHorizontal />}
            actions={[
              { id: "cell", label: "Run cell", action: () => run("cell"), disabled: checking },
              {
                id: "selection",
                label: "Run selection or line",
                action: () => run("selection"),
                disabled: checking,
              },
            ]}
          />
        </div>
      </div>
      {needsSetup && (
        <div className="python-setup" role="status">
          <CircleAlert size={15} aria-hidden />
          <span>
            No Python interpreter configured.{" "}
            <button type="button" aria-haspopup="dialog" onClick={() => setManage(true)}>
              Set up a virtual environment
            </button>
          </span>
        </div>
      )}
      {manage &&
        createPortal(
          <Suspense fallback={null}>
            <EnvironmentDialog quickStart={false} close={() => setManage(false)} />
          </Suspense>,
          document.body,
        )}
    </>
  );
}
