import type { CliCommandDefinition } from "./command-registry";

const LIVE_FILTERS = {
  teamId: "string", type: "string", thread: "string", channel: "string",
  agent: "string", person: "string", task: "string", mode: "string",
} as const;

export const LIVE_COMMANDS: CliCommandDefinition[] = [
  {
    name: "live",
    usage: "openpond live [--account <handle>] [--team-id <id>] [--mode needs|agents|messages|tasks|local]",
    usages: [
      "Interactive signed-in workspace feed with authorized content. Arrows select, Enter expands, Esc collapses, R replies, Q quits.",
      "Filter with --type <event> --thread <id> --channel <id> --agent <id> --person <id> --task <id>.",
    ],
    optionSchema: LIVE_FILTERS,
    handler: async context => (await import("./live-command")).runLiveCommand(context),
  },
  {
    name: "events",
    usage: "openpond events <subscribe|watch|pause|resume|unwatch|publish> [--account <handle>] [--team-id <id>]",
    usages: [
      "openpond events subscribe --jsonl [--after <cursor>] [--content] [--mode needs|agents|messages|tasks|local]",
      "Filter with --type <event> --thread <id> --channel <id> --agent <id> --person <id> --task <id>.",
      "openpond events watch --request-id <uuid> --yes [--json]  Permit this key to publish private progress for 24 hours.",
      "openpond events publish agent.progress --thread <id> --request-id <uuid> --stdin [--json]  Read a JSON summary.",
      "openpond events <pause|resume> --thread <id> --request-id <uuid> --yes [--json]  Pause or resume private progress.",
      "openpond events unwatch --thread <id> --request-id <uuid> --yes [--json]  Stop private publication.",
    ],
    optionSchema: {
      ...LIVE_FILTERS, after: "string", content: "boolean", jsonl: "boolean",
      requestId: "string", yes: "boolean", stdin: "boolean",
    },
    handler: async context => (await import("./live-command")).runLiveCommand(context),
  },
];
