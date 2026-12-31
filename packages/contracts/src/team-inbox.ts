import { z } from "zod";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const client = z.enum(["codex", "claude-code", "terminal"]);
export const InboxStartSchema = z
  .object({
    client,
    name: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    requestedTeam: z.string().trim().min(1).max(100).optional(),
    deviceHash: z.string().regex(/^[a-f0-9]{64}$/),
    grantHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const InboxChallengeSchema = z
  .object({
    v: z.literal(1),
    id,
    state: z.literal("needs_approval"),
    verificationUrl: z.string().url(),
    userCode: z.string().regex(/^\d{4}-\d{4}$/),
    expiresAt: z.string().datetime(),
    retryAfterSeconds: z.number().int().min(1).max(60),
  })
  .strict();
export const InboxConnectionSchema = z
  .object({
    v: z.literal(1),
    state: z.literal("connected"),
    teamId: id,
    team: z.string(),
    name: z.string(),
    client,
    contactId: id,
    revision: z.number().int().positive(),
    expiresAt: z.string().datetime(),
    audience: z.enum(["private", "members", "workspace", "department"]),
    permissions: z.array(z.enum(["ask", "assign"])),
    delivery: z.enum(["manual", "next_turn", "live"]),
  })
  .strict();
const text = z.string().trim().min(1).max(4000);
// Questions and direct assignments go to a person. Only the separately
// approved task exchange protocol can name a particular native contact.
export const InboxRecipientSchema = z.string().max(191).regex(/^@[^@\s/]+$/);
export const InboxMemberSchema = z.object({
  type: z.literal("member"),
  id,
  owner: z.string().nullable(),
  handle: InboxRecipientSchema,
  permissions: InboxConnectionSchema.shape.permissions,
  inbox: z.boolean(),
  remit: z.string(),
});
const requestId = id;
export const InboxIntentSchema = z.union([
  z
    .object({
      kind: z.literal("follow"),
      requestId,
      answerId: id,
      until: z.string().datetime({ offset: true }),
      taskId: id.optional(),
      issue: z.string().url().max(240).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("suggest"),
      requestId,
      taskId: id,
      to: id,
      purpose: text.max(240),
      text: text.max(2000),
    })
    .strict(),
  z.object({ kind: z.literal("withdraw"), requestId, suggestionId: id }).strict(),
  z
    .object({ kind: z.literal("question"), requestId, to: InboxRecipientSchema, text })
    .strict(),
  z
    .object({
      kind: z.literal("reply"),
      requestId,
      root: id,
      deliveryId: id,
      lease: z.string().min(32),
      text,
    })
    .strict(),
  z
    .object({
      kind: z.literal("assign"),
      requestId,
      to: InboxRecipientSchema.optional(),
      root: id.optional(),
      text: text.max(240),
    })
    .strict()
    .refine((row) => !!row.to !== !!row.root),
  z
    .object({
      kind: z.literal("update"),
      requestId,
      taskId: id,
      revision: z.number().int().positive(),
      status: z.enum(["in_progress", "blocked", "done", "cancelled"]),
      text: text.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("update"),
      requestId,
      taskId: id,
      revision: z.number().int().positive(),
      title: text.max(240),
    })
    .strict(),
]);
export const InboxReceiptSchema = z
  .object({
    v: z.literal(1),
    state: z.enum([
      "queued",
      "needs_review",
      "committed",
      "expired",
      "denied",
      "answered",
      "taken",
      "withdrawn",
    ]),
    requestId,
    reference: id.optional(),
    response: z.string().optional(),
    disposition: z.string().optional(),
    reviewId: id.optional(),
    reviewUrl: z.string().url().optional(),
    root: id.optional(),
    threadId: id.optional(),
    messageId: id.optional(),
    taskId: id.optional(),
    revision: z.number().int().optional(),
    deliveryId: id.optional(),
  })
  .strict();
export const InboxPageSchema = z
  .object({
    v: z.literal(1),
    items: z.array(z.record(z.string(), z.unknown())).max(50),
    next: z.string().nullable(),
  })
  .strict();
export type InboxIntent = z.infer<typeof InboxIntentSchema>;
