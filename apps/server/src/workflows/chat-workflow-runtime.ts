import { loadOpenPondProfileStateForRef, openPondProfileRef } from "@openpond/cloud";
import {
  CreateChatWorkflowRequestSchema,
  CreateHostedSavedWorkRequestSchema,
  UpdateChatWorkflowRequestSchema,
  remoteDeviceCanonicalContent,
  type CreateHostedSavedWorkRequest,
  type RuntimeEvent,
  type Session,
} from "@openpond/contracts";
import type { streamOpenPondHostedChatTurn } from "@openpond/runtime";
import type { ConnectedAppToolExecutor } from "../openpond/connected-app-tool-registry.js";
import type { DeviceLocalOwner } from "../remote-relay/local-scope.js";
import type { TurnRunner } from "../runtime/turns/ports.js";
import { assistantResponseText } from "../store/assistant-response-text.js";
import type { ReservedSessionCreation } from "../store/session-store.js";
import type { BackgroundWorkerQueue } from "../runtime/background-worker-queue.js";
import type { SqliteStore } from "../store/store.js";
import { now } from "../utils.js";
import { createAutomationStepExecutor } from "./automation-steps.js";
import { createAutomationDraftRuntime } from "./automation-drafts.js";
import { createChatWorkflowLoop, type ChatWorkflowLoop } from "./chat-workflow-scheduler.js";
import { readChatWorkflowPackage, saveChatWorkflowPackage } from "./profile-workflow-authoring.js";

type Logger = {
  warn(message: string, metadata?: Record<string, unknown>): void;
};

export function createChatWorkflowRuntime(options: {
  store: SqliteStore;
  queue: BackgroundWorkerQueue;
  getSession(sessionId: string): Promise<Session>;
  createHostedSavedWork(input: CreateHostedSavedWorkRequest): Promise<Record<string, unknown>>;
  isClosing(): boolean;
  logger?: Logger;
  stream: typeof streamOpenPondHostedChatTurn;
  appendRuntimeEvent(event: RuntimeEvent): Promise<unknown>;
  automation: {
    createReservedSession(payload: unknown, reservation: ReservedSessionCreation): Promise<Session>;
    executeConnectedAppTool: ConnectedAppToolExecutor;
    captureOwner(): Promise<DeviceLocalOwner | null>;
  };
}) {
  let loop: ChatWorkflowLoop | null = null;
  const steps = createAutomationStepExecutor({
    home: options.store.home,
    executeConnectedAppTool: options.automation.executeConnectedAppTool,
    async verifyConnectionOwner(run) {
      const saved = run.definitionSnapshot?.executionConversation?.owner;
      const owner = await options.automation.captureOwner();
      if (!owner || !saved || remoteDeviceCanonicalContent(owner) !== remoteDeviceCanonicalContent(saved)) {
        throw new Error("Sign in to the OpenPond workspace that authorized this automation's connection.");
      }
    },
  });
  const { compose, ...draftRoutes } = createAutomationDraftRuntime({ ...options, steps });

  function requiredLoop(): ChatWorkflowLoop {
    if (!loop) throw new Error("Chat workflows are still starting.");
    return loop;
  }

  const routePayloads = {
    ...draftRoutes,
    async listChatWorkflowsPayload(sessionId?: string | null) {
      const active = requiredLoop();
      const [workflows, runs] = await Promise.all([
        active.list(sessionId),
        active.listRuns(),
      ]);
      return { workflows, runs, asOf: now() };
    },
    async createChatWorkflowPayload(payload: unknown) {
      return {
        workflow: await requiredLoop().create(
          CreateChatWorkflowRequestSchema.parse(payload),
        ),
      };
    },
    async patchChatWorkflowPayload(workflowId: string, payload: unknown) {
      const workflow = await requiredLoop().patch(
        workflowId,
        UpdateChatWorkflowRequestSchema.parse(payload),
      );
      if (!workflow) throw new Error("Chat workflow not found.");
      return { workflow };
    },
    async deleteChatWorkflowPayload(workflowId: string) {
      if (!(await requiredLoop().remove(workflowId))) {
        throw new Error("Chat workflow not found.");
      }
      return { ok: true };
    },
    async runChatWorkflowPayload(workflowId: string) {
      return { run: await requiredLoop().runNow(workflowId) };
    },
    async retryChatWorkflowDeliveryPayload(workflowId: string, runId: string) {
      return { run: await requiredLoop().retryDelivery(workflowId, runId) };
    },
  };

  return {
    routePayloads,
    bindTurnRuntime(input: Pick<TurnRunner, "sendTurn" | "isSessionTurnActive">) {
      loop = createChatWorkflowLoop({
        store: options.store,
        queue: options.queue,
        getSession: options.getSession,
        sendTurn: input.sendTurn,
        isSessionTurnActive: input.isSessionTurnActive,
        isClosing: options.isClosing,
        logger: options.logger,
        async resolveProfileOwner(session, existingRef) {
          const profile = await loadOpenPondProfileStateForRef(existingRef ?? session.currentProfile);
          if (profile.error || profile.mode !== "local" || !profile.repoPath || !profile.sourcePath || !profile.activeProfile) {
            throw new Error(profile.error ?? "Chat Workflow requires an installed local Profile owner.");
          }
          return {
            ref: existingRef ?? session.currentProfile ?? openPondProfileRef({ repoPath: profile.repoPath, profile: profile.activeProfile }),
            sourcePath: profile.sourcePath,
          };
        },
        saveProfilePackage: (sourcePath, workflow) => saveChatWorkflowPackage({ sourcePath, workflow }),
        readProfilePackage: (sourcePath, workflowId) => readChatWorkflowPackage({ sourcePath, workflowId }),
        automation: {
          createReservedSession: options.automation.createReservedSession,
          compose,
          sendTurn: (sessionId, payload, turnId) =>
            input.sendTurn(sessionId, payload, turnId, undefined, { nativeTimeoutMs: 30 * 60_000, nativeStartupTimeoutMs: 60_000 }),
          steps,
          async readOutput(sessionId, turnId) {
            const events = await options.store.persistedRuntimeEventsForSession(sessionId, { names: ["assistant.delta", "turn.completed"] });
            return assistantResponseText(events.filter(event => event.turnId === turnId));
          },
        },
      });
    },
    async createScheduledWork(rawInput: CreateHostedSavedWorkRequest) {
      const input = CreateHostedSavedWorkRequestSchema.parse(rawInput);
      if (!input.targetSessionId) return options.createHostedSavedWork(input);
      const workflow = await requiredLoop().create(
        CreateChatWorkflowRequestSchema.parse({
          sessionId: input.targetSessionId,
          sourceTurnId: input.sourceTurnId,
          name: input.name,
          prompt: input.prompt,
          recurrence: input.recurrence,
        }),
      );
      return {
        workflow,
        delivery: { kind: "chat", sessionId: workflow.sessionId },
      };
    },
    start() {
      return requiredLoop().start();
    },
    stop() {
      return requiredLoop().stop();
    },
  };
}
