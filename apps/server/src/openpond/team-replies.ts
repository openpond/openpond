import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import type { RuntimeEvent, Session, TeamChatMessage, TeamChatThreadDetail } from "@openpond/contracts";
import { z } from "zod";
import { event } from "../utils.js";
import { teamChatRequestPayload, type TeamChatClientDependencies } from "./team-chat-client.js";

const id = z.string().min(1).max(200);
const marker = z.object({
  scope: id, threadId: id, peerId: id, requestId: z.string().uuid(),
  after: z.number().int().nonnegative(), revision: id.nullable(),
});
type Link = z.infer<typeof marker> & { eventId: string };
type Message = Pick<TeamChatMessage, "sequence" | "id" | "authorUserId" | "clientRequestId" | "editedAt"> &
  { parent?: string; body: string; long: boolean };
const query = z.object({
  actorId: id, teamId: id, sessionId: id,
  eventIds: z.array(id).min(1).max(100),
  expand: z.object({ eventId: id, pages: z.number().int().min(1).max(10) }).optional(),
}).strict();

type Scope = { actorId: string; teamId: string; audience: string };
type Active = Scope & {
  check(): Promise<void>;
  members(): Promise<{ id: string; name: string }[]>;
  client: TeamChatClientDependencies;
};
export type ReplyHistory = (sessionId: string) => Promise<{ session: Session; events(): Promise<RuntimeEvent[]> } | null>;

function digest(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function binding(active: Scope, session: Session, turnId: string) {
  return digest([active.audience, active.actorId, active.teamId, session.id, session.createdAt,
    session.metadata?.ponderLocalOwner, turnId]);
}

async function localRevision(session: Session) {
  if (!session.cwd || session.cloudProjectId || session.appId) return null;
  try {
    const { stdout } = await promisify(execFile)("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: session.cwd, timeout: 2000, maxBuffer: 1024, windowsHide: true,
    });
    return digest([session.cwd, stdout.trim()]);
  } catch { return null; }
}

// Local history only. Never attach a private conversation, path or checkout revision to a DM.
export async function privateSendMarker(active: Scope, session: Session, turnId: string,
  link: Pick<Link, "threadId" | "peerId" | "requestId" | "after">) {
  return event({
    sessionId: session.id, turnId, name: "diagnostic", source: "server", action: "team_message_link",
    data: { ...link, scope: binding(active, session, turnId), revision: await localRevision(session) },
  });
}

async function linkedReplies(active: Active, links: Link[], pages: number, name: string, revision: string | null) {
  const { threadId, peerId } = links[0]!;
  const requests = new Map(links.map(link => [link.requestId, link]));
  const floor = Math.min(...links.map(link => link.after));
  const messages = new Map<string, Message>();
  let beforeSequence: number | undefined;
  let more = false;
  for (let page = 0; page < pages; page++) {
    await active.check();
    const detail = await teamChatRequestPayload({
      type: "thread", threadId, teamId: active.teamId, limit: 100, beforeSequence,
    }, active.client) as TeamChatThreadDetail;
    const { thread } = detail;
    if (thread.id !== threadId || thread.teamId !== active.teamId || thread.kind !== "dm" ||
        thread.archivedAt || thread.participants.length !== 2 ||
        ![active.actorId, peerId].every(id => thread.participants.some(person => person.userId === id))) return [];
    for (const item of detail.messages) {
      if (item.teamId !== active.teamId || item.threadId !== threadId) return [];
      if (item.deletedAt || item.sequence <= floor || item.authorType !== "user" || item.kind !== "text") continue;
      const refs = item.refs.filter(ref => ref.refType === "message_reply" && ref.messageId === item.id);
      const root = item.authorUserId === active.actorId && item.clientRequestId && requests.has(item.clientRequestId);
      if ((!refs.length && !root) || refs.length > 1) continue;
      // Retain only the links needed to resolve ancestry. Keep oversized replies in Team Chat.
      const long = item.body.length > 8_000;
      messages.set(item.id, {
        id: item.id, sequence: item.sequence, clientRequestId: item.clientRequestId, authorUserId: item.authorUserId,
        parent: refs[0]?.refId, editedAt: item.editedAt, long,
        body: !long && item.authorUserId === peerId ? item.body : "",
      });
    }
    const first = detail.messages[0]?.sequence;
    more = !!first && first > floor + 1 && detail.hasMoreBefore;
    if (!more || !first || (beforeSequence && first >= beforeSequence)) break;
    beforeSequence = first;
  }

  // A parent must itself be visible and strictly earlier. An unlinked message,
  // a missing ancestor or an unrelated question can never inherit a destination.
  const parents = new Map<string, Link>();
  const roots = new Set<string>();
  const answers = new Map<string, Message[]>();
  for (const message of [...messages.values()].sort((a, b) => a.sequence - b.sequence)) {
    if (message.authorUserId === active.actorId && !message.parent && message.clientRequestId) {
      const link = requests.get(message.clientRequestId);
      if (link && message.sequence > link.after) {
        parents.set(message.id, link);
        roots.add(link.eventId);
      }
      continue;
    }
    const parent = message.parent;
    if (!parent || (message.authorUserId !== active.actorId && message.authorUserId !== peerId)) continue;
    const link = parents.get(parent);
    if (!link || messages.get(parent)!.sequence >= message.sequence) continue;
    parents.set(message.id, link);
    if (message.authorUserId !== peerId) continue;
    const list = answers.get(link.eventId) ?? [];
    list.push(message);
    answers.set(link.eventId, list);
  }

  return links.map(link => ({
    eventId: link.eventId, threadId, name,
    stale: !!link.revision && link.revision !== revision,
    more: more && !roots.has(link.eventId) && (beforeSequence ?? 0) > link.after + 1,
    pages,
    replies: (answers.get(link.eventId) ?? []).map(item => ({
      messageId: item.id, sequence: item.sequence, body: item.body, long: item.long, editedAt: item.editedAt,
    })),
  }));
}

export async function readSessionReplies(input: unknown, history: ReplyHistory, capture: () => Promise<Active>) {
  const { actorId, teamId, sessionId, eventIds, expand } = query.parse(input);
  const source = await history(sessionId);
  if (!source) return [];
  const { session } = source;
  if (session.id !== sessionId || session.archived || session.status === "closed" || session.systemKind ||
      session.subagentRunId || (session.cloudTeamId && session.cloudTeamId !== teamId)) return [];
  const active = await capture();
  if (active.actorId !== actorId || active.teamId !== teamId) return [];
  const wanted = new Set(eventIds);
  const groups = new Map<string, Link[]>();
  for (const item of await source.events()) {
    if (!wanted.has(item.id) || item.sessionId !== sessionId || !item.turnId || item.source !== "server" ||
        item.name !== "diagnostic" || item.action !== "team_message_link") continue;
    const data = marker.safeParse(item.data);
    if (!data.success || data.data.scope !== binding(active, session, item.turnId)) continue;
    const list = groups.get(data.data.threadId) ?? [];
    list.push({ eventId: item.id, ...data.data });
    groups.delete(data.data.threadId);
    groups.set(data.data.threadId, list);
  }
  if (!groups.size) return [];
  const [members, revision] = await Promise.all([active.members(), localRevision(session)]);
  const summaries = [];
  // Read one recent page per DM, with older pages only for a specific user selection.
  let remaining = 4;
  for (const links of [...groups.values()].reverse()) {
    const peer = members.find(person => links.every(link => link.peerId === person.id));
    if (!peer) continue;
    const selected = expand && links.some(link => link.eventId === expand.eventId);
    if (!selected && remaining === 0) {
      summaries.push(...links.map(({ eventId }) => ({ eventId, deferred: true })));
      continue;
    }
    if (!selected) remaining--;
    summaries.push(...await linkedReplies(active, links, selected ? expand.pages : 1, peer.name, revision));
  }
  await active.check();
  const current = (await history(sessionId))?.session;
  if (!current || current.archived || current.status === "closed" || current.createdAt !== session.createdAt ||
      current.cloudTeamId !== session.cloudTeamId || current.cwd !== session.cwd ||
      binding(active, current, "") !== binding(active, session, "")) return [];
  return summaries;
}
