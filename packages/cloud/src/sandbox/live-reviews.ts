import { z } from "zod";
import { createTeamInboxClient, InboxFailure } from "../team-inbox.js";

const id = z.string().min(1).max(191).regex(/^[^\p{C}\s]+$/u);
const revision = z.number().int().positive();
const pending = z.object({
  id, revision, channel: id, root: id, messageId: id,
  question: z.string().min(1).max(100000),
  expiresAt: z.iso.datetime({ offset: true }),
});
const page = z.object({ v: z.literal(1), requests: z.array(pending).max(100) });
const sent = z.object({ v: z.literal(1), receipt: id, status: z.literal("sent") });
const reply = z.strictObject({ id, revision, requestId: z.uuid(), text: z.string().trim().min(1).max(4000) });
export type TeamReviewRequest = z.infer<typeof pending>;
export type TeamReviewReply = z.infer<typeof reply>;

/** Uses only a separately paired contact. It cannot select a channel or recipient. */
export function createTeamReviewClient(input: { api: string; web: string; credential: string }) {
  if (!input.credential?.trim()) throw new InboxFailure("connect_first", 4);
  const request = createTeamInboxClient(input);
  const path = "threads/live";
  return {
    async list(signal?: AbortSignal) {
      const response = page.safeParse(await request(path, undefined, signal));
      if (!response.success) throw new InboxFailure("invalid_review_response", 6);
      return response.data;
    },
    async reply(input: TeamReviewReply, signal?: AbortSignal) {
      const body = reply.safeParse(input);
      if (!body.success) throw new InboxFailure("invalid_input", 2);
      const response = sent.safeParse(await request(path, body.data, signal));
      if (!response.success) throw new InboxFailure("invalid_review_response", 6);
      return response.data;
    },
  };
}
