import { displayJson } from "./common/display-json";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { checkNotificationSupport } from "./team-inbox-notifications";
import { digest, local, type InboxStore, watchContext } from "./team-inbox-store";
import {
  armClaude,
  claudeHook,
  claudeWake,
  hint,
  markPending,
  morePages,
  notice,
  pendingReminders,
  sameBinding,
  waitForAssignments,
  watch,
} from "./team-inbox-notices";
import {
  InboxStartSchema,
  InboxChallengeSchema,
  InboxConnectionSchema,
  InboxPageSchema,
  InboxMemberSchema,
  InboxRecipientSchema,
  InboxReceiptSchema,
  InboxIntentSchema,
} from "@openpond/contracts";
import { createTeamReviewClient, createTeamInboxClient, inboxOrigins, InboxFailure } from "@openpond/cloud";
import {
  resolveApiBaseUrlOption,
  resolveBaseUrl,
  resolveBaseUrlOption,
  resolvePublicApiBaseUrl,
} from "./common/urls";
import type { CliCommandContext } from "./command-registry";

const random = () => randomBytes(32).toString("base64url");
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
type Request = ReturnType<typeof createTeamInboxClient>;
function openBrowser(link: string) {
  const [command, ...args] =
    process.platform === "darwin"
      ? ["open", link]
      : process.platform === "win32"
        ? ["rundll32.exe", "url.dll,FileProtocolHandler", link]
        : ["xdg-open", link];
  const child = spawn(command!, args, { stdio: "ignore", detached: true, shell: false });
  child.on("error", () => process.stderr.write("Open the printed link on a trusted device.\n"));
  child.unref();
}
function present(result: Record<string, unknown>, json: boolean) {
  if (result.state === "needs_approval" || result.state === "needs_review") process.exitCode = 3;
  if (["expired", "denied", "withdrawn"].includes(String(result.state))) process.exitCode = 4;
  if (json) console.log(displayJson(result, true));
  else if (result.state === "needs_approval")
    console.log(
      "Approve privately at " +
        result.verificationUrl +
        "\nCode " +
        result.userCode +
        " · expires " +
        result.expiresAt +
        "\nAfter approval run openpond connect --resume in the same context.",
    );
  else if (result.state === "needs_review")
    console.log(
      "Review privately at " +
        result.reviewUrl +
        "\nOwner terminal review ID " +
        result.reviewId +
        "\nCheck with openpond team status " +
        result.requestId,
    );
  else console.log(displayJson(result));
}
async function input() {
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 16000) throw new InboxFailure("message_too_long", 2);
    chunks.push(Buffer.from(chunk));
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)).trim();
}
async function connect(
  { options: o, rest }: CliCommandContext,
  store: InboxStore,
  anonymous: Request,
  authorized: (grant: string) => Request,
) {
  let state = store.read();
  if (rest.length || [o.resume, o.cancel, o.restart].filter(Boolean).length > 1)
    throw new InboxFailure("invalid_input", 2);
  if (
    state &&
    ((o.client && o.client !== state.client) ||
      (o.team && o.team !== state.team) ||
      (o.as && o.as !== state.name))
  )
    throw new InboxFailure("select_another_connection", 5);
  const previous = state;
  if (state?.state === "active") {
    if (o.cancel) throw new InboxFailure("disconnect_first", 5);
    try {
      const current = InboxConnectionSchema.parse(await authorized(state.grant)("me"));
      if (o.restart) throw new InboxFailure("disconnect_first", 5);
      return current;
    } catch (error) {
      // Web revocation also disables the disconnect endpoint. Only an explicit
      // restart after an access denial can replace this local connection.
      if (
        !o.restart ||
        !(error instanceof InboxFailure) ||
        error.exitCode !== 4 ||
        error.code !== "access_unavailable"
      )
        throw error;
    }
  }
  if (o.cancel || o.restart) {
    if (state?.device && state.challenge && Date.parse(state.challenge.expiresAt) > Date.now()) {
      await anonymous("connections/cancel", { device: state.device, id: state.challenge.id });
    }
    if (o.cancel) {
      store.clear();
      return { v: 1, state: "cancelled" };
    }
    // Replace the saved record only when a fresh challenge has been issued.
    state = undefined;
  }
  if (!state) {
    if (o.resume) throw new InboxFailure("no_pending_connection", 4);
    const device = "opid_" + random(),
      grant = "opib_" + random();
    const start = InboxStartSchema.parse({
      name: o.as ?? previous?.name ?? o.client ?? "assistant",
      client: o.client ?? previous?.client ?? "terminal",
      requestedTeam: o.team ?? previous?.team,
      grantHash: digest(grant),
      deviceHash: digest(device),
    });
    state = {
      state: "pending",
      name: start.name,
      client: start.client,
      team: start.requestedTeam,
      device,
      grant,
      requests: {},
      leases: {},
    };
    const challenge = InboxChallengeSchema.parse(await anonymous("connections", start));
    state.challenge = challenge;
    state.pollAt = Date.now() + 1000 * challenge.retryAfterSeconds;
    store.save(state);
  }
  const challenge = state.challenge;
  if (state.state !== "pending" || !challenge || !state.device)
    throw new InboxFailure("restart_required", 4);
  const interactive =
    !o.json && !o.noBrowser && !o.resume && process.stdin.isTTY && process.stdout.isTTY;
  if (interactive && Date.parse(challenge.expiresAt) > Date.now()) {
    present(challenge, false);
    process.exitCode = 0;
    openBrowser(challenge.verificationUrl);
  }
  for (;;) {
    const wait = Math.max(0, (state.pollAt ?? 0) - Date.now());
    if (!interactive && (!o.resume || wait > 0) && Date.parse(challenge.expiresAt) > Date.now())
      return { ...challenge, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
    if (interactive)
      await delay(Math.min(wait, Math.max(0, Date.parse(challenge.expiresAt) - Date.now())));
    const api = authorized(state.grant);
    let result: Record<string, unknown>;
    try {
      result = await anonymous("connections/exchange", { id: challenge.id, device: state.device });
    } catch (error) {
      if (!(error instanceof InboxFailure) || error.exitCode !== 4) throw error;
      result = InboxConnectionSchema.parse(await api("me"));
    }
    if (result.state === "connected") {
      const info = InboxConnectionSchema.parse(await api("me"));
      state.state = "active";
      delete state.device;
      delete state.challenge;
      delete state.pollAt;
      store.save(state);
      return info;
    }
    if (result.state === "denied" || result.state === "expired") {
      state.state = result.state;
      delete state.device;
      delete state.challenge;
      state.grant = "";
      store.save(state);
      return result;
    }
    if (result.state !== "needs_approval") throw new InboxFailure("unknown_pairing_state", 6);
    const seconds = z.number().int().min(1).max(60).parse(result.retryAfterSeconds);
    state.pollAt = Date.now() + seconds * 1000;
    store.save(state);
    if (!interactive) return { ...challenge, retryAfterSeconds: seconds };
  }
}
async function team(
  { rest, options: o }: CliCommandContext,
  store: InboxStore,
  authorized: (grant: string) => Request,
) {
  const state = store.read();
  if (!state || state.state !== "active") throw new InboxFailure("connect_first", 4);
  const request = authorized(state.grant);
  const [verb, arg, value, ...extra] = rest;
  if (extra.length || (value && verb !== "task")) throw new InboxFailure("invalid_input", 2);
  const page = async (path: string, q?: string) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (o.cursor) params.set("cursor", String(o.cursor));
    return InboxPageSchema.parse(await request(path + (params.size ? "?" + params : "")));
  };
  if (verb === "me" && !arg) return InboxConnectionSchema.parse(await request("me"));
  if (verb === "arm" && !arg) {
    if (o.json || o.stdin || !process.stdin.isTTY || !process.stdout.isTTY)
      throw new InboxFailure("private_terminal_required", 4);
    return armClaude(state, store, request, consent);
  }
  if (verb === "disarm" && !arg) {
    if (state.binding?.wake) {
      delete state.binding.wake;
      store.save(state);
    }
    return { v: 1, state: "disarmed" };
  }
  if (verb === "bind") {
    if (!process.stdin.isTTY || !process.stdout.isTTY || o.json || o.stdin)
      throw new InboxFailure("private_terminal_required", 4);
    const session = z.string().uuid().parse(arg);
    if (state.binding && state.binding.session !== session)
      throw new InboxFailure("disconnect_first", 5);
    const info = InboxConnectionSchema.parse(await request("me"));
    if (info.client === "terminal" || info.client !== state.client)
      throw new InboxFailure("unsupported_client", 2);
    await consent(
      "Check the root " +
        info.client +
        " session " +
        session +
        " and the current workspace. The hook can return a fixed waiting notice. It cannot take a request.",
      "BIND",
    );
    state.binding = {
      session,
      contactId: info.contactId,
      revision: info.revision,
      client: info.client,
      seen: state.binding?.seen ?? [],
      lastAttempt: state.binding?.lastAttempt,
    };
    store.save(state);
    return { v: 1, state: "bound", client: info.client, delivery: "manual", hook: "available" };
  }
  if (verb === "impacts") return arg ? request("impacts/" + id.parse(arg)) : page("impacts");
  if (verb === "who") {
    const result = await page("contacts", arg);
    // A mixed directory page can contain only contact entries. Preserve
    // its cursor so the caller can continue to the next page of people.
    const members = z.array(InboxMemberSchema).safeParse(
      result.items.filter((item) => item.type === "member"),
    );
    if (!members.success) throw new InboxFailure("invalid_directory_response", 6);
    return { ...result, items: members.data };
  }
  if (verb === "inbox" && !arg && !o.watch) return page("inbox");
  if (verb === "task" && arg === "list" && !value) return page("tasks");
  if (verb === "task" && arg === "show") return request("tasks/" + id.parse(value));
  if (verb === "thread") {
    const root = id.parse(arg);
    if (o.cursor !== undefined) {
      if (o.take !== undefined) throw new InboxFailure("invalid_input", 2);
      const cursor = z
        .string()
        .regex(/^[\w-]{1,256}$/)
        .parse(o.cursor);
      return request("threads/" + root + "?" + new URLSearchParams({ cursor }));
    }
    if (o.take === undefined) return request("threads/" + root);
    const deliveryId = id.parse(o.take);
    const { lease, ...result } = await request("deliveries/" + deliveryId + "/take", { root });
    if (lease) {
      state.leases[root] = { deliveryId, lease: z.string().min(32).parse(lease) };
      store.save(state);
    }
    return result;
  }
  if (verb === "disconnect" && !arg) {
    const result = await request("disconnect", {});
    if (result.state === "disconnected") store.clear();
    return result;
  }
  if (verb === "status") {
    const key = id.parse(arg ?? state.uncertain);
    const result = InboxReceiptSchema.parse(await request("requests/" + key));
    if (state.uncertain === key) {
      delete state.uncertain;
      store.save(state);
    }
    return result;
  }
  // Acceptance is the existing assignee-reviewed transition. Keep one
  // request fingerprint for retries through either spelling of the command.
  const accept = verb === "task" && arg === "accept";
  if (
    accept &&
    (o.stdin || o.status !== undefined || o.from !== undefined || o.to !== undefined ||
      o.take !== undefined || o.cursor !== undefined || o.task !== undefined)
  )
    throw new InboxFailure("invalid_input", 2);
  const amend = verb === "task" && arg === "amend";
  if (amend && (!o.stdin || o.status !== undefined || o.from !== undefined || o.to !== undefined))
    throw new InboxFailure("invalid_input", 2);
  const kind = amend || accept
    ? "update"
    : verb === "suggest" || verb === "follow" || verb === "withdraw"
      ? verb
      : verb === "send"
        ? "question"
        : verb === "reply"
          ? "reply"
          : verb === "task" && ["assign", "update"].includes(arg ?? "")
            ? arg
            : null;
  if (
    !kind ||
    (!o.stdin && !["update", "follow", "withdraw"].includes(kind)) ||
    (o.stdin && ["follow", "withdraw"].includes(kind))
  )
    throw new InboxFailure("invalid_input", 2);
  const text = o.stdin ? await input() : undefined;
  const requestId = id.parse(
    o.requestId ?? (o.json ? undefined : (state.uncertain ?? randomUUID())),
  );
  const intent = InboxIntentSchema.parse({
    kind,
    requestId,
    ...(text === undefined || amend ? {} : { text }),
    ...(kind === "follow"
      ? { answerId: arg, until: o.until, issue: o.issue, taskId: o.task }
      : kind === "suggest"
        ? {
            taskId: o.from,
            to: o.to,
            purpose: o.purpose ?? "Review the suggested change for future work.",
          }
        : kind === "withdraw"
          ? { suggestionId: arg }
          : kind === "question"
            ? { to: arg }
            : kind === "reply"
              ? { root: arg, ...state.leases[id.parse(arg)] }
              : kind === "assign"
                ? { root: o.from, to: value }
                : {
                    taskId: value,
                    revision: Number(o.revision),
                    ...(amend ? { title: text } : { status: accept ? "in_progress" : o.status }),
                  }),
  });
  const fingerprint = digest(JSON.stringify(intent));
  if (Object.hasOwn(state.requests, requestId) && state.requests[requestId] !== fingerprint)
    throw new InboxFailure("request_changed", 5);
  if (!o.json) console.error("Request ID " + requestId);
  state.requests = Object.fromEntries(
    [...Object.entries(state.requests), [requestId, fingerprint]].slice(-256),
  );
  state.uncertain = requestId;
  store.save(state);
  try {
    const result = InboxReceiptSchema.parse(await request("requests", intent));
    delete state.uncertain;
    store.save(state);
    return result;
  } catch (error) {
    // A stale revision needs fresh input. Retain the original operation ID
    // for ambiguous transport failures so an interactive retry stays identical.
    if (error instanceof InboxFailure && error.code === "task_revision_conflict") {
      delete state.uncertain;
      store.save(state);
    }
    throw error;
  }
}
declare const __OPENPOND_TEAM_GUIDE__: string;
async function consent(description: string, word: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new InboxFailure("private_terminal_required", 4);
  const { createInterface } = await import("node:readline/promises");
  const tty = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (
      (await tty.question(description + " Type " + word + " to continue. ", {
        signal: AbortSignal.timeout(60000),
      })) !== word
    )
      throw new InboxFailure("cancelled", 4);
  } finally {
    tty.close();
  }
}

const refreshTask =
  "Read the latest task with openpond team task show <id>. Review the changes and submit a new proposal with a new request ID.";

async function privateReview(
  anonymous: Request,
  authorized: (token: string) => Request,
  first?: string,
) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new InboxFailure("private_terminal_required", 4);
  const { createInterface } = await import("node:readline/promises");
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new AbortController();
  const stop = () => closed.abort();
  terminal.once("close", stop);
  terminal.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const device = "opid_" + random(),
    grant = "opit_" + random();
  let challenge: z.infer<typeof InboxChallengeSchema> | undefined;
  let active = false;
  try {
    console.log(
      "Use only a separate terminal the agent cannot access. This session can decide requests for 15 minutes. Nothing is saved.",
    );
    if (
      (await terminal.question("Type TRUST to pair this owner terminal: ", {
        signal: closed.signal,
      })) !== "TRUST"
    )
      return;
    challenge = InboxChallengeSchema.parse(
      await anonymous("connections", {
        client: "owner-terminal",
        name: "owner-review",
        grantHash: digest(grant),
        deviceHash: digest(device),
      }),
    );
    console.log("Open privately", challenge.verificationUrl, "and enter", challenge.userCode);
    const api = authorized(grant);
    let seconds = challenge.retryAfterSeconds;
    let until = Date.parse(challenge.expiresAt);
    while (Date.now() < until) {
      await delay(1000 * seconds, undefined, { signal: closed.signal });
      const result = await anonymous("connections/exchange", { device, id: challenge.id });
      if (result.state === "connected") {
        active = true;
        until = Date.parse(z.string().datetime().parse(result.expiresAt));
        break;
      }
      if (result.state !== "needs_approval") throw new InboxFailure("access_unavailable", 4);
      seconds = z.number().int().min(1).max(60).parse(result.retryAfterSeconds);
    }
    if (!active) throw new InboxFailure("approval_expired", 4);
    console.log(
      "Ready. You may close the browser. Enter a review ID or press Return to disconnect.",
    );
    while (Date.now() < until) {
      const signal = AbortSignal.any([
        closed.signal,
        AbortSignal.timeout(Math.max(1, until - Date.now())),
      ]);
      const value = first ?? (await terminal.question("Review ID: ", { signal }));
      first = undefined;
      if (!value) return;
      const key = id.safeParse(value.trim());
      if (!key.success) {
        console.log("Invalid review ID.");
        continue;
      }
      try {
        const path = "reviews/" + key.data;
        const item = await api(path);
        const fingerprint = z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .parse(item.digest);
        // Render remote content as quoted data. Escape terminal controls and
        // directional overrides before showing any trusted decision prompt.
        let preview = item;
        if (item.kind === "update" && item.status === undefined) {
          const { text, task, ...context } = item;
          const current = z
            .object({ title: z.string(), revision: z.number().int().positive(), taskId: id })
            .passthrough()
            .parse(task);
          preview = {
            ...context,
            action: "Amend existing task title",
            currentTask: current,
            proposedTitle: z.string().min(1).max(240).parse(text),
          };
        }
        const safe = displayJson(preview);
        console.log("Untrusted proposal. Check the action, audience and exact text.\n" + safe);
        const answer = await terminal.question(
          "Type APPROVE " + fingerprint.slice(0, 8) + " or DENY. Return skips. ",
          { signal },
        );
        if (answer !== "DENY" && answer !== "APPROVE " + fingerprint.slice(0, 8)) continue;
        const result = await api(path, { digest: fingerprint, approve: answer !== "DENY" });
        console.log("Decision recorded", JSON.stringify(result.state));
      } catch (e) {
        if (!(e instanceof InboxFailure) || e.exitCode === 6) throw e;
        console.error(
          e.code === "task_revision_conflict"
            ? refreshTask
            : "Review unavailable. Check the original request status.",
        );
      }
    }
  } catch (error) {
    if (closed.signal.aborted) throw new InboxFailure("cancelled", 4);
    if (error instanceof Error && error.name === "AbortError")
      throw new InboxFailure("approval_expired", 4);
    throw error;
  } finally {
    process.off("SIGTERM", stop);
    terminal.close();
    if (challenge) {
      try {
        if (active) await authorized(grant)("disconnect", {});
        else await anonymous("connections/cancel", { device, id: challenge.id });
      } catch {
        console.error("Could not confirm disconnect. Revoke the session under Connections.");
      }
    }
  }
}

function checkRecipient({ rest, options }: CliCommandContext) {
  const [verb, arg, target] = rest;
  const assign = verb === "task" && arg === "assign";
  if (verb !== "who" && verb !== "send" && !assign) return;
  if (
    rest.length > (assign ? 3 : 2) ||
    options.to !== undefined ||
    (options.from !== undefined && (!assign || target !== undefined))
  )
    throw new InboxFailure("ambiguous_target", 2);
  if (verb === "who") {
    if (arg && (arg.length > 191 || arg.includes("/")))
      throw new InboxFailure("invalid_recipient", 2);
    return;
  }
  if (assign && options.from !== undefined) {
    id.parse(options.from);
    return;
  }
  if (!InboxRecipientSchema.safeParse(assign ? target : arg).success)
    throw new InboxFailure("invalid_recipient", 2);
}

export async function runInbox(ctx: CliCommandContext) {
  const { options: o } = ctx;
  try {
    const agent = ctx.command === "team" && ctx.rest[0] === "agent";
    if (!agent && [o.intent, o.fileId, o.sha256, o.pdfOutput].some(value => value !== undefined))
      throw new InboxFailure("invalid_input", 2);
    const assignments = ctx.rest[0] === "task" && ctx.rest[1] === "list";
    if (o.notify) {
      if (
        ctx.command !== "team" ||
        !(assignments ? ctx.rest.length === 2 : ctx.rest.length === 1 && ctx.rest[0] === "inbox") ||
        !o.watch ||
        o.json ||
        o.wakeOnce ||
        o.terminal ||
        o.stdin ||
        o.cursor !== undefined
      )
        throw new InboxFailure(
          "Use --notify only with team inbox --watch or team task list --watch, without --json or --wake-once.",
          2,
        );
      checkNotificationSupport();
    }
    if (ctx.command === "team" && ctx.rest[0] === "guide" && ctx.rest.length === 1) {
      const guide =
        typeof __OPENPOND_TEAM_GUIDE__ === "string"
          ? __OPENPOND_TEAM_GUIDE__
          : readFileSync(new URL("../../docs/agent-collaboration.md", import.meta.url), "utf8");
      console.log(o.json ? JSON.stringify({ v: 1, guide }) : guide);
      return;
    }
    if (ctx.command === "team") checkRecipient(ctx);
    const api = resolveApiBaseUrlOption(o) ?? resolvePublicApiBaseUrl();
    const web = resolveBaseUrlOption(o) ?? resolveBaseUrl({});
    const origins = inboxOrigins(api, web);
    if (
      ctx.command === "team" &&
      ctx.rest[0] === "review" &&
      !o.terminal &&
      ctx.rest.length === 2
    ) {
      const reviewUrl = web + "/review/" + id.parse(ctx.rest[1]);
      if (!o.json && process.stdin.isTTY && process.stdout.isTTY) openBrowser(reviewUrl);
      if (o.json) console.log(JSON.stringify({ v: 1, state: "needs_review", reviewUrl }));
      else console.log("Review privately at " + reviewUrl);
      process.exitCode = 3;
      return;
    }
    const contact =
      o.contact === undefined ? undefined : InboxStartSchema.shape.name.parse(o.contact);
    if (contact && (ctx.command !== "team" || o.terminal || ctx.rest[0] === "disconnect"))
      throw new InboxFailure("use_primary_connection", 2);
    if (ctx.command === "team" && ctx.rest[0] === "hook" && ctx.rest.length === 1) {
      if (o.watch || o.wakeOnce || o.terminal || o.stdin)
        throw new InboxFailure("invalid_input", 2);
      console.log(
        JSON.stringify(
          claudeHook(origins, id.parse(o.connection ?? "default"), contact),
          null,
          2,
        ),
      );
      return;
    }
    const client = (credential?: string) =>
      createTeamInboxClient({ ...origins, credential });
    if (ctx.command === "team" && ctx.rest[0] === "notice") {
      if (ctx.rest.length === 1 && !o.json && !o.watch && !o.terminal && !process.stdin.isTTY)
        await hint(await input(), api, id.parse(o.connection ?? "default"), contact, (credential) =>
          client(credential),
        );
      return;
    }
    if (ctx.command === "team" && ctx.rest[0] === "wake") {
      if (
        ctx.rest.length === 1 &&
        !o.json &&
        !o.watch &&
        !o.terminal &&
        !o.wakeOnce &&
        !o.stdin &&
        !process.stdin.isTTY
      )
        await claudeWake(
          await input(),
          origins,
          id.parse(o.connection ?? "default"),
          contact,
        );
      return;
    }
    if (o.wakeOnce && (!o.watch || o.terminal || o.json || ctx.command !== "team"))
      throw new InboxFailure("invalid_input", 2);
    if (o.terminal) {
      if (
        ctx.command !== "team" ||
        ctx.rest[0] !== "review" ||
        ctx.rest.length > 2 ||
        o.json ||
        o.stdin ||
        o.watch ||
        o.connection
      )
        throw new InboxFailure("private_terminal_required", 4);
      return await privateReview(client(), client, ctx.rest[1]);
    }
    const name = id.parse(o.connection ?? "default");
    if (ctx.command === "team" && o.watch) {
      if (
        assignments &&
        (ctx.rest.length !== 2 || o.cursor !== undefined || o.take !== undefined ||
          o.stdin || o.wakeOnce || o.requestId !== undefined || o.revision !== undefined ||
          o.status !== undefined || o.from !== undefined || o.to !== undefined || o.task !== undefined)
      )
        throw new InboxFailure("invalid_input", 2);
      const state = watchContext(api, name, contact);
      if (!state || state.state !== "active") throw new InboxFailure("connect_first", 4);
      const watchInput = { ...origins, credential: state.grant };
      if (assignments && o.notify) return await watch(watchInput, "task-notify");
      if (assignments) return present(await waitForAssignments(watchInput), !!o.json);
      if (ctx.rest[0] === "exchange") {
        const { waitForExchange } = await import("./team-task-exchange");
        return present(await waitForExchange(ctx, watchInput), !!o.json);
      }
      if (ctx.rest.length !== 1 || ctx.rest[0] !== "inbox")
        throw new InboxFailure("invalid_input", 2);
      if (!o.wakeOnce)
        return await watch(watchInput, o.notify ? "notify" : o.json ? "json" : "terminal");
      const binding = state.binding;
      if (!binding || binding.client !== "codex")
        throw new InboxFailure("codex_binding_required", 4);
      await consent(
        "Queue at most one fixed question reminder in Codex " +
          binding.session +
          " within 15 minutes. This can start a paid turn. Check the selected local server and spending limit.",
        "WAKE",
      );
      const deadline = Date.now() + 900000;
      return await watch(watchInput, "terminal", async (signal) => {
        const ids = await pendingReminders(
          client(watchInput.credential),
          binding,
          signal,
          "questions",
        );
        if (!ids.length) return false;
        const locked = await local(api, name, contact);
        try {
          const now = locked.read();
          if (!sameBinding(now, watchInput.credential, binding))
            throw new InboxFailure("binding_changed", 4);
          if (signal.aborted || Date.now() >= deadline) return true;
          if (!markPending(now.binding, ids)) return false;
          if (now.binding.lastAttempt && Date.now() - now.binding.lastAttempt < 60000)
            throw new InboxFailure("wake_cooldown", 5);
          // Persist before dispatch. Even an ambiguous subprocess exit cannot retry a wake.
          now.binding.lastAttempt = Date.now();
          locked.save(now);
          try {
            execFileSync("codex", ["queue", "--thread", binding.session, "--message", notice], {
              stdio: "ignore",
              timeout: 8000,
            });
            console.log(
              "Queue command finished. Pickup is unconfirmed. Check your inbox manually if needed.",
            );
          } catch {
            throw new InboxFailure("queue_unconfirmed_check_manually", 5);
          }
          return true;
        } finally {
          await locked.release();
        }
      });
    }
    const store = await local(api, name, contact);
    try {
      if (ctx.command === "team" && ctx.rest[0] === "reviews") {
        const state = store.read();
        if (!state || state.state !== "active") throw new InboxFailure("connect_first", 4);
        const reviews = createTeamReviewClient({ ...origins, credential: state.grant });
        const reading = ctx.rest.length === 1;
        const allowed = new Set(["account", "home", "apiBaseUrl", "baseUrl", "connection", "contact", "json",
          ...(reading ? [] : ["revision", "requestId", "stdin"])]);
        if (Object.keys(o).some(key => !allowed.has(key))) throw new InboxFailure("invalid_input", 2);
        if (reading) return present(await reviews.list(), !!o.json);
        if (ctx.rest.length !== 3 || ctx.rest[1] !== "reply" || !o.stdin || process.stdin.isTTY)
          throw new InboxFailure("invalid_input", 2);
        return present(await reviews.reply({
          id: z.string().min(1).max(191).parse(ctx.rest[2]), revision: z.coerce.number().int().positive().parse(o.revision),
          requestId: z.uuid().parse(o.requestId), text: await input(),
        }), !!o.json);
      }
      if (agent || (ctx.command === "team" && ctx.rest[0] === "exchange")) {
        const state = store.read();
        if (!state || state.state !== "active") throw new InboxFailure("connect_first", 4);
        const connection = { ...origins, credential: state.grant };
        if (agent) {
          const { agentMessages } = await import("./team-agent-messages");
          return await agentMessages(ctx, connection, input);
        }
        const { taskExchange } = await import("./team-task-exchange");
        return present(await taskExchange(ctx, connection, store, input), !!o.json);
      }
      const result =
        ctx.command === "connect"
          ? await connect(ctx, store, client(), client)
          : await team(ctx, store, client);
      present(result, !!o.json);
    } finally {
      await store.release();
    }
  } catch (err) {
    if (ctx.command === "team" && (ctx.rest[0] === "notice" || ctx.rest[0] === "wake")) return;
    const error =
      err instanceof InboxFailure
        ? err
        : err instanceof z.ZodError
          ? new InboxFailure("invalid_input", 2)
          : new InboxFailure("service_unavailable", 6);
    process.exitCode = error.exitCode;
    let guidance: string | undefined;
    if (error.code === "check_more_inbox_pages") guidance = morePages;
    if (error.code === "task_revision_conflict") guidance = refreshTask;
    if (error.code === "invalid_recipient" || error.code === "select_one_recipient")
      guidance = "Use openpond team who to confirm a teammate and enter their exact @handle. For a previous request, use openpond team status REQUEST_ID.";
    if (ctx.rest[0] === "agent" && ["named_contact_required", "invalid_recipient", "select_one_contact", "select_one_recipient", "ambiguous_target"].includes(error.code))
      guidance = "Confirm the exact @member/contact with its owner.";
    else if (error.code === "ambiguous_target")
      guidance = "Supply one teammate @handle. To assign an existing question, use only --from ROOT.";
    if (
      error.code === "access_unavailable" &&
      (ctx.command === "connect" || ctx.rest[0] === "disconnect")
    )
      guidance = "Access unavailable. Check the tool under Settings → Connected apps. After confirming revocation, run openpond connect --restart with the same connection settings.";
    if (o.json)
      console.log(
        JSON.stringify({
          v: 1,
          state: error.exitCode === 5 ? "conflict" : "error",
          code: error.code,
          guidance,
          retryAfterSeconds: error.retryAfterSeconds,
        }),
      );
    else console.error(guidance ?? error.code.replaceAll("_", " "));
  }
}
