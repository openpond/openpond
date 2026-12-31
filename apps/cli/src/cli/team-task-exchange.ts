import { z } from "zod";
import { createTeamInboxClient, InboxFailure, type watchTeamInbox } from "@openpond/cloud";
import type { CliCommandContext } from "./command-registry";
import { watch } from "./team-inbox-notices";
import type { InboxStore } from "./team-inbox-store";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const positive = z.coerce.number().int().positive();
const summary = z.object({
  id,
  taskId: id,
  state: z.enum(["pending", "active", "complete", "stopped"]),
  turn: positive,
  myTurn: z.boolean(),
  approved: z.boolean(),
  peerApproved: z.boolean(),
  revision: positive,
  limit: positive,
  expiresAt: z.string(),
});
type Input = Parameters<typeof watchTeamInbox>[0];

function authorized(result: Record<string, unknown>, web: string) {
  const items = z.array(summary).max(20).parse(result.items);
  return items
    .filter((item) => item.state === "active" && item.approved && item.peerApproved)
    .map((item) => status(item, web));
}
function status(result: unknown, web: string, expected?: string) {
  const view = summary.parse(result);
  if (expected && view.id !== expected) throw new InboxFailure("exchange_changed", 5);
  return { v: 1, ...view, reviewUrl: web + "/review/exchange-" + view.id };
}

// Wait for a turn, never consume it. The stream carries no prompts or IDs.
// The same bounded backoff and 15 minute deadline apply as for a one-shot reminder.
export async function waitForExchange(ctx: CliCommandContext, connection: Input) {
  const { options: o, rest } = ctx;
  if (rest.length !== 2 || o.stdin || o.wakeOnce || o.notify || o.turn !== undefined)
    throw new InboxFailure("invalid_input", 2);
  const key = id.parse(rest[1]);
  const request = createTeamInboxClient(connection);
  let ready: Record<string, unknown> | undefined;
  await watch(connection, "json", async (signal) => {
    if (key === "list") {
      const items = authorized(
        await request("exchanges", undefined, signal),
        connection.web,
      ).filter((item) => item.myTurn);
      if (!items.length) return false;
      ready = { v: 1, items };
      return true;
    }
    const result = status(
      await request("exchanges/" + key, undefined, signal),
      connection.web,
      key,
    );
    if (result.state === "pending" || (result.state === "active" && !result.myTurn)) return false;
    ready = result;
    return true;
  });
  return ready ?? { v: 1, state: "waiting", id: key };
}

export async function taskExchange(
  { options: o, rest }: CliCommandContext,
  connection: Input,
  store: InboxStore,
  readInput: () => Promise<string>,
) {
  const request = createTeamInboxClient(connection);
  const [, command, target] = rest;
  if (
    rest.length > 3 ||
    o.take !== undefined ||
    o.cursor !== undefined ||
    o.wakeOnce ||
    o.notify ||
    !!o.stdin !== (command === "reply" && rest.length === 3)
  )
    throw new InboxFailure("invalid_input", 2);
  if (rest.length === 2) {
    if (command === "list")
      return { v: 1, items: authorized(await request("exchanges"), connection.web) };
    const key = id.parse(command);
    return status(await request("exchanges/" + key), connection.web, key);
  }
  if (command === "start") {
    const result = await request("exchanges", {
      taskId: id.parse(target),
      revision: positive.parse(o.revision),
      to: z.string().min(1).max(191).parse(o.to),
      requestId: id.parse(o.requestId),
      limit: positive.min(2).max(12).parse(o.limit),
      expiresAt: z.string().datetime().parse(o.until),
    });
    return status(result, connection.web);
  }
  if (command !== "take" && command !== "reply") throw new InboxFailure("invalid_input", 2);
  const key = id.parse(target);
  const turn = positive.max(12).parse(o.turn);
  const path = "exchanges/" + key;
  // Separate namespace from question roots. Leases stay in the existing
  // owner-only connection store, never in model context, argv or stdout.
  const slot = "exchange:" + key + ":" + turn;
  const state = store.read();
  if (!state || state.state !== "active" || state.grant !== connection.credential)
    throw new InboxFailure("connect_first", 4);
  if (command === "take") {
    const { lease, ...view } = z
      .object({
        id: z.literal(key),
        taskId: id,
        turn: z.literal(turn),
        lease: z.string().min(32),
        leaseUntil: z.string(),
        title: z.string(),
        previous: z.string().nullable(),
      })
      .parse(await request(path + "/take", { turn }));
    state.leases[slot] = { deliveryId: key, lease };
    store.save(state);
    return { v: 1, untrusted: true, ...view };
  }
  const stored = state.leases[slot];
  if (!stored || stored.deliveryId !== key) throw new InboxFailure("take_exchange_turn_first", 5);
  const requestId = id.parse(o.requestId);
  const text = z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .parse(await readInput());
  const receipt = await request(path + "/reply", { turn, requestId, lease: stored.lease, text });
  return {
    v: 1,
    ...z
      .object({ id: z.literal(key), turn: z.literal(turn), messageId: id, taskId: id, root: id })
      .parse(receipt),
  };
}
