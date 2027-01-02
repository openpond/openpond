import { z } from "zod";
import type { CodexNotification, CodexServerRequest, CodexServerRequestResult } from "@openpond/codex-provider";
import type { SqliteStore } from "../store/store.js";
import { clarificationCall, clarificationResult, clarificationTool } from "./codex-clarification.js";
import { createNativeAgentApprovals } from "./native-agents/approvals.js";

const requestSchema = z.object({
  isBlocking: z.literal(true).optional(),
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  itemId: z.string().min(1),
  questions: z
    .array(
      z.object({
        id: z.string().min(1),
        question: z.string().min(1).max(2000),
        header: z.string().max(200).optional(),
        isSecret: z.literal(false).optional(),
        isOther: z.boolean().optional(),
        options: z
          .array(z.object({ label: z.string().min(1).max(1000), description: z.string().max(4000).optional() }))
          .max(30)
          .nullish(),
      }),
    )
    .min(1)
    .max(10),
});
const skipped = { result: { answers: {} } };

// Bind requests to the running app-server. A resumed transcript never owns an old JSON-RPC response.
export function codexQuestions(deps: Parameters<typeof createNativeAgentApprovals>[0] & { store: SqliteStore }) {
  const inputs = createNativeAgentApprovals(deps);
  const pending = new Set<{
    sessionId: string;
    thread: string;
    turn: string;
    request: string | number;
    controller: AbortController;
  }>();
  return {
    resolve: inputs.resolve,
    observe(sessionId: string, notification: CodexNotification) {
      const data = notification.params as
        | { threadId?: string; requestId?: unknown; turn?: { id?: string } }
        | undefined;
      for (const item of pending) {
        if (sessionId !== item.sessionId || data?.threadId !== item.thread) continue;
        if (
          (notification.method === "turn/completed" && data.turn?.id === item.turn) ||
          (notification.method === "serverRequest/resolved" && data.requestId === item.request)
        )
          item.controller.abort();
      }
    },
    async ask(
      sessionId: string,
      request: CodexServerRequest,
      connected: () => boolean,
    ): Promise<CodexServerRequestResult> {
      const dynamic = request.method === "item/tool/call";
      const call = dynamic ? clarificationCall.safeParse(request.params).data : undefined;
      if (dynamic && !call) return clarificationResult();
      const declined = call ? clarificationResult() : skipped;
      const parsed = requestSchema.safeParse(call ? {
        threadId: call.threadId,
        turnId: call.turnId,
        itemId: call.callId,
        isBlocking: true,
        questions: [{
          id: call.callId, question: call.arguments.question,
          options: call.arguments.choices.map(label => ({ label })),
        }],
      } : request.params);
      if (!parsed.success || !connected()) return declined;
      const { threadId, turnId, itemId, questions } = parsed.data;
      if (
        new Set(questions.map((q) => q.id)).size !== questions.length ||
        new Set(questions.map((q) => q.question)).size !== questions.length
      )
        return declined;
      const controller = new AbortController();
      const item = { sessionId, thread: threadId, turn: turnId, request: request.id, controller };
      pending.add(item);
      const check = setInterval(() => {
        if (!connected()) controller.abort();
      }, 1000);
      check.unref();
      try {
        const [session, turn] = await Promise.all([
          deps.store.getSession(sessionId),
          deps.store.turnByProviderTurnId(turnId),
        ]);
        if (
          session?.codexThreadId !== threadId ||
          turn?.sessionId !== sessionId ||
          turn.status !== "in_progress" ||
          !connected() ||
          controller.signal.aborted
        )
          return declined;
        const result = await inputs.request(
          sessionId,
          turn.id,
          {
            sessionId,
            toolCall: { toolCallId: itemId, title: "Codex question", toolName: call ? clarificationTool.name : "request_user_input" },
            questions: questions.map((q) => ({
              question: q.question,
              header: q.header,
              options: q.options ?? [],
              allowOther: !q.options?.length || q.isOther === true,
            })),
            options: [
              { optionId: "answer", kind: "allow_once", name: "Answer" },
              { optionId: "skip", kind: "reject_once", name: "Skip" },
            ],
          },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          !connected() ||
          result.outcome.outcome !== "selected" ||
          result.outcome.optionId !== "answer" ||
          !result.answers
        )
          return declined;
        if (call) {
          const choice = result.answers[call.arguments.question];
          if (!choice || !call.arguments.choices.includes(choice)) return declined;
          return clarificationResult(choice);
        }
        return {
          result: {
            answers: Object.fromEntries(questions.map((q) => [q.id, { answers: [result.answers![q.question]] }])),
          },
        };
      } finally {
        pending.delete(item);
        clearInterval(check);
      }
    },
  };
}
