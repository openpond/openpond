import { LiveError, liveModes, OpenPondLiveClient, type LiveCommand, type LiveInspection } from "@openpond/cloud";
import type { RuntimeAccountContext } from "@openpond/runtime";
import { z } from "zod";
import { AccountRequestError } from "./account-public-api-client.js";

type Captured = {
  actorId: string;
  teamId: string;
  audience: string;
  client: { loadAccountContext(): Promise<RuntimeAccountContext> };
  check(signal?: AbortSignal): Promise<void>;
};

const id = z.string().regex(/^[a-zA-Z0-9_.:-]{1,256}$/);
const input = z.strictObject({
  actorId: z.string(),
  teamId: z.string(),
  audience: z.string(),
  handle: z.string(),
  query: z.strictObject({
    mode: z.enum(liveModes).optional(),
    person: id.optional(),
    channel: id.optional(),
    task: id.optional(),
    agent: id.optional(),
  }).optional(),
  command: z.object({ action: z.enum(["reply", "answer", "steer", "stop", "view", "questions"]) })
    .passthrough().optional(),
}).refine(data => !data.command || !data.query);

// The renderer supplies the scope it is showing. Derive all authority from the
// current local account and recheck that same account after every network call.
export async function desktopLive(raw: unknown, signal: AbortSignal, capture: () => Promise<Captured>) {
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new AccountRequestError(400, "invalid_live_request");
  const { actorId, teamId, audience, handle, command, query } = parsed.data;
  const active = await capture();
  const context = await active.client.loadAccountContext();
  if (!context.token || active.actorId !== actorId || active.teamId !== teamId ||
      active.audience !== audience || context.accountState.activeProfile?.handle !== handle) {
    throw new AccountRequestError(403, "workspace_changed", "Select the current account and workspace.");
  }
  try {
    const client = new OpenPondLiveClient({ apiKey: context.token, teamId, baseUrl: audience });
    await active.check(signal);
    const result = !command ? await client.page({ ...query, content: true }, signal)
      : command.action === "view" || command.action === "questions"
        ? await client.inspect(command as LiveInspection, signal)
        : await client.command(command as LiveCommand, signal);
    await active.check(signal);
    return result;
  } catch (error) {
    if (!(error instanceof LiveError)) throw error;
    throw new AccountRequestError(error.status || (error.code === "invalid" ? 400 : 503), error.code, error.message);
  }
}
