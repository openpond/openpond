import { fetchApiResponse, runtimeEventReconnectDelayMs, type ClientConnection } from "./api-client";

// A single authenticated stream carries only invalidations. Always fetch the authorized
// records through the normal cursor and task endpoints, including after reconnecting.
export function openTeamChatRealtime(input: {
  connection: ClientConnection;
  teamId: string;
  actorId: string;
  onChatChange(signal: AbortSignal): Promise<void>;
}) {
  const query = new URLSearchParams({ teamId: input.teamId, actorId: input.actorId });
  let closed = false;
  let active: AbortController | undefined;
  let retry: number | undefined;
  let attempt = 0;

  async function connect() {
    if (closed) return;
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    let idle: number | undefined;
    const resetDeadline = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(() => controller.abort(), 90_000);
    };
    const startedAt = Date.now();
    try {
      resetDeadline();
      const response = await fetchApiResponse(input.connection, "/v1/team-chat/updates?" + query, {
        headers: { Accept: "text/event-stream" },
        signal,
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) return;
      if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
        throw new Error("Team updates unavailable");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!signal.aborted) {
        const chunk = await reader.read();
        if (chunk.done || signal.aborted) break;
        resetDeadline();
        buffer += decoder.decode(chunk.value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop()!;
        if (buffer.length > 8192) throw new Error("Invalid Team Chat update");
        let tasksChanged = false;
        let chatChanged = false;
        let accessChanged = false;
        for (const frame of frames) {
          const data = frame.split(/\r?\n/).find(line => line.startsWith("data:"));
          if (!data) continue; // Heartbeat comment
          const { type } = JSON.parse(data.slice(5));
          if (type === "ready" || type === "chat.updated") chatChanged = true;
          if (type === "tasks.updated") tasksChanged = true;
          if (type === "connections.updated" || type === "policy.updated") accessChanged = true;
        }
        if (accessChanged || chatChanged) {
          window.dispatchEvent(new CustomEvent("openpond:team-replies-updated", { detail: input.teamId }));
        }
        if (tasksChanged || chatChanged) {
          window.dispatchEvent(new CustomEvent("openpond:tasks-updated", { detail: input.teamId }));
        }
        // Serialize cursor reads. Any events arriving during a request remain in the stream.
        if (chatChanged) await input.onChatChange(signal);
      }
    } catch {
      // A new ready frame resumes from the last applied cursor, including after an interrupted read.
    } finally {
      if (!closed) window.dispatchEvent(new CustomEvent("openpond:team-replies-offline", { detail: input.teamId }));
      window.clearTimeout(idle);
      controller.abort();
    }
    if (closed) return;
    if (Date.now() - startedAt > 30_000) attempt = 0;
    retry = window.setTimeout(() => void connect(), runtimeEventReconnectDelayMs(attempt++));
  }

  void connect();
  return () => {
    closed = true;
    window.clearTimeout(retry);
    active?.abort();
  };
}
