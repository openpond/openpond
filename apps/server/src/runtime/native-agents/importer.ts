import { access } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  collectorDirectory,
  collectorMachineId,
  collectorStatus,
  controlCollector,
  discoverSources,
  setCollectorSchedule,
  type NativeSource,
} from "@openpond/evals/native-conversations";
import { readProvidersFile } from "../../openpond/provider-settings.js";
import { nativeTerminalCommand } from "./terminal-command.js";
import { finishUploadPicker, readUploadPicker, retainedUploadConnection, uploadConversationPage, saveUploadSelection } from "./importer-selection.js";

const Line = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\r\n\0]/u.test(value), "Use a single-line value.");
const Setup = z
  .object({
    sourceInstanceId: Line,
    teamId: Line,
    projectId: Line,
    accountBaseUrl: z.string().url(),
    apiBaseUrl: z.string().url(),
    range: z.enum(["day", "week", "all"]),
  })
  .strict();
const Request = z
  .object({
    command: z.enum([
      "inventory",
      "conversations",
      "upload",
      "status",
      "stop",
      "sync",
      "schedule",
      "connect",
      "reconnect",
      "pause",
      "resume",
      "disconnect",
    ]),
    connectionId: Line.optional(),
    setup: Setup.optional(),
    schedule: z.discriminatedUnion("frequency", [
      z.object({ frequency: z.literal("hourly") }).strict(),
      z.object({ frequency: z.literal("cron"), expression: z.string().min(1).max(512) }).strict(),
      z.object({ frequency: z.literal("daily"), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u) }).strict(),
      z.object({ frequency: z.literal("weekly"), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u), day: z.number().int().min(0).max(6) }).strict(),
    ]).nullable().optional(),
    query: z.string().max(500).optional(),
    range: z.enum(["day", "week", "all"]).optional(),
    offset: z.number().int().min(0).max(10_000).optional(),
    recentOnly: z.boolean().optional(),
    refresh: z.boolean().optional(),
    sessionKeys: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(10_000).optional(),
  })
  .strict();

type QueueConnectionRead = <T>(read: () => Promise<T>) => Promise<T>;

async function discover(storeDir: string, directory: string) {
  const settings = await readProvidersFile(join(storeDir, "providers.json"));
  const locations: Partial<Record<NativeSource["source"], string>> = {};
  for (const [source, provider] of [
    ["codex", "codex"],
    ["claude_code", "claude-code"],
    ["opencode", "opencode"],
    ["grok_build", "grok-build"],
  ] as const) {
    const home = settings.providers[provider]?.sourceHome;
    if (home)
      locations[source] = source === "opencode" ? join(home, "opencode") : home;
  }
  return discoverSources({
    machineId: await collectorMachineId(directory),
    locations,
  });
}

/** Shared CLI state and quoted setup commands; reading inventory never starts collection. */
export async function handleNativeImporter(
  payload: unknown, storeDir: string, signal?: AbortSignal, queueConnectionRead: QueueConnectionRead = read => read(),
) {
  const { command, connectionId, setup, schedule, query, range, offset, sessionKeys, recentOnly, refresh } = Request.parse(payload);
  const directory = collectorDirectory();
  if (command === "inventory") {
    const [sources, collector] = await Promise.all([
      discover(storeDir, directory),
      collectorStatus(directory),
    ]);
    const cli = process.env.OPENPOND_COLLECTOR_CLI;
    const executable = process.env.OPENPOND_COLLECTOR_EXECUTABLE;
    const statusCommand = nativeTerminalCommand(
      cli && executable ? executable : "openpond",
      [
        ...(cli && executable ? [cli] : []),
        "import",
        "status",
        "--collector-dir",
        directory,
      ],
      cli && executable ? { ELECTRON_RUN_AS_NODE: "1" } : {},
    );
    return { sources, collector, directory, statusCommand };
  }
  if (command === "status") return collectorStatus(directory);
  if (command === "conversations") {
    const { connection, metadata } = await queueConnectionRead(() => {
      signal?.throwIfAborted();
      return readUploadPicker(directory, connectionId);
    });
    const page = await uploadConversationPage(connection, { query, range, offset, recentOnly, refresh, signal, metadata });
    signal?.throwIfAborted();
    await queueConnectionRead(() => {
      signal?.throwIfAborted();
      return finishUploadPicker(directory, connection, metadata);
    });
    return page;
  }
  if (
    [
      "sync",
      "upload",
      "schedule",
      "connect",
      "reconnect",
      "pause",
      "resume",
      "disconnect",
    ].includes(command)
  ) {
    const cli = process.env.OPENPOND_COLLECTOR_CLI;
    const executable = process.env.OPENPOND_COLLECTOR_EXECUTABLE;
    if (!cli || !executable)
      throw new Error(
        "The bundled Importer is unavailable. Install the OpenPond CLI to connect a source.",
      );
    await Promise.all([access(cli), access(executable)]);
    const environment = {
      ELECTRON_RUN_AS_NODE: "1",
      ...(process.env.OPENPOND_HOME
        ? { OPENPOND_HOME: process.env.OPENPOND_HOME }
        : {}),
    };
    if (command === "schedule") {
      if (!connectionId || schedule === undefined) throw new Error("Select a source and its continual import setting.");
      return setCollectorSchedule({ directory, executable, args: [cli], environment }, connectionId, schedule);
    }
    if (command === "upload") {
      const retained = await retainedUploadConnection(directory, connectionId);
      if (retained.state !== "active") throw new Error("Resume or reconnect this source before uploading.");
      if ((await collectorStatus(directory)).running) throw new Error("Cancel or finish the running import before choosing conversations.");
      if (!sessionKeys) throw new Error("Select at least one conversation to upload.");
      const file = await saveUploadSelection(directory, retained, sessionKeys);
      return { command: nativeTerminalCommand(executable, [cli, "import", "sync", retained.id, "--selection-file", file, "--collector-dir", directory], environment) };
    }
    if (command === "sync") {
      const status = await collectorStatus(directory);
      if (!status.connections.some(item => item.state === "active" && (!connectionId || item.id === connectionId)))
        throw new Error("Connect or resume a source before importing.");
      if (!status.connections.some(item => item.state === "active" && (!connectionId || item.id === connectionId) && item.selectedConversations !== 0)) throw new Error("Choose conversations before starting an upload.");
      return { command: nativeTerminalCommand(executable, [cli, "import", "sync", ...(connectionId ? [connectionId] : []), "--collector-dir", directory], environment) };
    }
    if (command !== "connect") {
      const retained = (await collectorStatus(directory)).connections.find(
        (item) => item.id === connectionId,
      );
      if (!retained) throw new Error("Select a retained Importer connection.");
      if (command !== "reconnect" && retained.state === "disconnected")
        throw new Error("Reconnect this source before changing its state.");
      return {
        command: nativeTerminalCommand(
          executable,
          [
            cli,
            "import",
            command,
            retained.id,
            "--collector-dir",
            directory,
          ],
          environment,
        ),
      };
    }
    const args = [cli, "import", "connect", "--collector-dir", directory];
    if (setup) {
      const source = (await discover(storeDir, directory)).find(
        (item) => item.instanceId === setup.sourceInstanceId,
      );
      if (!source?.available || !source.capabilities.history)
        throw new Error(
          "The selected source is unavailable. Refresh and select its exact installation.",
        );
      args.push(
        "--source",
        source.source,
        "--source-path",
        source.root,
        "--team",
        setup.teamId,
        "--project",
        setup.projectId,
        "--base-url",
        setup.accountBaseUrl,
        "--api-base-url",
        setup.apiBaseUrl,
        "--range",
        setup.range,
      );
    }
    return { command: nativeTerminalCommand(executable, args, environment) };
  }
  return controlCollector(directory, "stop");
}
