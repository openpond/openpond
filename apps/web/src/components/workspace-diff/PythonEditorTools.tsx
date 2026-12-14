import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import { pythonActions, runPython } from "./python-editor";
import { environmentRequest } from "../terminal/python-connection";
import { usePythonWorkspace } from "../terminal/PythonWorkspace";
import "../../styles/terminal/python.css";

export default function PythonEditorTools({
  editor,
  filePath,
  statusSlot,
  active,
}: {
  editor: monaco.editor.IStandaloneCodeEditor;
  filePath: string;
  statusSlot: HTMLElement | null;
  active: boolean;
}) {
  const python = usePythonWorkspace();
  const pythonRef = useRef(python);
  pythonRef.current = python;
  useEffect(() => {
    return pythonActions(editor, filePath, pythonRef);
  }, [editor, filePath]);
  useEffect(() => {
    const workspace = pythonRef.current;
    if (!workspace?.root || !workspace.connection) return;
    const controller = new AbortController();
    void environmentRequest(
      workspace.connection,
      { cwd: workspace.root, action: "discover" },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) workspace.select(result.selected);
      })
      .catch(() => {});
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
  return statusSlot && python
    ? createPortal(
        <div className="python-editor-tools">
          <button
            title={python.interpreter ?? "Select Python interpreter"}
            onClick={() => python.configure(true)}
          >
            {python.interpreter?.split(/[\\/]/).slice(-3).join("/") ?? "Select Python"}
          </button>
          <button
            title="Run Python file (Ctrl/Cmd+Shift+Enter)"
            onClick={() => runPython(editor, filePath, python, "file")}
          >
            Run file
          </button>
          <button
            title="Run current # %% cell (Ctrl/Cmd+Enter)"
            onClick={() => runPython(editor, filePath, python, "cell")}
          >
            Run cell
          </button>
          <button
            title="Debug saved Python file (F5)"
            onClick={() => runPython(editor, filePath, python, "debug")}
          >
            {python.debug?.status === "paused"
              ? "Continue"
              : python.debug?.status === "running"
                ? "Debugger"
                : "Debug"}
          </button>
        </div>,
        statusSlot,
      )
    : null;
}
