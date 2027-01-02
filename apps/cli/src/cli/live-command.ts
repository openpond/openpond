import { once } from "node:events";
import { LiveError, OpenPondLiveClient, liveModes, type LiveQuery } from "@openpond/cloud";
import { z } from "zod";
import { selectedTaskWorkspace } from "./account-context";
import type { CliCommandContext } from "./command-registry";
import { CliUsageError, optionValues } from "./common/args";
import { displayJson } from "./common/display-json";
import { parseBooleanOption } from "./common/options";

const payload = z.strictObject({ summary: z.string() });
const filterNames = ["mode", "type", "thread", "channel", "agent", "person", "task"];
const failure = (message: string, exitCode: number) => Object.assign(new Error(message), { exitCode });

function usage(): never {
  throw new CliUsageError("Check openpond live --help or openpond events --help. Use one value per option.");
}

async function readMilestone() {
  if (process.stdin.isTTY) throw new CliUsageError("Pipe one JSON object containing only summary to stdin.");
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > 8192) throw new CliUsageError("The milestone must fit in 8 KiB.");
    chunks.push(bytes);
  }
  try {
    return payload.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
  } catch {
    throw new CliUsageError("Supply a JSON object containing only a summary string.");
  }
}

async function subscribe(client: OpenPondLiveClient, query: LiveQuery) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const pipe = (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") process.exitCode = 1;
    stop();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.stdout.on("error", pipe);
  try {
    for await (const record of client.subscribe(query, {
      signal: controller.signal,
      onStatus: (state) => process.stderr.write("Live " + state + "\n"),
    })) {
      if (!process.stdout.write(displayJson(record, true) + "\n")) {
        await once(process.stdout, "drain", { signal: controller.signal }).catch(() => stop());
      }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    process.stdout.off("error", pipe);
  }
}

export async function runLiveCommand({ command, rest, options }: CliCommandContext) {
  const [action, type] = command === "live" ? ["live"] : rest;
  if (command === "live" ? rest.length : !["subscribe", "watch", "pause", "resume", "unwatch", "publish"].includes(action)) usage();
  const interactive = command === "live";
  const reading = interactive || action === "subscribe";
  const allowed = new Set(["account", "home", "apiBaseUrl", "baseUrl", "teamId"]);
  if (reading) {
    for (const name of filterNames) allowed.add(name);
    if (!interactive) {
      if (rest.length !== 1 || !parseBooleanOption(options.jsonl)) usage();
      for (const name of ["after", "content", "jsonl"]) allowed.add(name);
    } else if (!process.stdout.isTTY || !process.stdin.isTTY) {
      throw new CliUsageError("Live needs an interactive terminal. For scripts use openpond events subscribe --jsonl.");
    }
  } else {
    allowed.add("json");
    allowed.add("requestId");
    if (action !== "watch") allowed.add("thread");
    if (action === "publish") {
      allowed.add("stdin");
      if (type !== "agent.progress" || rest.length !== 2 || !parseBooleanOption(options.stdin)) usage();
    } else {
      allowed.add("yes");
      if (rest.length !== 1 || !parseBooleanOption(options.yes)) usage();
    }
    if (!z.uuid().safeParse(options.requestId).success || (action !== "watch" && !options.thread)) usage();
  }
  for (const key of Object.keys(options)) {
    if (!allowed.has(key) || optionValues(options, key).length > 1) usage();
  }
  const mode = z.enum(liveModes).optional().safeParse(options.mode);
  if (!mode.success) usage();
  const workspace = await selectedTaskWorkspace(options).catch(() => {
    throw failure("Check the signed-in account and choose an active workspace with --team-id. See openpond account context.", 4);
  });
  try {
    const client = new OpenPondLiveClient({
      apiKey: workspace.client.apiKey,
      baseUrl: workspace.client.apiRootUrl,
      teamId: workspace.teamId,
    });
    if (reading) {
      const filters: LiveQuery = {
        ...Object.fromEntries(filterNames.concat("after").flatMap((key) =>
          options[key] === undefined ? [] : [[key, options[key]]])),
        mode: mode.data,
        content: interactive || parseBooleanOption(options.content),
      };
      if (interactive) {
        const { runTerminal } = await import("./live-terminal");
        await runTerminal(client, filters, workspace.teamName, workspace.account.baseUrl);
      } else await subscribe(client, filters);
      return;
    }
    const requestId = String(options.requestId);
    const thread = String(options.thread);
    const manage = { thread, requestId };
    let receipt;
    switch (action) {
      case "watch": receipt = await client.watch({ requestId }); break;
      case "pause": receipt = await client.pauseWatch(manage); break;
      case "resume": receipt = await client.resumeWatch(manage); break;
      case "unwatch": receipt = await client.unwatch(manage); break;
      case "publish":
        receipt = await client.publish({ ...manage, type: "agent.progress", ...await readMilestone() });
        break;
      default: return usage();
    }
    console.log(displayJson(receipt, parseBooleanOption(options.json)));
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    if (error instanceof LiveError) {
      throw failure(error.message, {
        invalid: 2, revoked: 4, stale: 5, rate_limit: 6, unavailable: 6, protocol: 7,
      }[error.code]);
    }
    throw failure("Live operation failed. Verify the receipt before retrying with the same request ID.", 6);
  }
}
