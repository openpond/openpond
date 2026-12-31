import type { RuntimeEvent, Session, Turn } from "@openpond/contracts";
import { isManagedLocalChatProvider } from "../../openpond/managed-chat-provider.js";
import { projectAgentMessages } from "../../openpond/project-agent-messages.js";
import { startProviderRequestUsageRecorder, type ModelUsageRecordUpsert } from "../model-usage-recorder.js";
import { event } from "../../utils.js";
import type { TaskInboxRepository } from "../task-inbox/repository.js";
import type { createTaskInboxRuntime } from "../task-inbox/runtime.js";
import type { HostedMessages, ProviderRuntime, TurnRunnerDependencies } from "./ports.js";

type ProjectChat = {
  session: Session; turn: Turn; events: RuntimeEvent[]; signal: AbortSignal;
  stream: ProviderRuntime["streamLocalByokChatTurn"]; upsert: ModelUsageRecordUpsert;
};

export async function runProjectAgentChat(input: ProjectChat &
  Pick<TurnRunnerDependencies, "appendRuntimeEvent" | "appendAssistantText" | "completeTurn"> & {
    taskInputId: unknown;
    taskInbox: Pick<ReturnType<typeof createTaskInboxRuntime>, "include">;
    inboxStore: Pick<TaskInboxRepository, "settleTaskInputRequest">;
  }) {
  const { session, turn, taskInputId, taskInbox, inboxStore, appendRuntimeEvent } = input;
  const sessionId = session.id;
  const turnId = turn.id;
  await appendRuntimeEvent(event({
    sessionId, turnId, name: "turn.started", source: "chat_action",
    args: { prompt: turn.prompt, taskInputId }, status: "started",
  }));
  await taskInbox.include(sessionId, turnId, turnId);
  try {
    const reply = await projectAgentChat(input);
    await input.appendAssistantText(session, turnId, reply, turnId);
    await inboxStore.settleTaskInputRequest(turnId, "resolved");
  } catch (error) {
    await inboxStore.settleTaskInputRequest(turnId, "failed");
    throw error;
  }
  const completed = await input.completeTurn(sessionId, turnId, turnId);
  await appendRuntimeEvent(event({ sessionId, turnId, name: "turn.completed", source: "provider", status: "completed" }));
  return completed;
}

// These personal sessions use the displayed provider on this computer. Only
// dialogue goes to the provider, with no tool definitions or project context.
async function projectAgentChat(input: ProjectChat) {
  const { session, turn, signal, stream } = input;
  const model = turn.modelRef;
  if (!model || !stream || !isManagedLocalChatProvider(model.providerId)) {
    throw new Error("Choose a text model for local Chief before chatting.");
  }
  const messages: HostedMessages = [
    { role: "system", content: "Answer the user's question. Ask for clarification if needed. You have no tools or access to project files." },
  ];
  for (const item of projectAgentMessages(input.events).messages.filter(row => row.status === "completed").slice(-20)) {
    messages.push({ role: "user", content: item.prompt }, { role: "assistant", content: item.answer });
  }
  messages.push({ role: "user", content: turn.prompt });
  const usage = await startProviderRequestUsageRecorder({
    session, turn, provider: model.providerId, model: model.modelId, requestId: turn.id,
    requestOrdinal: 1, upsert: input.upsert,
  });
  let answer = "";
  try {
    for await (const delta of stream({
      providerId: model.providerId, modelId: model.modelId, messages, tools: [], toolChoice: "none",
      requestId: turn.id, maxOutputTokens: 4096, signal,
    })) {
      usage.observeDelta(delta);
      if (delta.toolCalls?.length) throw new Error("Project chat does not accept tool requests.");
      if (delta.text) answer += delta.text;
    }
    signal.throwIfAborted();
    if (!answer.trim()) throw new Error("No text reply was returned.");
    await usage.complete();
    return answer;
  } catch (error) {
    await usage.fail(error, signal.aborted ? "interrupted" : "failed");
    throw error;
  }
}
