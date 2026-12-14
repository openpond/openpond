---
name: openpond-cli
description: Use the OpenPond CLI for datasets, graders, experiments, model training, repos, deployments, and tools.
---

# OpenPond CLI

Use the official CLI for supported OpenPond operations, reusing its authentication and domain services. Check the installed command help before unfamiliar operations; use structured `--json` output and `--input-file` where supported.

For dataset, grader, experiment, training, or learning-from-logs requests, read [Experiments and training](references/experiments-and-training.md). This guidance owns the conversational flow and useful inline presentation; the app supplies resource attachment and the Training picker and resource sidebar.

For ad hoc local experiments, save a [local run receipt](references/experiments-and-training.md#retain-exploratory-local-runs) alongside the reproducible script and output. Use one versioned receipt per variant in the linked project folder. Save fitted parameters and predictions with the script when permitted. For a reusable local predictor or grader, also [register its project files](references/experiments-and-training.md#save-a-reusable-local-predictor-or-grader).

Before a new training start or resumed training request, reread the current
training guidance from this installation. A copy from an earlier conversation
may describe a superseded workflow. Ordinary SFT/GRPO requests use the durable
operation flow; an empty live GPU catalog alone is not a reason to abandon an
authorized run before queueing it.

## App-scoped execution

In OpenPond chat, use the supplied scoped command executor and bundled prefix
`"$OPENPOND_CLI_NODE" "$OPENPOND_CLI_ENTRY"`. The app supplies its home,
authentication and resource association. Do not install another CLI, ask for a
login, or use the provider shell before trying this path. The answering assistant,
the evaluated model and the training base/checkpoint are separate selections.

Outside a verified Project chat, read the current selection once with
`datasets context --local --focus-only --json`. Before a hosted CLI command, use
`account context --json` through that same executor to resolve
the selected account, API origin and team. A separately connected MCP server can
belong to another account; its `connection_context` is not the Desktop CLI's
identity. Never copy its team into a Desktop command. Discover other resources
only when the selection is empty or the user asks to change it.

When `openpond_workspace_resources` is available, use it to find Desktop
Project datasets, models, graders, benchmarks, and retained runs. This also
finds authored datasets in the Project's attached local folders. Use the
returned Markdown links inline for specific resources and use the exact ID
with `open: true` when the user asks to see the resource in its card. A
workspace badge in the user's message is an exact reference. Treat it as the
target for inspection or discussion, and obtain the required authorization
before changing, publishing, or deleting that resource.

For a status review, call `openpond_workspace_resources` with `kind: "overview"`
first. It reads the Project's recent runs, local datasets, hosted drafts and
releases, and model configurations together. Supply `datasetTaskCount` when the
user gives the dataset size and `includeTrainingSupport` when they ask what
training is supported. A matching name alone never proves a draft was published.
Expand to logs, raw files, or broader folder searches only when an unanswered
question needs that evidence. Include resource badges for reference and open a
card when the user asks to see it there.

## Standalone setup

For a terminal outside the app, first check whether the running desktop already
has an account. Use its configured home with `--home <selected-home>` before diagnosing
missing authentication. The
following setup is for a new installation:

- Install: `npm i -g openpond` (or `npx --package openpond openpond <cmd>`)
- Check local context: `openpond --home <selected-home> home`, then `openpond --home <selected-home> profiles list`. The account listing reports credential presence, not successful authentication.
- Verify cloud access only when needed: `openpond --home <selected-home> account`. Use workspace IDs returned by the account or supplied by the Console; do not pick another workspace silently.
- If credentials are missing in the correct home, run interactive `openpond --home <selected-home> login` in a private terminal, or provide `OPENPOND_API_KEY` through the execution environment. Never put a real key in a prompt, command example, or source file.
- Local Profile inspection, source authoring, and validation do not require cloud login. Do not force cloud setup for local-only work.

External coding agents use their ordinary command/file tools and the installed `openpond` binary; app-only executors, environment prefixes, and resource attachments are available only inside OpenPond. Use `openpond profile current --json` for the selected Profile source, `openpond profile catalog --json` for its contents, and the authoring skill's external interface guidance. Do not invent app tool calls in an external client.

The canonical [setup guide](https://openpond.ai/agent-setup.md) covers client installation, updates, removal, and separate verification of skills, CLI, account, and workspace. Do not start inference, evaluations, training, publishing, or deployments as a setup check.

## Desktop activity

To automate a reusable script, follow the direct action recipe in `openpond-agent-authoring`. Check the selected Profile's catalog before adding a new Agent. Verify the operation locally before connecting a requested timer. Activity → All activity combines definitions, schedules and runs across projects. Choose Actions in the dropdown to narrow the list. Clear any status filter when looking for a new definition.

Open Activity for All activity, Scheduled, Actions, Agents or Models. Scheduled lists timers. Actions and Agents include definitions and run history. Models lists recorded requests. Use the separate Models workspace for configuration and Benchmarks for evaluation. For a script in an existing project, inspect its Project Actions before creating anything. For a reusable sandbox action in a Profile, consult `openpond-agent-authoring`. Keep local checks, hosted publication, MCP export and recurring execution distinct in reports.

## Common workflows

- Create OpenPond repo and attach remote:
  - `openpond repo create --name my-repo --path .`
- Non-interactive push (tokenized remote):
  - `openpond repo create --name my-repo --path . --token`
  - `git add . && git commit -m "init"`
  - `openpond repo push --path . --branch main`
  - `openpond repo push` reads `.git/config`, temporarily tokenizes `origin`, and restores it after push.
- Watch deployments:
  - `openpond deploy watch handle/repo --branch main`
- List and run tools:
  - `openpond tool list handle/repo`
  - `openpond tool run handle/repo myTool --body '{"foo":"bar"}'`
- Account-level APIs:
  - `openpond apps list [--handle <handle>] [--refresh]`
  - `openpond apps tools`
  - `openpond apps performance --app-id app_123`
  - `openpond apps agent create --prompt "Build a daily digest agent"`

## OpenTool passthrough

Use the CLI to run OpenTool commands via `npx`:

- `openpond opentool init --dir .`
- `openpond opentool validate --input tools`
- `openpond opentool build --input tools --output dist`

## Config and URLs

- Optional env vars: `OPENPOND_BASE_URL`, `OPENPOND_API_URL`, `OPENPOND_TOOL_URL`, `OPENPOND_API_KEY`
- Home: stable defaults to `~/.openpond`; nightly to `~/.openpond-nightly`. `--home` or `OPENPOND_HOME` selects another home. Credentials are managed by the encrypted store; configuration lives in `config.toml` and disposable discovery caches in `cache/cache.sqlite`. Do not inspect or edit credential files directly.
