import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { RuntimeEvent } from "@openpond/contracts";
import { managedThread, type ManagedDeps, type Update } from "./managed.js";
import { grantsSchema, provider, type WatchAccount, type WatchResponse } from "./wire.js";

export const binding = z
  .object({
    watchId: z.string().uuid(),
    account: z.string(),
    credential: z.string(),
    teamId: z.string().min(1),
    provider,
    sessionId: z.string().min(1).max(512),
    independent: z.boolean(),
    grants: grantsSchema,
    frequency: z.enum(["important", "frequent"]),
    expiresAt: z.string().datetime(),
    status: z.enum(["watching", "paused", "stopped"]),
    pending: z.enum(["pause", "stop"]).optional(),
    pausedByService: z.boolean().optional(),
  })
  .strict();
export type Binding = z.infer<typeof binding>;
export function subscription(
  deps: ManagedDeps,
  item: Binding,
  account: WatchAccount,
  hooks: {
    verify(): Promise<boolean>;
    sync(status: Binding["status"], revoke?: boolean): Promise<void>;
  },
) {
  const thread = item.independent
    ? undefined
    : managedThread(deps, account.owner, item.sessionId, item.provider, item.grants);
  const call = account.channel(item.teamId);
  const { watchId } = item;
  const closed = new AbortController();
  let sleeping: AbortController | undefined;
  let listening: AbortController | undefined;
  let connected = false;
  let fresh = true;
  let external: Update = { state: "idle" };
  let lastState: Update | undefined;
  let lastProgress = 0;
  const current = () =>
    !closed.signal.aborted && Date.parse(item.expiresAt) > Date.now() && item.status === "watching";
  function wake() {
    fresh = true;
    sleeping?.abort();
    listening?.abort();
  }
  const snapshot = () => (thread ? thread.snapshot() : Promise.resolve(external));
  async function run() {
    let status: WatchResponse | undefined;
    let retry = 1000;
    while (!closed.signal.aborted && Date.parse(item.expiresAt) > Date.now()) {
      try {
        if (!(await hooks.verify()) || closed.signal.aborted) break;
        if (!status) {
          const info = await call({ op: "status", watchId }, closed.signal);
          if (info.status === "stopped") {
            await hooks.sync("stopped");
            break;
          }
          status = await call(
            { op: "open", watchId, requestId: randomUUID(), previousEpoch: info.epoch },
            closed.signal,
          );
          fresh = true;
          lastState = undefined;
        }
        if (status.status !== "watching") {
          await hooks.sync(status.status);
          break;
        }
        if (!current() || !status.epoch) break;
        const epoch = status.epoch;
        if (fresh) {
          fresh = false;
          const next = await snapshot();
          if (!next) {
            await hooks.sync("stopped", true);
            break;
          }
          if (!current()) break;
          const state: Update =
            next.state === "progress" && (item.frequency !== "frequent" || Date.now() - lastProgress < 5100)
              ? { state: "running", turnRef: next.turnRef }
              : next;
          if (
            ((state === next && next.state === "progress") ||
              JSON.stringify(state) !== JSON.stringify(lastState)) &&
            !(state !== next && lastState?.state === "progress" && lastState.turnRef === next.turnRef)
          ) {
            status = await call(
              { op: "state", watchId, requestId: randomUUID(), epoch, seq: status.seq + 1, ...state },
              closed.signal,
            );
            if (status.status !== "watching" || status.epoch !== epoch) {
              await hooks.sync(status.status);
              break;
            }
            lastState = state;
            connected = true;
            if (state.state === "progress") lastProgress = Date.now();
          }
        }
        if (fresh || !current()) continue;
        const poll = new AbortController();
        listening = poll;
        const info = await call(
          { op: "listen", watchId, epoch },
          AbortSignal.any([closed.signal, poll.signal]),
        ).catch((error) => {
          if (poll.signal.aborted) return null;
          throw error;
        });
        listening = undefined;
        if (!info) continue;
        // A sleeping provider or missed event must not keep a deleted thread alive.
        if (thread && !info.command && !(await thread.snapshot())) {
          await hooks.sync("stopped", true);
          break;
        }
        if (!current()) break;
        if (info.status !== "watching") {
          await hooks.sync(info.status);
          break;
        }
        if (info.epoch !== epoch) break;
        retry = 1000;
        connected = true;
        const command = info.command;
        if (
          command &&
          thread &&
          command.watchId === watchId &&
          command.epoch === epoch &&
          command.revision === status.revision &&
          info.revision === status.revision &&
          (await hooks.verify())
        ) {
          // A phone or web client can revoke this watch while a command is in flight.
          const checked = await call({ op: "status", watchId }, closed.signal);
          if (checked.status !== "watching" || checked.epoch !== epoch || checked.revision !== command.revision) {
            status = checked;
            fresh = true;
            lastState = undefined;
            if (checked.epoch !== epoch) break;
            continue;
          }
          const reply = await thread.command(command, current).catch(() => ({ ok: false }));
          if (!current() || Date.parse(command.expiresAt) <= Date.now()) continue;
          status = await call(
            { op: "respond", watchId, epoch, requestId: command.requestId, revision: command.revision, ...reply },
            closed.signal,
          );
          if (status.revision !== info.revision) lastState = undefined;
          fresh = true;
          continue;
        }
        if (status.revision !== info.revision) {
          lastState = undefined;
          fresh = true;
        }
        status = info;
      } catch (error) {
        if (closed.signal.aborted) break;
        connected = false;
        listening = undefined;
        if (error instanceof Error && "status" in error && [401, 403, 404, 410].includes(Number(error.status))) {
          await hooks.sync("stopped");
          break;
        }
        status = undefined;
        sleeping = new AbortController();
        await delay(retry, undefined, { signal: AbortSignal.any([closed.signal, sleeping.signal]) }).catch(
          () => {},
        );
        retry = Math.min(30_000, 2 * retry);
      }
    }
    connected = false;
  }
  return {
    run,
    close() {
      closed.abort();
    },
    online: () => connected && current(),
    hook(state: Update["state"]) {
      if (!item.independent || !current()) return;
      if (state === "running") external = { state, turnRef: randomUUID() };
      else if (state === "question") external = { state, turnRef: external.turnRef ?? randomUUID() };
      else if (state === "progress") {
        if (item.frequency !== "frequent" || Date.now() - lastProgress < 5100) return;
        external = { state, turnRef: external.turnRef ?? randomUUID() };
      } else external = { state };
      wake();
    },
    observe(event: RuntimeEvent) {
      if (!thread || event.sessionId !== item.sessionId) return;
      if (event.name === "tool.started" || event.name === "tool.completed") {
        thread.observe(event);
        if (item.frequency !== "frequent" || Date.now() - lastProgress < 5100) return;
      } else if (
        ![
          "session.updated",
          "session.closed",
          "turn.started",
          "turn.completed",
          "turn.failed",
          "turn.interrupted",
          "approval.requested",
          "approval.resolved",
        ].includes(event.name)
      )
        return;
      wake();
    },
  };
}
