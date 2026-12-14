import type { PythonEnvironment, PythonEnvironmentRequest } from "@openpond/contracts";
import {
  terminalWebSocketProtocols,
  terminalWebSocketUrl,
  type ClientConnection,
} from "../../api/api-client";

export function pythonSocket(connection: ClientConnection) {
  return new WebSocket(terminalWebSocketUrl(connection), terminalWebSocketProtocols(connection));
}
export function environmentRequest(
  connection: ClientConnection,
  input: Omit<PythonEnvironmentRequest, "type">,
  signal: AbortSignal,
) {
  return new Promise<PythonEnvironment>((resolve, reject) => {
    const socket = pythonSocket(connection);
    const close = () => socket.close();
    signal.addEventListener("abort", close, { once: true });
    socket.onopen = () => socket.send(JSON.stringify({ type: "python_environment", ...input }));
    socket.onmessage = (event) => {
      const response = JSON.parse(event.data);
      if (response.type === "hello") return;
      if (response.type === "python_environment") resolve(response.result);
      else reject(new Error(response.message ?? "Could not access Python."));
      close();
    };
    socket.onclose = () => {
      signal.removeEventListener("abort", close);
      reject(new Error("Python environment connection closed."));
    };
  });
}
