import type { ChatTrainingCard } from "@openpond/contracts";
import type { SqliteStore } from "../store/store.js";
import { isProjectAgentSessionId } from "../openpond/project-agent-origin.js";
import type { createChatTrainingCards } from "./chat-training-cards.js";
import { parseTrainingCards, parseTrainingWatches, TRAINING_WATCH_INTERVAL, trainingWatchKey, trainingWatchNotice, trainingWatchReady, trainingFailureStates } from "./chat-training-watch-state.js";

type Cards = ReturnType<typeof createChatTrainingCards>;
type Access = Parameters<Cards["check"]>[0];
type WatchOwner = Pick<ChatTrainingCard, "owner" | "apiOrigin">;

export function createChatTrainingWatcher(deps: {
  store: SqliteStore;
  access: () => Promise<Access>;
  cards: Pick<Cards, "check" | "ownsCard" | "fence" | "evidence">;
  enqueue: (sessionId: string, key: string, notice: string, owner: WatchOwner) => Promise<unknown>;
  warn: (message: string) => void;
}) {
  let running: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  async function visit(access: Access, sessionId: string, key: string, cards: ChatTrainingCard[]) {
    const current = [];
    for (const card of cards) {
      if (stopped) return;
      // A failed status read (including expired or revoked access) is never a failed run.
      const snapshot = await deps.cards.check(access, card).catch(() => null);
      if (snapshot) current.push(snapshot);
    }
    if (stopped || current.length !== cards.length) return;

    const session = await deps.store.getSession(sessionId);
    if (!session || session.archived || session.status === "closed" || session.subagentRunId ||
        session.systemKind || session.workspaceKind === "sandbox" || isProjectAgentSessionId(sessionId)) return;
    const watch = parseTrainingWatches(session.metadata?.chatTrainingWatches)[key];
    if (!watch || watch.finished) return;
    const origin = await deps.store.getTurn(cards[0]!.turnId);
    if (!origin || origin.sessionId !== sessionId || origin.status === "in_progress") return;

    // Do not decide against the old batch if the originating turn registered another
    // run while status reads were in flight.
    const latest = parseTrainingCards(session.metadata?.chatTrainingCards).filter(card => trainingWatchKey(card) === key);
    if (latest.length !== cards.length) return;
    const active = current.some(card => card.active);
    const supportsFollowup = session.provider === "codex" || session.provider === "claude-code";
    const ready = supportsFollowup && !watch.handled && (Boolean(watch.notice) || trainingWatchReady(watch, current));
    if (!ready && active) return;
    if (ready && (await deps.store.latestTurnForSession(sessionId, "in_progress") ||
        await deps.store.taskInboxPaused(sessionId))) return;

    let notice = watch.notice;
    if (ready && !notice) {
      const candidates = current.filter(card => trainingFailureStates.has(card.state));
      const results = await Promise.allSettled((candidates.length ? candidates : current).slice(0, 12)
        .map(card => deps.cards.evidence(access, card)));
      notice = trainingWatchNotice(current, results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []));
    }
    await deps.cards.fence(access);
    if (stopped) return;
    if (ready && notice) {
      // Keep the exact message immutable across a crash between inbox admission
      // and marking it handled. The inbox owns the durable idempotency key.
      if (!watch.notice) await updateWatch(sessionId, key, { notice });
      const { owner, apiOrigin } = cards[0]!;
      await deps.enqueue(sessionId, `training-watch:${key}`, notice, { owner, apiOrigin });
    }
    await updateWatch(sessionId, key, { handled: watch.handled || ready, finished: !active });
  }

  async function updateWatch(sessionId: string, key: string, patch: { notice?: string; handled?: boolean; finished?: boolean }) {
    await deps.store.updateSession(sessionId, session => {
      const watches = parseTrainingWatches(session.metadata?.chatTrainingWatches);
      const watch = watches[key];
      if (!watch || watch.finished) return session;
      watches[key] = { ...watch, ...patch };
      return { ...session, metadata: { ...session.metadata, chatTrainingWatches: watches } };
    });
  }

  async function scan() {
    const rows = await deps.store.readChatTrainingWatchMetadata();
    if (stopped || !rows.length) return;
    const access = await deps.access().catch(() => null);
    if (stopped || !access) return;
    for (const { id, cards, watches } of rows) {
      const pending = parseTrainingWatches(JSON.parse(watches));
      const groups = new Map<string, ChatTrainingCard[]>();
      for (const card of parseTrainingCards(JSON.parse(cards))) {
        if (card.sessionId !== id || !deps.cards.ownsCard(access, card)) continue;
        const key = trainingWatchKey(card);
        if (!pending[key] || pending[key].finished) continue;
        const group = groups.get(key) ?? [];
        group.push(card);
        groups.set(key, group);
      }
      for (const [key, group] of groups) {
        if (stopped) return;
        await visit(access, id, key, group).catch(() => deps.warn("A chat training watch could not be updated. It will retry."));
      }
    }
  }

  function check() {
    if (!stopped && !running) {
      running = scan().catch(() => deps.warn("Chat training watches could not be checked. They will retry."))
        .finally(() => { running = undefined; });
    }
    return running;
  }

  return {
    check,
    start() {
      if (timer || stopped) return;
      void check();
      timer = setInterval(() => void check(), TRAINING_WATCH_INTERVAL);
      timer.unref();
    },
    async close() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
