# Development Setup

## Quick Start

OpenPond requires:

- Node.js 24.18.0
- pnpm 11.13.0
- uv 0.13.4 or newer for dataset workers and Python tests

Install dependencies from the repository root and start the local app:

```bash
pnpm install
pnpm dev
```

`pnpm dev` starts the app server, Vite renderer and Electron desktop app. If the app is already running, keep using the existing process.

On the first launch, esbuild prepares workspace JavaScript and a server bundle in separate `dist-dev` directories. Subsequent launches check the inputs and generated files before reusing them. A server edit rebuilds the server bundle without recompiling unchanged packages. Desktop development runs the server with Electron’s bundled Node runtime to use the same pointer-compressed heap as the packaged app. Standalone server and browser development use system Node. Watch mode runs the server source directly with `tsx` so it can track individual file edits. Use `pnpm run build:server` for the regular compiled server.

Development also reuses the Electron main and preload bundles when their inputs, build settings and outputs match. A changed or missing bundle triggers a rebuild on the next launch. Release builds always regenerate both bundles.

Vite groups the workspace and SDK entry points used by the renderer. Changes to compiled workspace packages invalidate the optimized dependency cache on the next launch. The development workspace uses an explicit list so optimized files keep their URLs across the first restart. When adding a CommonJS dependency, include it in the optimizer entries in `apps/web/vite.workspace.config.ts`. Import UI icons through `components/icons.ts` so development loads only the selected icons. The dev server caches those bundles and checks them against the source and lockfile. In desktop development, the first editor import prepares Monaco’s shared modules and styles. Charts and Word previews also bundle on the first request for their respective libraries. The terminal uses xterm’s native ES modules. Vite still handles its workers. DevTools can request source maps on demand.

Desktop opens the splash while Vite and the server start. It waits for Vite to serve the transformed entry module before navigating to the workspace. The supervisor sends the local connection to Electron over a private pipe once the server is ready. The renderer receives it through the usual preload bridge. Node caches compiled server modules under `node_modules/.cache` between launches. Use `pnpm dev:web` for browser development with the local server connection. A standalone renderer prepares its local packages on first launch.

The initial renderer entry loads the base styles and splash. The workspace imports its own stylesheet as its modules load, so the initial bootstrap request can start earlier. Vite warms the entry points for the workspace, main pane and composer during development. The research shell handles chat links immediately and loads the learning client for a grader binding when that panel needs it.

Shared schemas with many fields can use `deferredObject` or `deferredStrictObject` from `@openpond/harness/common`. Use them only for static shapes. Validation, composition or inspection can trigger the first read, and subsequent reads share the same shape. Keep any work that must run at module initialization outside the factory. Server and production renderer builds also defer static Zod object literals in built workspace packages. The server build applies the same optimization to its own TypeScript source. Both preserve strict objects and leave runtime factories and custom options alone.

The release server bundle also defers construction of static schema constants. The build marks supported constructors, resolves references in the single linked bundle before minification, and constructs each schema once on first access. This extra build step stays out of `pnpm dev`. Keep registration, initialization side effects and dynamic default values outside these declarations. When measuring the change, compare both module loading and server initialization because some schemas are first used during startup.

Desktop loads the workspace with `/v1/bootstrap?deferProviderDiscovery=1&projection=workspace`. The active account, approvals, local sessions and event position are available at that point. When the response sets `historyDeferred`, the sidebar requests `/v1/bootstrap?projection=history` separately. The default bootstrap response still includes both sets of sessions.

Desktop prepares an empty grid while the server starts. The first shell can reuse it only after the scoped layout read confirms the default arrangement. A saved layout follows the regular restore path. Project selection, home layout and training navigation reads start together. The editor receives its draft owner before mounting. The provider refresh, history scan and secondary Activity panel wait for the splash to close and the renderer to paint. Their scheduling delay is capped at 500 ms. The packaged server starts Codex discovery on demand and reuses the inspected executable for the account probe. Opening Activity directly bypasses the delay. Background jobs and the live event stream run independently. The usage rings show cached values during startup and refresh after one second or when opened.

For unopened, inactive Codex conversations the sidebar requests a compact view with `projection=sidebar`. The response contains session metadata and events needed to display goals. These responses use their own revisions and stay out of the transcript cache. Opening the conversation requests the full tail. The app home keeps a bounded `cache/codex-history-v1.json` with file revision hashes, activity status and timestamps. Clearing it while the app is closed causes the next history scan to read the original logs again.

Packaged desktop starts a loopback listener for its installed web assets while the backend opens the database. On Linux and macOS the packaged server loads its code while Electron resolves the login shell’s executable search path. It receives that path over a private pipe before looking up tools. When a new desktop home has no profile to import, the server prepares the default profile alongside the blank harness and waits for it before listening. The renderer waits for the authenticated connection through the preload bridge before fetching workspace data. Desktop staging uses the target Electron runtime to load the server module and cache the code used during import. It does not start the server. The package includes both JavaScript and a V8 code cache. The launcher verifies the source and cache digest before using the cache. Missing, mismatched or incompatible cache data leaves the JavaScript executable. Node caches other modules under `cache/server-v8` in the app home.

For a new packaged home, staging runs the SQLite migrations in a temporary directory, verifies that the application tables are empty and embeds the compressed database in the server bundle. Startup installs it under the schema lock only when no database or journal exists. Existing homes still run the normal checks and upgrades. Separate experiment scheduling, improvement and billing databases open on first use, including scheduled work.

For startup measurements, look for `desktop startup timings` in the desktop log and `server startup timings` in the server log. The desktop log reports milliseconds of Electron process uptime. The packaged benchmark also estimates `logTimes.desktop.runtimeStartMs` from launch to the start of that uptime clock. This captures early native work such as Linux font indexing that can happen before application code runs. For a desktop-owned server, `serverSpawnMs` records when Electron starts the child process and `serverMs` records when the connection is ready. Compare `dataMs`, `commitMs` and `visibleMs` for launches with `ready` set to true. The server reports elapsed process time and initialization duration separately. The renderer's Performance panel shows `openpond.startup.data` and `openpond.startup.workspace`, plus `.start` and `.end` marks for `openpond.startup.bootstrap` and `openpond.startup.history`. The startup benchmark includes these numeric fields in `logTimes.desktop` and `logTimes.server` when the current launch logged them. These clocks start in different processes, and their intervals overlap. The difference between `processMs` and `initializationMs` includes module loading and other work before server initialization.

Desktop requests account-scoped preferences with the initial workspace so both use the same configuration revision. When Chromium records the workspace request, the benchmark reports its duration and start offset from `openpond.startup.bootstrap.start` in `bootstrapRequests`. If the client sends a separate preferences request, its timing appears there too. `afterResponsesMs` measures the time from the last response until the renderer finishes bootstrap, including time spent waiting for the main thread and applying preferences. These measurements are collected after the typing check.

Renderer edits use Vite hot reload. Restart the dev command to pick up server, package or Electron main/preload changes. Use `pnpm dev:watch` for automatic backend restarts during server development. Each restart interrupts active agent turns.

### Startup benchmark

Run these commands in a graphical desktop session. Use an unpacked executable or macOS app bundle outside the checkout for the packaged command. The benchmark clears `NODE_PATH` for that launch so the package must resolve its own dependencies. On a fresh profile, verify that the workspace has a selected local profile and a Git commit. A missing Agent SDK can otherwise produce a misleadingly fast launch.

```sh
pnpm benchmark:startup --runs 4 --json startup-dev.json
pnpm benchmark:startup --fresh --runs 3 --json startup-cold.json
pnpm benchmark:startup --app /path/to/openpond --runs 4 --json startup-packaged.json
pnpm benchmark:startup --app /path/to/openpond --fresh-home --runs 10 --json startup-linux.json
```

Each invocation creates an isolated OpenPond home, browser profile and Codex directory. The development benchmark uses the desktop dev runner with its own Vite cache and ports. The first run uses a fresh profile. The remaining runs reuse that profile unless you pass `--fresh`. That option creates a new isolated profile and Vite cache for every run and reports `freshMedian`. Existing development build caches and OS file caches may already be warm. The benchmark dismisses onboarding if shown, types and removes a character without sending it, then closes its own app and deletes the temporary profile after the last run.

On Linux, `--fresh-home` runs a packaged app with a new temporary home, Claude directory and XDG cache, configuration, data and state directories on every launch. It includes `--fresh`. This measures the cost of rebuilding user caches such as Fontconfig. The machine still shares its system fonts, filesystem page cache and desktop session. Use `--fresh` alone to measure a new installation on an existing account. Compare `typingSpreadMs` (minimum, nearest-rank 90th percentile and maximum) alongside the median. With fewer than ten samples, the 90th percentile is the maximum.

Compare restarts separately from the first run, on the same machine under similar load. A fresh OpenPond profile may still discover history from other installed providers. To exclude existing Claude history, point `CLAUDE_CONFIG_DIR` at an empty directory for the benchmark. Keep the operating system home and its caches consistent across runs. Times start at process launch and exclude package manager overhead. `navigationMs` and `workspaceMs` estimate when the renderer started navigating and when React committed the workspace. `visibleMs` requires the workspace commit and splash dismissal. `typingMs` includes focus and confirmation that the editor accepted input. `requests` counts completed renderer resource entries when the composer becomes editable. `bootstrapMs` covers the workspace and preference reads. Development also reports when the runner starts the server, Vite and desktop, when Vite begins listening (`viteListeningMs`), when it finishes serving the first transformed entry module (`entryServedMs`) and when the server announces readiness. These phases overlap.

The sampler records peak summed process RSS in MiB and peak reported CPU percentage through typing. Shared pages can count more than once and CPU can exceed 100% on multiple cores. On Linux, `memoryAtPeakRss` and `memoryAtInput` break down memory by process role at the sampled RSS peak and just after typing. PSS divides shared pages among the processes using them. Private memory counts pages that belong to one process. A nonzero `missing` means some processes exited or could not be read. The restart medians for input PSS and private memory use complete snapshots only. `serverCacheFiles` counts files after the packaged app exits. It does not measure cache hits.


If the window goes blank, press Ctrl+Shift+R (Cmd+Shift+R on macOS) to retry after checking server readiness. On Linux and Windows, press Alt to open the recovery menu with Retry App, Restart App, Open Logs, and developer tools; macOS exposes these in the View menu. Renderer crashes and failed loads receive one automatic retry, then a recovery page. Restart App replaces Electron while keeping the dev server and Vite running. Unsaved renderer state and Electron-owned browser panels are lost on restart.

Use `pnpm stable` for the separate frozen desktop build without renderer hot reload. Typechecking and release builds remain available through `pnpm typecheck` and `pnpm build`.

## Toolchain

The web app uses Vite 8. Workspace checks, CI typechecks and SDK, Harness and Evals release builds use native TypeScript 7.1.2. Both `pnpm typecheck` and `pnpm typecheck:native` run the same incremental workspace check. The separate `typescript` dependency provides the JavaScript compiler API for repository checks and declaration bundling.

Use `pnpm lint` to audit correctness rules, `pnpm format <files>` to format selected files, and `pnpm format:check <files>` to check formatting. These commands use pinned Oxlint/Oxfmt versions; existing repository-wide findings are not yet a CI gate. Avoid repository-wide formatting during unrelated work.


## Test Commands

Use the smallest confidence layer that matches the change:

```bash
pnpm test                   # pure logic, package units, and server-rendered UI
pnpm run test:unit          # explicit alias for the fast default layer
pnpm run test:system        # SQLite, Git, filesystem, process, and service boundaries
pnpm run test:integration   # cross-process CLI behavior
pnpm run test:contract      # built server and Agent SDK contracts
pnpm run test:release       # built CLI distribution smoke
pnpm run test:image         # ImageMagick-dependent pixel inspection
pnpm run test:python        # both Python projects
pnpm run test:all           # every deterministic non-live layer
pnpm run test:live          # explicit external/live-provider checks
```

`pnpm run verify:quick` runs typechecking plus the fast unit layer. The complete deterministic matrix runs in CI rather than behind a package-level push command. Coverage and per-file timing are collected by `pnpm run test:observe`; they run weekly in CI instead of adding instrumentation to every pull request.

Local TypeScript scripts run at lower process priority. On Linux, they use `flock`
(from util-linux) to share one local compiler slot for checks and compiled package builds.
`pnpm dev` does not typecheck or use this slot. Checks retain their full scope
and incremental caches. Other platforms use lower priority without the shared queue.
Native checks default to one checker, one project builder, two Go threads and a
5 GiB garbage collection target. On Linux with a systemd user manager and cgroup
v2, memory pressure starts at 6 GiB. The scope caps memory at 6.5 GiB and swap at
512 MiB. A check that exceeds the budget can exit with status 137. Use a package
check for focused work. Direct compiler commands and editor language servers
bypass the runner. Use `node scripts/run-typescript.mjs tsgo <args>` for custom
checks. CI runs without the local limits.
For a deliberate full-speed local run, use `TYPECHECK_UNRESTRICTED=1 pnpm run typecheck`.

Pull requests use affected-test selection unless test infrastructure, shared contracts, production deletions, or broad cross-domain changes require the full matrix. Full CI runs static checks and artifact builds in parallel, shards unit and system coverage two ways, and starts integration/release consumers as soon as the verified build is available. CLI distribution installation proof runs for CLI, package, lockfile, and release changes.

Every push to `master` runs the complete deterministic matrix regardless of changed-file scope, including image inspection and CLI distribution installation. Package release workflows only trigger for their version manifests, wait for the required `Checks` result, and then perform publication-specific build, clean-consumer, installation, or provenance proof without repeating source unit suites.

Tests that launch a process, open SQLite, create a temporary filesystem, or listen on a network port belong in the system manifest at `scripts/test-suite-manifest.ts`. Keep UI tests for state, accessibility, navigation, persistence, errors, and user-visible results. Avoid assertions that only freeze a class name, wrapper, icon asset, or incidental copy.

## Repository Layout

```text
apps/
  cli/            # published openpond/op CLI and bundled runtime assets
  desktop/        # Electron main process, preload, and packaging config
  server/         # local API, persistence, orchestration, and training services
  terminal/       # server-backed terminal UI
  web/            # React renderer shared by desktop and browser mode
packages/
  agent-sdk/       # agent authoring SDK, CLI, templates, examples, and evals
  cloud/           # OpenPond API, profile, Git, and hosted-workspace clients
  codex-provider/  # Codex app-server provider integration
  connected-apps/  # shared connected-app catalog and capability contracts
  contracts/       # shared schemas and cross-process TypeScript contracts
  runtime/         # provider-neutral turn, tool, and orchestration primitives
  taskset-sdk/     # Taskset validation, materialization, graders, and baselines
  training-sdk/    # training plans, bundles, destinations, and adapters
python/
  openpond-training/ # optional local training and inference worker
docs/
  public/          # user-facing product and workflow guides
  working-docs/    # implementation plans, investigations, and evidence
scripts/           # development supervision, builds, verification, and release tooling
tests/             # root unit, integration, contract, live, and smoke tests
```

See [configuration, storage and recovery](configuration.md) for the shared home, settings, migration and backup commands.
