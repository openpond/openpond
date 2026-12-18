The app should be run with `pnpm dev` for local testing. If an app is already running, you do not need to start another one from the terminal.

## UI patterns

Show user-facing errors through the existing app toast system (`useErrorToast` / `useAppToast`, or `ErrorToast` for render branches). Do not render request, connection, action, save, or validation failures as inline text, banners, callouts, or error-only replacement screens in pages, dialogs, forms, sidebars, or the composer. Keep retry and recovery controls available without repeating the error inline. Transport outages belong to the shell's deduplicated connection toast; do not emit another toast per failed request. Stored failure evidence in run results, diagnostics, and conversation history is record content, not a new notification. Fatal startup/render failures before the toast shell exists may use the established recovery screen.

For a list of selectable values, use the existing `DropdownSelect` (`apps/web/src/components/DropdownSelect.tsx`) or the relevant established picker. Show the selected value in the trigger and the choices in the dropdown; do not just render all the options as an inline list or invent a one-off native select. Collections of saved records still use tables: reuse the existing experiment table layout and shared page styles. Inspect a current rendered screen and match its spacing, typography, controls, and table geometry before calling UI work complete. Keep this guidance here; do not add a separate OpenPond design-system document.

Use badges, pills, or plainly spaced text for authored desktop labels and metadata. Avoid middle-dot separators in UI copy. Preserve punctuation in user content and saved identifiers.

UI colors belong in `apps/web/src/styles/theme.css`. Use semantic CSS variables in components; keep light and dark values together there. After changing the palette, run `pnpm theme:generate`; `pnpm theme:check` checks color ownership and generated data. Monaco and authored brand/media artwork are explicit exceptions.

## Development and validation

Public source, documentation and package metadata must use portable paths and configured endpoints; keep private repository paths, deployment details and real operator account or resource identifiers out of the public tree.

Use the official OpenPond CLI for supported operations, including experiment preparation, execution, status, results and comparison. Check the CLI help or command reference before creating helper scripts. Do not duplicate existing CLI authentication or API operations in custom scripts; use a custom helper only for a verified capability gap.

When using an account already configured in the running desktop app, run the CLI with that app's OpenPond home. The standard development home is `~/.openpond/openpond-app-dev`; pass it with `--home` unless the running app uses an explicit override. Check the home and account context before diagnosing missing authentication or asking the user to log in. A missing session in the CLI's default home does not mean the desktop credentials are missing. See `docs/public/configuration.md`.

Typechecking is selective validation, not a default step after every edit or turn. Do not run a full-repository typecheck for documentation, copy, styling, or small implementation changes without a concrete type-related concern. Prefer existing diagnostics and the smallest relevant package/project check when changing shared types, public interfaces, module boundaries, TypeScript configuration, or investigating a type error. Batch related edits and run the needed check once; repeat only after relevant changes or to verify a fix for a reported failure. Leave routine full-repository checking to CI unless the user requests it or a broad cross-project change needs local validation. Do not run a build merely as a substitute for a skipped typecheck, and state accurately which checks were run or skipped.

For TypeScript validation, use `pnpm run typecheck` or the package's typecheck/build script. For a custom compiler invocation, use `node scripts/run-typescript.mjs tsgo <args>` from the repository root. The runner lowers local priority, uses one checker and one project builder by default, and serializes Linux compiler runs. With a systemd user manager and cgroup v2, each local check is limited to 6.5 GiB of memory and 512 MiB of swap. Reuse an already-running check rather than starting duplicates. CI runs unrestricted; `TYPECHECK_UNRESTRICTED=1` explicitly opts out locally.

Keep files and folders organized for maintainability. Split large components, utilities, and modules into focused files before they become difficult to work with; avoid letting the codebase drift into oversized 2,000-line files that are hard to review, test, and change.

This app is a heavy WIP, optimize for new features, do not worry about supporting legacy or fallback code branches unless explicitly asked

NO Cutting corners or stopping with an MVP, every feature should be fully thought out and coded when prompted

Tests are a deliberate risk-control tool, not an automatic companion to every code change. Add or keep a test when it protects a durable public contract, security or data boundary, concurrency/lifecycle invariant, non-trivial algorithm, or a small number of representative end-to-end paths. Prefer one strong boundary test over parallel unit, projection, registry, prompt-copy, and UI-markup tests for the same behavior. Do not add tests whose main assertion is exact prose, CSS classes, icon names, registry ordering, trivial selectors, or implementation wiring already covered by typechecking, builds, or a stronger boundary test. Every new test should have a short, understandable failure story: what meaningful regression it catches and why existing coverage would miss it.
