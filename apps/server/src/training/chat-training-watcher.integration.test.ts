import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { TurnSchema, type ChatTrainingCard } from "@openpond/contracts";
import { createTaskInboxRuntime } from "../runtime/task-inbox/runtime.js";
import { createSessionStore } from "../store/session-store.js";
import { SqliteStore } from "../store/store.js";
import { createChatTrainingWatcher } from "./chat-training-watcher.js";
import { trainingCardOverdue, trainingWatchKey } from "./chat-training-watch-state.js";

// A failure while a person is chatting must wait. Losing the response to
// inbox admission must not restart a second provider turn after a restart.
test("delivers a training failure and a requested batch summary through the durable idle chat queue", async () => {
  const home = await mkdtemp(join(tmpdir(), "openpond-training-watch-"));
  let store = new SqliteStore(home);
  const owner = { actorId: "actor", teamId: "team" };
  const apiOrigin = "https://api.example.test";
  const now = Date.now();
  const time = new Date(now - 20 * 60_000).toISOString();
  const states = new Map<string, ChatTrainingCard["state"]>();
  let currentActor = owner.actorId;
  let loseAdmissionResponse = true;
  const watchers = () => {
    const sessions = createSessionStore({ store, defaultSessionCwd: () => home, appendRuntimeEvent: async () => {} });
    const inbox = createTaskInboxRuntime({
      store, getSession: sessions.getSession, listSessions: () => store.sessionShells(),
      getTurn: id => store.getTurn(id), latestTurn: id => store.latestTurnForSession(id),
      recoverInterruptedTurn: async () => {}, getSubagentRun: async () => null, getActiveTurn: () => undefined,
      startFollowup: async () => { throw new Error("The test must never run inference."); },
      appendRuntimeEvent: async () => {}, yieldWhileWaiting: work => work(), dispatchFollowup: async () => {},
    });
    const watcher = createChatTrainingWatcher({
      store, access: async () => ({ ...owner, actorId: currentActor, apiBaseUrl: apiOrigin, token: "fixture" }),
      cards: {
        ownsCard: (access, card) => access.actorId === card.owner.actorId && access.teamId === card.owner.teamId,
        fence: async access => { if (access.actorId !== currentActor) throw new Error("Account changed"); },
        check: async (_access, card) => {
          const state = states.get(card.targetId) ?? card.state;
          const active = state === "running" || state === "queued";
          const snapshot = { ...card, state, phase: state, active };
          return { ...snapshot, progressOverdue: trainingCardOverdue(snapshot, now) };
        },
        evidence: async () => null,
      },
      enqueue: async (chat, key, body, scope) => {
        const input = await inbox.queueRuntimeFollowup(chat, key, body, { taskReportingOnly: true, chatTrainingWatch: scope });
        if (loseAdmissionResponse) { loseAdmissionResponse = false; throw new Error("Simulated restart after admission"); }
        return input;
      },
      warn: () => {},
    });
    return { sessions, watcher };
  };
  let { sessions, watcher } = watchers();
  const insertBatch = async (provider: "codex" | "claude-code", summary: boolean, jobs: string[], busy = false) => {
    const chat = await sessions.createSession({ provider, experience: "chat" });
    const turnId = `turn-${provider}`;
    await store.insertTurn(TurnSchema.parse({ id: turnId, sessionId: chat.id, providerTurnId: null,
      prompt: "Train", startedAt: time, completedAt: busy ? null : time, status: busy ? "in_progress" : "completed", error: null }));
    const cards: ChatTrainingCard[] = jobs.map(jobId => ({
      id: `hosted-job:${jobId}`, kind: "hosted-job", targetId: jobId, jobId, sessionId: chat.id, turnId,
      owner, apiOrigin, name: jobId, state: "running", phase: "update_phase", active: true, progress: 0.5,
      startedAt: time, completedAt: null, updatedAt: time,
    }));
    await store.updateSession(chat.id, session => ({ ...session, metadata: { ...session.metadata, chatTrainingCards: cards,
      chatTrainingWatches: { [trainingWatchKey(cards[0]!)]: { summary } } } }));
    return { chat, turnId };
  };
  try {
    const codex = await insertBatch("codex", false, ["failed-fold"], true);
    const claude = await insertBatch("claude-code", true, ["first-fold", "second-fold"]);
    states.set("failed-fold", "failed");
    states.set("first-fold", "succeeded");
    await watcher.check();
    expect((await store.taskInboxSnapshot(codex.chat.id)).inputs).toHaveLength(0);
    expect((await store.taskInboxSnapshot(claude.chat.id)).inputs).toHaveLength(0);

    await store.updateTurn(codex.turnId, turn => ({ ...turn, status: "completed", completedAt: time }));
    currentActor = "another-profile";
    await watcher.check();
    expect((await store.taskInboxSnapshot(codex.chat.id)).inputs).toHaveLength(0);
    currentActor = owner.actorId;
    await watcher.check();
    const [failure] = (await store.taskInboxSnapshot(codex.chat.id)).inputs;
    expect(failure).toMatchObject({ senderKind: "runtime", state: "pending", turnId: null, kind: "followup" });
    expect(failure?.body).toContain("failed-fold");

    await watcher.close();
    await store.close();
    store = new SqliteStore(home);
    ({ sessions, watcher } = watchers());
    states.set("second-fold", "succeeded");
    await watcher.check();
    await watcher.check();
    expect((await store.taskInboxSnapshot(codex.chat.id)).inputs.map(input => input.id)).toEqual([failure?.id]);
    const summary = (await store.taskInboxSnapshot(claude.chat.id)).inputs;
    expect(summary).toHaveLength(1);
    expect(summary[0]?.body).toContain("first-fold");
    expect(summary[0]?.body).toContain("second-fold");
    expect(await store.readChatTrainingWatchMetadata()).toHaveLength(0);
  } finally {
    await watcher.close();
    await store.close();
    await rm(home, { recursive: true, force: true });
  }
});
