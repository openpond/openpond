import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import type { PythonSelection, usePythonWorkspace } from "../terminal/PythonWorkspace";

type Editor = monaco.editor.IStandaloneCodeEditor;
type Workspace = ReturnType<typeof usePythonWorkspace>;

export function runPython(
  editor: Editor,
  path: string,
  workspace: Workspace,
  mode: PythonSelection["mode"] | "debug",
) {
  const model = editor.getModel();
  if (!model || !workspace) return;
  if (mode === "debug") {
    if (!workspace.interpreter) {
      workspace.configure(true);
      return;
    }
    if (workspace.debug?.status === "running" || workspace.debug?.status === "starting") {
      workspace.dispatch({ command: "show" });
      return;
    }
    if (workspace.debug?.status === "paused") workspace.dispatch({ command: "continue" });
    else workspace.dispatch({ command: "launch", path, code: model.getValue() });
    return;
  }
  const selection = editor.getSelection();
  let code = model.getValue(),
    line = 1;
  if (mode === "cell") {
    const marker = (n: number) => /^\s*#\s*%%/.test(model.getLineContent(n));
    line = editor.getPosition()?.lineNumber ?? 1;
    while (line > 1 && !marker(line)) line--;
    let end = line;
    while (end < model.getLineCount() && !marker(end + 1)) end++;
    code = model.getValueInRange(new monaco.Range(line, 1, end, model.getLineMaxColumn(end)));
  } else if (mode !== "file" && selection) {
    line = selection.startLineNumber;
    code = selection.isEmpty() ? model.getLineContent(line) : model.getValueInRange(selection);
  }
  if (code.trim()) workspace.stage({ path, code, line, mode });
}

export function pythonActions(editor: Editor, path: string, bridge: { current: Workspace }) {
  const { KeyCode, KeyMod } = monaco;
  editor.updateOptions({ glyphMargin: true });
  const actions: monaco.IDisposable[] = [];
  function action(id: string, label: string, key: number | undefined, run: () => void) {
    actions.push(
      editor.addAction({
        id: "openpond." + id,
        label,
        contextMenuGroupId: "navigation",
        keybindings: key ? [key] : [],
        run,
      }),
    );
  }
  action("reviewPythonSelection", "Review selection in Python terminal", undefined, () =>
    runPython(editor, path, bridge.current, undefined),
  );
  action("runPythonSelection", "Run Python selection or line", KeyMod.Shift | KeyCode.Enter, () =>
    runPython(editor, path, bridge.current, "selection"),
  );
  action("runPythonCell", "Run Python cell", KeyMod.CtrlCmd | KeyCode.Enter, () =>
    runPython(editor, path, bridge.current, "cell"),
  );
  action("runPythonFile", "Run Python file", KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter, () =>
    runPython(editor, path, bridge.current, "file"),
  );
  action("debugPython", "Debug Python file or continue", KeyCode.F5, () =>
    runPython(editor, path, bridge.current, "debug"),
  );
  action("pythonBreakpoint", "Toggle Python breakpoint", KeyCode.F9, () =>
    bridge.current?.dispatch({
      command: "toggle",
      path,
      line: editor.getPosition()?.lineNumber ?? 1,
    }),
  );
  action("pythonStepOver", "Step over", KeyCode.F10, () =>
    bridge.current?.dispatch({ command: "next" }),
  );
  action("pythonStepIn", "Step in", KeyCode.F11, () =>
    bridge.current?.dispatch({ command: "stepIn" }),
  );
  action("pythonStepOut", "Step out", KeyMod.Shift | KeyCode.F11, () =>
    bridge.current?.dispatch({ command: "stepOut" }),
  );
  actions.push(
    editor.onMouseDown(({ target }) => {
      if (target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && target.position)
        bridge.current?.dispatch({ command: "toggle", path, line: target.position.lineNumber });
    }),
  );
  return () => {
    actions.forEach((a) => a.dispose());
    if (editor.getModel()) editor.updateOptions({ glyphMargin: false });
  };
}
