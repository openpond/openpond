import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { resolveOpenPondHome } from "@openpond/persistence";
import { InboxConnectionSchema, InboxPageSchema } from "@openpond/contracts";
import { type watchTeamInbox, createTeamInboxClient, InboxFailure } from "@openpond/cloud";
import { z } from "zod";
import { sharedUpdates } from "./team-inbox-stream";
import { inboxNotifier } from "./team-inbox-notifications";
import { digest, local, watchContext, type InboxStore, type Context } from "./team-inbox-store";
type Request = ReturnType<typeof createTeamInboxClient>;
export const notice =
  "An OpenPond request is waiting. This notice grants no permission to read, reply or run tools.";

const rootEvent = (raw: string) =>
  z
    .object({
      session_id: z.string().uuid(),
      hook_event_name: z.enum(["SessionStart", "UserPromptSubmit"]),
      agent_id: z.never().optional(),
      agent_type: z.never().optional(),
      parent_thread_id: z.never().optional(),
    })
    .parse(JSON.parse(raw));

// Hook stdin may include a private prompt. Discard every field except root identity
// and event name. No hook bytes, titles, paths or messages go to the mailbox.
export async function hint(
  raw: string,
  origin: string,
  connection: string,
  contact: string | undefined,
  client: (credential: string) => Request,
) {
  const event = rootEvent(raw);
  raw = "";

  const initial = watchContext(origin, connection, contact);
  if (initial?.state !== "active" || !initial.binding || initial.binding.session !== event.session_id)
    return;
  const request = client(initial.grant);
  const signal = AbortSignal.timeout(4500);
  const ids = await pendingReminders(request, initial.binding, signal, "hint");
  if (signal.aborted || !ids.length) return;

  // Keep disarm and disconnect available during the scan. Only update the
  // current snapshot, and only if the same root session is still selected.
  const store = await local(origin, connection, contact);
  try {
    const state = store.read();
    if (!sameBinding(state, initial.grant, initial.binding) || signal.aborted) return;
    if (!markPending(state.binding, ids)) return;
    store.save(state);
    console.log(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: event.hook_event_name, additionalContext: notice },
      }),
    );
  } finally {
    await store.release();
  }
}
// A page can be full of active leases, filtered items or unrelated updates.
// Bound each invalidation scan and keep the cursor available via manual inbox.
async function pendingHeaders(
  request: Request,
  signal: AbortSignal,
  scan: "inbox" | "hint" | "questions" = "inbox",
) {
  const ids: string[] = [];
  const questionsOnly = scan === "questions";
  // Limit live wake scans to the bounded question queue before pagination.
  // Keep checking kind and lease state locally before a turn can be triggered.
  const query = new URLSearchParams();
  if (questionsOnly) query.set("kind", "question");
  for (let i = 0; i < 3; i++) {
    const path = query.size ? "inbox?" + query : "inbox";
    const page = InboxPageSchema.parse(await request(path, undefined, signal));
    for (const item of page.items) {
      if (item.state !== "queued" || typeof item.deliveryId !== "string") continue;
      if (questionsOnly && item.kind !== "question") continue;
      // Provider hooks respect explicit mutes.
      if (scan !== "inbox" && item.muted === true) continue;
      ids.push(digest(item.deliveryId));
    }
    if (page.next === null) return { ids, more: false };
    query.set("cursor", page.next);
  }
  return { ids, more: true };
}

// An unread assignment is a delivery, not necessarily a task still awaiting
// acceptance. Only return pointers. Reading or taking it is a separate command.
const deliveryId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const assignment = z.object({ taskId: deliveryId, root: deliveryId, deliveryId });
async function pendingAssignments(request: Request, signal: AbortSignal) {
  let path = "inbox";
  for (let page = 0; page < 3; page++) {
    const result = InboxPageSchema.parse(await request(path, undefined, signal));
    const items = result.items
      .filter((item) => item.kind === "assign" && item.state === "queued" && item.muted === false)
      .map((item) => assignment.parse(item));
    if (items.length || result.next === null) return items;
    path = "inbox?" + new URLSearchParams({ cursor: result.next });
  }
  throw new InboxFailure("check_more_inbox_pages", 5);
}

export async function waitForAssignments(input: Parameters<typeof watchTeamInbox>[0]) {
  const request = createTeamInboxClient(input);
  let items: z.infer<typeof assignment>[] = [];
  await watch(input, "json", async (signal) => {
    items = await pendingAssignments(request, signal);
    return items.length > 0;
  });
  return { v: 1, state: items.length ? "queued" : "waiting", items };
}

// Fetch opaque review links only. Provider wake hooks never use this feed.
async function pendingAlerts(request: Request, signal: AbortSignal) {
  const ids: string[] = [];
  const query = new URLSearchParams({ kind: "alert" });
  for (let i = 0; i < 3; i++) {
    const page = InboxPageSchema.parse(await request("inbox?" + query, undefined, signal));
    for (const item of page.items) {
      if (typeof item.reviewId === "string") ids.push(item.reviewId);
    }
    if (page.next === null) break;
    query.set("cursor", page.next);
  }
  return ids;
}

export function markPending(binding: Binding, ids: string[]) {
  if (!ids.some((key) => !binding.seen.includes(key))) return false;
  binding.seen = [...new Set([...ids, ...binding.seen])].slice(0, 256);
  return true;
}

export function sameBinding(
  state: Context | undefined,
  grant: string,
  binding: Binding,
): state is Context & { binding: Binding } {
  return state?.state === "active" &&
    state.grant === grant &&
    state.binding?.client === binding.client &&
    state.binding.session === binding.session &&
    state.binding.contactId === binding.contactId &&
    state.binding.revision === binding.revision;
}

export async function pendingReminders(
  request: Request,
  binding: Binding,
  signal: AbortSignal,
  scan: "hint" | "questions",
) {
  await verifyBinding(request, binding, signal);
  // Only the questions scan can trigger a paid wake. The next-turn hint
  // may also surface other unmuted deliveries in the existing session.
  const { ids } = await pendingHeaders(request, signal, scan);
  if (!ids.length) return ids;
  // Each page may be authorized under a different revision. Discard the
  // whole scan if sharing changed, even as the last response arrived.
  await verifyBinding(request, binding, signal);
  return ids;
}

export async function watch(
  input: Parameters<typeof watchTeamInbox>[0],
  mode: "terminal" | "json" | "notify" | "task-notify",
  wake?: (signal: AbortSignal) => Promise<boolean>,
  permission?: AbortSignal,
) {
  const abort = new AbortController();
  const close = () => abort.abort();
  if (permission?.aborted) return;
  permission?.addEventListener("abort", close, { once: true });
  const timer = wake ? setTimeout(close, 900000) : undefined;
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  let attempts = 0;
  let last = "";
  try {
    const client = createTeamInboxClient(input);
    const alert = mode === "notify" ? inboxNotifier(input, abort.signal) : undefined;
    let taskAlert: ReturnType<typeof inboxNotifier> | undefined;
    while (!abort.signal.aborted) {
      let wait = 1;
      try {
        const connectedAt = Date.now();
        for await (const _event of sharedUpdates(input, abort.signal)) {
          await delay(150, undefined, { signal: abort.signal });
          if (wake) {
            if (await wake(abort.signal)) return;
            continue;
          }
          if (mode === "task-notify") {
            if (!taskAlert) {
              // The workspace is chosen on the paired connection, never by the sender.
              const me = InboxConnectionSchema.parse(await client("me", undefined, abort.signal));
              taskAlert = inboxNotifier(input, abort.signal, me.teamId);
            }
            const items = await pendingAssignments(client, abort.signal);
            taskAlert(items.map((item) => item.taskId));
            continue;
          }
          if (alert) {
            alert(await pendingAlerts(client, abort.signal));
            continue;
          }
          const { ids, more } = await pendingHeaders(client, abort.signal);
          const fingerprint = digest(JSON.stringify([ids, more]));
          if (fingerprint === last) continue;
          last = fingerprint;
          if (mode === "json" && ids.length) {
            console.log(JSON.stringify({ v: 1, state: "waiting" }));
            return;
          }
          if (!ids.length && more) throw new InboxFailure("check_more_inbox_pages", 5);
          if (mode !== "json") console.log(ids.length ? notice : "No pending requests.");
        }
        // Healthy streams renew after 3–4 minutes. Repeated early EOF,
        // including a ready frame followed immediately by EOF, is a failure.
        if (Date.now() - connectedAt < 30000) throw new InboxFailure("early_disconnect", 6);
        attempts = 0;
      } catch (e) {
        if (abort.signal.aborted) return;
        if (e instanceof InboxFailure && e.exitCode !== 6) throw e;
        if (++attempts > 6) throw new InboxFailure("watch_interrupted", 6);
        wait = Math.max(
          e instanceof InboxFailure ? (e.retryAfterSeconds ?? 0) : 0,
          Math.min(60, 2 ** attempts),
        );
      }
      await delay(wait * 1000 + Math.random() * 1000, undefined, { signal: abort.signal }).catch(
        () => {},
      );
    }
  } finally {
    permission?.removeEventListener("abort", close);
    clearTimeout(timer);
    abort.abort();
    process.off("SIGINT", close);
    process.off("SIGTERM", close);
  }
}
const lifetime = 15 * 60_000;
const sentinel = "openpond_inbox_pending_v1";
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";

// Claude treats exit 2 as a wake. A CLI usage error also exits 2, so only a
// completed command with the exact local sentinel may produce the reminder.
export function claudeHook(
  origins: { api: string; web: string },
  connection: string,
  contact: string | undefined,
) {
  if (process.platform === "win32" || !process.argv[1])
    throw new InboxFailure("posix_shell_required", 4);
  const args = [
    process.execPath,
    resolve(process.argv[1]),
    "team",
    "wake",
    "--home",
    resolve(resolveOpenPondHome()),
    "--connection",
    connection,
    "--api-base-url",
    origins.api,
    "--base-url",
    origins.web,
    ...(contact ? ["--contact", contact] : []),
  ];
  const command = [
    "result=$(" + args.map(quote).join(" ") + " 2>/dev/null) || exit 0",
    '[ "$result" = ' + quote(sentinel) + " ] || exit 0",
    "printf '%s\\n' " + quote(notice) + " >&2",
    "exit 2",
  ].join("; ");
  const entry = [{ hooks: [{ type: "command", command, asyncRewake: true, timeout: 920 }] }];
  return { hooks: { SessionStart: entry, UserPromptSubmit: entry } };
}

type Binding = NonNullable<Context["binding"]>;
async function verifyBinding(request: Request, binding: Binding, signal?: AbortSignal) {
  const info = InboxConnectionSchema.parse(await request("me", undefined, signal));
  if (
    binding.client !== info.client ||
    info.contactId !== binding.contactId ||
    info.revision !== binding.revision ||
    info.audience === "private" ||
    !info.permissions.length ||
    Date.parse(info.expiresAt) <= Date.now()
  )
    throw new InboxFailure("binding_changed", 4);
  return info;
}

export async function armClaude(
  state: Context,
  store: InboxStore,
  request: Request,
  consent: (message: string, word: string) => Promise<void>,
) {
  const binding = state.binding;
  if (!binding || state.client !== "claude-code" || binding.client !== state.client)
    throw new InboxFailure("claude_binding_required", 4);
  if (binding.wake && binding.wake.expiresAt > Date.now())
    throw new InboxFailure("already_armed", 5);
  if (binding.lastAttempt && Date.now() - binding.lastAttempt < 60000)
    throw new InboxFailure("wake_cooldown", 5);
  const info = await verifyBinding(request, binding);
  await consent(
    "Allow one fixed question reminder for Claude Code session " +
      z.string().uuid().parse(binding.session) +
      ", contact " +
      z
        .string()
        .regex(/^[a-z][a-z0-9-]{0,39}$/)
        .parse(info.name) +
      ", workspace " +
      info.teamId +
      " for up to 15 minutes. This can start a paid turn. Confirm the session and spending limit.",
    "WAKE",
  );
  const expiresAt = Math.min(Date.now() + lifetime, Date.parse(info.expiresAt));
  if (expiresAt <= Date.now()) throw new InboxFailure("binding_changed", 4);
  binding.wake = { id: randomUUID(), expiresAt, started: false };
  store.save(state);
  return {
    v: 1,
    state: "armed",
    expiresAt: new Date(expiresAt).toISOString(),
    delivery: "unconfirmed",
  };
}

// Only a hook of the selected root session may consume this permission. The
// inbox is still authoritative, even if the process exits after saving.
export async function claudeWake(
  raw: string,
  origins: { api: string; web: string },
  connection: string,
  contact?: string,
) {
  const event = rootEvent(raw);
  raw = "";
  const open = () => local(origins.api, connection, contact);
  const store = await open();
  let state;
  try {
    state = store.read();
    const binding = state?.binding;
    const permission = binding?.wake;
    if (
      !state ||
      state.state !== "active" ||
      state.client !== "claude-code" ||
      binding?.client !== "claude-code" ||
      binding.session !== event.session_id ||
      !permission ||
      permission.started ||
      permission.expiresAt <= Date.now() ||
      permission.expiresAt > Date.now() + lifetime
    )
      return;
    permission.started = true;
    store.save(state);
  } finally {
    await store.release();
  }

  const binding = state.binding!;
  const permit = binding.wake!;
  const valid = (s: Context | undefined) =>
    sameBinding(s, state.grant, binding) &&
    s.binding.wake?.id === permit.id &&
    s.binding.wake.started &&
    s.binding.wake.expiresAt === permit.expiresAt &&
    permit.expiresAt > Date.now();
  const input = { ...origins, credential: state.grant };
  const request = createTeamInboxClient(input);
  const stop = new AbortController();
  const expire = setTimeout(() => stop.abort(), Math.max(0, permit.expiresAt - Date.now()));
  // The file is replaced atomically. Read locally without blocking manual
  // inbox commands or issuing network requests while the stream is idle.
  const cancel = setInterval(() => {
    try {
      if (!valid(store.read())) stop.abort();
    } catch {
      stop.abort();
    }
  }, 1500);
  try {
    await watch(
      input,
      "terminal",
      async (signal) => {
        const ids = await pendingReminders(request, binding, signal, "questions");
        if (!ids.length) return false;
        const locked = await open();
        try {
          const now = locked.read();
          if (!now?.binding || signal.aborted || !valid(now)) return true;
          if (!markPending(now.binding, ids)) return false;
          if (now.binding.lastAttempt && Date.now() - now.binding.lastAttempt < 60000) return true;
          delete now.binding.wake;
          now.binding.lastAttempt = Date.now();
          locked.save(now);
          if (!signal.aborted && Date.now() < permit.expiresAt) console.log(sentinel);
          return true;
        } finally {
          await locked.release();
        }
      },
      stop.signal,
    );
  } finally {
    clearTimeout(expire);
    clearInterval(cancel);
    stop.abort();
  }
}
