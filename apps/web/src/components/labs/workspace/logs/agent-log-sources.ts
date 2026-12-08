import { ProjectMembershipOriginSchema, type ProjectMembershipScope, type RuntimeEvent, type Session } from "@openpond/contracts";
import { api } from "../../../../api";
import { sessionInWorkProject } from "../../../../lib/project-work-attribution";
import type { AgentLogSource } from "./workspace-log-sources";
import { apiFetch } from "../../../../api/api-client";
import { projectAgentPath } from "../../../ponder/project-agents";

export type AgentLogIdentity = { id: string; label: string; projectKey: string };

export function scopedAgentLogIdentities(sessions: readonly Session[], owner: ProjectMembershipScope | null) {
  if (!owner?.teamId || !owner.actorId) return [];
  const byId = new Map(sessions.map(session => [session.id, session]));
  return sessions.flatMap((session): AgentLogIdentity[] => {
    if (session.archived || !session.parentSessionId || session.metadata?.nativeHistoryProjection === true) return [];
    // A native transcript may belong to another account on this installation. A
    // recorded parent and exact Desktop project origin identify runtime work.
    const attributed = session.metadata?.desktopProjectOrigin ? session : byId.get(session.parentSessionId);
    if (!attributed) return [];
    const origin = ProjectMembershipOriginSchema.safeParse(attributed.metadata?.desktopProjectOrigin);
    if (!origin.success || !origin.data.projectKey.startsWith("training:") ||
        !sessionInWorkProject(attributed, origin.data.projectKey, owner)) return [];
    return [{ id: session.id, label: session.title, projectKey: origin.data.projectKey }];
  });
}

const lifecycle: Partial<Record<RuntimeEvent["name"], string>> = {
  "session.started": "Agent session started",
  "session.closed": "Agent session closed",
  "turn.started": "Turn started",
  "turn.completed": "Turn completed",
  "turn.failed": "Turn failed",
  "turn.interrupted": "Turn interrupted",
  "approval.requested": "Approval requested",
  "approval.resolved": "Approval resolved",
};

export function projectAgentEvent(event: RuntimeEvent, sessionId: string) {
  const message = lifecycle[event.name];
  if (event.sessionId !== sessionId || !message || typeof event.id !== "string" ||
      typeof event.timestamp !== "string" || !Number.isFinite(Date.parse(event.timestamp))) return null;
  const severity = event.name === "turn.failed" ? "Error" : event.name === "turn.interrupted" ? "Warning" : "Info";
  // Never retain arbitrary tool, terminal, prompt or error payloads in Logs.
  return { id: event.id, at: event.timestamp, severity, message } as const;
}

export type AgentLogEvent = NonNullable<ReturnType<typeof projectAgentEvent>>;

export async function readAgentLogPage(source: AgentLogSource, beforeSequence: number, signal: AbortSignal) {
  const page = source.projectAgent
    ? await apiFetch<Awaited<ReturnType<typeof api.runtimeEventsPage>>>(source.api.connection,
      projectAgentPath(source.projectKey, source.id, "page") + `&beforeSequence=${beforeSequence}&limit=100`, { signal })
    : await api.runtimeEventsPage(source.api.connection, { sessionId: source.id, beforeSequence, limit: 100 }, signal);
  if (page.sessionId !== source.id || page.beforeSequence !== beforeSequence ||
      page.events.some(({ event }) => event.sessionId !== source.id)) throw new Error("Agent activity returned another session.");
  return {
    events: page.events.flatMap(({ event }) => {
      const entry = projectAgentEvent(event, source.id);
      return entry ? [entry] : [];
    }),
    latestSequence: page.nextSequence,
    olderSequence: page.hasMore && page.previousSequence > 0 && page.previousSequence < beforeSequence
      ? page.previousSequence : null,
  };
}
