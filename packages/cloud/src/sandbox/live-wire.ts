import { z } from "zod";

export class LiveError extends Error {
  constructor(
    readonly code: "invalid" | "unavailable" | "revoked" | "stale" | "rate_limit" | "protocol",
    readonly status = 0,
    readonly retryAfter = 0,
  ) {
    super({
      invalid: "Invalid Live request. Check the workspace, filters and action.",
      unavailable: "Live connection unavailable.",
      revoked: "Live access unavailable. Check your account and workspace.",
      stale: "This item changed or the request ID conflicts. Refresh before acting.",
      rate_limit: "Live rate limit reached. Wait before trying again.",
      protocol: "Unexpected Live response. Check your API and client versions.",
    }[code]);
    this.name = "LiveError";
  }
}

export const liveModes = ["needs", "messages", "agents", "local", "tasks"] as const;
const knownTypes = new Set([
  "conversation.created", "message.received", "file.shared", "agent.progress",
  "agent.question", "approval.requested", "agent.completed", "agent.failed", "task.updated",
]);
const action = z.enum(["open", "reply", "answer", "steer", "stop", "review", "view", "questions"]);
export const opaque = z.string().min(1).max(2048).regex(/^[^\p{C}\s]+$/u);
const cursor = z.string().min(1).max(16384).regex(/^[^\p{C}\s]+$/u);
const revision = z.number().int().nonnegative();
const label = z.string().max(1024);
const fields = z.array(z.object({
  id: opaque.refine((value) => !["__proto__", "constructor", "prototype"].includes(value)),
  prompt: z.string().max(8192),
  options: z.array(label).max(100),
  allowOther: z.boolean(),
  multiple: z.boolean(),
})).min(1).max(64).refine((questions) =>
  new Set(questions.map((q) => q.id)).size === questions.length &&
  questions.every((q) => new Set(q.options).size === q.options.length)
);
export type LiveQuestion = z.infer<typeof fields>[number];

const appPath = z.string().max(2048).regex(/^\/(?!\/)[a-zA-Z0-9_~.\-/]*([?#][a-zA-Z0-9_~.\-=&/?]*)?$/)
  .refine((v) => !/(^|\/)\.{1,2}(\/|$)/.test(v));
const payload = z.object({
  author: label, destination: label, summary: z.string().max(4096),
  body: z.string().max(65536).optional(), sequence: revision.optional(),
  participants: z.array(label).max(256).optional(),
  status: label.optional(), silent: z.boolean().optional(),
  file: z.object({ id: opaque, name: label, kind: z.enum(["image","pdf"]).optional() }).optional(),
  questions: fields.optional(), url: appPath.optional(),
});
const event = z.object({
  v: z.literal(1), id: opaque, type: opaque, actor: opaque,
  source: z.enum(["chat", "local", "cloud", "inbox", "task"]),
  scope: opaque, at: z.iso.datetime({ offset: true }), thread: opaque, ref: opaque, revision,
  actions: z.array(opaque).max(64), needsMe: z.boolean(),
  channel: opaque.optional(), agent: opaque.optional(), owner: opaque.optional(),
  task: opaque.optional(), root: opaque.optional(), causedBy: opaque.optional(),
  addressed: z.array(opaque).max(256).optional(), payload: payload.optional(),
}).transform((e) => ({
  ...e,
  actions: knownTypes.has(e.type)
    ? e.actions.filter((a): a is z.infer<typeof action> => action.safeParse(a).success)
    : [],
}));
export type LiveEvent = z.infer<typeof event>;
export const livePage = z.object({
  v: z.literal(1), teamId: opaque,
  records: z.array(z.object({ cursor, event })).max(2000),
  cursor, resync: z.boolean(), hasMore: z.boolean(),
});
export type LivePage = z.infer<typeof livePage>;
export type LiveUpdate = LivePage["records"][number] | { resync: true };
export const liveQuery = z.strictObject({
  after: cursor.optional(), content: z.boolean().optional(),
  mode: z.enum(liveModes).optional(), type: opaque.optional(),
  thread: opaque.optional(), agent: opaque.optional(), person: opaque.optional(),
  task: opaque.optional(), channel: opaque.optional(),
});
export type LiveQuery = z.infer<typeof liveQuery>;

const requestId = z.uuid();
const thread = opaque;
const target = { id: opaque, thread, ref: opaque, revision, requestId };
const text = z.string().trim().min(1).max(4000);
const answers = z.record(opaque, z.array(text).min(1).max(100))
  .refine((data) => Object.keys(data).length > 0 && Object.keys(data).length <= 64);
export const liveCommand = z.discriminatedUnion("action", [
  z.strictObject({ ...target, action: z.literal("reply"), text }),
  z.strictObject({ ...target, action: z.literal("steer"), text }),
  z.strictObject({ ...target, action: z.literal("stop") }),
  z.strictObject({ ...target, action: z.literal("answer"), answers }),
]);
export type LiveCommand = z.input<typeof liveCommand>;
export const inspect = z.strictObject({ ...target, action: z.enum(["questions", "view"]) });
export type LiveInspection = z.input<typeof inspect>;
export const milestone = z.strictObject({
  thread, requestId, type: z.literal("agent.progress"),
  summary: z.string().trim().min(1).max(500).regex(/^[^\p{Cc}\u2028\u2029]+$/u),
});
export type LiveMilestone = z.input<typeof milestone>;
export const watch = z.strictObject({ requestId });
export const unwatch = z.strictObject({ requestId, thread });
const response = { v: z.literal(1), teamId: opaque };
export const grant = z.object({
  ...response, thread, expiresAt: z.iso.datetime({ offset: true }),
  status: z.enum(["watching", "paused", "stopped"]),
});
export type LiveWatch = z.infer<typeof grant>;
export const receipt = z.object({
  ...response, receipt: opaque, status: z.enum(["sent", "resolved", "accepted"]),
});
export type LiveReceipt = z.infer<typeof receipt>;
export const detail = z.object({
  ...response, questions: fields.optional(), view: z.string().max(4000).optional(),
});
export type LiveDetail = z.infer<typeof detail>;

export function checked<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new LiveError("invalid");
  return parsed.data;
}
