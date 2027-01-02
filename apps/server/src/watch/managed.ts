import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Approval, RuntimeEvent, Session } from "@openpond/contracts";
import type { SqliteStore } from "../store/store.js";
import { clarificationTool } from "../runtime/codex-clarification.js";
import { eligibleForRemote } from "../remote-relay/catalog.js";
import type { DeviceLocalOwner } from "../remote-relay/local-scope.js";
import type { createLocalManagedMessaging } from "../runtime/task-inbox/local-managed-messaging.js";
import type { TurnRunner } from "../runtime/turns/ports.js";
import type { WatchCommand, grantsSchema } from "./wire.js";

export type ManagedDeps = {
  store: SqliteStore;
  messaging: ReturnType<typeof createLocalManagedMessaging>;
  interrupt: TurnRunner["interruptSessionTurn"];
  answer(id: string, answers: Record<string, string>): Promise<Approval | null>;
};
export function managedProvider(s: Session, owner: DeviceLocalOwner) {
  if (
    !eligibleForRemote(s, owner) ||
    s.subagentRunId ||
    s.archived ||
    s.status === "closed" ||
    s.metadata?.nativeHistoryProjection ||
    s.metadata?.standaloneExperiment ||
    s.metadata?.profileEvaluationRun ||
    s.metadata?.localProfileExperiment
  )
    return null;
  return s.provider === "codex" ? "codex" : s.provider === "claude-code" ? "claude" : null;
}
const text = z
  .string()
  .min(1)
  .max(1000)
  .refine(
    (value) => !!value.trim() && !/[\x00-\x08\x0B-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/.test(value),
  );
const questionDetail = z.object({
  toolCall: z.object({ toolName: z.enum([clarificationTool.name, "AskUserQuestion"]) }),
  questions: z
    .array(
      z.object({
        question: text,
        multiSelect: z.boolean().optional(),
        allowOther: z.boolean().optional(),
        options: z
          .array(
            z.object({
              label: text.pipe(
                z
                  .string()
                  .max(200)
                  .regex(/^[^\n\t\u2028\u2029]*$/u),
              ),
            }),
          )
          .max(12),
      }),
    )
    .min(1)
    .max(8),
});
function describe(approval: Approval, provider: "codex" | "claude") {
  if (approval.kind !== "user_input" || !String(approval.providerRequestId).startsWith("native-agent:"))
    return;
  try {
    const data = questionDetail.parse(JSON.parse(approval.detail));
    // Native Codex input RPCs can represent connector approvals. Only our
    // dedicated clarification tool can receive a Watch answer.
    if (data.toolCall.toolName !== (provider === "codex" ? clarificationTool.name : "AskUserQuestion")) return;
    const fields = data.questions.map((q) => ({
      id: randomUUID(),
      prompt: q.question,
      options: q.options.map((o) => o.label),
      multiple: q.multiSelect === true,
      allowOther: q.allowOther !== false,
    }));
    if (
      new Set(fields.map((q) => q.prompt)).size !== fields.length ||
      fields.some(
        (q) => new Set(q.options).size !== q.options.length || (!q.options.length && !q.allowOther),
      ) ||
      fields.reduce((n, f) => n + f.prompt.length + f.options.join("").length, 0) > 12000 ||
      Buffer.byteLength(JSON.stringify(fields)) > 60_000
    )
      return;
    return fields;
  } catch {
    return;
  }
}

type State = "running" | "progress" | "question" | "completed" | "failed" | "idle";
export type Update = { state: State; turnRef?: string; questionRef?: string; summary?: string };
// Local deduplication must survive a fresh set of opaque command references.
// Neither the digest nor the local identities it covers enter the wire payload.
export function activityId(state: State, turnId?: string, occurrence?: string) {
  return createHash("sha256")
    .update(JSON.stringify([state, turnId, occurrence]))
    .digest("hex");
}
export function managedThread(
  deps: ManagedDeps,
  owner: DeviceLocalOwner,
  sessionId: string,
  provider: "codex" | "claude",
  grants: z.infer<typeof grantsSchema>,
) {
  let turn: { id: string; ref: string } | undefined;
  let question: { id: string; ref: string; fields: ReturnType<typeof describe> } | undefined;
  let step: { turnId: string; label: string; id: string } | undefined;
  let latestId: string | undefined;
  async function snapshot(): Promise<Update | null> {
    const session = await deps.store.getSession(sessionId);
    if (!session || managedProvider(session, owner) !== provider) return null;
    const latest = await deps.store.latestTurnForSession(sessionId);
    latestId = latest?.id;
    if (!latest || latest.status !== "in_progress") {
      turn = question = step = undefined;
      return {
        state: latest?.status === "failed" ? "failed" : latest?.status === "completed" ? "completed" : "idle",
      };
    }
    if (turn?.id !== latest.id) {
      turn = { id: latest.id, ref: randomUUID() };
      question = undefined;
    }
    const pending = (await deps.store.pendingApprovals()).find(
      (a) =>
        a.sessionId === sessionId &&
        a.turnId === latest.id &&
        a.status === "pending" &&
        a.kind === "user_input",
    );
    if (pending) {
      if (question?.id !== pending.id)
        question = {
          id: pending.id,
          ref: randomUUID(),
          fields: grants.questions ? describe(pending, provider) : undefined,
        };
      return { state: "question", turnRef: turn.ref, ...(question.fields && { questionRef: question.ref }) };
    }
    question = undefined;
    return step?.turnId === latest.id
      ? { state: "progress", turnRef: turn.ref, ...(grants.progress && { summary: step.label }) }
      : { state: "running", turnRef: turn.ref };
  }
  return {
    snapshot,
    activity(state: State) {
      return activityId(
        state,
        latestId,
        state === "question" ? question?.id : state === "progress" ? step?.id : undefined,
      );
    },
    observe(event: RuntimeEvent) {
      if (event.turnId && (event.name === "tool.started" || event.name === "tool.completed")) {
        // No provider-supplied tool name, command, arguments or output can enter a milestone.
        step = {
          id: randomUUID(),
          turnId: event.turnId,
          label: event.name === "tool.started" ? "Working on a step" : "Finished a step",
        };
      }
    },
    async command(command: WatchCommand, current: () => boolean) {
      const fresh = await snapshot();
      const valid = () => current() && Date.parse(command.expiresAt) > Date.now();
      if (
        !fresh ||
        !valid() ||
        !turn ||
        turn.ref !== command.turnRef ||
        fresh.questionRef !== command.questionRef ||
        !grants[command.action]
      )
        return { ok: false };
      const turnId = turn.id;
      if (command.action === "view") {
        const view = question ? "Waiting for an answer" : step?.turnId === turnId ? step.label : "Working";
        return { ok: true, view };
      }
      if (command.action === "questions" || command.action === "answer") {
        if (!grants.questions || !question?.fields) return { ok: false };
        if (command.action === "questions") return { ok: true, questions: question.fields };
        const data = command.answers;
        if (!data || Object.keys(data).length !== question.fields.length) return { ok: false };
        const values: [string, string][] = [];
        for (const field of question.fields) {
          const items = data[field.id];
          if (
            !items ||
            items.some((v) => !v.trim()) ||
            (items.length !== 1 && !field.multiple) ||
            new Set(items).size !== items.length ||
            (items.some((v) => !field.options.includes(v)) && (!field.allowOther || items.length !== 1))
          )
            return { ok: false };
          values.push([field.prompt, items.join(", ")]);
        }
        const result = await deps.answer(question.id, Object.fromEntries(values));
        return { ok: result?.status === "accepted" && result.kind === "user_input" };
      }
      if (command.action === "stop") {
        await deps.interrupt(sessionId, "Stopped by owner", turnId);
        return { ok: true };
      }
      if (!command.text || question) return { ok: false };
      const target = await deps.messaging.inspect(sessionId);
      if (!valid() || !target.canSteer || target.activeTurnId !== turnId) return { ok: false };
      await deps.messaging.send(sessionId, {
        mode: "steer",
        authority: "user_click",
        prompt: command.text,
        expectedTurnId: turnId,
        expectedTargetRevision: target.targetRevision,
        idempotencyKey: "watch:" + command.requestId,
      });
      return { ok: true };
    },
  };
}
