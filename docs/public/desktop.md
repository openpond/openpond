# OpenPond Desktop

OpenPond Desktop is the local-first Electron app. It keeps chat state, provider settings, approvals, source review, and process ownership on your machine while allowing selected work to run in OpenPond Cloud.

## Install and platform support

Stable GitHub releases provide packaged Desktop builds for:

- Linux x64 and arm64 as AppImage files.
- macOS x64 and arm64 as zip files.

Windows is currently paused. The repository still contains a development NSIS command, but Windows is not a supported release target until its packaged smoke lane is restored. Homebrew and winget manifests are not published.

Download a build from the GitHub release matching your architecture. Release assets are accompanied by `SHA256SUMS.txt`. macOS builds are signed with the Lost Labs LLC Developer ID, notarized by Apple, and validated with Gatekeeper before publication.

## Local-first behavior

The Desktop process owns the main window and browser views. It either reuses a healthy explicitly configured local server or starts one owned server process. Owned processes are drained and terminated with the app; reused servers are never killed by Desktop.

Durable sessions, events, approvals, usage, and projections live in the local SQLite store. Renderer state is a bounded live projection, so opening a long-running chat does not load all durable history into memory. Older selected-thread history is loaded in pages.

## Activity

Open **Activity** and choose **All activity** to see agents, schedules, actions and model requests together. Choose **Models** in the same menu for served custom models. Chat turns, tool calls and background reviews remain in **Usage**. Hosted requests come from your selected workspace, including requests made while Desktop was closed. All members of a shared workspace can see its hosted model requests, subject to model and project access. The initials beside each request match the team avatars in the top bar. Hover for the caller’s name or open the request for details.

Active requests appear first. Select a model request and open **Runs** in the details sidebar to browse that model’s history across callers. Select a run to inspect it, then return to **Runs** to continue from the selected request. You can also expand the model in the main list or select **Load earlier model requests** for older pages. Select a request to inspect its ID, execution outcome, serving mode and available usage. **Unknown** means the service lacks enough evidence to confirm the outcome. History can remain visible after output retention expires.

### Publish an action

A Profile Agent owns its action code. Open **Activity → Actions**, select a local action and choose **Publish to cloud**. Check the workspace, package files, included actions and MCP setting. **Confirm publish** uploads that Agent package and requests cloud validation and publication. Other Profile packages stay on the device. **Uploaded** means the source reached the workspace. **Published** means a snapshot is available. Publishing does not start a schedule.

**Delete agent** archives a completed local agent conversation. For definitions and shared items, deletion removes the entry from your Activity list and preserves the source, deployment and history. Use **Undo** to restore the item or **Filter → Restore deleted items** for removed definitions.

## Projects and local folders

Use **Home** to browse registered local folders and the hosted resources you can access in the selected workspace. Choose a Project to narrow the view. Personal and workspace Projects have separate visibility. You can keep the default Project or create another in **Manage projects**.

To work with an existing folder, open the hosted Project in **Manage projects**.

1. Under **Local sources**, choose **Register folder** if Desktop does not know the folder yet.
2. Pick the registered folder and select **Attach folder**. Repeat for other source folders.
3. Link existing Models, Benchmarks, Datasets or Graders from the Project's resource list. A resource can belong to several authorized Projects.

Attaching a folder leaves it in place. Detaching it preserves the files. Submit or publish the resources you want hosted. A repository checkout and its runtime stay separate from these organizational links. Private benchmark drafts remain visible only to their author.

Desktop remembers folder associations on this device. For a portable destination shared with the CLI, see [trusted project settings](./configuration.md#optional-hosted-project-destination). The **New project directory** preference controls where new folders start.

## Develop layout

Choose **Layout** → **Develop** to open Chat, Editor and Terminal. The file
tree opens inside Editor. Use the sidebar button to hide or show it, or choose
**Workspace files** to bring it back. Hover over a card tab and click its **×**
to close just that tab. Generated files remain available under **Outputs**.

## Python in a local folder

Open a Python file in the active local folder. If no interpreter is configured,
choose **Set up a virtual environment** in the yellow bar above the code. In **Python environment**,
choose an interpreter and select **Use for project**, or choose **Create .venv with uv**.
Click the environment name above the code to change interpreters or manage packages.

Open **Terminal**. **+ Shell** starts a shell. **+ Python** starts a live
prompt using the saved interpreter, or asks you to choose one the first time.
**Environments** lets you select a trusted Python 3 executable and manage
packages without opening a terminal session. **Use for project** saves the
selection for the local folder. **Start Python** also opens a prompt. The editor,
Pyright language server and debugger use the project selection. An existing
terminal keeps the interpreter it started with.

With `uv` installed, **Create .venv with uv** creates a new environment in the
project. The package controls list installed versions, install packages by
name or version, install the project's `requirements.txt` and remove packages.
Package changes require a virtual environment. Review dependencies before
installation because installers can run code on the machine.

### Run and inspect code

Click the green play icon above the code to run the file in Terminal.
Open **More Python actions** (…) to run a cell, the selection or the current line.
The file and cell actions use the current editor text, including unsaved edits.
A line starting with `# %%` separates cells.

| Action | Shortcut |
| --- | --- |
| Run the selection or current line | Shift+Enter |
| Run the current cell | Ctrl/Cmd+Enter |
| Run the file | Ctrl/Cmd+Shift+Enter |
| Toggle a breakpoint | F9 |
| Debug a saved file or continue | F5 |
| Step over, in or out | F10, F11 or Shift+F11 |

The prompt retains variables across commands while the session is running.
Hiding the dock keeps the session alive. Restarting Python clears its state.
**Inspect Python variables** captures a snapshot with small previews of pandas
DataFrames, NumPy arrays and PyTorch tensors. Refresh after running more code.
Matplotlib plots appear beside the prompt. Use `display(image)` for a Pillow
image or `display(figure)` for a specific figure. Select a preview to download
the PNG.

### Debug a saved file

Click the environment name above the code or **Environments** in Terminal
to **Install debugpy** in a virtual environment. Save the file, click the gutter
to set a breakpoint and click the green bug icon above the code or press F5.
While paused, choose **Continue** to resume or the stop button to end the session.
**Debugger** in the terminal toolbar opens the Variables dock. The Variables
dock shows the paused line, call stack, locals, watches and debug console.
Select a frame to inspect it. Watch expressions execute when the frame is
inspected and can change program state. The debugger pauses on uncaught
exceptions by default. It runs in a separate process and leaves the live
terminal intact. Switching away from the current workspace ends debugging.

### Share a session with a chat

In a local chat, choose **Share with agent** on one Python tab. Agents with
the `python_session` tool can request a snippet for that chat and folder.
Review each request before choosing **Allow once**. Approved code runs locally
with your permissions and can read files or change live variables. Up to 8,000
characters of printed output and errors go back to the agent. **Stop sharing**
revokes access. Use **Interrupt** to stop code that is already running.

## Data locations

The default home is `~/.openpond` for stable and `~/.openpond-nightly` for nightly. `config.toml` holds user settings, `state/state.sqlite` holds durable records, and `secrets/` holds encrypted authentication and the private local server token. Use `OPENPOND_HOME` or `--home` for an isolated home.

Settings → Customization → Configuration exposes the shared file, effective values and recovery controls. Existing installations migrate automatically when their sources are unambiguous and stopped. See [configuration, storage and recovery](configuration.md) for the old-to-new mapping, script changes, backups and downgrade limits.

## Diagnostics and recovery

Use Settings → Diagnostics to inspect the renderer, server, owned process, and browser-control state. Diagnostic process sampling is bounded and single-flight. Renderer failures are forwarded to the local server log without including capability tokens or provider credentials.

If startup fails:

1. Confirm no stale app instance is holding the selected port.
2. Check the app log and server health diagnostics.
3. Verify that the application home is writable and its SQLite file is not on a read-only filesystem.
4. When reusing a server, verify that its token file belongs to the same app home.

## Updates

Desktop release artifacts are published through the root release workflow. The app does not treat an npm CLI version as a Desktop update. Consult GitHub releases for the current Desktop channel and platform artifacts.

For development and packaging details, see [the Desktop developer runbook](../../apps/desktop/README.md).
