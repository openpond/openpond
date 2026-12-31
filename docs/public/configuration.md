# Configuration, storage and recovery

Desktop, Web, CLI and TUI share one OpenPond home. Stable defaults to `~/.openpond`; nightly defaults to `~/.openpond-nightly`. Set `OPENPOND_HOME` or pass `--home <directory>` to choose another home. Development keeps its existing isolated home under `~/.openpond/openpond-app-dev` (nightly: `openpond-app-nightly-dev`).

## Desktop workspace access

Select **Settings → Account → Workspace** before asking Desktop to message a teammate or delegate a task. A key limited to one workspace can act only there. If you change keys, check the workspace again. Selecting Personal keeps local task requests separate from shared work. Open a conversation in the selected workspace before sending.

For a custom deployment, set both the web origin and API origin under **Account → Advanced**. Desktop uses the web origin for links and the API origin for requests. Sign in with an account for that deployment.

## Desktop product analytics

Official desktop builds can send `desktop_first_opened`, `desktop_opened`, `desktop_authenticated` and `desktop_login_succeeded` to PostHog. First open means the first tracked launch for that OpenPond home, including existing installations upgrading to an instrumented release. App opens count processes, not renderer reloads. Authenticated activity counts each account once per process; successful logins count explicitly saved and verified credentials, not restored sessions or account switching.

Events contain a random installation ID, a process session ID, version, release channel, OS and architecture. Authenticated events use the stable OpenPond user ID. No credentials, email addresses, conversation content, file paths or browser activity are sent. Anonymous installation events are not merged into person profiles. Download clicks on the website are separate from completed downloads and installed apps.

Set `OPENPOND_ANALYTICS_ENABLED=0` to disable desktop analytics. Development is disabled by default; explicitly set `OPENPOND_ANALYTICS_ENABLED=1` to opt in, with events tagged `analytics_environment=development`. Packaged builds use `production`. Only accounts matching `OPENPOND_ANALYTICS_ACCOUNT_ORIGIN` (default `https://openpond.ai`) are tracked, preventing custom account identities from entering the production project.

Release maintainers supply `OPENPOND_POSTHOG_TOKEN` (the public project token, never a personal API key) and optionally `OPENPOND_POSTHOG_HOST` to the desktop bundle step. The release workflow reads the token from its matching GitHub secret and the ingestion host from its matching repository variable, defaulting to US ingestion. Runtime variables with these names can override the bundled settings. Builds without a project token do not send events. First-open delivery retries on the next launch with the same event ID if ingestion fails; other activity is best-effort and never blocks app startup or authentication.

## Browser authentication

Start `openpond ui` and open its full authenticated URL. For the app-server web command, use `--open-browser` or `--print-access-url`. The URL fragment hands the credential to the browser; the browser stores the connection and removes the fragment after connecting. Treat the authenticated URL as a credential. A bare server URL works only after that browser has a saved connection. Served HTML never contains the server token, including on loopback listeners or behind proxies.

## Settings and ownership

Open **Settings → Customization → Configuration** for the TOML editor, effective values, source provenance and verified configuration revisions. General and context controls on this page, along with provider, account and notification settings, use the same backing services as the CLI. Saving applies to the next turn. Current tool execution still checks revocation and trust.

| Data | Authority inside the home |
| --- | --- |
| User defaults, provider/account definitions, notification mode, dataset placement | `config.toml` |
| User instruction files and custom personalities | `instructions/` |
| Sessions, events, approvals, memory, drafts, schedules, saved projects, selections, UI layout and installation/activation records | `state/state.sqlite` |
| Account/provider authentication | Encrypted `secrets/credentials.json`, with local key custody in `secrets/credentials.key` |
| Local runtime attachment | `secrets/server-token` |
| Profile, Harness, Refiner and extension sources | Readable directories in `library/`, or registered external repositories |
| Managed immutable attachments | Content-addressed bytes and manifests in `artifacts/objects/`, with references in SQLite |
| Datasets, Tasksets, model outputs and release evidence | Their existing versioned source/artifact formats, at recorded managed or external roots |
| Reconstructible discovery/model catalogs | `cache/cache.sqlite` |
| Browser cookies and sessions | Chromium-owned storage under `browser/chromium/`; tab metadata is in SQLite |
| Process ownership and migration journal | `runtime/` |

Continuous Review enablement, cadence and execution receipts remain durable schedule records. Harness and Refiner source definitions remain authored files; active bindings and transition history live in SQLite. These are separate from user defaults. Changing the dataset placement preference affects future writes and does not move existing datasets.

Only one runtime may own a home. A second launcher reports the existing runtime. Interrupted scheduled work with an uncertain external outcome is paused for review instead of being blindly replayed.

A server restart preserves the chat and pending inputs, but ends its running local agent turn. Review completed tool activity, then resume in the same chat. If another Codex session has opened that thread for writing, release it from that session before retrying in OpenPond. Turn starts, completions, failures, interruptions and failed runtime diagnostics are correlated by chat/turn IDs in `logs/server.log`; the retained history remains in SQLite.

An ownership failure that occurs before a native turn starts retains the original request in the user queue. **Resume in OpenPond** checks the writer and retries that unchanged request. Stopping a currently running OpenPond turn requires confirmation for that exact turn. If another Codex app owns the thread, choose **Open in Codex**, archive that chat there to release it, then return and choose **Retry**. Recovery restores the same archived native thread without reopening it in the other app. Edited, cancelled or already retried queue entries are not replayed.

`pnpm dev` keeps the development backend running across source edits and retains frontend hot reload. Relaunch to load backend changes. Use `pnpm dev:watch` only when automatic backend restarts are intended; each restart interrupts active local turns. Interactive Codex turns have no default wall-clock deadline; bounded owners such as evaluations retain their explicit execution limits.

## Editing configuration

```sh
openpond config path
openpond config get
openpond config set projects.branch_prefix 'feat/'
openpond config unset projects.branch_prefix
openpond config validate
openpond config effective
openpond config schema
```

`get` includes the raw revision. Scripts can supply `--expected-revision <revision>` for conflict detection. Use `--key-path '["providers","custom.example","enabled"]'` for keys containing dots. Changes use the same interprocess writer as Settings, preserve unrelated comments and reject stale revisions. External editors do not participate in that lock; the app checks observed file changes and blocks conflicting saves.

Omitted keys inherit defaults. Arrays and model references are replaced as units. For a model override, use `{ "mode": "custom", "ref": { "provider_id": "openpond", "model_id": "openpond-chat" } }`; `{ "mode": "inherit" }` restores inheritance where that field supports it. Consult `config schema` for accepted fields and values.

Project configuration lives in `.openpond/config.toml` under a canonical project root. Review it before `openpond config trust --project-root <path>`; use `untrust` to revoke trust. Project settings cannot supply account credentials, custom host commands or broader permission grants. `config effective --project-root <path>` reports accepted layers and ignored untrusted project settings.

### Optional hosted project destination

You can keep files anywhere. To associate a folder with a hosted Project, add this section to its `.openpond/config.toml`. Include `schema_version = 1` at the top of a new file.

```toml
[project.hosted]
api_origin = "https://api.openpond.ai"
workspace_id = "your-workspace-id"
project_id = "your-project-id"
```

Review the file and run `openpond config trust --project-root .` from the folder. Each installation keeps its own trust decision. Leave credentials out of this file. A binding never signs you in or uploads files.

For new dataset uploads, import completion, learning submissions, model syncs, taskset publication and new hosted draft saves, the CLI checks the current folder and the source folder. Discovery stops at the nearest settings file or Git root. Conflicting destinations, untrusted bindings and mismatched workspaces or API origins block submission. Without a destination, the service chooses the appropriate default. Keep the same destination when retrying an operation.

Dataset folder uploads keep a private receipt in the local state database. It records the source path, hashes, requested destination and last confirmed hosted revision. Retrying an operation with a different source or destination is rejected. The top-level `.openpond` directory stays out of the dataset package.

### Downgrading Desktop

Reconcile pending Model package publications with a Desktop version that supports hosted Project destinations. Use the original account, workspace, Project and local state. Verify the original publication receipt and membership. If recovery remains pending, keep the local state and cached package files, and pause publication until a compatible version can recover the operation.

Before using an older version that does not understand `[project.hosted]`, revoke trust with `openpond config untrust --project-root <path>` and keep the original project configuration. Use the same OpenPond home and account scope as the trust grant. The older app will skip that untrusted project configuration. Review and restore trust in a compatible version before submitting from the folder.

Credentials are references to encrypted records or environment variable names. HTTP endpoint URLs cannot contain passwords, tokens or other authentication parameters. Ordinary settings exports omit credentials and machine-specific references and report values that require rebinding:

```sh
openpond config export --file settings.json
```

## Bounded OpChat requests

`opchat chat` uses the selected home's signed-in account and requires an explicit model, workspace, output limit, request ID, deadline and spending cap. It checks that model's current catalog entry in the same workspace before sending one request:

```sh
openpond --home ~/.openpond/openpond-app-dev opchat chat \
  --model <catalog-model-id> --team-id <workspace-id> \
  --message 'Reply with exactly OK' --max-output-tokens 8 \
  --request-id <unique-request-id> --timeout-sec 240 --max-spend <usd>
```

This submits a paid request. The full-context retail reservation must fit `--max-spend`; it is not predicted spend or a physical GPU budget. An API URL override must match the signed-in account's chat origin. Add `--stream` for an SSE transport that stays open through a quiet provider startup. Both modes emit one JSON receipt after completion with the catalog quote, authoritative completion/model/request identity and reported usage. A streamed completion is marked `assembledFromStream`; success requires a terminal finish marker and `[DONE]`. Heartbeats are transport activity, not completion or usage. A successful response still requires ledger reconciliation and does not confirm provider cleanup.

An explicitly approved request can warm a self-hosted model before evaluating an unchanged dataset whose case timeout cannot cover cold startup. Prepare the evaluation first, then start it promptly after warming. The command never retries. Cancellation or a deadline after dispatch leaves charges and provider cleanup unconfirmed until reconciled; a stable request ID is for correlation and does not make replay safe. Provider startup, idle time, storage and cleanup need separate budget and lifecycle controls.

## Local inference and training

To send setup prompts or benchmark a model from your own provider while signed out, configure a loopback OpenAI-compatible server in **Settings → Providers → Local / Custom OpenAI-compatible**. Use the server's provider key and choose one of its models. That server controls GPU acceleration for inference. You can create and edit local setup drafts without connecting a provider.

**This device** supports one-time supervised fine-tuning with LoRA on a single NVIDIA GPU on Linux. Prepare the runtime in the active OpenPond home.

1. Verify that `nvidia-smi` lists the GPU. Create a Python virtual environment at `<active OpenPond home>/training/local-runtime`.
2. Activate that environment and install the CUDA build of PyTorch that matches your driver. Install `transformers`, `peft`, `accelerate`, and `safetensors` in the same environment. [PyTorch installation selector](https://docs.pytorch.org/get-started/locally/)
3. In **New → Model**, select **SFT**, **LoRA**, and **This device**. Import a local Llama, Qwen2, or Qwen3 checkpoint folder with safetensors weights, a fast tokenizer, and a chat template. Select a local Dataset with text prompts and expected answers in its training split.
4. **Preview training examples**, approve the exact rows, and select **Check this device**. After the check passes, use **Start local training**. The setup review shows the GPU and optimizer progress. Reopen the same review to find the run or cancel it.

OpenPond retains the adapter and its hashes in the active home's `training/local-sft/runs/` directory. After installing dependencies and downloading the base model, training can run offline. The local runner loads the on-disk checkpoint and Dataset without OpenPond authentication.

In **Models → Versions**, open a locally trained adapter and choose **Benchmark this version**. Select a local Dataset revision, an optional saved local baseline, and CPU or NVIDIA CUDA. Save the review before selecting **Run saved Benchmark**. OpenPond uses the saved base checkpoint and adapter bytes in the local Python environment. Both versions use the same cases and the Dataset's local graders. The results retain their Benchmark revision and request no hosted inference or grading.

## Local voice dictation

Open **Settings → Voice** to choose the default dictation model. Small English (`small.en-q5_1`, 190 MB) downloads on first use. To use Large V3 Turbo (`large-v3-turbo-q5_0`, 574 MB), click **Download** beside it and wait for **Installed**, then select it as the default or for a single provider. You can cancel a download and retry later.

Codex, Gemini and Claude each start on **Use default**. Select a model beside a provider to override that choice. Other chats always use the default. Dictation runs locally with whisper.cpp. OpenPond reuses model files in `voice-models/` inside the active home. Each transcription loads the model into a separate process that exits afterward. Working memory exceeds the download size.

To configure the initial default before starting OpenPond, set `OPENPOND_WHISPER_MODEL_NAME`, for example `OPENPOND_WHISPER_MODEL_NAME=base.en pnpm dev` for the lighter development setup. Restart OpenPond after changing the environment. Each model name selects its own cached file, so an existing `base.en` download does not prevent the new default from downloading. Set `OPENPOND_WHISPER_MODEL` to use an existing GGML model at a custom path instead of downloading one.

## Upgrading the previous layout

A normal upgrade automatically imports the unambiguous previous installation and opens the app without a success dialog. The source files remain preserved. The importer snapshots the database with SQLite's backup API, builds a candidate home, validates it and installs files using a resumable journal. It preserves history, saved choices, credential ownership, schedule enablement and source identities.

| Previous location | Current location |
| --- | --- |
| `~/.openpond/config.json` | Account definitions in TOML; authentication in the encrypted vault; selections in SQLite |
| `~/.openpond/openpond-app/state.sqlite` | `~/.openpond/state/state.sqlite` |
| `providers.json` and provider vault/key | TOML definitions, shared vault and disposable model catalog cache |
| App preferences in `cache_entries` | TOML user choices and typed SQLite layout records |
| `SOUL.md`, saved personality files and personalization selection | Preserved instruction files and a TOML selector |
| Profile/extension registration and Refiner activation files | Typed SQLite records; source and release bytes remain files |
| App `token` | `secrets/server-token` |
| Electron user-data directory | Verified browser profile copy under the selected home, while the old browser engine is stopped |

`OPENPOND_APP_HOME`, `OPENPOND_CONFIG_DIR` and `--store-dir` are retired runtime options. Use the single home option. To import an explicit previous installation:

```sh
openpond config migrate --home /path/to/new-home \
  --source-app-home /path/to/previous-app \
  --source-config /path/to/previous/config.json --dry-run
```

The dry run reports destinations, counts, credential presence, conflicts, external roots and estimated bytes without exposing credential values. Omit `--dry-run` to apply. Multiple candidates, unknown durable fields, unreadable credentials, active old runtimes and occupied destination databases block import. For a user-edited destination TOML file, supply `--resolution-file choices.json`, containing entries such as `[{"path":["projects","branch_prefix"],"choice":"existing"}]`; every conflicting field needs an `existing` or `imported` choice.

If preparation fails, correct the source, use `config restart-migration`, then retry migration. This keeps the abandoned snapshot. Once installation has started, use `config recover` to resume; preparation cannot be discarded. Unsupported versions refuse writes. Do not run an older executable against the new home.

## Recovery and backup

Invalid settings surface in Settings with their file location and correction action. Startup failures open an authenticated recovery surface before execution starts. CLI failures include a structured issue and return nonzero. A corrected file or completed recovery clears the issue after validation.

```sh
openpond config doctor
openpond config revisions
openpond config recover --revision <verified-revision>
```

Full recovery backups require the runtime to be stopped and a separately stored 32-byte encryption key (raw bytes or base64). Keep the key separate from the exported backup:

```sh
openpond config backup --file /backup/openpond.opbk --key-file /separate/key
openpond config restore --home /path/to/fresh-home \
  --file /backup/openpond.opbk --key-file /separate/key
```

Restore authenticates the encrypted archive, verifies file/object integrity and writes into a fresh home. It refuses to overwrite an existing home. External repositories and datasets are listed with availability and inclusion status; missing external data is reported. Browser engine storage is excluded from this export. After the new runtime accepts writes, restoring an earlier backup into another home excludes those newer writes; there is no automatic downgrade.

Mutable artifact placement records follow the restored home. Immutable evaluation receipts retain their original bytes and hashes; recorded location mappings let evidence readers find moved files without changing those receipts.

Configuration, source, history and user exports are not deleted by age. The disposable cache uses expiry and a 512 MiB payload budget; `config clear-cache` rebuilds discovery data without removing settings or history. Logs retain up to 14 days and 256 MiB. Referenced or pinned managed artifacts are protected from orphan collection, which also requires a complete reference scan and seven-day grace period. Automatic SQLite migration snapshots retain at most two copies within a 2 GiB disk budget. The newest recovery copy is always retained, even if it alone exceeds the budget; manual recovery exports are unaffected. An unchanged failed upgrade reuses its verified snapshot, while changed source data requires a new copy. Pending schema changes commit together, and old snapshots are pruned only after successful initialization. Desktop shows storage-upgrade progress and allows a bounded 30-minute migration stage instead of applying the ordinary startup deadline. User-exported diagnostic bundles are user-owned.

POSIX storage uses private file modes. Windows uses a protected owner ACL; Windows packaged distribution remains paused as documented in the [Desktop platform policy](desktop.md). Directory flush support differs by OS, and arbitrary concurrent external filesystem edits cannot be made transactional with app writes.
