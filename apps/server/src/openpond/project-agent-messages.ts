import type { RuntimeEvent } from "@openpond/contracts";
import { TaskInputSchema } from "@openpond/contracts/task-inbox";

// Include the user's queued question immediately and reconcile it with the
// admitted turn. Never project reasoning, host paths or provider diagnostics.
export function projectAgentMessages(events: RuntimeEvent[]) {
  const rows = new Map<string, { id: string; requestId: string; prompt: string; answer: string; status: "pending" | "completed" | "failed" }>();
  const inputs = new Map<string, string>();
  for (const event of events) {
    if (event.name === "task.input") {
      const input = TaskInputSchema.safeParse((event.data as { input?: unknown } | undefined)?.input).data;
      if (!input || input.senderKind !== "user" || input.kind !== "queued") continue;
      if (input.turnId) inputs.set(input.turnId, input.id);
      const row = rows.get(input.id) ?? { id: input.id, requestId: input.idempotencyKey, prompt: input.body, answer: "", status: "pending" };
      if (input.state === "rejected" || input.state === "cancelled") row.status = "failed";
      rows.set(input.id, row);
    } else if (event.turnId) {
      if (event.name === "turn.started" && typeof event.args?.taskInputId === "string") {
        inputs.set(event.turnId, event.args.taskInputId);
      }
      const row = rows.get(inputs.get(event.turnId) ?? "");
      if (!row) continue;
      if (event.name === "assistant.delta" && event.output) row.answer += event.output;
      if (event.name === "turn.completed") row.status = "completed";
      if (event.name === "turn.failed" || event.name === "turn.interrupted") row.status = "failed";
    }
  }
  return { messages: Array.from(rows.values()) };
}
