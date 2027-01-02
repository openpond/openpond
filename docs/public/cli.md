# OpenPond CLI

The `openpond` and `op` commands expose cloud APIs, local profiles, the local server, the terminal UI, and non-interactive chat from one installed package.

Follow messages, questions and progress with [Live activity](live.md). Use the interactive terminal or subscribe from a script.

Read the [agent collaboration pilot guide](../../apps/cli/docs/agent-collaboration.md) or run `openpond team guide` before signing in. If your workspace has the pilot, use `openpond connect` for a private, restricted connection. Use `openpond connect --json` inside Codex or Claude Code and review the link privately.

The package's [generated command reference](../../apps/cli/docs/command-reference.md) comes from the same registry used by parsing and `--help`.

## Install

Run the complete local web app directly from npm:

```bash
npx openpond@latest
```

This starts the local server, passes its authenticated URL directly to the system browser, and remains attached to the terminal. Press `Ctrl+C` to stop it. Conversations, settings, attachments, and other application state persist under `~/.openpond`; the directory where the command was invoked is not modified. npm's downloaded package cache is separate from OpenPond application data.

The npm path requires Node.js 24.18 or newer in the Node 24 release line. For repeated use, `npm install --global openpond` installs the same package and `openpond` has the same web-first default behavior.

GitHub releases also provide compiled tarballs for Linux and macOS on x64 and arm64. The curl installer downloads the matching tarball and `SHA256SUMS.txt`, verifies SHA-256, and installs `openpond` plus the `op` symlink under `~/.openpond/bin` by default.

The npm package and compiled archive both contain the local server, terminal companion, and built web UI. They are tested from unrelated working directories rather than relying on a source checkout.

## Local and cloud commands

Local app commands:

ACP applications can launch OpenPond's harness with `openpond acp`. See [ACP agent setup and capabilities](acp-agent.md) for dedicated-home login, manual editor configuration, permissions and session continuation.

```bash
openpond
openpond serve --port 0
openpond ui --port 0
openpond ui --no-open
openpond tui
openpond chat --message "Summarize this project" --non-interactive --yes
openpond actions check --cwd ./customer-project
openpond actions run analytics.get_summary --cwd ./customer-project --input '{"businessId":"relocation"}'
```

Cloud and account commands include `login`, `profiles`, `account`, `health`, `project`, `agent`, `sandbox`, `apps`, `tool`, and `backtest`. Run `openpond <command> --help` for the schema-generated option list.

Local Profile evaluations execute the selected Profile's tools and artifact workflow. Read the catalog, prepare an immutable run, execute that exact selection, then inspect the retained results:

```bash
openpond experiments profile-catalog --local --server-url http://127.0.0.1:17874
openpond experiments prepare-profile --local --server-url http://127.0.0.1:17874 --input-file prepare.json
openpond experiments run-profile --local --server-url http://127.0.0.1:17874 --input-file run.json
openpond experiments inspect-profile --local --server-url http://127.0.0.1:17874 --input-file inspect.json
```

Preparation selects the catalog's `definitionId`, `profileRef`, exact `profileSource`, `modelRef` and dataset/task selection. For an installation-local Dataset, supply `localDataset` with its ID, revision, workspace hash, task IDs and seed. The prepare response contains the immutable manifest; execution uses the same selection plus `expectedManifestHash` from that manifest. The local server resolves ownership and enforces its admitted limits. These commands require the running installation's app home and an HTTP loopback origin.

Inspection accepts `{ "runId": "<id>" }` for a completed run. To inspect one retained case, include `receiptId`; `eventLimit` and `eventAfterId` page its trace. After an interrupted observer, include the original prepared `manifest` and exact `receiptId` once case evidence has settled. An observer timeout does not establish that the producer stopped; inspect the original run before retrying execution.

Inspect the saved canonical Model library with `openpond training projects --json` and `openpond training inspect-project <local-model-project-id> --json` (optional `--profile`). These read-only loopback commands report exact saved Taskset availability, split counts and grader pins without exporting private task or verifier content. Portable Dataset workspaces use a different owner; a catalog miss does not invalidate an available canonical Model pin.

Pull a hosted Model and its pinned Taskset packages into an explicit local Profile with `openpond training pull-project <hosted-model-project-id> --profile <local-profile-id> --json`. The running app resolves its signed-in hosted account and checks for conflicting local changes before importing. This command uses the local app's HTTP loopback API; it does not start training or serving. Use the app's home with `--home` when running it from a separate terminal. An explicitly supplied `--snapshot-file` can recover a historical projected pin from an immutable package and its saved Taskset projection (`openpond.modelProjectPullSnapshot.v1`, with `package` and `taskset`). The app requires the authenticated Model's exact reference and full recomputed projection equality before importing; it never substitutes a snapshot automatically.

Prepare a distinct local Model from an installation-local Dataset and an explicit Reward binding with `openpond training prepare-project input.json --output receipt.json --json`. Preparation is a dry run by default; `--dry-run` makes that intent explicit. The running app reads the exact Dataset revision and compiles the existing canonical SDK binding and package projection without saving resources or changing the source Dataset. Use the running app's `--home` and an HTTP loopback origin.

The input uses `schemaVersion: "openpond.localModelProjectPreparationInput.v1"` and these fields:

- `source`: required `ownerId`, `datasetId`, positive `revision`, `workspaceHash` and `packageHash` from the retained local Dataset read/package receipts. Owner identity is installation-local and independent of the target Profile.
- `project`: the SDK's `ModelProjectEditable` configuration with a distinct `id`, explicit `profileId`, pinned `trainingSetup.baseModel`, method and complete recipe. The recipe must select the same base revision, tokenizer and chat template. Omit preselected Taskset, evaluation, Reward and Harness references; preparation fills the new immutable references. Spend settings remain project preferences, not execution authorization.
- `rewardBinding`, `rewards`, `assets`: the complete canonical Reward closure built with `createRewardBinding`, `createRewardRelease` and `createLearningTextAsset`. Declare training and evaluation sources explicitly with distinct grader IDs and positively weighted sources in both roles. Private verifier assets require `visibility: "verifier"` and unique paths; several rewards may reference one shared asset. No role or reward eligibility is inferred from evaluation-only Dataset graders.

The private receipt (`openpond.localModelProjectPreparation.v1`) includes the complete input, derived native package, local Taskset projection, exact Model save request and a recomputable content hash. Review its task population, splits, source lineage, grader roles/gates/weights, verifier bytes and recipe before applying it with `openpond training prepare-project receipt.json --apply --json`. Output files are created privately and never overwrite an existing path. Apply recomputes the receipt against the pinned local source, then imports resources and saves the already-bound Model in one transaction; dependency or project conflicts cannot partially publish rows. Repeating the exact receipt returns its original saved result. A different preparation cannot overwrite that Model. The supplied recipe is retained.

Preparation and apply do not qualify graders, approve source/privacy reviews, check training readiness, sync/upload resources, allocate compute, start training or change serving. Existing source splits and task/file bytes are preserved. Use the separate readiness and run-review flows before execution; historical fixture passes do not establish that a new Reward binding is qualified.

`--cwd` is an explicit local workspace override. A resumed session uses its stored workspace. Cloud project targets reject local cwd overrides instead of silently changing execution placement.

Project Actions use `openpond/actions` by default. `actions check` validates and builds their registry, `actions build` produces the deterministic local bundle, `actions run` invokes one built action in a child process, and `actions dev` watches the source tree and rebuilds after changes. These commands do not use hosted sandboxes or require an OpenPond API key.

## Adding one task to a hosted Dataset

Save an individual example or issue to an editable Dataset with a JSON file containing `name`, `input`, and optional `expectedOutput`, `split`, `source`, and `tags` fields. Use `input` to record observed failures and set `expectedOutput` only when the expected result is known.

```bash
openpond datasets add-task "$DATASET_ID" --input-file ./task.json --operation-id "$SOURCE_EVENT_ID" --team "$WORKSPACE_ID" --api-base-url "$API_ORIGIN"
```

Use the exact signed-in account and workspace that own the Dataset. Retry with the same task and operation ID to recover its receipt. The receipt identifies the saved task and Dataset revision. Publication, training review, and execution are separate actions.

## Transferring a hosted dataset source

Use the workspace's configured API origin where resumable dataset uploads are available.

```bash
openpond datasets storage --team "$WORKSPACE_ID" --api-base-url "$API_ORIGIN"
openpond datasets stage-file ./examples.jsonl --team "$WORKSPACE_ID" --api-base-url "$API_ORIGIN" --operation-id examples-upload-1
openpond datasets upload-status "$IMPORT_ID" --team "$WORKSPACE_ID" --api-base-url "$API_ORIGIN"
openpond datasets upload-preview "$IMPORT_ID" --file-id "$FILE_ID" --team "$WORKSPACE_ID" --api-base-url "$API_ORIGIN" --limit 10
```

Repeat `stage-file` with the same file bytes and operation ID after an interruption. Use the returned import ID to check verification status or request cleanup with `cancel-upload` and a stable cancellation operation ID. A verified transfer retains the original file. Creating a dataset version is a separate operation.

Use `stage-folder <folder>` with the same workspace, API origin, and operation ID options to stage a directory of up to 100 nonempty regular files. Relative paths are preserved. CSV, JSON, JSONL, and Parquet can be mapped to task rows. Add any other verified files you want to keep to a source-only mapping group.

Inspection starts after each supported file is verified. `upload-preview` returns a bounded sample and separate accepted and rejected counts. For another page, pass the current `revision` as `--revision` and `nextCursor` as `--cursor`. Counts remain provisional until inspection completes.

In TypeScript, import `OpenPondDatasetImportClient` from `openpond-sdk/dataset-workspaces`. Call `begin` with declared file paths and sizes and pass each returned file ID to `uploadFile` with a seekable source, its SHA-256 and a stable completion operation ID. Call `get` to observe verification after a queued response and `preview` to read the source sample and counts.

Read the current mapping with `upload-mapping`. Save a mapping with `upload-mapping --input-file mapping.json` or the TypeScript client's `saveMapping`. The request carries an `operationId`, the `expectedRevision` (zero for the first mapping), and groups of file IDs. A task group specifies input paths and a split. It can also specify reference, context, and family paths. Path arrays preserve literal field names that contain dots. A source-only group retains files as source material. Pass the saved mapping revision via `upload-preview --mapping-revision` to read each sampled row's projection.

Prepare task shards with `upload-materialize <import-id> --input-file prepare.json`. Pass the saved `mappingRevision` and `mappingHash` with a stable `operationId`. Set `allowRejectedRows` after reviewing the exclusions. Read progress and page ready shard references with `upload-materialization <import-id> --materialization-id <id>`.

Save the ready selection with `upload-finish <import-id> --input-file finish.json`, `OpenPondDatasetImportClient.finish`, or Python's `client.dataset_imports.finish`. Supply a name, a stable operation ID, and the ready receipt's materialization ID, mapping revision, mapping hash, and index hash. The receipt returns the saved dataset ID, draft revision, and exact row counts. Retry with the same request to recover that receipt.

Browse the saved draft with `rows <dataset-id> --revision <revision>` or the TypeScript and Python dataset workspace clients' `rows` methods. Use `--split train,validation` to select splits and reuse the returned cursor with the same revision and selection. Each page returns policy-visible fields, source row identity, and the exact total for the selection. A page can be shorter than the requested limit at a shard or response-size boundary.

Use `sources <dataset-id>` to list the verified originals and their relative paths, sizes, digests and roles. Pass `--revision` to require the current draft revision or `--version-revision` to read a published version. Pass a returned file ID to `rows --file-id` to read that file's task rows. The TypeScript client provides `sources` and `versionSources`, and the Python client provides `sources` and `version_sources`.

Use `validate-version <dataset-id> --expected-revision <revision>` before `create-version`. Pass the same draft revision, a stable operation ID, and the workspace, index, and package hashes from validation. Read the published manifest with `version-manifest <dataset-id> --version-revision <revision>` and page its rows with `rows <dataset-id> --version-revision <revision>`. A later editable revision preserves previously published manifests and row cursors.

## Starting a reviewed hosted preparation

`openpond training hosted-start` accepts an existing preparation receipt and an optional signed estimate review:

```bash
openpond training hosted-start preparation.json --team-id <workspace-id> --estimate-review-file estimate.json --yes --json
```

The review file can contain the complete JSON receipt from `hosted-estimate` or its exact `review` object. A complete estimate must match the preparation's workspace, plan ID, plan hash and revision. The CLI validates the file with the SDK schemas and forwards the signed review unchanged; the server verifies its binding, expiry and current pricing. Treat the file as private because it contains the signed review token.

This command retains the preparation's original cap, revision, plan hash and any usage-quote hash. It does not request a new estimate or preparation, reserve a different offering, or raise the budget. `--yes` remains required. Omitting `--estimate-review-file` preserves the existing Start behavior. If the response is uncertain, reconcile the original preparation and Job before retrying that same reviewed input.

## Authentication and configuration

`openpond login` stores account credentials in the encrypted vault under `~/.openpond/secrets/`; non-secret account definitions live in `config.toml`. Use `--account` or `OPENPOND_ACCOUNT` to select a saved account, and `--base-url` when the same handle exists at more than one endpoint. Configuration and caches are private, atomic, and locked across concurrent CLI processes.

Local `serve` and `ui` use an app-home capability token rather than a cloud API key. A normal web launch hands the authenticated URL directly to the browser without printing the token. `openpond ui --no-open` intentionally prints that URL for headless or remote workflows, so treat it as a secret.

## Machine output and exit codes

Commands supporting `--json` emit machine-readable JSON or JSONL without decorative text. Secret values are redacted from errors, event summaries, and cached partition keys.

- `0`: success.
- `1`: runtime, remote, or command failure.
- `2`: usage, parsing, or validation error.
- `124`: bounded non-interactive chat deadline expired.
- Signal exits from owned child processes are reported as failures rather than successful code-zero exits.

Unknown options are rejected by the selected command schema. Arguments after `--` are passed through unchanged.

## Updates and release sources

`openpond --check-update` checks the npm version for npm-installed clients. GitHub archive users should use GitHub releases or rerun the installer for their selected version/channel. Stable tags publish both npm provenance and GitHub checksums only after supported Desktop and CLI smokes pass; nightlies publish GitHub artifacts only.

The complete package guide lives in [apps/cli/README.md](../../apps/cli/README.md).

See [configuration, storage and recovery](configuration.md) for the shared home, settings, migration and backup commands.

UI workflows map to existing command families. SFT + LoRA and RL use ordinary
supervised and GRPO operations. SFT + Engram uses the Engram family, including
`hosted-compile-engram`; SFT + Neuron training uses the neuron-training family,
including `hosted-compile-neuron-training`. Decision Model retains Decision
train/score operations. Use installed help for each exact command. Workflow
labels do not rename commands or change saved artifact formats.

Selective neuron training uses the existing hosted training account:
`openpond training hosted-neuron-training-capability <query.json> --team-id <id> --json`
reads exact availability. The
`hosted-compile-*`, `hosted-prepare-*`, `hosted-start-*`, `hosted-cancel-*`,
`hosted-*-execution`, `hosted-*-executions`, `hosted-save-*-model`,
`hosted-*-serving` and `hosted-control-*-serving` commands retain original
operation, Model version and approval identities. Start and serving activation
require `--yes`. See [Workflows and adapters](model-modifications.md) for reviewed
data, exact artifact and retry semantics; use `openpond training --help` for
complete syntax.

## Filesystem checkpoints

Use `sandbox billing`, `sandbox snapshot-create`, `sandbox get`, `sandbox restore` and `sandbox start` for the quote, capture job, readiness, restore intent and separately funded Start. See [filesystem checkpoints](sandbox-checkpoints.md) for accepted inputs, retention charges and retry boundaries.
