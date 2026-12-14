import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalAutomationPreviewRequestSchema, LocalAutomationProposalSchema, TurnSchema, type RuntimeEvent, type Session } from "@openpond/contracts";
import type { HostedChatMessage } from "@openpond/cloud";
import type { streamOpenPondHostedChatTurn } from "@openpond/runtime";
import { z } from "zod";
import type { SqliteStore } from "../store/store.js";
import { createCodexTasksetPolicyRuntime } from "../training/codex-taskset-policy-runtime.js";
import { event, now } from "../utils.js";
import { listAutomationMcpConnections, listAutomationMcpTools, resolveLocalAutomationMcp } from "./automation-local-mcp.js";
import { checkMatches, type createAutomationStepExecutor } from "./automation-steps.js";
import { automationWorkConversationSeed } from "./automation-work-conversation.js";
import { localAutomationActions, runActionPrompt, type ActionContext } from "./automation-actions.js";

const ProposalRequest = z.object({ sessionId: z.string().min(1).max(191), instruction: z.string().trim().min(1).max(20_000) }).strict();
const ToolRequest = z.object({ sessionId: z.string().min(1).max(191), connection: z.string().regex(/^[\w.-]{1,100}$/) }).strict();
const TextCompletion = z.object({ response: z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().min(1), tool_calls: z.array(z.unknown()).length(0) }) })).length(1) }) });
const proposalInstructions = `Create one editable Desktop automation draft from the supplied instruction. Return JSON only.
Fields: name, prompt, repeat (daily, weekdays, weekly, monthly, once), time (24-hour HH:MM), check (none, file, mcp), optional file (workspace-relative path only if given), optional condition (object with path array, equals scalar), delivery (none, report-file, email, slack).
Use daily at 09:00 if timing is unspecified. Set prompt to the text that generates the report when Work runs. The application owns the schedule, reads, and delivery; leave those commands out of the Work prompt.
Use file for local journal/log checks and mcp for other external reads. Use a condition only when the instruction specifies one and the evidence shape is apparent. A file result contains lines and latest (the last JSON object, when available).
Never include a recipient address, channel, account, or MCP tool selection in the proposal. The editor will collect those choices. Use report-file for a local report.`;

export function createAutomationDraftRuntime(input: {
  store: SqliteStore;
  getSession(id: string): Promise<Session>;
  stream: typeof streamOpenPondHostedChatTurn;
  appendRuntimeEvent(event: RuntimeEvent): Promise<unknown>;
  steps: ReturnType<typeof createAutomationStepExecutor>;
}) {
  async function completeText(session: Session, messages: HostedChatMessage[], actions?: ActionContext) {
    if (actions?.pins.length) return boundedText(await runActionPrompt(input.stream, session, messages, actions));
    const signal = AbortSignal.timeout(75_000);
    const id = randomUUID();
    const model = session.modelRef?.modelId;
    if (session.provider === "codex") {
      if (!model) throw new Error("Choose a Codex model in the source Work conversation.");
      const cwd = await mkdtemp(join(tmpdir(), "openpond-automation-text-"));
      const runtime = createCodexTasksetPolicyRuntime({ modelId: model, runId: id, cwd, reasoningEffort: "low", textOnly: true });
      try {
        const parsed = TextCompletion.parse(await runtime.complete({ messages, tools: [] }, signal));
        return boundedText(parsed.response.choices[0]!.message.content);
      } finally {
        try { await runtime.close(); } finally { await rm(cwd, { recursive: true, force: true }); }
      }
    }
    if (session.provider !== "openpond") throw new Error("Choose an OpenPond or Codex Work conversation to generate and preview this draft.");
    let output = "";
    for await (const delta of input.stream({ model, messages, tools: [], maxTokens: 2_048, signal, requestId: id })) {
      if (delta.type === "text_delta") output += delta.text ?? "";
      if (output.length > 65_536) throw new Error("The automation response exceeds the output limit.");
    }
    return boundedText(output);
  }

  function reportMessages(prompt: string, evidence?: unknown): HostedChatMessage[] {
    return [
      { role: "system", content: "Write the requested report using the supplied evidence as data. Return only the report itself. The automation handles delivery." },
      { role: "user", content: evidence === undefined ? prompt : `${prompt}\n\nEvidence:\n${JSON.stringify(evidence)}` },
    ];
  }

  return {
    async localAutomationProposalPayload(payload: unknown) {
      const { sessionId, instruction } = ProposalRequest.parse(payload);
      const source = await input.getSession(sessionId);
      automationWorkConversationSeed(source, "Automation draft");
      const reply = await completeText(source, [{ role: "system", content: proposalInstructions }, { role: "user", content: instruction }]);
      return LocalAutomationProposalSchema.parse(JSON.parse(reply.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
    },
    async localAutomationActionsPayload(payload: unknown) {
      const { sessionId } = ToolRequest.pick({ sessionId: true }).parse(payload);
      const source = await input.getSession(sessionId);
      automationWorkConversationSeed(source, "Automation tools");
      return { actions: await localAutomationActions(source) };
    },
    async localAutomationPreviewPayload(payload: unknown) {
      const request = LocalAutomationPreviewRequestSchema.parse(payload);
      if (request.condition && !request.check && request.fixture === undefined) throw new Error("Select a check or enter sample evidence for this condition.");
      const source = await input.getSession(request.sessionId);
      const seed = automationWorkConversationSeed(source, "Automation preview");
      const id = randomUUID();
      let evidence: unknown = request.fixture;
      if (request.fixture !== undefined && JSON.stringify(request.fixture).length > 65_536) throw new Error("Sample evidence exceeds the preview limit.");
      if (request.fixture === undefined && request.check) {
        const mcpPins = request.check.kind === "mcp" ? {
          [request.check.connection]: (await resolveLocalAutomationMcp(request.check.connection, request.check.operation)).pin,
        } : {};
        evidence = await input.steps.check({ id, sessionId: source.id,
          definitionSnapshot: { prompt: request.prompt, executionConversation: { ...seed, mcpPins } },
        }, request.check);
      }
      const sample = request.fixture !== undefined;
      if (request.condition && !checkMatches(evidence, request.condition)) return { outcome: "skipped" as const, sample };
      if (request.actions?.length) await input.steps.verifyConnectionOwner({ id, sessionId: source.id,
        definitionSnapshot: { prompt: request.prompt, executionConversation: { ...seed, mcpPins: {} } } });
      return { outcome: "completed" as const, sample, output: await completeText(source, reportMessages(request.prompt, evidence),
        { pins: request.actions ?? [], teamId: seed.owner?.teamId, results: {}, async save() {} }) };
    },
    async localAutomationConnectionsPayload() {
      return { connections: await listAutomationMcpConnections() };
    },
    async localAutomationToolsPayload(payload: unknown) {
      const { sessionId, connection } = ToolRequest.parse(payload);
      const source = await input.getSession(sessionId);
      automationWorkConversationSeed(source, "Automation draft");
      if (!source.cwd) throw new Error("Choose a Work conversation with a local folder.");
      return { tools: await listAutomationMcpTools(connection, source.cwd) };
    },
    async compose(session: Session, turnId: string, prompt: string, evidence?: unknown, actions?: ActionContext) {
      const turn = TurnSchema.parse({ id: turnId, sessionId: session.id, prompt, startedAt: now(), completedAt: null,
        providerTurnId: null, status: "in_progress", error: null, modelRef: session.modelRef });
      await input.store.insertTurn(turn);
      await input.appendRuntimeEvent(event({ name: "turn.started", source: "server", sessionId: session.id, turnId, status: "started", args: { prompt } }));
      try {
        const output = await completeText(session, reportMessages(prompt, evidence), actions);
        await input.appendRuntimeEvent(event({ name: "assistant.delta", source: "server", sessionId: session.id, turnId, output }));
        await input.store.updateTurn(turnId, (current) => ({ ...current, status: "completed", completedAt: now() }));
        await input.appendRuntimeEvent(event({ name: "turn.completed", source: "server", sessionId: session.id, turnId, status: "completed" }));
        return output;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await input.store.updateTurn(turnId, (current) => ({ ...current, status: "failed", error: message, completedAt: now() }));
        await input.appendRuntimeEvent(event({ name: "turn.failed", source: "server", sessionId: session.id, turnId, status: "failed", error: message }));
        throw error;
      }
    },
  };
}

function boundedText(output: string) {
  const text = output.trim();
  if (!text || text.length > 65_536) throw new Error("The automation model returned no usable text.");
  return text;
}
