import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveOpenPondHome, storagePaths } from "@openpond/persistence";
import { CliUsageError, optionValues } from "./common/args";
import { parseBooleanOption } from "./common/options";
import { createLocalAuthenticatedRequest } from "./training";
import { watchService } from "./watch-service";

async function runtime() {
  const folder = storagePaths(resolveOpenPondHome()).runtime;
  const read = async (name: string) => JSON.parse(await readFile(path.join(folder, name), "utf8"));
  try {
    const [endpoint, lock] = await Promise.all([read("endpoint.json"), read("server-owner.lock")]);
    const url = new URL(endpoint.url);
    if (
      endpoint.schemaVersion !== "openpond.runtimeEndpoint.v1" ||
      endpoint.pid !== lock.pid ||
      !Number.isSafeInteger(lock.pid) ||
      lock.pid < 1 ||
      !endpoint.serverId ||
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      !url.port ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw Error();
    process.kill(lock.pid, 0);
    const request = await createLocalAuthenticatedRequest(url.origin, { timeoutMs: 30_000 });
    return async (data: unknown, signal?: AbortSignal) => {
      const response = await request(new URL("/v1/watch", url), {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok)
        throw new Error("Watch unavailable. Check the active account, workspace and thread in Settings.");
      return await response.json();
    };
  } catch {
    throw new Error("Start OpenPond Desktop or the OpenPond service for this home first.");
  }
}

export async function locateWatch(input: {
  ownerId: string; teamId: string; audience: string; handle: string;
  provider: string; watchId: string; revision: number; ref: string;
}, signal: AbortSignal) {
  const send = await runtime();
  const result = await send({ ...input, action: "locate", probe: false }, signal);
  if (result?.managed === true && typeof result.sessionId === "string" &&
      /^[a-zA-Z0-9_-]{1,512}$/.test(result.sessionId) && typeof result.title === "string")
    return { id: result.sessionId, title: result.title };
}

// Provider hooks are untrusted. Drop everything except the native ID and a known state.
// Never return content or a control decision to the provider, even on hook failure.
async function hook(provider: string, argument?: string) {
  const chunks: Buffer[] = [];
  let size = 0;
  if (argument === undefined) {
    if (process.stdin.isTTY) return;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 262144) return;
      chunks.push(Buffer.from(chunk));
    }
  }
  const event = JSON.parse(argument ?? Buffer.concat(chunks).toString("utf8"));
  const notify = provider === "codex" && event.type === "agent-turn-complete";
  const sessionId = notify ? event["thread-id"] : event.session_id;
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > 512) return;
  const name = event.hook_event_name;
  const state =
    notify || name === "Stop"
      ? "completed"
      : name === "UserPromptSubmit"
        ? "running"
        : name === "PermissionRequest" ||
            (name === "Notification" && event.notification_type === "permission_prompt") ||
            (name === "PreToolUse" && event.tool_name === "AskUserQuestion")
          ? "question"
          : name === "PostToolUse"
            ? "progress"
            : name === "StopFailure"
              ? "failed"
              : name === "SessionEnd"
                ? "idle"
                : null;
  if (state) await (await runtime())({ action: "hook", provider, sessionId, state });
}

const usage = () => {
  throw new CliUsageError(
    "Check openpond watch --help. Use --questions with --answer and --frequent with --progress. External sessions support alerts only.",
  );
};
export async function runWatch(options: Record<string, string | boolean>, rest: string[]) {
  const [action, target] = rest;
  const provider = options.provider;
  if (provider !== undefined && provider !== "codex" && provider !== "claude") return usage();
  if (action === "hook") {
    if (!provider || rest.length > (provider === "codex" ? 2 : 1)) return usage();
    await hook(provider, target).catch(() => {});
    return;
  }
  const start = action === "start";
  const allowed = [
    "home",
    "json",
    ...(start
      ? [
          "teamId",
          "provider",
          "frequent",
          "title",
          "progress",
          "questions",
          "answer",
          "view",
          "steer",
          "stopTurn",
        ]
      : []),
  ];
  if (
    Object.keys(options).some((key) => !allowed.includes(key) || optionValues(options, key).length > 1) ||
    rest.length !== (action === "list" ? 1 : 2) ||
    !["list", "start", "pause", "resume", "stop", "service"].includes(action)
  )
    return usage();
  const flag = (key: string) => parseBooleanOption(options[key]);
  const grants = {
    title: flag("title"),
    progress: flag("progress"),
    questions: flag("questions"),
    answer: flag("answer"),
    view: flag("view"),
    steer: flag("steer"),
    stop: flag("stopTurn"),
  };
  if (
    (grants.progress && !flag("frequent")) ||
    (provider && Object.values(grants).some(Boolean)) ||
    (grants.answer && !grants.questions)
  )
    return usage();
  if (action === "service" && target !== "pause" && target !== "resume") {
    console.log(JSON.stringify(await watchService(target), null, flag("json") ? 0 : 2));
    return;
  }
  const send = await runtime();
  const { account, ...list } = await send({ action: "list" });
  const result =
    action === "list"
      ? list
      : await send({
          account,
          action: action === "service" ? target + "-all" : action,
          ...(start
            ? {
                sessionId: target,
                teamId: options.teamId,
                provider,
                grants,
                frequency: flag("frequent") ? "frequent" : "important",
              }
            : action === "service"
              ? {}
              : { watchId: target }),
        });
  console.log(JSON.stringify(result, null, flag("json") ? 0 : 2));
}
