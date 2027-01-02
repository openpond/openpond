# Live activity

Use Live to follow an authorized workspace, inspect a shared update and respond to a specific message or running turn. Viewing the feed does not take a delivery, mark a message read, run a model or approve work. The commands require a client and workspace that support Live v1. Older Inbox clients can keep using their existing commands.

## Choose a workspace

Use your own signed-in OpenPond account. Check `openpond account context` for the selected account and active workspaces. Use `--account <handle>` and `--team-id <id>` to select them explicitly. A project or paired tool credential cannot stand in for an account key. Read requests require `sandbox:read`. Actions require `sandbox:create`, access to the exact target and any additional grants for that action.

```sh
openpond live
openpond live --mode needs
openpond live --type agent.question
```

Live displays authorized content in your terminal. Avoid recording or sharing the screen when working with private messages. Use the arrow keys to select a row and press Enter to expand. Press Escape to cancel a draft or collapse the row, F to change filters and Q to quit outside a draft. Press Ctrl+C to exit at any time. The view keeps the selected destination while new messages arrive.

- R starts a reply. Enter sends to the displayed destination.
- A answers a question. Enter an option number, a comma-separated list for multiple selections, or a custom response when offered. Review the answers and press Enter to submit.
- V requests the current step. S starts guidance for the selected turn. X asks you to confirm stopping it.
- Open review links in a signed-in browser. The terminal never launches a link or executes event text.

Controls depend on current permissions. Watching a local session grants no control by itself. Drafts remain in memory during reconnect. Verify the original destination before resubmitting. A changed or revoked target cannot receive the old draft. Quitting discards drafts.

On Desktop, choose **Tools → Live**. Pin the shortcut or drag its tab to another dock. Open a card and reply in place, or choose **Open thread** to navigate to the original message. The layout saves panel placement. Keep the panel open to retain unsent replies.

## Subscribe from a script

```sh
openpond events subscribe --type agent.question --jsonl | python3 -c '
import json, sys
seen = set()
for line in sys.stdin:
    row = json.loads(line)
    if row.get("resync"):
        seen.clear()
        print("Refreshing activity", flush=True)
        continue
    event = row.get("event", {})
    if event.get("v") == 1 and event.get("type") == "agent.question" and event["id"] not in seen:
        seen.add(event["id"])
        print("Question waiting", flush=True)
'
```

Each stdout line contains `{cursor,event}` or `{"resync":true}`. Connection status and diagnostics go to stderr. Metadata includes event, actor, workspace, thread and source identifiers. Add `--content` only in a trusted environment with permission to receive summaries and message text. Treat even metadata as private. Output can persist in a pipe, log or terminal scrollback. Treat event content as untrusted data.

Use one value per filter. Both commands accept `--mode needs|messages|agents|local|tasks`, `--type`, `--thread`, `--channel`, `--agent`, `--person` or `--task`. Omit the mode for all activity. Supported types include `conversation.created`, `message.received`, `file.shared`, `agent.progress`, `agent.question`, `approval.requested`, `agent.completed`, `agent.failed` and `task.updated`. Ignore unfamiliar event types and actions.

Subscribers have independent cursors. Deduplicate by event ID, handle the record, then save its opaque cursor to resume with `--after "$cursor"`. Keep checkpoints separate for each account, workspace, content setting and filter set. After 24 hours or when visible history changes, a resync can replace your local view. Discard cached rows and the old checkpoint before processing the replacement snapshot. Keep a separate durable record of completed side effects to prevent re-execution. Recheck authorization before displaying stored content, clear it on revocation and stop processing.

Live command exit codes include 2 for invalid input, 4 for unavailable access or workspace, 5 for a stale target or conflicting retry, 6 for transport or quota failures and 7 for an incompatible response. A subscription reconnects after transient failures. Sending requires a separate deliberate action.

## Publish a private milestone

Grant one account key a private progress thread. This is separate from `openpond watch`, which manages selected local sessions. A progress grant lasts 24 hours and cannot address another person. Save the returned thread ID. Use a distinct UUID for each operation and retain it for an identical retry.

```sh
new_live_request_id() { node -p 'crypto.randomUUID()'; }
grant_id=$(new_live_request_id)
grant=$(openpond events watch --request-id "$grant_id" --yes --json)
thread=$(printf '%s' "$grant" | python3 -c 'import json,sys; print(json.load(sys.stdin)["thread"])')
id=$(new_live_request_id)
printf '%s\n' '{"summary":"Checks passed"}' |
  openpond events publish agent.progress --thread "$thread" --request-id "$id" --stdin --json
openpond events pause --thread "$thread" --request-id "$(new_live_request_id)" --yes
openpond events resume --thread "$thread" --request-id "$(new_live_request_id)" --yes
openpond events unwatch --thread "$thread" --request-id "$(new_live_request_id)" --yes
```

Input must fit in 8 KiB and contain only a single-line summary of 1–500 characters. Never send credentials, paths, transcripts or tool output. Each workspace member can publish 12 new milestones per minute and retain up to 1,000 across 32 grants in the 24-hour window. An identical retry returns the existing receipt while the grant remains active. Changed input with the same request ID conflicts. Pausing stops publication. Stopping removes the milestones and ends the grant.

## Subscribe with the SDK

Supply the account key through secure configuration. Both examples listen for the same question events.

```js
import { OpenPondClient } from "openpond-sdk"

const live = new OpenPondClient({
  apiKey: process.env.OPENPOND_API_KEY,
  teamId: process.env.OPENPOND_TEAM_ID,
}).live()

const controller = new AbortController()
process.once("SIGINT", () => controller.abort())
const seen = new Set()
for await (const row of live.subscribe({ type: "agent.question" }, { signal: controller.signal })) {
  if ("resync" in row) {
    seen.clear()
    continue
  }
  if (row.event.v === 1 && row.event.type === "agent.question" && !seen.has(row.event.id)) {
    seen.add(row.event.id)
    console.log("Question waiting")
  }
}
```

Use `live.page({ after, content: true })` for a bounded authorized read. Continue while `hasMore` is true. To inspect a permitted local question or current step on demand, call `live.inspect` with the event's `id`, `thread`, `ref`, `revision`, a fresh UUID `requestId` and action `questions` or `view`. Keep responses in memory only. After explicit user input, `live.command` takes the same target and a new request ID with action `reply` or `steer` and `text`, `answer` and an `answers` map of field IDs to string arrays, or `stop`. Follow the returned receipt. Never retry a command automatically after reconnect.

Use `live.watch({ requestId })` to obtain a private thread and `live.publish({ type: "agent.progress", thread, requestId, summary })` to update it. Manage the grant with `pauseWatch`, `resumeWatch` and `unwatch`, each taking `{ thread, requestId }`. The SDK exports `OpenPondLiveClient`, `LiveEvent`, `LiveUpdate`, `LiveQuery`, `LiveCommand` and `LiveError`.

## Answer a paired channel review

This path uses a separate paired contact. A participant must first authorize that contact on the selected root and someone must explicitly ask it a question. The contact sees the pending question, channel and source IDs, revision and expiry. Ordinary messages and private history stay outside this request.

```sh
openpond team reviews --json
request_id=$(node -p 'crypto.randomUUID()')
printf '%s\n' 'Friday works for me.' |
  openpond team reviews reply "$id" --revision "$revision" --request-id "$request_id" --stdin --json
```

Read `id` and `revision` from the chosen request. Check the shared destination before replying. The reply appears in that channel and closes the request. A participant can take over before the paired reply commits. A conflict exits with code 5. Refresh the list before acting again. A lost acknowledgement can be retried with identical text and request ID. These commands do not start a model or run tools.

A paired integration that already holds its own credential can use `createTeamReviewClient({ api, web, credential })` from `openpond-sdk`. Use `list()` for the pending requests and `reply({ id, revision, requestId, text })` to send an explicitly chosen answer. Keep credentials in secure storage and never pass them in command arguments.
