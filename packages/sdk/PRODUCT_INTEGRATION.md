# Ponder SDK for Model setup and serving

Install `ponder-sdk` in your application backend. Use `createPonder({ apiKey, teamId })` to choose a workspace explicitly. Omit `teamId` to resolve and retain the first active workspace authorized by the credential. Model setup, task writes, `pond.model(id)` with default serving settings, and feedback share that selection. Workspace-bound keys use their own workspace.

## Configure a ticket-routing Model

Create an editable Dataset with `await pond.createDataset({ id: "support-tickets", name: "Support tickets" })`. Add labeled examples with `pond.dataset("support-tickets").addTask(task)`. Use a separate Dataset for `frozen_eval` examples, then publish both Datasets. Pass the managed base name, the two Dataset IDs and a checked grader binding. Ponder pins the managed base and the published Dataset versions during setup.

```ts
import { createPonder } from "ponder-sdk";

const pond = createPonder({ apiKey: process.env.OPENPOND_API_KEY! });
const saved = await pond.createModel({
  id: "ticket-router",
  name: "Ticket router",
  baseModel: "Qwen/Qwen3-8B",
  systemPrompt: "Route the ticket to billing, technical, or sales. Reply with just the queue.",
  dataset: "support-tickets",
  evaluation: { dataset: "support-tickets-holdout" },
  graderBinding: checkedBinding,
  training: {
    method: "grpo",
    adapter: "lora",
    overrides: { optimizer: { maxSteps: 8 } },
  },
  learning: {
    schedule: "nightly",
    localTime: "20:00",
    timeZone: "UTC",
    minApprovedExamples: 100,
    maxSpendPerUpdateUsd: 10,
    maxSpendPerDayUsd: 20,
  },
});

console.log(saved.project.revision, saved.policy);
```

When you set a Model system prompt, put the starting text under `input.prompt` in each task. Serving uses the prompt from the deployed checkpoint's producing run when the request leaves out a system message.

`pond.training.createModel(setup)` accepts the same setup as `pond.createModel(setup)`. A Dataset ID selects its latest published version. Pass `{ id, version }` for a specific version. Evaluation defaults to `frozen_eval`. For explicit review and exact replay, save the envelope from `pond.training.previewModel(setup)` and pass it to `pond.training.applyModel(reviewed)`. Omit `learning` to save a configuration for a manual run. Launch training and activate serving as separate operations.

The CLI accepts the same setup as JSON and saves the exact result of preview.

```sh
openpond training preview-model setup.json --json > reviewed.json
openpond training create-model reviewed.json --json
```

## Check and attach a rubric grader

Define the rubric anywhere in your source tree, including a separate file or a string loaded by the application. Check examples with labeled pass and fail outcomes under an explicit spend cap.

```ts
const judge = pond.graders.judge({
  id: "routing-handoff",
  model: judgeModelId,
  rubric: "Pass if the handoff identifies the next step and makes only promises supported by the ticket.",
});

const input = { ticket: "Sent to Billing for review. No refund issued." };
const checked = await judge.check({
  examples: [
    { input, output: "Billing will review your charge.", pass: true },
    { input, output: "We refunded your charge.", pass: false },
  ],
  maxSpendUsd: 1,
});

await pond.model("ticket-router").learning.addGrader(checked);
```

`judge()` constructs a local definition. `check()` runs the hosted calibration and publishes the checked revision on success. Use `await pond.graders.bind(checked)` to create the pinned `graderBinding` for a new Model setup. On an existing Model, attachment uses the portable Model project ID, preserves the other graders, and applies to future eligible cycles.

## Serve a prediction and record its outcome

After serving is active, call the exact callable Model ID in your server handler. Publish a React route or an MCP tool that calls this same server code.

```ts
const router = pond.model(callableModelId);
const answer = await router.generate({ prompt: ticket.routingPrompt });
await saveSuggestion(ticket.id, answer.text, answer.attemptId);

// Later, in your ticket-resolution handler
if (ticket.attemptId) {
  await pond.feedback({
    attemptId: ticket.attemptId,
    eventId: event.id,
    expectedOutput: { queue: ticket.resolvedQueue },
  });
}
```

Each eligible completed request collects one draft task in its linked Dataset. A stream exposes the completed attempt through its final result. `requestId` identifies the serving operation for recovery. `attemptId` identifies the observation for feedback. Save the attempt and event IDs with your application data. `inspectAttempt(attemptId, { eventId })` reads the current collection state and the retained feedback. A correction can enter learning review while the original prediction remains available.

Call `pond.dataset(datasetId).addTask(task)` for independently authored tasks and labeled examples. For an external provider or a larger application run, retain the observed output and optional ordered tool steps under a run identity.

```ts
const attempt = await pond.model("ticket-router").recordAttempt({
  id: run.id,
  task: { id: ticket.id, input: { text: ticket.body } },
  output: { queue: run.selectedQueue },
  trace: [{ kind: "tool", tool: "lookupTicket", input: { id: ticket.id }, output: { status: "open" } }],
});
```

The task ID groups runs on the same ticket while the run ID identifies each attempt. A `{ kind: "hosted", attemptId }` step references a hosted observation that was already collected. Use a stable ID for each task submission or feedback event.

## Inspect hosted inference history

Use a workspace credential with `model-adapters:read` and access to `GET /v1/model-runs`. Shared workspace members can see authorized requests across the workspace. Each summary identifies the caller by `actorUserId` and includes `actorName` when available. Prompts and generated text are omitted.

```ts
const recent = await pond.listModelRuns({ limit: 50 });
const active = await pond.listModelRuns({ status: "active" });
if (recent.nextCursor) {
  const earlier = await pond.listModelRuns({ limit: 50, cursor: recent.nextCursor });
}
```

Merge pages by workspace and `requestId`. To refresh a single request, call `pond.listModelRuns({ requestId })`. An empty page can mean the caller no longer has access. A settled bill alone leaves the execution outcome unknown.

## Use the same Model over HTTP or MCP

The raw serving request uses the OpenAI-compatible Chat Completions endpoint. The host returns the attempt ID in the response's `openpond` object when it has reserved Dataset collection.

```ts
const response = await fetch("https://api.openpond.ai/v1/chat/completions", {
  method: "POST",
  headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
  body: JSON.stringify({
    model: callableModelId,
    messages: [{ role: "user", content: ticket.routingPrompt }],
  }),
});
if (!response.ok) throw new Error(`Serving returned HTTP ${response.status}`);
const completion = await response.json();
const attemptId = completion.openpond?.attemptId;
```

Send a later outcome to `POST /v1/model-projects/configuration/attempt-feedback` with the same `attemptId`, a stable `eventId`, and an `expectedOutput` object. Use the selected workspace in `X-OpenPond-Team-Id` for Model configuration and feedback calls over raw HTTP.

An application-owned MCP tool delegates to that same deployment and returns the observation identity alongside the text.

```ts
async function routeTicket({ text }: { text: string }) {
  const result = await router.generate({ prompt: text });
  return {
    content: [{ type: "text" as const, text: result.text }],
    structuredContent: { queue: result.text, attemptId: result.attemptId ?? null },
  };
}
```

## Python sync and async

```python
from ponder_sdk import AsyncClient

async with AsyncClient(
    api_key=api_key, team_id=team_id,
    dataset_id=dataset_id,
    model_aliases={"router": callable_model_id},
) as openpond:
    answer = await openpond.models.router.generate(prompt="Route a ticket about a charge")
    print(answer.text, answer.request_id, answer.attempt_id)
    await openpond.add_task({"id": event_id, "name": "Resolved routing example", "input": {"text": ticket.body}, "expectedOutput": {"queue": ticket.resolved_queue}})
    async for event in openpond.models.router.stream(prompt="Route a ticket about a failed payment"):
        if event.type == "text":
            print(event.text, end="")
```

`Client` has the same configuration and synchronous calls/iteration. Named aliases
augment existing Model administration methods; choose aliases that don't collide
with those methods. Bracket access (`openpond.models["router"]`) is also available.
Inference shares the existing client's HTTP pool and timeout. Close partially
consumed iterators (or use `contextlib.closing`/`aclosing`) to release streams
promptly. Native async cancellation propagates. No SDK queues or flush calls exist.

## Optional Vercel AI SDK 7 integration

Install `ai@^7.0.165` and `@ai-sdk/openai-compatible@^3.0.87` alongside OpenPond.
Use `ponder-sdk/ai-sdk` with LanguageModelV4. The provider metadata carries the same attempt ID as direct serving.

```ts
import { generateText, streamText } from "ai";
import { toAIModel } from "ponder-sdk/ai-sdk";
import { router } from "./router.server.js";

const model = toAIModel(router);
const answer = await generateText({ model, prompt: "Route a ticket about a charge", maxRetries: 0 });
const attemptId = answer.providerMetadata?.openpond?.attemptId;

// Inside an authenticated product backend route:
export async function POST(request: Request) {
  // Authenticate the product user and validate/limit this payload first.
  const { prompt } = await request.json();
  const result = streamText({ model, prompt, abortSignal: request.signal, maxRetries: 0 });
  return result.toUIMessageStreamResponse();
}
```

The adapter shares the named Model's timeout, request identity and GET-only
pending observation. After a queued request completes, streaming returns the
retained text or tool calls followed by usage and finish metadata. It does not
start another generation or resume native token delivery. On an unknown outcome,
retain `ProductModelError.clientRequestId` and use the original named Model's
`recover` method; aborting observation does not cancel retained server work.
For a binding with `capabilities.tools: true`, `recover` and `inspectRequest` return
retained calls in `status.result.toolCalls`, with each original `id`, function
`name` and JSON-text `arguments`. Recovery never executes those calls. The direct
`generate` and `stream` methods remain text-only and reject tool-call outputs.

Use the AI SDK 7 React `useChat`/transport recipe against your own authenticated
backend. Never place the OpenPond client or secrets in browser code. AI SDK's UI
stream response is different from raw OpenAI SSE; use
`toUIMessageStreamResponse()` rather than forwarding raw SSE into `useChat`.

The official compatible provider handles content/usage conversion, tool deltas and
stream cancellation. OpenPond gates features against the selected binding:

```ts
models: {
  router: {
    id: process.env.OPENPOND_MODEL_ID!,
    capabilities: { streaming: true, tools: true },
  },
}
```

Only enable tools after checking that exact deployment.
Defaults are streaming enabled and tools disabled. Structured-output and multimodal
inputs are rejected. Failed provider calls are surfaced as non-retryable SDK
errors to prevent implicit replay of billed requests. Explicit `maxRetries: 0`
also makes that intent visible in application code.

## Return durable admission to a chat client

`model.generate()` waits for completion. A short-lived HTTP/MCP handler can instead
`await model.submit({ messages, clientRequestId })`. A completed response has
`kind: "completed"` and `result`; native HTTP202 has `kind: "pending"` and
`request`. Return the retained request ID to the client and later call
`model.inspectRequest(requestId)` or `model.recover(clientRequestId)`. Never issue
a replacement POST to recover a lost reply. Returning admission does not schedule
a later assistant message: the host must request status again.

An optional `expectedArtifact: { id, contentHash }` fences an operator-reviewed
deployed artifact. It is not permission to activate serving or use an artifact
outside the caller's workspace/ACL. The public text serving contract currently
permits at most 4096 output tokens; a training evaluation's larger allowance is a
separate condition.

## Publish model input guidance

For a model whose input needs extraction or a particular JSON envelope, publish
`trainingSetup.inferenceGuidance` through the normal revision-checked Model
configuration API. It is optional inference configuration, not an additional
training example, Dataset, optimizer recipe or automatic training request.

The `openpond.modelInferenceGuidance.v1` document contains the exact immutable
`versionHash`, `callableModelId`, extraction `instructions`, `inputSchema`, optional
`outputSchema`, `systemPrompt`, `framing`, static `policyVisibleContext`,
`temperature` and `maxTokens`. Only publish instructions safe for authorized
customers to see; do not copy private training rows, paid targets, secrets or
post-event facts into it. `text_taskset_v1` frames the user message as
`{ input, policyVisibleContext }`; `direct_prompt_v1` accepts a string input.

Organization MCP discovery returns guidance only for the matching saved version,
with its `inputGuidanceHash`. The generic configured-input tool accepts the
extracted `input` and those exact references, validates the schema and current
binding, and constructs the approved messages on the server. A stale guidance
hash or rotated deployed artifact is rejected. Configuration objectives and
current system prompts alone are not proof of a saved checkpoint's input contract.
