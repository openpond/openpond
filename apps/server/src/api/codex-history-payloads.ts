import { createCodexHistoryChanges } from "./codex-history-changes.js";
import { awaitCodexGoalSettled, codexGoalObjective, startCodexTurnWithGoal } from "../runtime/await-codex-turn.js";
import { assertNativeWorkerDirectInput } from "../runtime/native-worker-capabilities.js";
import { resolveNativeWorkerParents } from "../native-worker-sessions.js";
import { admitTurnConfiguration, saveTurnConfiguration, assertTurnConfiguration, watchTurnConfiguration } from "../runtime/turn-configuration.js";
import {
  PatchSessionRequestSchema,
  SendTurnRequestSchema,
  type RuntimeEvent,
  type Session,
} from "@openpond/contracts";
import { CodexAppServerClient, defaultServerRequestResult } from "@openpond/codex-provider";
import {
  chatAttachmentContext,
  formatPromptWithAttachmentContext,
  materializeChatAttachments,
} from "../chat-attachments.js";
import {
  readCodexHistoryThreadPayload,
  readCodexHistoryThreadRevision,
} from "../codex-history.js";
import {
  applyCodexHistorySidebarPreference,
  loadCodexHistorySidebarPreferences,
  patchCodexHistorySidebarPreference,
} from "../codex-history-sidebar-preferences.js";
import type { SqliteStore } from "../store/store.js";
import {
  codexHistorySessionConfig,
  codexHistorySessionWithLiveStatus,
  codexHistoryThreadReadOptions,
  nextCodexHistoryTurnId,
  type ActiveCodexHistoryTurn,
  type CodexHistoryTurnInterruptResponse,
} from "./server-payload-helpers.js";

// Sidebar goal presentation needs the goal records, terminal boundaries and
// last observed time. Neither chat bodies nor tool output belong in this view.
function sidebarGoalEvents(events: RuntimeEvent[]): RuntimeEvent[] {
  const rows: RuntimeEvent[] = [];
  for (const event of events) {
    const { id, name, timestamp, data } = event;
    const kind = data && typeof data === "object" && "kind" in data ? data.kind : null;
    if (name === "create_improve.updated" || (name === "diagnostic" &&
        (kind === "thread_goal" || kind === "thread_goal_cleared" || kind === "goal_context"))) {
      rows.push(event);
    } else if (name === "turn.completed" || name === "turn.interrupted" || name === "turn.failed" ||
        event === events.at(-1)) {
      rows.push({ id, name, timestamp });
    }
  }
  return rows;
}

export function createCodexHistoryPayloads(input: {
  attachmentRootDir: string;
  store: SqliteStore;
  version: string;
}) {
  const historyChanges = createCodexHistoryChanges();
  const activeTurns = new Map<string, ActiveCodexHistoryTurn>();

  function turnIsActive(sessionId: string): boolean {
    const activeTurn = activeTurns.get(sessionId);
    return Boolean(activeTurn && !activeTurn.settled);
  }

  function sessionsWithLiveStatus(sessions: Session[]): Session[] {
    return sessions.map((session) =>
      codexHistorySessionWithLiveStatus(session, turnIsActive(session.id)),
    );
  }

  async function threadPayload(sessionId: string, requestUrl?: URL): Promise<unknown> {
    const incremental = requestUrl?.searchParams.get("incremental") === "1";
    const sidebar = incremental && requestUrl?.searchParams.get("projection") === "sidebar";
    const requestedRevision = requestUrl?.searchParams.get("revision") ?? null;
    const before = incremental ? await readCodexHistoryThreadRevision(sessionId) : null;
    const revisionBeforeRead = sidebar && before ? "sidebar:" + before.revision : before?.revision;
    const watching = before && historyChanges.track(sessionId, before.thread.filePath) ? { watching: true } : {};
    const liveRevisionBeforeRead = revisionBeforeRead
      ? `${revisionBeforeRead}:${turnIsActive(sessionId) ? "active" : "idle"}`
      : null;
    if (requestedRevision && requestedRevision === liveRevisionBeforeRead) {
      return { unchanged: true, revision: liveRevisionBeforeRead, ...watching };
    }
    const [payload, preferences] = await Promise.all([
      readCodexHistoryThreadPayload(sessionId, {
        ...codexHistoryThreadReadOptions(requestUrl),
        ...(sidebar ? { tail: true } : { attachmentRootDir: input.attachmentRootDir, storageHome: input.store.home }),
      }),
      loadCodexHistorySidebarPreferences(input.store),
    ]);
    // Only native workers need the session catalog to resolve a parent.
    const resolved = typeof payload.session.metadata?.nativeParentSessionId === "string"
      ? resolveNativeWorkerParents([payload.session], await input.store.sessionShells())[0]!
      : payload.session;
    const session = applyCodexHistorySidebarPreference(resolved, preferences);
    const resolvedPayload = {
      ...payload,
      session: codexHistorySessionWithLiveStatus(session, turnIsActive(sessionId)),
    };
    if (!incremental) return resolvedPayload;
    // A write during the read may not be part of the returned tail. Only
    // acknowledge the checkpoint we know was present before reading it.
    if (sidebar) return {
      unchanged: false, ...watching, revision: liveRevisionBeforeRead!, reset: true,
      session: resolvedPayload.session, events: sidebarGoalEvents(resolvedPayload.events),
    };
    const afterEventId = requestUrl?.searchParams.get("afterEventId") ?? null;
    const afterIndex = afterEventId
      ? resolvedPayload.events.findIndex((event) => event.id === afterEventId)
      : -1;
    const reset = Boolean(afterEventId && afterIndex < 0);
    return {
      unchanged: false,
      ...watching,
      revision: liveRevisionBeforeRead!,
      reset,
      session: resolvedPayload.session,
      events: afterEventId && afterIndex >= 0
        ? resolvedPayload.events.slice(afterIndex + 1)
        : resolvedPayload.events,
    };
  }

  async function patchSessionPayload(sessionId: string, payload: unknown): Promise<unknown> {
    PatchSessionRequestSchema.parse(payload);
    const current = await readCodexHistoryThreadPayload(sessionId, {
      attachmentRootDir: input.attachmentRootDir,
      storageHome: input.store.home,
    });
    await patchCodexHistorySidebarPreference(input.store, sessionId, payload);
    return codexHistorySessionWithLiveStatus(
      applyCodexHistorySidebarPreference(
        resolveNativeWorkerParents([current.session], await input.store.sessionShells())[0]!,
        await loadCodexHistorySidebarPreferences(input.store),
      ),
      turnIsActive(sessionId),
    );
  }

  async function sendTurnPayload(sessionId: string, payload: unknown): Promise<unknown> {
    const turnInput = SendTurnRequestSchema.parse(payload);
    const goal = codexGoalObjective(turnInput.prompt);
    if (goal && turnInput.attachments?.length) throw new Error("A Codex goal needs a text objective.");
    if (activeTurns.has(sessionId)) {
      throw new Error("A Codex history turn is already running for this chat.");
    }
    const current = await readCodexHistoryThreadPayload(sessionId, {
      attachmentRootDir: input.attachmentRootDir,
      storageHome: input.store.home,
    });
    assertNativeWorkerDirectInput(current.session);
    const threadId = current.session.codexThreadId;
    if (!threadId) throw new Error("Codex history session is missing its Codex thread id");
    const cwd = turnInput.cwd ?? current.session.cwd;
    const turnId = nextCodexHistoryTurnId(current.session.id);
    const admission = await admitTurnConfiguration(input.store.home, current.session, turnInput, payload as Record<string, unknown>);
    saveTurnConfiguration(input.store.home, turnId, admission);
    turnInput.codexPermissionMode = admission.preferences.codexPermissionMode;
    turnInput.codexReasoningEffort = admission.preferences.codexReasoningEffort;
    if (turnInput.codexPermissionMode === "default") {
      turnInput.approvalPolicy = "on-request";
      if (turnInput.sandbox === "danger-full-access") turnInput.sandbox = "workspace-write";
    }
    const attachmentContexts = await materializeChatAttachments({
      storageHome: input.store.home,
      attachmentRootDir: input.attachmentRootDir,
      sessionId: current.session.id,
      turnId,
      attachments: turnInput.attachments,
    });
    const providerPrompt = formatPromptWithAttachmentContext(
      goal ?? turnInput.prompt,
      chatAttachmentContext(attachmentContexts),
    );
    const client = new CodexAppServerClient({
      binaryPath: process.env.CODEX_BINARY || "codex",
      clientName: "openpond-app",
      clientTitle: "OpenPond App",
      clientVersion: input.version,
      onNotification: () => undefined,
      onServerRequest: async (request) => { await assertTurnConfiguration(input.store.home, turnId); return defaultServerRequestResult(request); },
    });
    let resolveReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const controller = new AbortController();
    const activeTurn: ActiveCodexHistoryTurn = {
      client,
      goalController: goal ? controller : undefined,
      completion: null,
      interrupted: false,
      ready,
      resolveReady,
      settled: false,
      threadId,
      turnId: null,
    };
    activeTurns.set(sessionId, activeTurn);
    historyChanges.notify(sessionId);
    const stopConfigurationWatch = watchTurnConfiguration(input.store.home, turnId, admission.snapshot.projectRoot, () => {
      activeTurn.interrupted = true;
      controller.abort();
      if (activeTurn.turnId) void client.interruptTurn({ threadId, turnId: activeTurn.turnId }).catch(() => undefined);
    });
    try {
      await client.resumeThread({
        threadId,
        cwd,
        approvalPolicy: turnInput.approvalPolicy,
        sandbox: turnInput.sandbox,
        config: codexHistorySessionConfig(turnInput.codexPermissionMode),
      });
      await assertTurnConfiguration(input.store.home, turnId);
      const turn = await startCodexTurnWithGoal(client, goal, {
        threadId,
        prompt: [admission.instructions.personality, admission.instructions.userContext, providerPrompt].filter(Boolean).join("\n\n"),
        cwd,
        model: turnInput.model,
        approvalPolicy: turnInput.approvalPolicy,
        sandbox: turnInput.sandbox,
      }, controller.signal);
      const completion = client.waitForTurn(turn.turnId).then(() =>
        goal ? awaitCodexGoalSettled(client, threadId, goal, controller.signal) : undefined);
      activeTurn.completion = completion;
      activeTurn.turnId = turn.turnId;
      activeTurn.resolveReady();
      try {
        await completion;
      } catch (error) {
        if (!activeTurn.interrupted) throw error;
      }
      activeTurn.settled = true;
      return threadPayload(sessionId);
    } finally {
      stopConfigurationWatch();
      activeTurn.settled = true;
      activeTurn.resolveReady();
      if (activeTurns.get(sessionId) === activeTurn) {
        activeTurns.delete(sessionId);
        historyChanges.notify(sessionId);
      }
      await client.stop().catch(() => undefined);
    }
  }

  async function interruptTurnPayload(
    sessionId: string,
  ): Promise<CodexHistoryTurnInterruptResponse> {
    const activeTurn = activeTurns.get(sessionId);
    if (!activeTurn) return { interrupted: false, reason: "no_active_openpond_turn" };
    activeTurn.interrupted = true;
    if (activeTurn.goalController) {
      activeTurn.goalController.abort();
      await activeTurn.client.stop();
      await activeTurn.completion?.catch(() => undefined);
      return { interrupted: true };
    }
    await activeTurn.ready;
    if (!activeTurn.turnId || !activeTurn.completion) {
      await activeTurn.client.stop().catch(() => undefined);
      return { interrupted: false, reason: "turn_not_ready" };
    }
    await activeTurn.client.interruptTurn({
      threadId: activeTurn.threadId,
      turnId: activeTurn.turnId,
    });
    await activeTurn.completion.catch(() => undefined);
    return { interrupted: true };
  }

  return {
    activeCodexHistoryClient: (sessionId: string) => activeTurns.get(sessionId)?.client,
    interruptCodexHistoryTurnPayload: interruptTurnPayload,
    patchCodexHistorySessionPayload: patchSessionPayload,
    sendCodexHistoryTurnPayload: sendTurnPayload,
    codexHistorySessionsWithLiveStatus: sessionsWithLiveStatus,
    subscribeCodexHistoryChanges: historyChanges.subscribe,
    codexHistoryThreadPayload: threadPayload,
  };
}
