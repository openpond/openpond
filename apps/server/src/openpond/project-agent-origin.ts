import { createHash } from "node:crypto";
import { z } from "zod";
import type { Session } from "@openpond/contracts";
import type { SendTurnRequest } from "@openpond/contracts/requests";

export const LocalAgentProjectKeySchema = z.string().regex(/^local:[^\s/]+$/).max(506);
const projectAgentId = /^project-agent-(launch|worker)-[a-f0-9]{64}$/;

export function isProjectAgentSessionId(sessionId: string | null | undefined) {
  return Boolean(sessionId && projectAgentId.test(sessionId));
}

export function publicSessionPredicate(column: "session_id" | "events.session_id") {
  return `(${column} IS NULL OR NOT (length(${column}) = 85
    AND (${column} GLOB 'project-agent-launch-*' OR ${column} GLOB 'project-agent-worker-*')
    AND substr(${column}, 22) NOT GLOB '*[^a-f0-9]*'))`;
}

export function publicEventCount(window: "older" | "newer" | null = null) {
  const condition = window === "older" ? "sequence < ?1" : window === "newer" ? "sequence > ?1" : null;
  return `SELECT (SELECT COUNT(*) FROM events${condition ? ` WHERE ${condition}` : ""}) -
    (SELECT COUNT(*) FROM events WHERE session_id >= 'project-agent-' AND session_id < 'project-agent.'
     AND NOT ${publicSessionPredicate("session_id")}${condition ? ` AND ${condition}` : ""}) AS count`;
}

export function requirePublicSessionId(sessionId: string | null | undefined) {
  if (isProjectAgentSessionId(sessionId)) throw new Error("Session not found.");
}

export const ProjectAgentOriginSchema = z.object({
  version: z.literal(1),
  role: z.enum(["launch", "worker"]),
  mode: z.literal("chat").optional(),
  ownerKey: z.string().regex(/^[a-f0-9]{64}$/),
  projectKey: LocalAgentProjectKeySchema,
  projectCreatedAt: z.string().min(1),
  cwd: z.string().min(1),
  operationId: z.string().uuid(),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type ProjectAgentOrigin = z.infer<typeof ProjectAgentOriginSchema>;

export const projectAgentHash = (value: string) => createHash("sha256").update(value).digest("hex");

export async function requireProjectAgentTurn(session: Session, turnId: string, request: SendTurnRequest,
  authorize?: (session: Session, turnId: string, request: SendTurnRequest) => Promise<void>) {
  if (!session.metadata?.projectAgentOrigin) return;
  if (!authorize) throw new Error("Project agent execution is unavailable.");
  await authorize(session, turnId, request);
}
