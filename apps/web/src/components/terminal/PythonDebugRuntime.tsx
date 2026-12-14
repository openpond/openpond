import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { usePythonWorkspace, type DebugIntent, type DebugLocation } from "./PythonWorkspace";
import { usePythonDebugger } from "./usePythonDebugger";
import { PythonDebugPanel } from "./PythonDebugPanel";
import "../../styles/terminal/python.css";

export default function PythonDebugRuntime({
  intent,
  slot,
  publish,
}: {
  intent: DebugIntent;
  slot: HTMLDivElement | null;
  publish: (location: DebugLocation) => void;
}) {
  const workspace = usePythonWorkspace()!;
  const debug = usePythonDebugger(
    workspace.owner,
    workspace.connection,
    workspace.root,
    workspace.reveal,
    workspace.showVariables,
  );
  const handled = useRef<DebugIntent | null>(null);
  useEffect(() => {
    if (handled.current === intent) return;
    // Wait until the mount is committed, including Strict Mode's effect replay.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      handled.current = intent;
      if (intent.command === "toggle") debug.toggle(intent.path, intent.line);
      else if (intent.command === "launch") debug.launch({ path: intent.path, code: intent.code });
      else if (intent.command !== "show") debug.send({ command: intent.command });
    });
    return () => {
      cancelled = true;
    };
  }, [intent, debug]);
  const frame = debug.state?.frames.find((f) => f.id === debug.state?.frame);
  const status = debug.state?.status;
  useEffect(() => {
    publish({
      status,
      points: debug.points,
      frame: frame?.path ? { path: frame.path, line: frame.line } : undefined,
    });
  }, [status, debug.points, frame?.path, frame?.line, publish]);
  return slot ? createPortal(<PythonDebugPanel debug={debug} />, slot) : null;
}
