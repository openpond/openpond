import { useEffect, useRef, useState } from "react";
import type { PythonDebugEvent, PythonDebugRequest, PythonDebugState } from "@openpond/contracts";
import type { ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { pythonSocket } from "./python-connection";

type Launch = Extract<PythonDebugRequest, { command: "launch" }>;
type File = { path: string; code: string };
type Points = Launch["breakpoints"];

export function usePythonDebugger(
  owner: string,
  connection: ClientConnection | null,
  cwd: string | null,
  reveal: (frame: { path: string; line: number }) => void,
  show: () => void,
) {
  const [state, update] = useState<PythonDebugState>();
  const [file, setFile] = useState<File>();
  const [output, setOutput] = useState("");
  const [points, setPoints] = useState<Points>([]);
  const [raised, setRaised] = useState(false);
  const [watches, setWatches] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  useErrorToast(error, { prefix: "Python debugger" });
  const current = useRef<WebSocket | null>(null);
  const previous = useRef("");
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  function disconnect() {
    const socket = current.current;
    current.current = null;
    socket?.close();
  }
  useEffect(() => {
    update(undefined);
    setFile(undefined);
    setOutput("");
    setPoints([]);
    setRaised(false);
    setWatches([]);
    setError(undefined);
    return disconnect;
  }, [owner, connection?.serverUrl, connection?.token]);
  function send(input: PythonDebugRequest) {
    if (current.current?.readyState === WebSocket.OPEN)
      current.current.send(JSON.stringify({ type: "python_debug", input }));
  }
  function append(text: string) {
    setOutput((last) => (last + text).slice(-64000));
  }
  function launch(target: File) {
    if (!connection || !cwd) return;
    if (target.code.length > 2_000_000) {
      setError("Debug files are limited to two million characters.");
      return;
    }
    disconnect();
    previous.current = "";
    setError(undefined);
    setFile(target);
    setOutput("");
    update({ status: "starting", frames: [], locals: [], watches: [] });
    show();
    const socket = (current.current = pythonSocket(connection));
    socket.onopen = () => {
      if (socket !== current.current) return;
      send({
        command: "launch",
        cwd,
        file: target.path,
        code: target.code,
        breakpoints: points,
        raised,
      });
      send({ command: "watches", expressions: watches });
    };
    socket.onmessage = (event) => {
      if (socket !== current.current) return;
      const msg = JSON.parse(event.data) as {
        type: string;
        event: PythonDebugEvent;
        message: string;
      };
      if (msg.type === "error") {
        setError(msg.message);
        socket.close();
        return;
      }
      if (msg.type !== "python_debug") return;
      const reply = msg.event;
      if (reply.type === "error") setError(reply.text);
      else if (reply.type === "output") append(reply.text);
      else if (reply.type === "state") {
        const next = reply.state;
        update(next);
        const frame = next.frames.find((f) => f.id === next.frame);
        const key = JSON.stringify(frame);
        if (frame?.path && key !== previous.current)
          revealRef.current({ path: frame.path, line: frame.line });
        previous.current = key;
        if (next.status === "ended") disconnect();
      }
    };
    socket.onclose = () => {
      if (socket !== current.current) return;
      current.current = null;
      setError("Debugger connection closed.");
      update({ status: "ended", frames: [], locals: [], watches: [] });
    };
  }
  function toggle(path: string, line: number) {
    const lines = points.find((p) => p.path === path)?.lines ?? [];
    const updated = lines.includes(line) ? lines.filter((n) => n !== line) : [...lines, line];
    const next = points.filter((p) => p.path !== path);
    if (updated.length > 256 || (updated.length && next.length >= 100)) {
      setError("Use at most 256 breakpoints per file and 100 files.");
      return;
    }
    if (updated.length) next.push({ path, lines: updated });
    setPoints(next);
    if (state?.status === "paused" || state?.status === "running")
      send({ command: "breakpoints", breakpoints: next });
  }
  return {
    state,
    output,
    file,
    points,
    toggle,
    launch,
    send,
    raised,
    watches,
    show,
    exceptions(value: boolean) {
      setRaised(value);
      send({ command: "exceptions", raised: value });
    },
    watch(expressions: string[]) {
      setWatches(expressions);
      send({ command: "watches", expressions });
    },
    evaluate(expression: string) {
      append(">>> " + expression + "\n");
      send({ command: "evaluate", expression });
    },
    dismiss() {
      disconnect();
      setFile(undefined);
      update(undefined);
      setOutput("");
    },
  };
}
