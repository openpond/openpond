import {
  CreateChatWorkflowRequestSchema,
  CreateHostedSavedWorkRequestSchema,
  UpdateChatWorkflowRequestSchema,
  type CreateHostedSavedWorkRequest,
  type Session,
  type Turn,
  type OpenPondProfileRef,
} from "@openpond/contracts";
import type { createAutomationStepExecutor } from "./automation-steps.js";
import type { ReservedSessionCreation } from "../store/session-store.js";
import type { BackgroundWorkerQueue } from "../runtime/background-worker-queue.js";
import type { SqliteStore } from "../store/store.js";
import { now } from "../utils.js";
import { createChatWorkflowLoop, type ChatWorkflowLoop } from "./chat-workflow-scheduler.js";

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
  resolveProfileOwner(session: Session, existingRef?: OpenPondProfileRef): Promise<{ ref: OpenPondProfileRef; sourcePath: string }>;
  saveProfilePackage(sourcePath: string, workflow: import("@openpond/contracts").ChatWorkflow): Promise<void>;
  readProfilePackage(sourcePath: string, workflowId: string): Promise<{ name: string; prompt: string }>;
  automation?: {
    createReservedSession(payload: unknown, reservation: ReservedSessionCreation): Promise<Session>;
    steps: ReturnType<typeof createAutomationStepExecutor>;
    readOutput(sessionId: string, turnId: string): Promise<string | null>;
  };
}) {
  let loop: ChatWorkflowLoop | null = null;

  function requiredLoop(): ChatWorkflowLoop {
    if (!loop) throw new Error("Chat workflows are still starting.");
    return loop;
  }

  const routePayloads = {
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
    bindTurnRuntime(input: {
      sendTurn(sessionId: string, payload: unknown, turnId?: string): Promise<Turn>;
      sendAutomationTurn(sessionId: string, payload: unknown, turnId: string): Promise<Turn>;
      isSessionTurnActive(sessionId: string): boolean;
    }) {
      loop = createChatWorkflowLoop({
        store: options.store,
        queue: options.queue,
        getSession: options.getSession,
        sendTurn: input.sendTurn,
        isSessionTurnActive: input.isSessionTurnActive,
        isClosing: options.isClosing,
        logger: options.logger,
        resolveProfileOwner: options.resolveProfileOwner,
        saveProfilePackage: options.saveProfilePackage,
        readProfilePackage: options.readProfilePackage,
        automation: options.automation && { ...options.automation, sendTurn: input.sendAutomationTurn },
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
