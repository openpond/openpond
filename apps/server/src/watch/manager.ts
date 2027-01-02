import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AppPreferences, RuntimeEvent } from "@openpond/contracts";
import type { DeviceInstallation } from "../remote-relay/installation.js";
import { AccountRequestError } from "../openpond/account-public-api-client.js";
import { activityId, managedProvider, type ManagedDeps } from "./managed.js";
import { binding, subscription, type Binding } from "./subscription.js";
import { captureWatchAccount, grantsSchema, provider, type WatchAccount } from "./wire.js";

const scope = z.object({ account: z.string().min(1) });
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z.object({
    action: z.literal("locate"),
    probe: z.boolean(),
    ownerId: z.string().min(1),
    handle: z.string().min(1),
    audience: z.string().url(),
    teamId: z.string().min(1),
    watchId: z.string().uuid(),
    provider,
    revision: z.number().int().nonnegative(),
    ref: z.string().uuid(),
  }).strict(),
  scope
    .extend({
      action: z.literal("start"),
      sessionId: z.string().min(1).max(512),
      teamId: z.string().min(1).max(191).optional(),
      provider: provider.optional(),
      grants: grantsSchema,
      frequency: z.enum(["important", "frequent"]),
    })
    .strict(),
  scope.extend({ action: z.enum(["pause", "resume", "stop"]), watchId: z.string().uuid() }).strict(),
  scope.extend({ action: z.enum(["pause-all", "resume-all"]) }).strict(),
  z
    .object({
      action: z.literal("hook"),
      provider,
      sessionId: z.string().min(1).max(512),
      state: z.enum(["running", "question", "completed", "failed", "progress", "idle"]),
    })
    .strict(),
]);
const records = z.array(binding).max(100);
type Dependencies = ManagedDeps & {
  home: string;
  installation: DeviceInstallation;
  preferences(): Promise<AppPreferences>;
  listen(listener: (event: RuntimeEvent) => void): () => void;
};

export function createWatchManager(deps: Dependencies) {
  const folder = path.join(deps.home, "watch");
  const file = path.join(folder, "bindings.json");
  const capture = () => captureWatchAccount(deps.installation, deps.preferences);
  let items: Binding[] = [];
  const workers = new Map<string, ReturnType<typeof subscription>>();
  let paused = false;
  let active = false;
  let generation = 0;
  let tail = Promise.resolve();
  function serial<T>(run: () => Promise<T>) {
    const next = tail.then(run);
    tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  async function save() {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const temp = path.join(folder, randomUUID());
    await writeFile(temp, JSON.stringify(items), { mode: 0o600, flag: "wx" });
    await rename(temp, file);
  }
  const matches = (item: Binding, account: WatchAccount) =>
    item.account === account.key && item.credential === account.credential;
  function stopWorker(id: string) {
    workers.get(id)?.close();
    workers.delete(id);
  }
  function run(item: Binding, account: WatchAccount) {
    if (!active || paused || item.status !== "watching" || workers.has(item.watchId)) return;
    const worker = subscription(deps, item, account, {
      async verify() {
        const now = await capture();
        return !!now && matches(item, now) && workers.get(item.watchId) === worker;
      },
      async remember(activity) {
        await serial(async () => {
          if (workers.get(item.watchId) !== worker || item.activity === activity) return;
          item.activity = activity;
          await save();
        });
      },
      async sync(status, revoke) {
        await serial(async () => {
          if (workers.get(item.watchId) !== worker) return;
          item.status = status;
          if (revoke) item.pending = "stop";
          else if (status === "stopped") items = items.filter((x) => x !== item);
          await save();
        });
      },
    });
    workers.set(item.watchId, worker);
    void worker
      .run()
      .catch(() => {})
      .finally(() => {
        if (workers.get(item.watchId) === worker) stopWorker(item.watchId);
      });
  }
  async function reconcileItem(item: Binding, account: WatchAccount, resume = false) {
    const stamp = generation;
    const { watchId } = item;
    const call = account.channel(item.teamId);
    const op = resume ? "resume" : item.pending;
    try {
      let remote = await call({ op: "status", watchId });
      if (paused || stamp !== generation) return;
      if (op && remote.status !== "stopped") {
        // A pause or stop can race the first signed open.
        if (!remote.epoch)
          remote = await call({ op: "open", watchId, previousEpoch: null, requestId: randomUUID() });
        if (paused || stamp !== generation) return;
        if (!(op === "pause" && remote.status === "paused")) {
          remote = await call({ op, watchId, epoch: remote.epoch, requestId: randomUUID() });
        }
      }
      if (stamp !== generation) return;
      item.status = remote.status;
      delete item.pending;
      if (remote.status !== "paused") delete item.pausedByService;
      if (item.status === "watching") run(item, account);
    } catch (error) {
      if (!(error instanceof AccountRequestError && [401, 403, 404, 410].includes(error.status))) {
        if (resume) throw error;
        return;
      }
      item.status = "stopped";
      delete item.pending;
    }
    if (item.status === "stopped") items = items.filter((x) => x !== item);
  }
  async function reconcile(account: WatchAccount | null) {
    const before = JSON.stringify(items);
    items = items.filter((item) => Date.parse(item.expiresAt) > Date.now());
    for (const id of workers.keys()) {
      if (
        !account ||
        !items.some((item) => item.watchId === id && matches(item, account) && item.status === "watching")
      )
        stopWorker(id);
    }
    if (active && !paused && account) {
      await Promise.all(
        items
          .filter((item) => matches(item, account))
          .map(async (item) => {
            if (item.status === "watching") run(item, account);
            else await reconcileItem(item, account);
          }),
      );
    }
    if (before !== JSON.stringify(items)) await save();
  }
  async function execute(raw: unknown) {
    const input = command.parse(raw);
    const stamp = generation;
    const account = await capture();
    if (
      !active ||
      paused ||
      stamp !== generation ||
      !account ||
      ("account" in input && input.account !== account.key)
    )
      throw new Error("Watch account unavailable.");
    const owned = items.filter(
      (item) =>
        matches(item, account) && Date.parse(item.expiresAt) > Date.now() && item.status !== "stopped",
    );
    if (input.action === "locate") {
      // A Live event can identify a watch, never a local session or a URL.
      const item = owned.find(w => w.watchId === input.watchId && w.teamId === input.teamId &&
        w.provider === input.provider && !w.independent && w.status === "watching");
      const worker = item && workers.get(item.watchId);
      if (!item || !worker || account.owner.ownerUserId !== input.ownerId || account.handle !== input.handle ||
          account.owner.audience !== input.audience || !await worker.canOpen(input.revision, input.ref, input.probe))
        return { managed: false };
      if (input.probe) return { managed: true };
      const session = await deps.store.getSession(item.sessionId);
      if (!session || managedProvider(session, account.owner) !== item.provider ||
          stamp !== generation || workers.get(item.watchId) !== worker || !worker.online())
        return { managed: false };
      return { managed: true, sessionId: session.id, title: session.title };
    }
    if (input.action === "hook") {
      for (const item of owned)
        if (item.independent && item.sessionId === input.sessionId && item.provider === input.provider)
          workers.get(item.watchId)?.hook(input.state);
      return {};
    }
    if (input.action === "list") {
      const choices = (await deps.store.sessionShells({ localOwnerOnly: true })).flatMap((s) => {
        const provider = managedProvider(s, account.owner);
        return provider ? [{ id: s.id, provider, title: s.title }] : [];
      });
      if (stamp !== generation) throw new Error("Watch account changed.");
      return {
        account: account.key,
        ownerId: account.owner.ownerUserId,
        workspaceId: account.owner.teamId,
        choices,
        watches: owned.map(
          ({ watchId, sessionId, independent, provider, status, frequency, grants, expiresAt }) => ({
            watchId,
            sessionId,
            independent,
            provider,
            status,
            frequency,
            grants,
            expiresAt,
            online: workers.get(watchId)?.online() ?? false,
          }),
        ),
      };
    }
    if (input.action === "start") {
      if (
        items.length >= 100 ||
        owned.length >= 12 ||
        owned.some((x) => x.sessionId === input.sessionId && x.independent === !!input.provider)
      )
        throw new Error("Already watching this thread or too many watches.");
      if (
        (input.grants.progress && input.frequency !== "frequent") ||
        (input.grants.answer && !input.grants.questions) ||
        (input.provider && Object.values(input.grants).some(Boolean))
      )
        throw new Error("Check Watch permissions.");
      const teamId = await account.workspace();
      if (input.teamId && input.teamId !== teamId) throw new Error("Select this workspace first.");
      const session = input.provider ? null : await deps.store.getSession(input.sessionId);
      const source = input.provider ?? (session && managedProvider(session, account.owner));
      if (!source || stamp !== generation) throw new Error("This local thread is unavailable.");
      // A completion predating consent is useful status, not a new notification.
      const latest = session && (await deps.store.latestTurnForSession(session.id));
      if (stamp !== generation) throw new Error("Watch account changed.");
      const activity =
        latest && (latest.status === "completed" || latest.status === "failed")
          ? activityId(latest.status, latest.id)
          : undefined;
      const watchId = randomUUID();
      const title = input.grants.title
        ? session?.title
            .replace(/[\p{Cc}\p{Cf}]/gu, " ")
            .trim()
            .slice(0, 100)
        : null;
      const result = await account.channel(teamId)({
        op: "register",
        watchId,
        requestId: randomUUID(),
        publicKey: deps.installation.publicKey,
        provider: source,
        frequency: input.frequency,
        grants: input.grants,
        ...(title && { title }),
      });
      if (result.status !== "watching") throw new Error("Watch unavailable.");
      const item: Binding = {
        watchId,
        account: account.key,
        credential: account.credential,
        teamId,
        provider: source,
        sessionId: input.sessionId,
        independent: !!input.provider,
        activity,
        grants: input.grants,
        frequency: input.frequency,
        expiresAt: result.expiresAt,
        status: "watching",
      };
      if (stamp !== generation) {
        item.status = "stopped";
        item.pending = "stop";
      }
      items.push(item);
      await save();
      if (stamp !== generation) throw new Error("Watch account changed.");
      run(item, account);
      return { watchId, status: item.status };
    }
    const targets =
      "watchId" in input
        ? owned.filter((x) => x.watchId === input.watchId)
        : owned.filter((x) =>
            input.action === "pause-all"
              ? x.status === "watching"
              : x.status === "paused" && x.pausedByService,
          );
    if (!targets.length && "watchId" in input) throw new Error("This watch is unavailable.");
    const op =
      input.action === "pause-all" ? "pause" : input.action === "resume-all" ? "resume" : input.action;
    // Withdraw local authority for the whole selection before doing any network I/O.
    // A failed pause or stop must survive a restart and can only narrow access.
    for (const item of targets) {
      stopWorker(item.watchId);
      if (op === "resume") continue;
      item.status = op === "stop" ? "stopped" : "paused";
      item.pending = op;
      item.pausedByService = input.action === "pause-all";
    }
    await save();
    const results = await Promise.allSettled(
      targets.map((item) => reconcileItem(item, account, op === "resume")),
    );
    await save();
    if (stamp !== generation || results.some((x) => x.status === "rejected"))
      throw new Error("Could not resume this watch.");
    return { action: op, count: targets.length, pending: targets.filter((item) => item.pending).length };
  }
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  function suspend() {
    generation++;
    paused = true;
    for (const id of workers.keys()) stopWorker(id);
  }
  const refresh = () =>
    serial(async () => {
      if (!active || paused || !items.length) return;
      const stamp = generation;
      const account = await capture();
      if (stamp === generation) await reconcile(account);
    }).catch(() => {});
  return {
    async start() {
      try {
        items = records.parse(JSON.parse(await readFile(file, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      active = true;
      unsubscribe = deps.listen((event) => {
        for (const worker of workers.values()) worker.observe(event);
      });
      timer = setInterval(() => void refresh(), 20_000);
      timer.unref();
      void refresh();
    },
    suspend,
    resume() {
      paused = false;
      void refresh();
    },
    async close() {
      active = false;
      suspend();
      clearInterval(timer);
      unsubscribe?.();
      await tail;
    },
    canAskCodex(sessionId: string) {
      return active && !paused && items.some(item =>
        !item.independent && item.provider === "codex" && item.sessionId === sessionId &&
        item.status === "watching" && item.grants.questions && item.grants.answer &&
        Date.parse(item.expiresAt) > Date.now() && workers.get(item.watchId)?.online() === true,
      );
    },
    settings: (input: unknown) => serial(() => execute(input)),
  };
}
