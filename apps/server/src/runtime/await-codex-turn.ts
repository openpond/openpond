import type { CodexAppServerClient } from "@openpond/codex-provider";
import { setTimeout as delay } from "node:timers/promises";

export class CodexTurnSettlementError extends AggregateError {}

export function codexStartupSignal(interruption: AbortSignal, timeoutMs?: number): AbortSignal | undefined {
  return timeoutMs === undefined ? undefined : AbortSignal.any([interruption, AbortSignal.timeout(timeoutMs)]);
}

export function codexStartupError(error: unknown, signal?: AbortSignal): unknown {
  if (error === signal?.reason && error instanceof DOMException && error.name === "TimeoutError") {
    return new Error("Codex startup timed out. Check whether the configured MCP servers are reachable, then retry the automation.", { cause: error });
  }
  return error;
}

export async function startCodexTurn(
  client: Pick<CodexAppServerClient, "startTurn" | "stopAndWait">,
  params: Parameters<CodexAppServerClient["startTurn"]>[0],
  signal?: AbortSignal,
  stop?: () => Promise<void>,
): ReturnType<CodexAppServerClient["startTurn"]> {
  try {
    return await client.startTurn(params, signal);
  } catch (error) {
    if (!signal?.aborted || error !== signal.reason) throw error;
    const failure = codexStartupError(error, signal);
    try {
      await (stop ? stop() : client.stopAndWait());
    } catch (cleanupError) {
      throw new CodexTurnSettlementError([failure, cleanupError], `${String(failure)} Codex shutdown could not be confirmed.`);
    }
    throw failure;
  }
}

export function codexGoalObjective(prompt: string): string | undefined {
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(prompt.trim());
  if (!match) return undefined;
  const objective = match[1]?.trim();
  if (!objective || objective.length > 4_000) throw new Error("Enter a Codex goal of 1 to 4,000 characters.");
  return objective;
}

export async function startCodexTurnWithGoal(
  client: Pick<CodexAppServerClient, "startTurn" | "stopAndWait" | "getThreadGoal" | "setThreadGoal">,
  goal: string | undefined,
  params: Parameters<CodexAppServerClient["startTurn"]>[0],
  signal?: AbortSignal,
  stop?: () => Promise<void>,
) {
  if (!goal) return startCodexTurn(client, params, signal, stop);
  const { goal: current } = await client.getThreadGoal(params.threadId);
  if (current && current.status !== "complete") throw new Error("Clear the current Codex goal before starting another.");
  // A paused goal cannot start its own turn ahead of this request. Start using
  // the chat's selected sandbox and approval policy, then let Codex continue it.
  signal?.throwIfAborted();
  await client.setThreadGoal(params.threadId, { objective: goal, status: "paused" });
  const turn = await startCodexTurn(client, params, signal, stop);
  try {
    signal?.throwIfAborted();
    const { goal: installed } = await client.getThreadGoal(params.threadId);
    if (installed?.objective !== goal) throw new Error("The Codex goal changed before it could start.");
    if (installed.status === "paused") await client.setThreadGoal(params.threadId, { status: "active" });
    return turn;
  } catch (error) {
    await (stop ? stop() : client.stopAndWait());
    throw error;
  }
}

/** A failed observer must settle the producer before its evidence is sealed. */
export async function awaitCodexTurn(input: {
  client: Pick<CodexAppServerClient, "waitForTurn" | "stopAndWait">;
  turnId: string;
  signal: AbortSignal;
  timeoutMs?: number;
  stop?: () => Promise<void>;
  flush?: () => Promise<void>;
}): Promise<void> {
  let onAbort!: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(input.signal.reason ?? new Error("Turn interrupted."));
    input.signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    input.signal.throwIfAborted();
    // Interactive turns run until completion or cancellation. Evaluation owners
    // supply a bounded nativeTimeoutMs, which must still be enforced.
    await Promise.race([input.client.waitForTurn(input.turnId, input.timeoutMs ?? 0), interrupted]);
  } catch (error) {
    const failures: unknown[] = [error];
    try {
      await (input.stop ? input.stop() : input.client.stopAndWait());
    } catch (cleanupError) {
      failures.push(cleanupError);
    }
    try {
      await input.flush?.();
    } catch (retentionError) {
      failures.push(retentionError);
    }
    if (failures.length > 1) {
      throw new CodexTurnSettlementError(failures, failures.map(failure =>
        failure instanceof Error ? failure.message : String(failure)).join("; "));
    }
    throw error;
  } finally {
    input.signal.removeEventListener("abort", onAbort);
  }
}

export async function awaitCodexGoalSettled(
  client: Pick<CodexAppServerClient, "getThreadGoal" | "readThreadStatus" | "stopAndWait">,
  threadId: string,
  objective: string,
  signal: AbortSignal,
) {
  try {
    while (!signal.aborted) {
      const { goal } = await client.getThreadGoal(threadId);
      if (goal && goal.objective !== objective) return;
      if (goal?.status !== "active" && await client.readThreadStatus(threadId, signal) !== "active") return;
      await delay(1_000, undefined, { signal });
    }
    signal.throwIfAborted();
  } catch (error) {
    await client.stopAndWait();
    throw error;
  }
}
