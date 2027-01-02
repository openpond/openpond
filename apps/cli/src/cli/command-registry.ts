import { LIVE_COMMANDS } from "./live-command-definition";
import { TRAINING_COMMAND_DEFINITION } from "./training-command-definition";
import { getInstalledCliVersion } from "./common/version";
import { parseBooleanOption } from "./common/options";
import type { Command } from "./common/types";
import {
  AGENT_OPTION_SCHEMA,
  CHAT_OPTION_SCHEMA,
  PROJECT_OPTION_SCHEMA,
  SANDBOX_OPTION_SCHEMA,
  SANDBOX_TEMPLATE_OPTION_SCHEMA,
} from "./command-option-schemas";

export type CliCommandOptionKind =
  | "boolean"
  | "csv"
  | "integer"
  | "json"
  | "number"
  | "string";

export type CliCommandContext = {
  command: Command;
  options: Record<string, string | boolean>;
  rest: string[];
};

export type CliCommandDefinition = {
  name: Command;
  aliases?: Command[];
  usage: string;
  usages?: readonly string[];
  optionSchema: Record<string, CliCommandOptionKind>;
  handler: (context: CliCommandContext) => Promise<void> | void;
};

export const CLI_GLOBAL_OPTION_SCHEMA = {
  account: "string",
  apiBaseUrl: "string",
  apiBaseurl: "string",
  baseUrl: "string",
  baseurl: "string",
  chatApiBaseUrl: "string",
  chatApiBaseurl: "string",
  checkUpdate: "boolean",
  cwd: "string",
  help: "boolean",
  home: "string",
  json: "boolean",
  profile: "string",
  sandboxApiUrl: "string",
  sandboxApiurl: "string",
  tui: "boolean",
  version: "boolean",
} as const satisfies Record<string, CliCommandOptionKind>;

export const CLI_SHORT_OPTION_ALIASES: Readonly<Record<string, string>> = {
  C: "cwd",
  f: "force",
  h: "help",
  j: "json",
  v: "version",
  y: "yes",
};


const PROFILE_SDK_OPTION_SCHEMA = {
  cwd: "string",
  input: "json",
  inputFile: "string",
  json: "boolean",
  path: "string",
} as const satisfies Record<string, CliCommandOptionKind>;

export const CLI_COMMAND_REGISTRY: readonly CliCommandDefinition[] = [
  {
    name: "skills",
    usage:
      "openpond skills <install|list> --agent <codex|claude-code|opencode|cursor> [--global] [--copy] [--yes] [--dry-run] [--json]",
    optionSchema: {
      agent: "string",
      global: "boolean",
      copy: "boolean",
      yes: "boolean",
      dryRun: "boolean",
      json: "boolean",
    },
    handler: async ({ options, rest }) =>
      (await import("./skills")).runSkillsCommand(options, rest),
  },
  {
    name: "connect",
    usage: "openpond connect [--team <workspace>] [--as <name>] [--client codex|claude-code|terminal] [--connection <local-name>] [--json|--no-browser] [--resume|--cancel|--restart]",
    usages: [
      "openpond connect --client codex|claude-code --json  Show the private link, code and expiry, then wait for approval",
      "openpond connect --resume --json  Finish approval in the same home and connection",
      "openpond connect --restart  Request fresh approval after denial, expiry or confirmed web revocation",
      "openpond team guide  Read setup and recovery offline",
    ],
    optionSchema: {team:"string",as:"string",client:"string",connection:"string",noBrowser:"boolean",resume:"boolean",cancel:"boolean",restart:"boolean",access:"boolean",json:"boolean"},
    handler: async context => (await import("./team-inbox")).runInbox(context),
  },
  ...LIVE_COMMANDS,
  {
    name: "tasks",
    usage: "openpond tasks [list|show|activity] [task] [--account <handle>] [--team-id <id>] [--json]",
    usages: [
      "openpond tasks list [--scope mine|delegated] [--state open|all|assigned|in_progress|blocked|done|cancelled] [--limit 1-50] [--cursor <next>]  Read your signed-in account's tasks",
      "openpond tasks show <task>  Read one assignment and its notes",
      "openpond tasks activity <task> [--cursor <next>]  Read task events and your linked runs",
    ],
    optionSchema: { teamId: "string", scope: "string", state: "string", limit: "string", cursor: "string" },
    handler: async context => (await import("./account-tasks")).runAccountTasks(context),
  },
  {
    name: "team",
    usage: "openpond team <guide|me|bind|notice|hook|arm|disarm|who|send|status|inbox|thread|reply|agent|task|exchange|review|reviews|follow|impacts|suggest|withdraw|disconnect> [id] [--connection <local-name>] [--stdin] [--request-id <id>] [--take <delivery>] [--json]",
    usages: [
      "openpond team guide  Read the offline guide",
      "openpond team me [--contact <name>]  Check the paired tool and workspace",
      "openpond team who [name|@handle] [--cursor <next>]  Find eligible teammates in the paired workspace",
      "openpond team send @handle --stdin --request-id <id>  Propose a question for a teammate",
      "openpond team status [request-id]  Recover an interrupted proposal",
      "openpond team inbox [--cursor <next>]  List pending deliveries for this paired tool",
      "openpond team thread <root> [--cursor <next>]  Read a page of the exchange without taking deliveries",
      "openpond team thread <root> --take <delivery>  Take only the selected delivery",
      "openpond team reply <root> --stdin --request-id <id>",
      "openpond team agent send @member/contact --intent fyi|question --stdin --request-id <id> [--file-id <id> --sha256 <digest>]  Request review of one message without a task",
      "openpond team agent list [--cursor <id>]  List message receipts for this paired contact",
      "openpond team agent show <id>  Read the current message, permissions and review link",
      "openpond team agent accept <id>  Acknowledge delivery without starting work",
      "openpond team agent start <id> --request-id <id> [--pdf-output <new.pdf> --sha256 <digest>]  Consume one approved start and retrieve its verified PDF, if any",
      "openpond team agent reply <id> --stdin --request-id <id>  Send one approved linked answer",
      "openpond team task assign @handle --stdin --request-id <id>  Propose a task for a teammate",
      "openpond team task assign --from <root> --stdin --request-id <id>  Link an existing question",
      "openpond team task list [--cursor <next>]  List tasks linked to this paired tool",
      "openpond team task list --watch  Wait for unmuted assignments to this paired tool",
      "openpond team task list --watch --notify  Show clickable assignment alerts on macOS or Linux",
      "openpond team task show <task>  Check the owner and current revision",
      "openpond team task accept <task> --revision <n> --request-id <id>  Request approval to start or resume progress. No tools run",
      "openpond team task amend <task> --revision <n> --stdin --request-id <id>  Propose a revised title as requester",
      "openpond team task update <task> --revision <n> --status in_progress|blocked|done|cancelled [--stdin] --request-id <id>",
      "openpond team follow <answer> --until <ISO timestamp> [--issue <url> | --task <id>] --request-id <id>",
      "openpond team impacts [id]",
      "openpond team suggest --from <task> --to <department> [--purpose <purpose>] --stdin --request-id <id>",
      "openpond team withdraw <suggestion> --request-id <id>",
      "openpond team reviews  List pending channel questions for this paired contact",
      "openpond team reviews reply <id> --revision <n> --request-id <uuid> --stdin  Answer one authorized question",
      "openpond team review <review-id>  Open the private review link",
      "openpond team exchange start <task> --revision <n> --to @member/contact --limit <2-12> --until <UTC> --request-id <id>  Ask both owners to allow task replies",
      "openpond team exchange list [--watch]  Find mutually approved task conversations for this contact",
      "openpond team exchange <id> [--watch]  Check approvals or wait up to 15 minutes for a turn",
      "openpond team exchange take <id> --turn <n>  Reserve one authorized reply",
      "openpond team exchange reply <id> --turn <n> --request-id <id> --stdin  Send one task reply",
      "openpond team review --terminal [review-id]  Pair a separate owner-only review session",
      "openpond team bind <session-uuid>  Confirm in your own terminal",
      "openpond team notice  Root prompt hook only",
      "openpond team hook  Print optional Claude Code session hooks without installing",
      "openpond team arm  Authorize one Claude Code question reminder in a private terminal",
      "openpond team disarm  Cancel local reminder permission",
      "openpond team inbox --watch --notify  Show clickable Inbox alerts on macOS or Linux",
      "openpond team inbox --watch [--wake-once]  Print notices or confirm one Codex question reminder",
      "openpond team disconnect  Revoke the entire connection",
    ],
    optionSchema:{intent:"string",fileId:"string",sha256:"string",pdfOutput:"string",turn:"integer",limit:"integer",contact:"string",notify:"boolean",wakeOnce:"boolean",terminal:"boolean",until:"string",issue:"string",task:"string",purpose:"string",to:"string",connection:"string",access:"boolean",stdin:"boolean",requestId:"string",take:"string",cursor:"string",from:"string",revision:"integer",status:"string",watch:"boolean",json:"boolean"},
    handler: async context => (await import("./team-inbox")).runInbox(context),
  },
  {
    name: "learning",
    usage: "openpond learning schema [public-schema-name] [--json]\n  openpond learning <get|list> <kind> [id] --team-id <id> [--revision <n>] [--after-id <id>]\n  openpond learning <command|batch|publish-batch> --input-file <absolute-path> --team-id <id> [--project <id>] [--concurrency <1..4> (batch only)]",
    optionSchema: { inputFile: "string", teamId: "string", revision: "integer", afterId: "string", parentId: "string", status: "string", limit: "integer", concurrency: "integer", project: "string", json: "boolean" },
    handler: async ({ options, rest }) => (await import("./learning")).runLearningCommand(options, rest),
  },
  {
    name: "tool-learning",
    usage: "openpond tool-learning <setup|run|register|install|doctor|status|routing|configure|append|flush|episodes|episode|project|disable|enable|revoke|purge|uninstall> [installation-id] [episode-id] [--input-file <absolute-path>] [--team-id <id>] [--workspace <absolute-path>] [--client claude_code|opencode|codex|openpond] [--prompt <codex-task>] [--model <codex-model>] [--sandbox read-only|workspace-write]",
    optionSchema: { prompt: "string", model: "string", sandbox: "string", client: "string", tools: "string", allowUpload: "boolean", inputFile: "string", teamId: "string", projectId: "string", workspace: "string", environmentFile: "string", expiresAt: "string", after: "string", timeoutSec: "integer" },
    handler: async ({ options, rest }) => (await import("./tool-learning/command")).runToolLearningCommand(options, rest),
  },
  { name: "import", usage: "openpond import <connect|reconnect|discover|status|conversations|coverage|sync|schedule|cancel|pause|resume|disconnect|branches|branch|service> [id] [--source <name>] [--source-path <path>] [--range day|week|all] [--upload] [--selection-file <path>] [--query <text>] [--offset <number>] [--until <ISO-cutoff>] [--team <id>] [--project <id>] [--session <native-id>] [--leaf <uuid>] [--revision <hash>] [--continual [--daily|--weekly|--hourly|--cron <expression>] [--at HH:MM] [--on sun|mon|tue|wed|thu|fri|sat]] [--off] [--yes]",
    optionSchema: { source: "string", sourcePath: "string", range: "string", upload: "boolean", selectionFile: "string", query: "string", offset: "string", until: "string", team: "string", project: "string", session: "string", leaf: "string", revision: "string", continual: "boolean", daily: "boolean", weekly: "boolean", hourly: "boolean", cron: "string", at: "string", on: "string", off: "boolean", scheduled: "boolean", yes: "boolean", connection: "string", collectorDir: "string", json: "boolean" },
    handler: async ({options,rest}) => (await import("./import")).runImportCommand(options,rest) },
  {
    name: "datasets",
    usage: "openpond datasets <context|model-inputs|select|select-model|select-destination|new-experiment|select-experiment|rename-experiment|schema|list|read|create|save|file|validate|check-graders|check-sources|package|import|inspect-source|import-source|list-graders|read-grader|save-grader|test-grader|upload|publish|sync|pause-sync|disconnect-sync|related-chats> [id] --local [--server-url <loopback-origin>] [--input-file <path>] [--operation-id <id>] [--expected-revision <n>] [--json]\n  openpond datasets context --local [--focus-only] [--json]\n  openpond datasets model-inputs <model-id> --local [--view summary|tasks|graders] [--role training|evaluation] [--split train|validation|test|frozen_eval] [--task-id <id>] [--limit <1..100>] [--offset <n>] [--location cloud --team <id> --api-origin <origin>] [--json]\n  openpond datasets <upload|save|read|list|validate|publish|preparation> [folder|id] --team <id> --api-base-url <origin> [--operation-id <id>] [--expected-revision <n>] [--publish] [--project <id>] [--dataset-id <id>] [--input-file <path>]\n  openpond datasets add-task <dataset-id> --input-file <path> --operation-id <id> --team <id> --api-base-url <origin>\n  openpond datasets <stage-file|upload-status|cancel-upload|storage> [file|import-id] --team <id> --api-base-url <origin> [--operation-id <id>] [--project <id>]\n  openpond datasets stage-folder <folder> --team <id> --api-base-url <origin> --operation-id <id> [--project <id>]\n  openpond datasets upload-begin --input-file <path> --team <id> --api-base-url <origin>\n  openpond datasets rows <dataset-id> --team <id> --api-base-url <origin> [--revision <n> | --version-revision <n>] [--split <name[,name]>] [--file-id <id>] [--cursor <token>] [--limit <n>]\n  openpond datasets sources <dataset-id> --team <id> --api-base-url <origin> [--revision <n> | --version-revision <n>]\n  openpond datasets export-rows <dataset-id> --version-revision <n> --output-file <path> [--split <name[,name]>] [--file-id <id>] --team <id> --api-base-url <origin>\n  openpond datasets validate-version <dataset-id> --expected-revision <n> --team <id> --api-base-url <origin>\n  openpond datasets create-version <dataset-id> --expected-revision <n> --operation-id <id> --workspace-hash <sha> --index-hash <sha> --package-hash <sha> --team <id> --api-base-url <origin>\n  openpond datasets version-manifest <dataset-id> --version-revision <n> --team <id> --api-base-url <origin>\n  openpond datasets population <dataset-id> --version-revision <n> --package-hash <sha> --team <id> --api-base-url <origin> [--view ids|policy] [--cursor <task-id>] [--limit <n>]\n  openpond datasets begin-version <dataset-id> --expected-revision <n> --operation-id <id> --team <id> --api-base-url <origin>\n  openpond datasets upload-preview <import-id> --file-id <id> --team <id> --api-base-url <origin> [--limit <n>] [--revision <n>] [--cursor <id>] [--mapping-revision <n>]\n  openpond datasets upload-mapping <import-id> --team <id> --api-base-url <origin> [--input-file <path>]\n  openpond datasets upload-materialize <import-id> --input-file <path> --team <id> --api-base-url <origin>\n  openpond datasets upload-finish <import-id> --input-file <path> --team <id> --api-base-url <origin> [--project <id>]\n  openpond datasets upload-materialization <import-id> --materialization-id <id> --team <id> --api-base-url <origin> [--cursor <id>] [--limit <n>]\n  openpond datasets preparation <grant-create|grant-read|create|read|list|candidates|operation|start|pause|resume|cancel|resolve|release> <dataset-id> [run-or-grant-id] --team <id> --api-base-url <origin> [--input-file <path>] [--operation-id <id>] [--expected-revision <n>] [--cursor <id>]",
    optionSchema: { focusOnly: "boolean", view: "string", role: "string", split: "string", taskId: "string", fileId: "string", outputFile: "string", revision: "integer", versionRevision: "integer", mappingRevision: "integer", materializationId: "string", location: "string", apiOrigin: "string", team: "string", operationId: "string", expectedRevision: "integer", publish: "boolean", project: "string", datasetId: "string", graderId: "string", limit: "integer", offset: "integer", cursor: "string", workspaceHash: "string", indexHash: "string", packageHash: "string", inputFile: "string", json: "boolean",local:"boolean",serverUrl:"string" },
    handler: async ({ options, rest }) => (await import("./datasets")).runDatasetsCommand(options, rest),
  },
  {
    name: "connected-evidence",
    usage: "openpond connected-evidence <list|collection|recorded-list|recorded|import-receipt|capture-assets|retain-assets|starting-assets|summary|case|unmapped|capture|selection|publish|prepare-recorded|upload-part|preview|commit|set-collection> [id] --team <id> [--input-file <path>] [--project <id>] [--cursor <id>] [--limit <n>]",
    optionSchema: {team:"string",inputFile:"string",project:"string",cursor:"string",limit:"integer"},
    handler:async({options,rest})=>(await import("./connected-evidence")).runConnectedEvidenceCommand(options,rest),
  },
  {
    name: "improve",
    usage: "openpond improve <list|read|instructions|request> [id] --team <id> --actor <owner-id> [--input-file <path>] [--cursor <id>] [--limit <n>] [--local --server-url <loopback-origin>]",
    optionSchema:{team:"string",actor:"string",inputFile:"string",cursor:"string",limit:"integer",local:"boolean",serverUrl:"string"},
    handler:async({options,rest})=>(await import("./experiment-improvements")).runExperimentImprovementsCommand(options,rest),
  },
  {
    name:"evaluation-schedules",
    usage:"openpond evaluation-schedules <list|read|request> [id] --team <id> --actor <id> --local [--server-url <loopback-origin>] [--project <id>] [--input-file <path>] [--cursor <id>] [--limit <n>]",
    optionSchema:{team:"string",actor:"string",local:"boolean",serverUrl:"string",project:"string",inputFile:"string",cursor:"string",limit:"integer"},
    handler:async({options,rest})=>(await import("./evaluation-coordination")).runEvaluationCoordinationCommand("schedule",options,rest),
  },
  {
    name:"evaluate-refiner",
    usage:"openpond evaluate-refiner <list|read|cancel|resume|request> [id] --team <id> --actor <id> --local [--server-url <loopback-origin>] [--project <id>] [--input-file <path>]",
    optionSchema:{team:"string",actor:"string",local:"boolean",serverUrl:"string",project:"string",inputFile:"string"},
    handler:async({options,rest})=>(await import("./evaluation-coordination")).runEvaluationCoordinationCommand("refiner",options,rest),
  },
  {
    name: "human-review",
    usage: "openpond human-review <read|inbox|inspect|results|request> [id] --team <id> [--input-file <path>] [--view <mine|team|approval>] [--status <active|history>] [--project <id>] [--revision <n>] [--slot <0|1>] [--after-id <id>] [--limit <n>] [--local --server-url <loopback-origin>]",
    optionSchema:{team:"string",inputFile:"string",view:"string",status:"string",project:"string",revision:"integer",slot:"integer",afterId:"string",limit:"integer",local:"boolean",serverUrl:"string"},
    handler:async({options,rest})=>(await import("./human-review")).runHumanReviewCommand(options,rest),
  },
  {
    name: "experiments",
    usage: "openpond experiments <signal-plan|signal-report> --input-file <path> [--json]\n  openpond experiments <models|run|run-cloud|list|read|status|cancel|result|compare|case> [id] [candidate-id] --local [--server-url <loopback-origin>] [--input-file <path>] [--receipt-id <id>] [--json]\n  openpond experiments <record-modification|modification|modifications> [id] --local --team <id> [--input-file <command.json>] [--project <id>] [--search <text>] [--cursor <opaque>] [--limit <1..100>] [--json]\n  openpond experiments <profile-catalog|prepare-profile|run-profile|inspect-profile> --local [--server-url <loopback-origin>] [--input-file <path>] [--json]\n  openpond experiments <prepare-harness|run|read|list|status|diagnostics|cancel|duplicate|score|passes|pass|cancel-pass|pass-result|result|compare|case> [id] [candidate-id] --team <id> [--input-file <path>] [--operation-id <id>] [--local --server-url <loopback-origin>] [--receipt-id <id>] [--json]",
    usages: [
      "Local activation observations: record-modification retains a verified {schemaVersion: openpond.modificationRecordingRequest.v1, teamId, operationId, name, projectId, method, request, result} command of at most 8 MiB. Reuse the exact command/operationId after a lost reply. modification reads one immutable record; modifications lists owner-scoped metadata. Measurements remain externally supplied, ungraded and on this device; these commands never start hosted execution.",
      "Case inspection: experiments case <run-id> --local --receipt-id <retained-receipt-id> [--after-sequence <nonnegative-integer>] [--limit <1..500>] --json. Only compare accepts a second positional run id; a task id is not a receipt id.",
      "Find retained receipt IDs with experiments result <run-id> --local --json (independent saved Dataset runs: evidence.cases[].receiptId; workspace runs: cases[].receiptId). Case inspection reads retained output/grading/trace and never executes inference or grading.",
      'Independent saved Dataset input (use --local without --team): {"datasetId":"<saved-id>","revision":3,"operationId":"reviewed-evaluation-1","maximumCostUsd":1,"taskLimit":10,"seed":0,"maxOutputTokens":1024,"models":[{"providerId":"openpond","modelId":"<exact catalog id>"}]}',
      "Resolve models with experiments models --local --json; use each entry's providerId and id as modelId. Supported providers: openpond, custom-openai-compatible, claude-code, codex. Select 1–8 distinct models.",
      "Input bounds: positive saved revision; operationId 1–120 characters; taskLimit 1–1000 (default 10, first saved tasks); seed 0–2147483647 (default 0); maxOutputTokens 1–262144 (default 1024, capped by the selected model); requestTimeoutMs 1000–300000 (default 120000, also bounded by the Dataset case timeout). Native model entries accept reasoningEffort (Codex low/medium/high/xhigh; Claude low/medium/high/max); Codex defaults to low and Claude to its native default. Dataset revision pins its graders; no configuration/request wrapper is accepted here.",
      'Claude Code text benchmarks accept optional top-level "toolMode": "none" (the default) or "default" (standard isolated Claude behavior). Both modes disable workspace tools and MCP. An optional top-level "jsonSchema" object supplies Claude structured output for this run. If omitted, Claude uses the saved Dataset output schema when configured. Other models use their existing Dataset output behavior.',
      "maximumCostUsd is a positive total ceiling up to 10000, divided across selected models and covering metered inference/grading. Use the authorized ceiling; the example is illustrative. It may be omitted only when every model is codex and the Dataset has no model-judge grader; subscription dollar cost remains unknown.",
      "Prepare only: read datasets context/read/check-graders and experiments models, then write and review the input file. There is no independent Dataset prepare/dry-run command. experiments run --local --input-file <path> executes; reuse operationId only for the exact same input after reconciling status.",
      "--team uses the workspace configuration contract instead. prepare-harness and prepare-profile prepare their released Harness/Profile workflows, not independent saved Dataset inputs.",
    ],
    optionSchema: { cursor: "string", team: "string", inputFile: "string", operationId: "string", project: "string", datasetHash: "string", search: "string", status: "string", afterId: "string", afterCallId: "string", executionKind: "string", limit: "integer", json: "boolean",local:"boolean",serverUrl:"string",receiptId:"string",afterSequence:"integer",revision:"integer",contentHash:"string" },
    handler: async ({ options, rest }) => (await import("./experiments")).runExperimentsCommand(options, rest),
  },
  {
    name: "home",
    usage: "openpond home [--home <directory>]",
    optionSchema: {},
    handler: async () => console.log((await import("@openpond/persistence")).resolveOpenPondHome()),
  },
  {
    name: "config",
    usage: "openpond config <get|set|unset|path|validate|schema|doctor|migrate|recover|restart-migration|revisions|replace|effective|trust|untrust|export|backup|restore|collect-orphans|clear-cache> [key] [value] [--home <directory>] [--json]",
    optionSchema: { keyPath: "json", value: "string", file: "string", project: "boolean", revision: "string", expectedRevision: "string", sourceAppHome: "string", sourceConfig: "string", sourceBrowserState: "string", dryRun: "boolean" },
    handler: async ({ options, rest }) => (await import("./configuration-command")).runConfigurationCommand(options, rest),
  },
  {
    name: "help",
    usage: "openpond help",
    optionSchema: {},
    handler: async () => (await import("./help")).printHelp(),
  },
  {
    name: "version",
    usage: "openpond version",
    optionSchema: {},
    handler: () => console.log(getInstalledCliVersion()),
  },
  {
    name: "check-update",
    usage: "openpond check-update",
    optionSchema: {},
    handler: async () => (await import("./core-commands")).runCheckUpdate(),
  },
  {
    name: "login",
    usage: "openpond login [--base-url <url>]",
    optionSchema: CLI_GLOBAL_OPTION_SCHEMA,
    handler: async ({ options }) => (await import("./core-commands")).runLogin(options),
  },
  {
    name: "init",
    usage:
      "openpond init [--path <dir>] [--profile <name>] [--template <name>] [--force] [--json]",
    optionSchema: {
      ...CLI_GLOBAL_OPTION_SCHEMA,
      force: "boolean",
      path: "string",
      template: "string",
    },
    handler: async ({ options }) => (await import("./profile")).runOpenPondInitCommand(options),
  },
  {
    name: "profile",
    usage: "openpond profile <current|init|load|check|push|commit|diff|catalog>",
    optionSchema: {
      checkKind: "string",
      conversationId: "string",
      ensureHosted: "boolean",
      expectedManifestHash: "string",
      force: "boolean",
      hostedCheckKind: "string",
      hostedRunAgentId: "string",
      hostedRunConversationId: "string",
      hostedRunIdempotencyKey: "string",
      hostedRunInput: "json",
      hostedRunRetry: "boolean",
      hostedRunTargetProjectId: "string",
      hostedSourceDispatch: "string",
      hostedSourceAgentId: "string",
      hostedSourceChecks: "boolean",
      hostedSourceProjectId: "string",
      json: "boolean",
      kind: "string",
      path: "string",
      publishHostedSource: "boolean",
      teamId: "string",
    },
    handler: async ({ options, rest }) => (await import("./profile")).runOpenPondProfileCommand(options, rest),
  },
  {
    name: "agents",
    usage: "openpond agents [--json]",
    optionSchema: { json: "boolean" },
    handler: async ({ options, rest }) => (await import("./profile")).runOpenPondAgentsCommand(options, rest),
  },
  {
    name: "actions",
    usage: "openpond actions <check|build|run|dev|publish> [action-id] [--cwd DIR] [--input JSON|--input-file PATH]",
    optionSchema: {
      apiKey: "string",
      baseUrl: "string",
      cwd: "string",
      input: "string",
      inputFile: "string",
      json: "boolean",
      outputDirectory: "string",
      sourceDirectory: "string",
      sourceCommitSha: "string",
      sourceRef: "string",
      projectId: "string",
      teamId: "string",
      timeoutMs: "integer",
    },
    handler: async ({ options, rest }) =>
      (await import("./actions-command")).runProjectActionsCommand(options, rest),
  },
  ...profileSdkAliasDefinitions(),
  {
    name: "extension",
    usage: "openpond extension <add|preview|list|inspect|update|remove> [owner/repo]",
    usages: [
      "openpond extension add <owner/repo> [--ref <branch|tag|sha>] [--json]",
      "openpond extension update <owner/repo> [--ref <branch|tag|sha>] [--json]",
      "openpond extension update --all [--json]",
      "openpond extension remove <owner/repo> [--json]",
    ],
    optionSchema: { all: "boolean", json: "boolean", ref: "string" },
    handler: async ({ options, rest }) => (await import("./extension")).runOpenPondExtensionCommand(options, rest),
  },
  {
    name: "profiles",
    usage: "openpond profiles [args]",
    optionSchema: { json: "boolean" },
    handler: async ({ options, rest }) => (await import("./core-commands")).runProfiles(options, rest),
  },
  {
    name: "account",
    usage: "openpond account",
    usages: ["openpond account context [--account <handle>] [--base-url <url>] [--api-base-url <url>] [--json]"],
    optionSchema: { json: "boolean" },
    handler: async ({ options, rest }) => {
      if (rest[0] === "context" && rest.length === 1) return (await import("./account-context")).runAccountContext(options);
      if (rest.length) throw new Error("usage: account [context]");
      return (await import("./core-commands")).runAccount();
    },
  },
  {
    name: "health",
    usage: "openpond health",
    optionSchema: { json: "boolean" },
    handler: async ({ options }) => (await import("./core-commands")).runHealth(options),
  },
  {
    name: "acp",
    usage: "openpond acp [--home DIR] [--model ID] [--login]",
    optionSchema: { home: "string", model: "string", login: "boolean", apiKey: "string" },
    handler: async ({ options, rest }) => (await import("./acp")).runAcpCommand(options, rest),
  },
  {
    name: "app-server",
    usage: "openpond app-server [--home DIR]",
    optionSchema: {
      home: "string",
    },
    handler: async ({ options, rest }) =>
      (await import("./app-layer")).runOpenPondServerCommand("app-server", options, rest),
  },
  {
    name: "watch",
    usage: "openpond watch list [--json]\n  openpond watch start <session-id> [--team-id <id>] [--frequent] [--title] [--progress] [--questions] [--answer] [--view] [--steer] [--stop-turn]\n  openpond watch start <external-session-id> --provider <codex|claude> [--frequent]\n  openpond watch hook --provider <codex|claude>\n  openpond watch <pause|resume|stop> <watch-id>\n  openpond watch service <status|install|start|pause|resume|stop|remove>",
    usages: [
      "Use --home <directory> for the signed-in local runtime. Each watch sends private status to Live for 24 hours.",
      "openpond watch start <session-id> --frequent --progress  Include short step labels. Add --title only to share the title.",
      "openpond watch start <session-id> --questions --answer  Let me open and answer structured questions. View, steer and stop-turn require separate permission.",
      "openpond watch start <external-session-id> --provider claude  Alerts only. Configure openpond watch hook --provider claude in user-level UserPromptSubmit, PreToolUse, PermissionRequest and Stop hooks.",
      'For Codex completion alerts, use --provider codex and configure notify = ["openpond", "watch", "hook", "--provider", "codex"] in user settings.',
      "Service install starts OpenPond at login including enabled schedules. Pause and resume affect watches in the current workspace. Stop and remove may interrupt local work.",
    ],
    optionSchema: { home: "string", teamId: "string", provider: "string", frequent: "boolean", title: "boolean", progress: "boolean", questions: "boolean", answer: "boolean", view: "boolean", steer: "boolean", stopTurn: "boolean", json: "boolean" },
    handler: async ({ options, rest }) => (await import("./watch")).runWatch(options, rest),
  },
  {
    name: "serve",
    usage: "openpond serve [args]",
    optionSchema: {
      host: "string",
      hostname: "string",
      listen: "string",
      port: "integer",
    },
    handler: async ({ options, rest }) => (await import("./app-layer")).runOpenPondServerCommand("serve", options, rest),
  },
  {
    name: "ui",
    usage: "openpond ui [--no-open] [--hostname HOST] [--port PORT]",
    optionSchema: {
      host: "string",
      hostname: "string",
      listen: "string",
      noOpen: "boolean",
      port: "integer",
      webRoot: "string",
    },
    handler: async ({ options, rest }) => (await import("./app-layer")).runOpenPondServerCommand("web", options, rest),
  },
  {
    name: "tui",
    aliases: ["interactive"],
    usage: "openpond tui [--provider <id>] [--model <id>] [--project <id>]",
    optionSchema: {
      cwd: "string",
      model: "string",
      noServerStart: "boolean",
      project: "string",
      provider: "string",
      server: "string",
    },
    handler: async ({ options, rest }) => (await import("./app-layer")).runOpenPondTerminalCommand(options, rest),
  },
  {
    name: "chat",
    usage: "openpond chat (--message-file <path>|--message <text>|--stdin) --non-interactive [--provider <id>] [--model <id>] [--agent <id>] [--project <id>] [--resume <session-id>] [--yes] [--approval-policy <policy>] [--json] [--timeout-sec <n>] [--max-output-bytes <n>] [--sandbox <mode>]",
    optionSchema: CHAT_OPTION_SCHEMA,
    handler: async ({ options, rest }) => (await import("./app-layer")).runOpenPondTerminalCommand(options, rest),
  },
  {
    name: "tool",
    usage: "openpond tool <list|run> <handle>/<repo> [args]",
    optionSchema: { body: "json", json: "boolean" },
    handler: runToolCommand,
  },
  {
    name: "backtest",
    usage: "openpond backtest <run|events|get> <handle>/<repo> [args]",
    optionSchema: {
      body: "json",
      branch: "string",
      deploymentId: "string",
      limit: "integer",
      runId: "string",
    },
    handler: runBacktestCommand,
  },
  {
    name: "deploy",
    usage: "openpond deploy watch <handle>/<repo> [--branch <branch>]",
    optionSchema: { branch: "string" },
    handler: runDeployCommand,
  },
  {
    name: "template",
    usage: "openpond template <status|branches|update> <handle>/<repo> [--env preview|production]",
    optionSchema: { env: "string" },
    handler: runTemplateCommand,
  },
  {
    name: "sandbox-template",
    usage: "openpond sandbox-template <command> [args]",
    optionSchema: SANDBOX_TEMPLATE_OPTION_SCHEMA,
    handler: async ({ options, rest }) => (await import("./sandbox-template")).runSandboxTemplateCommand(options, rest),
  },
  {
    name: "repo",
    usage: "openpond repo <create|push> [--name <name>] [--path <dir>] [--branch <branch>]",
    optionSchema: {
      branch: "string",
      name: "string",
      path: "string",
    },
    handler: runRepoCommand,
  },
  {
    name: "organizations",
    aliases: ["organization"],
    usage: "openpond organizations <login|list|use|logout|whoami> [args]",
    optionSchema: {
      accessToken: "string",
      arguments: "json",
      callbackPort: "integer",
      clientId: "string",
      customDomain: "string",
      displayName: "string",
      email: "string",
      env: "string",
      environment: "string",
      json: "boolean",
      name: "string",
      open: "boolean",
      origin: "string",
      primaryContactEmail: "string",
      printToken: "boolean",
      resourceUrl: "string",
      role: "string",
      scope: "string",
      scopes: "string",
      slug: "string",
      status: "string",
      timeout: "integer",
      timeoutSeconds: "integer",
      tool: "string",
      toolName: "string",
      toolset: "string",
      url: "string",
    },
    handler: async ({ options, rest }) => (await import("./organizations")).runOrganizationsCommand(options, rest),
  },
  {
    name: "project",
    usage: "openpond project <list|create|upsert|get|update|sync|source-upload|archive> [args]",
    optionSchema: PROJECT_OPTION_SCHEMA,
    handler: async ({ options, rest }) => (await import("./project-agent")).runProjectCommand(options, rest),
  },
  {
    name: "agent",
    usage: "openpond agent <inspect|build|validate|eval|traces|list|create|upsert|get|update|run|run-test|bind-source|source|archive> [args]",
    usages: [
      "openpond agent run <action> [--cwd <project>] [--input <json>]",
      "openpond agent run <agentId> --team-id <id> [--conversation-id <id>] [--target-project-id <projectId>] [--input <json>]",
      "openpond agent source checks <agentId> --team-id <id> [--check-kind <kind>]",
      "openpond agent source publish <agentId> --team-id <id> [--expected-manifest-hash <hash>]",
    ],
    optionSchema: AGENT_OPTION_SCHEMA,
    handler: async ({ options, rest }) => (await import("./project-agent")).runAgentCommand(options, rest),
  },
  {
    name: "desktop-test",
    usage: "openpond desktop-test <run|attach> <scenario...> [--isolated|--attach|--packaged|--none] [--app <path>] [--artifacts-dir <path>] [--json <path>]",
    optionSchema: {
      artifactsDir: "string",
      attach: "boolean",
      cwd: "string",
      devtoolsPort: "integer",
      grep: "string",
      isolated: "boolean",
      json: "string",
      jsonPath: "string",
      keepHome: "boolean",
      none: "boolean",
      server: "string",
      timeoutMs: "integer",
      token: "string",
      tokenFile: "string",
    },
    handler: async ({ options, rest }) => (await import("./desktop-test")).runDesktopTestCommand(options, rest),
  },
  {
    name: "sandbox",
    usage: "openpond sandbox <command> [args]",
    optionSchema: SANDBOX_OPTION_SCHEMA,
    handler: async ({ options, rest }) => (await import("./sandbox-command")).runSandboxCommand(options, rest),
  },
  {
    name: "continual",
    usage: "openpond continual <init|validate|run|report> [manifest-or-series-id]",
    usages: [
      "openpond continual init --from <tasks.jsonl> [--output <continual-support.yaml>] [--non-interactive]",
      "openpond continual validate <continual-support.yaml> [--json]",
      "openpond continual run <continual-support.yaml> [--api-base-url <url>] [--json]",
      "openpond continual report <comparison-series-id> [--output <report.json>] [--json]",
    ],
    optionSchema: {
      apiBaseUrl: "string",
      commit: "string",
      correctionCasesPerFamily: "integer",
      correctionSelection: "string",
      description: "string",
      from: "string",
      grader: "string",
      id: "string",
      json: "boolean",
      license: "string",
      name: "string",
      nonInteractive: "boolean",
      output: "string",
      repository: "string",
      seed: "string",
      semanticSimilarityThreshold: "number",
    },
    handler: async ({ options, rest }) => (await import("./continual")).runContinualCommand(options, rest),
  },
  TRAINING_COMMAND_DEFINITION,
  {
    name: "taskset",
    usage: "openpond taskset <import|publish|readiness|delete-draft> <package-path|draft-id|taskset-id> [--profile <id>] [--model <id>] [--json]",
    usages: [
      "openpond taskset import <package-directory|taskset.json> [--profile <id>] [--json]",
      "openpond taskset publish <draft-id> [--model <id>] [--json]",
      "openpond taskset readiness <taskset-id> [--json]",
      "openpond taskset delete-draft <draft-id> [--json]",
    ],
    optionSchema: {
      apiBaseUrl: "string",
      json: "boolean",
      model: "string",
      profile: "string",
    },
    handler: async ({ options, rest }) =>
      (await import("./taskset")).runTasksetCommand(options, rest),
  },
  {
    name: "opchat",
    usage: "openpond opchat <provider-catalog|models|model|smoke> [args]\n  openpond opchat chat --model <id> --message <text> --team-id <id> --max-output-tokens <n> --request-id <id> --timeout-sec <1..600> --max-spend <usd> [--stream] (one bounded request; JSON receipt after completion)",
    optionSchema: {
      compatModel: "string",
      compatibilityModel: "string",
      env: "string",
      environment: "string",
      effort: "string",
      json: "boolean",
      message: "string",
      teamId: "string",
      maxOutputTokens: "integer",
      maxSpend: "number",
      requestId: "string",
      timeoutSec: "integer",
      model: "string",
      opchatApiBaseUrl: "string",
      opchatApiUrl: "string",
      prompt: "string",
      skipStream: "boolean",
      skipTool: "boolean",
      stream: "boolean",
    },
    handler: async ({ options, rest }) => (await import("./opchat")).runOpChatCommand(options, rest),
  },
  {
    name: "teams-bot",
    usage: "openpond teams-bot <command> [args]",
    optionSchema: {
      json: "boolean",
      teamId: "string",
    },
    handler: async ({ options, rest }) => (await import("./teams-bot")).runTeamsBotCommand(options, rest),
  },
  {
    name: "apps",
    usage: "openpond apps <list|code-visibility|tools|deploy|env get|env set|performance|summary|assistant|agent create> [args]",
    optionSchema: {
      appId: "string",
      body: "json",
      env: "json",
      json: "boolean",
      limit: "integer",
      refresh: "boolean",
      teamId: "string",
      watch: "boolean",
    },
    handler: runAppsCommand,
  },
  {
    name: "opentool",
    usage: "openpond opentool <init|validate|build> [args]",
    optionSchema: {},
    handler: async ({ rest }) => (await import("./core-commands")).runOpentool(rest),
  },
] as const;

const CLI_COMMAND_BY_NAME = new Map<Command, CliCommandDefinition>();
for (const definition of CLI_COMMAND_REGISTRY) {
  CLI_COMMAND_BY_NAME.set(definition.name, definition);
  for (const alias of definition.aliases ?? []) {
    CLI_COMMAND_BY_NAME.set(alias, definition);
  }
}

export function listCliCommandDefinitions(): readonly CliCommandDefinition[] {
  return CLI_COMMAND_REGISTRY;
}

export function getCliCommandDefinition(command: Command): CliCommandDefinition | null {
  return CLI_COMMAND_BY_NAME.get(command) ?? null;
}

export function getCliOptionKind(command: Command, key: string): CliCommandOptionKind | undefined {
  const definition = command ? getCliCommandDefinition(command) : getCliCommandDefinition("ui");
  return definition?.optionSchema[key] ?? CLI_GLOBAL_OPTION_SCHEMA[key as keyof typeof CLI_GLOBAL_OPTION_SCHEMA];
}

export function getAnyCliOptionKind(key: string): CliCommandOptionKind | undefined {
  const globalKind = CLI_GLOBAL_OPTION_SCHEMA[key as keyof typeof CLI_GLOBAL_OPTION_SCHEMA];
  if (globalKind) return globalKind;
  for (const definition of CLI_COMMAND_REGISTRY) {
    const kind = definition.optionSchema[key];
    if (kind) return kind;
  }
  return undefined;
}

export async function runCliCommand(context: CliCommandContext): Promise<boolean> {
  const definition = getCliCommandDefinition(context.command);
  if (!definition) return false;
  if (parseBooleanOption(context.options.help)) {
    printCliCommandUsage(definition);
    return true;
  }
  await definition.handler(context);
  return true;
}

export function formatCliCommandUsage(definition: CliCommandDefinition): string {
  const lines = [
    `Usage:`,
    `  ${definition.usage}`,
    ...(definition.usages ?? []).map((usage) => `  ${usage}`),
  ];
  if (definition.aliases?.length) {
    lines.push("", `Aliases:`, `  ${definition.aliases.join(", ")}`);
  }
  const options = Object.entries(definition.optionSchema).sort(([left], [right]) =>
    left.localeCompare(right)
  );
  if (options.length > 0) {
    lines.push("", "Options:");
    for (const [name, kind] of options) {
      const optionName = cliOptionName(name);
      lines.push(kind === "boolean" ? `  --${optionName}` : `  --${optionName} <${kind}>`);
    }
  }
  return lines.join("\n");
}

function printCliCommandUsage(definition: CliCommandDefinition): void {
  console.log(formatCliCommandUsage(definition));
}

function cliOptionName(name: string): string {
  return name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

function profileSdkAliasDefinitions(): CliCommandDefinition[] {
  const aliases = ["inspect", "build", "validate", "eval", "run"] as const;
  return aliases.map((name) => ({
    name,
    usage: `openpond ${name} [args]`,
    optionSchema: PROFILE_SDK_OPTION_SCHEMA,
    handler: async ({ options, rest }) => (await import("./profile")).runOpenPondProfileSdkAlias(name, options, rest),
  }));
}

async function runToolCommand({ options, rest }: CliCommandContext): Promise<void> {
  const { runToolList, runToolRun } = await import("./core-commands");
  const subcommand = rest[0];
  if (subcommand === "list") {
    const target = rest[1];
    if (!target) {
      throw new Error("usage: tool list <handle>/<repo>");
    }
    await runToolList(options, target);
    return;
  }
  if (subcommand === "run") {
    const target = rest[1];
    const toolName = rest[2];
    if (!target || !toolName) {
      throw new Error(
        "usage: tool run <handle>/<repo> <tool> [--body <json>]"
      );
    }
    await runToolRun(options, target, toolName);
    return;
  }
  throw new Error("usage: tool <list|run> <handle>/<repo> [args]");
}

async function runBacktestCommand({ options, rest }: CliCommandContext): Promise<void> {
  const { runBacktestRun } = await import("./core-commands");
  const { runBacktestEvents, runBacktestGet } = await import("./apps");
  const subcommand = rest[0] || "run";
  if (subcommand === "run") {
    const target = rest[1];
    const toolName = rest[2];
    if (!target || !toolName) {
      throw new Error(
        "usage: backtest run <handle>/<repo> <tool> [--body <json>] [--branch <branch>] [--deployment-id <id>]"
      );
    }
    await runBacktestRun(options, target, toolName);
    return;
  }
  if (subcommand === "events") {
    const target = rest[1];
    if (!target) {
      throw new Error(
        "usage: backtest events <handle>/<repo> [--run-id <id>] [--limit <n>]"
      );
    }
    await runBacktestEvents(options, target);
    return;
  }
  if (subcommand === "get") {
    const target = rest[1];
    if (!target) {
      throw new Error("usage: backtest get <handle>/<repo> --run-id <id>");
    }
    await runBacktestGet(options, target);
    return;
  }
  throw new Error("usage: backtest <run|events|get> <handle>/<repo> [args]");
}

async function runDeployCommand({ options, rest }: CliCommandContext): Promise<void> {
  const { runDeployWatch } = await import("./core-commands");
  const subcommand = rest[0] || "watch";
  if (subcommand !== "watch") {
    throw new Error(
      "usage: deploy watch <handle>/<repo> [--branch <branch>]"
    );
  }
  const target = rest[1];
  if (!target) {
    throw new Error(
      "usage: deploy watch <handle>/<repo> [--branch <branch>]"
    );
  }
  await runDeployWatch(options, target);
}

async function runTemplateCommand({ options, rest }: CliCommandContext): Promise<void> {
  const { runTemplateBranches, runTemplateStatus, runTemplateUpdate } = await import("./core-commands");
  const subcommand = rest[0] || "status";
  const target = rest[1];
  if (!target) {
    throw new Error(
      "usage: template <status|branches|update> <handle>/<repo> [--env preview|production]"
    );
  }
  if (subcommand === "status") {
    await runTemplateStatus(options, target);
    return;
  }
  if (subcommand === "branches") {
    await runTemplateBranches(options, target);
    return;
  }
  if (subcommand === "update") {
    await runTemplateUpdate(options, target);
    return;
  }
  throw new Error(
    "usage: template <status|branches|update> <handle>/<repo> [--env preview|production]"
  );
}

async function runRepoCommand({ options, rest }: CliCommandContext): Promise<void> {
  const { runRepoCreate, runRepoPush } = await import("./core-commands");
  const subcommand = rest[0] || "create";
  if (subcommand === "create") {
    await runRepoCreate(options, rest.slice(1));
    return;
  }
  if (subcommand === "push") {
    await runRepoPush(options);
    return;
  }
  throw new Error(
    "usage: repo <create|push> [--name <name>] [--path <dir>] [--branch <branch>]"
  );
}

async function runAppsCommand({ options, rest }: CliCommandContext): Promise<void> {
  const {
    runAppsAgentCreate,
    runAppsAssistant,
    runAppsCodeVisibility,
    runAppsDeploy,
    runAppsEnvGet,
    runAppsEnvSet,
    runAppsList,
    runAppsPerformance,
    runAppsSummary,
    runAppsTools,
    runAppsToolsExecute,
  } = await import("./apps");
  const subcommand = rest[0];
  if (subcommand === "list") {
    await runAppsList(options);
    return;
  }
  if (subcommand === "code-visibility") {
    const target = rest[1];
    if (!target) {
      throw new Error(
        "usage: apps code-visibility <handle>/<repo> --visibility public|private"
      );
    }
    await runAppsCodeVisibility(options, target);
    return;
  }
  if (subcommand === "tools") {
    if (rest[1] === "execute") {
      const appId = rest[2];
      const deploymentId = rest[3];
      const toolName = rest[4];
      if (!appId || !deploymentId || !toolName) {
        throw new Error(
          "usage: apps tools execute <appId> <deploymentId> <tool> [--body <json>]"
        );
      }
      await runAppsToolsExecute(options, appId, deploymentId, toolName);
      return;
    }
    await runAppsTools();
    return;
  }
  if (subcommand === "deploy") {
    const target = rest[1];
    if (!target) {
      throw new Error(
        "usage: apps deploy <handle>/<repo> [--env preview|production] [--watch]"
      );
    }
    await runAppsDeploy(options, target);
    return;
  }
  if (subcommand === "env" && rest[1] === "get") {
    const target = rest[2];
    if (!target) {
      throw new Error("usage: apps env get <handle>/<repo>");
    }
    await runAppsEnvGet(options, target);
    return;
  }
  if (subcommand === "env" && rest[1] === "set") {
    const target = rest[2];
    if (!target) {
      throw new Error("usage: apps env set <handle>/<repo> --env <json>");
    }
    await runAppsEnvSet(options, target);
    return;
  }
  if (subcommand === "performance") {
    await runAppsPerformance(options);
    return;
  }
  if (subcommand === "summary") {
    const target = rest[1];
    if (!target) {
      throw new Error("usage: apps summary <handle>/<repo>");
    }
    await runAppsSummary(options, target);
    return;
  }
  if (subcommand === "assistant") {
    const mode = rest[1];
    const target = rest[2];
    if ((mode !== "plan" && mode !== "performance") || !target) {
      throw new Error(
        "usage: apps assistant <plan|performance> <handle>/<repo> --prompt <text>"
      );
    }
    await runAppsAssistant(options, mode, target, rest.slice(3));
    return;
  }
  if (subcommand === "agent" && rest[1] === "create") {
    await runAppsAgentCreate(options, rest.slice(2));
    return;
  }
  throw new Error(
    "usage: apps <list|code-visibility|tools|deploy|env get|env set|performance|summary|assistant|agent create> [args]"
  );
}
