import { randomUUID } from "node:crypto";
import { z } from "zod";
import { chatResourceWorkspaces, type ChatTrainingCard, type ChatTrainingAttachment, type RuntimeEvent } from "@openpond/contracts";
import { OpenPondTrainingApiError, type TrainingOperationStatus } from "openpond-sdk/training";
import type { SqliteStore } from "../store/store.js";
import { isProjectAgentSessionId } from "../openpond/project-agent-origin.js";
import { chatExperimentContext } from "./chat-experiment-scope.js";
import { chatHostedTrainingClient } from "./chat-hosted-training-attachment.js";
import { readChatTrainingAttachment } from "./chat-training-attachment.js";
import { parseTrainingCards, parseTrainingWatches, trainingCardOverdue, trainingFailureStates, trainingWatchKey } from "./chat-training-watch-state.js";

type Access = { apiBaseUrl: string; token: string; actorId: string; teamId: string };
type Origin = { sessionId: string; turnId: string };
type CardTarget = Pick<ChatTrainingCard, "kind" | "targetId">;
const terminal = new Set(["completed", "succeeded", "failed", "cancelled", "expired", "budget_exhausted"]);
const id = z.string().trim().min(1).max(240);
const AttachOperation = z.object({ operationId: id, teamId: id, apiOrigin: z.url(), chatSummary: z.boolean().optional() }).strict();
const ReadCards = z.object({ sessionId: id.optional(), teamId: id, actorId: id, apiOrigin: z.url() }).strict();
const StopCard = ReadCards.extend({ sessionId: id, cardId: z.string().trim().min(1).max(500) }).strict();
const EvaluationScore = z.object({
  kind: z.enum(["baseline", "candidate"]),
  score: z.number().nullable(),
  metrics: z.object({ panelSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(), taskCount: z.number().int().nonnegative().optional() }).optional(),
});

function ownsCard(access: Access, card: ChatTrainingCard) {
  return card.owner.actorId === access.actorId && card.owner.teamId === access.teamId && card.apiOrigin === new URL(access.apiBaseUrl).origin;
}

function initialCard(access: Access, origin: Origin, target: CardTarget, name: string): ChatTrainingCard {
  const time = new Date().toISOString();
  return { ...origin, ...target, id: `${target.kind}:${target.targetId}`, jobId: null,
    apiOrigin: new URL(access.apiBaseUrl).origin, owner: { teamId: access.teamId, actorId: access.actorId },
    name: name.trim().slice(0, 500) || "Training run", state: "queued", phase: "queued", active: true, progress: null,
    startedAt: time, completedAt: null, updatedAt: time };
}

function withJob(card: ChatTrainingCard, job: Extract<ChatTrainingAttachment, { location: "cloud" }>["job"]): ChatTrainingCard {
  if (job.teamId !== card.owner.teamId) throw new Error("The training job belongs to another workspace.");
  return { ...card, jobId: job.id, state: job.state, phase: job.phase, active: !terminal.has(job.state),
    progress: job.progress, startedAt: card.kind === "hosted-operation" ? card.startedAt : job.createdAt,
    completedAt: job.completedAt, updatedAt: job.updatedAt };
}

function withOperation(card: ChatTrainingCard, operation: TrainingOperationStatus): ChatTrainingCard {
  return { ...card, name: operation.request.name, jobId: operation.jobId, state: operation.phase, phase: operation.phase,
    active: !terminal.has(operation.phase), startedAt: operation.createdAt,
    completedAt: terminal.has(operation.phase) ? operation.updatedAt : null, updatedAt: operation.updatedAt };
}

function withAttachment(card: ChatTrainingCard, training: ChatTrainingAttachment): ChatTrainingCard {
  if (training.location === "cloud") return withJob(card, training.job);
  const active = !terminal.has(training.executionState);
  return { ...card, jobId: training.jobId, state: training.executionState, phase: training.executionState,
    active, completedAt: active ? null : training.updatedAt, updatedAt: training.updatedAt };
}

export function createChatTrainingCards(deps: { store: SqliteStore; access: () => Promise<Access>; append: (event: RuntimeEvent) => Promise<void> }) {
  const inflight = new Map<string, { token: string; read: Promise<ChatTrainingCard> }>();

  async function fence(access: Access) {
    const current = await deps.access();
    if (current.teamId !== access.teamId || current.actorId !== access.actorId ||
        current.apiBaseUrl !== access.apiBaseUrl || current.token !== access.token) {
      throw new Error("The active account changed while loading training.");
    }
  }

  async function refresh(access: Access, card: ChatTrainingCard): Promise<ChatTrainingCard> {
    if (card.kind === "local-job") return withAttachment(card, await readChatTrainingAttachment(deps.store, { jobId: card.targetId }, card.owner));
    const client = chatHostedTrainingClient(access);
    let id = card.jobId ?? card.targetId;
    if (card.kind === "hosted-operation" && !card.jobId) {
      const operation = await client.getOperation(access.teamId, card.targetId);
      if (operation.id !== card.targetId) throw new Error("The training receipt returned another operation.");
      card = withOperation(card, operation);
      if (!operation.jobId) return card;
      id = operation.jobId;
    }
    const job = await client.getJob(id);
    if (job.id !== id) throw new Error("The training receipt returned another job.");
    return withJob(card, job);
  }

  function refreshOnce(access: Access, card: ChatTrainingCard) {
    const key = JSON.stringify([access.apiBaseUrl, access.actorId, access.teamId, card.sessionId, card.id]);
    const pending = inflight.get(key);
    if (pending?.token === access.token) return pending.read;
    const read = refresh(access, card).then(current => ({ ...current, progressOverdue: trainingCardOverdue(current) || undefined })).finally(() => {
      if (inflight.get(key)?.read === read) inflight.delete(key);
    });
    inflight.set(key, { token: access.token, read });
    return read;
  }

  async function retain(access: Access, card: ChatTrainingCard, register: boolean, summary = false) {
    await fence(access);
    await deps.store.updateSession(card.sessionId, session => {
      const cards = parseTrainingCards(session.metadata?.chatTrainingCards);
      const index = cards.findIndex(item => ownsCard(access, item) && (item.id === card.id ||
        Boolean(card.jobId && item.jobId === card.jobId && (item.kind === "local-job") === (card.kind === "local-job"))));
      if (index < 0) {
        if (!register) return session;
        cards.push(card);
      } else {
        const existing = cards[index]!;
        const retainExisting = existing.updatedAt > card.updatedAt || !existing.active && card.active;
        cards[index] = retainExisting ? existing : { ...(existing.kind === "hosted-operation" && card.kind === "hosted-job" ? {
          ...card, kind: existing.kind, targetId: existing.targetId, name: existing.name,
        } : card), id: existing.id, turnId: existing.turnId };
      }
      const metadata = { ...session.metadata, chatTrainingCards: cards };
      if (!register || session.subagentRunId || session.systemKind || session.workspaceKind === "sandbox") return { ...session, metadata };
      const stored = index < 0 ? card : cards[index]!;
      if (stored.turnId !== card.turnId) return { ...session, metadata };
      const key = trainingWatchKey(stored);
      const watches = parseTrainingWatches(session.metadata?.chatTrainingWatches);
      const watch = watches[key];
      if (watch?.finished || watch?.handled || watch?.notice) return { ...session, metadata };
      watches[key] = { summary: summary || watch?.summary === true };
      return { ...session, metadata: { ...metadata, chatTrainingWatches: watches } };
    });
  }

  async function register(access: Access, card: ChatTrainingCard, summary = false) {
    const turn = await deps.store.getTurn(card.turnId);
    if (!turn || turn.sessionId !== card.sessionId || isProjectAgentSessionId(card.sessionId)) {
      throw new Error("Training requires the originating chat turn.");
    }
    await retain(access, card, true, summary);
    await deps.append({ id: randomUUID(), source: "server", name: "workspace_action_result", action: "chat_resource",
      status: "completed", sessionId: card.sessionId, turnId: card.turnId, timestamp: new Date().toISOString(),
      data: { chatTrainingCardId: card.id, chatResourcePresentation: "context" } });
  }

  return {
    ownsCard,
    fence,
    async check(access: Access, card: ChatTrainingCard) {
      const current = await refreshOnce(access, card);
      if (current.state !== card.state || current.phase !== card.phase || current.jobId !== card.jobId ||
          current.progressOverdue !== card.progressOverdue) await retain(access, current, false);
      return current;
    },
    async evidence(access: Access, card: ChatTrainingCard) {
      if (card.active || card.kind === "local-job") return null;
      const client = chatHostedTrainingClient(access);
      if (!card.jobId && card.kind === "hosted-operation") {
        const operation = await client.getOperation(access.teamId, card.targetId);
        return { operationId: operation.id, reason: operation.reason, capacityBlocker: operation.capacityBlocker };
      }
      if (!card.jobId) return null;
      if (trainingFailureStates.has(card.state)) {
        const job = await client.getJob(card.jobId);
        if (job.id !== card.jobId || job.teamId !== access.teamId) throw new Error("Training evidence belongs to another run.");
        return { jobId: job.id, phase: job.phase, terminalReason: job.terminalReason?.slice(0, 400) ?? null };
      }
      const result = await client.result(card.jobId, { teamId: access.teamId });
      return { jobId: result.job.id, candidate: result.candidateState,
        evaluations: result.outputs.outputs.filter(output => output.kind === "evaluation").flatMap(output => {
          const parsed = EvaluationScore.safeParse(output.metadata);
          return parsed.success ? [parsed.data] : [];
        }).slice(0, 4) };
    },
    async attachOperation(origin: Origin, raw: unknown) {
      const input = AttachOperation.parse(raw);
      const access = await deps.access();
      if (input.teamId !== access.teamId || input.apiOrigin !== new URL(access.apiBaseUrl).origin) {
        throw new Error("The training operation belongs to another workspace.");
      }
      const operation = await chatHostedTrainingClient(access).getOperation(access.teamId, input.operationId);
      if (operation.id !== input.operationId) throw new Error("The training receipt returned another operation.");
      const card = withOperation(initialCard(access, origin, { kind: "hosted-operation", targetId: operation.id }, operation.request.name), operation);
      await register(access, card, input.chatSummary);
      return { attached: true };
    },
    async attachJob(access: Access, origin: Origin, training: ChatTrainingAttachment, name: string, summary = false) {
      const kind = training.location === "cloud" ? "hosted-job" : "local-job";
      await register(access, withAttachment(initialCard(access, origin, { kind, targetId: training.jobId }, name), training), summary);
    },
    async stop(raw: unknown) {
      const scope = StopCard.parse(raw);
      const access = await deps.access();
      if (scope.teamId !== access.teamId || scope.actorId !== access.actorId || scope.apiOrigin !== new URL(access.apiBaseUrl).origin)
        throw new Error("The account or workspace changed. Review the training run again.");
      const session = await deps.store.getSession(scope.sessionId);
      const card = parseTrainingCards(session?.metadata?.chatTrainingCards).find(item =>
        item.id === scope.cardId && item.sessionId === scope.sessionId && ownsCard(access, item));
      if (!session || session.systemKind || session.workspaceKind === "sandbox" || isProjectAgentSessionId(session.id) ||
          !card || card.kind === "local-job") throw new Error("This hosted training run is unavailable.");
      const client = chatHostedTrainingClient(access, async (url, init) => {
        await fence(access);
        return fetch(url, init);
      });
      let updated: ChatTrainingCard;
      if (card.kind === "hosted-operation") {
        const operation = await client.getOperation(access.teamId, card.targetId);
        const next = operation.canStop ? await client.stopOperation(operation.id, {
          teamId: access.teamId, expectedRevision: operation.revision,
        }) : operation;
        updated = withOperation(card, next);
      } else {
        const jobId = card.jobId ?? card.targetId;
        const job = await client.getJob(jobId);
        if (job.id !== jobId || job.teamId !== access.teamId)
          throw new Error("Hosted training returned another job or workspace.");
        const next = terminal.has(job.state) || job.state === "cancelling" ? job : await client.cancelJob(job.id, job.version);
        if (next.id !== job.id || next.submissionHash !== job.submissionHash || next.modelProjectId !== job.modelProjectId)
          throw new Error("The stop response belongs to another training job.");
        updated = withJob(card, next);
      }
      await retain(access, updated, false);
      return updated;
    },
    async read(raw: unknown) {
      const input = ReadCards.parse(raw);
      const access = await deps.access();
      if (input.teamId !== access.teamId || input.actorId !== access.actorId || input.apiOrigin !== new URL(access.apiBaseUrl).origin) {
        throw new Error("Training cards belong to another workspace.");
      }
      let cards: ChatTrainingCard[];
      if (input.sessionId) {
        const session = await deps.store.getSession(input.sessionId);
        if (!session || session.systemKind || session.workspaceKind === "sandbox" || isProjectAgentSessionId(session.id)) return { cards: [] };
        cards = parseTrainingCards(session.metadata?.chatTrainingCards).filter(card => ownsCard(access, card) && card.sessionId === session.id);
        // Earlier installations retained the run separately from its card.
        for (const scope of chatResourceWorkspaces(chatExperimentContext(session.metadata))) {
          const turnId = scope.turnIds[0];
          if (!turnId) continue;
          for (const training of scope.training ?? []) {
            if (training.owner.teamId !== access.teamId || training.owner.actorId !== access.actorId ||
              training.location === "cloud" && training.apiOrigin !== input.apiOrigin || cards.some(card => card.jobId === training.jobId)) continue;
            const kind = training.location === "cloud" ? "hosted-job" : "local-job";
            cards.push(withAttachment(initialCard(access, { sessionId: session.id, turnId }, { kind, targetId: training.jobId }, scope.name), training));
          }
        }
      } else {
        cards = (await deps.store.readChatTrainingCardMetadata()).flatMap(row => parseTrainingCards(JSON.parse(row.cards))
          .filter(card => card.active && card.sessionId === row.id && ownsCard(access, card)));
      }
      const reads = await Promise.allSettled(cards.map(card => card.active || input.sessionId && card.kind !== "local-job"
        ? refreshOnce(access, card) : card));
      await fence(access);
      const visible: ChatTrainingCard[] = [];
      for (const [index, result] of reads.entries()) {
        const previous = cards[index]!;
        if (result.status === "rejected") {
          if (previous.kind !== "local-job" &&
            !(result.reason instanceof OpenPondTrainingApiError && [401, 403, 404].includes(result.reason.status))) visible.push(previous);
          continue;
        }
        const card = result.value;
        if (previous.active && !card.active || previous.jobId !== card.jobId || previous.progressOverdue !== card.progressOverdue) await retain(access, card, false);
        if (input.sessionId || card.active) visible.push(card);
      }
      return { cards: visible };
    },
  };
}
