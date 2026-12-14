import { resolveEffectiveConfig } from "@openpond/persistence";
import { createHash, randomUUID } from "node:crypto";
import { CronExpressionParser } from "cron-parser";
import { ProjectMembershipOriginSchema } from "@openpond/contracts";
import type {
  ChatWorkflow,
  ChatWorkflowRun,
  CreateChatWorkflowRequest,
  SavedWorkRecurrence,
  Session,
  Turn,
  UpdateChatWorkflowRequest,
  OpenPondProfileRef,
  AutomationStepResults,
} from "@openpond/contracts";
import type { BackgroundWorkerQueue } from "../runtime/background-worker-queue.js";
import type { SqliteStore } from "../store/store.js";
import { now } from "../utils.js";
import type { ReservedSessionCreation } from "../store/session-store.js";
import { automationWorkConversationSeed, openAutomationWorkConversation } from "./automation-work-conversation.js";
import { executeAutomationWork } from "./automation-work-runner.js";
import { resolveLocalActions, type ActionContext } from "./automation-actions.js";
import { resolveAutomationToolPins, type createAutomationStepExecutor } from "./automation-steps.js";

const DEFAULT_TICK_MS = 15_000;
const BUSY_RETRY_MS = 30_000;

type Logger = {
  warn(message: string, metadata?: Record<string, unknown>): void;
};

export type ChatWorkflowLoop = {
  start(): Promise<void>;
  stop(): Promise<void>;
  create(input: CreateChatWorkflowRequest): Promise<ChatWorkflow>;
  list(sessionId?: string | null): Promise<ChatWorkflow[]>;
  listRuns(workflowId?: string | null): Promise<ChatWorkflowRun[]>;
  patch(id: string, input: UpdateChatWorkflowRequest): Promise<ChatWorkflow | null>;
  remove(id: string): Promise<boolean>;
  runNow(id: string): Promise<ChatWorkflowRun>;
  retryDelivery(id: string, runId: string): Promise<ChatWorkflowRun>;
};

export function createChatWorkflowLoop(options: {
  store: SqliteStore;
  queue: BackgroundWorkerQueue;
  getSession(sessionId: string): Promise<Session>;
  sendTurn(sessionId: string, payload: unknown, turnId?: string): Promise<Turn>;
  isSessionTurnActive(sessionId: string): boolean;
  isClosing(): boolean;
  logger?: Logger;
  tickMs?: number;
  resolveProfileOwner(session: Session, existingRef?: OpenPondProfileRef): Promise<{ ref: OpenPondProfileRef; sourcePath: string }>;
  saveProfilePackage(sourcePath: string, workflow: ChatWorkflow): Promise<void>;
  readProfilePackage(sourcePath: string, workflowId: string): Promise<{ name: string; prompt: string }>;
  automation?: {
    createReservedSession(payload: unknown, reservation: ReservedSessionCreation): Promise<Session>;
    steps: ReturnType<typeof createAutomationStepExecutor>;
    sendTurn(sessionId: string, payload: unknown, turnId: string): Promise<Turn>;
    compose?(session: Session, turnId: string, prompt: string, evidence?: unknown, actions?: ActionContext): Promise<string>;
    readOutput(sessionId: string, turnId: string): Promise<string | null>;
  };
}): ChatWorkflowLoop {
  const runningIds = new Set<string>();
  let interval: ReturnType<typeof setInterval> | null = null;
  let activeTick: Promise<void> | null = null;

  async function authoredWorkflow(workflow: ChatWorkflow): Promise<ChatWorkflow> {
    if (workflow.executionConversation) return workflow;
    if (!workflow.profileRef || !workflow.profileWorkflowId) {
      throw new Error(workflow.profileMigrationError ?? `Chat Workflow ${workflow.id} has no Profile package.`);
    }
    const session = await options.getSession(workflow.sessionId);
    const owner = await options.resolveProfileOwner(session, workflow.profileRef);
    const source = await options.readProfilePackage(owner.sourcePath, workflow.profileWorkflowId);
    return { ...workflow, name: source.name, prompt: source.prompt };
  }

  async function migrateExistingWorkflows(): Promise<void> {
    for (const workflow of await options.store.listChatWorkflows()) {
      if (workflow.executionConversation || workflow.profileRef && workflow.profileWorkflowId) continue;
      try {
        const session = await options.getSession(workflow.sessionId);
        if (!session.currentProfile) throw new Error("Original session has no explicit Profile owner.");
        const owner = await options.resolveProfileOwner(session, session.currentProfile);
        const migrated = {
          ...workflow,
          profileRef: owner.ref,
          profileWorkflowId: workflow.profileWorkflowId ?? `chat-${workflow.id.toLowerCase()}`,
          profileMigrationError: null,
        };
        await options.saveProfilePackage(owner.sourcePath, migrated);
        await options.store.patchChatWorkflow(workflow.id, () => migrated);
      } catch (error) {
        const message = `Profile package migration unresolved: ${error instanceof Error ? error.message : String(error)}`;
        await options.store.patchChatWorkflow(workflow.id, (current) => ({ ...current, profileMigrationError: message }));
        options.logger?.warn("chat workflow Profile migration unresolved", { workflowId: workflow.id, error: message });
      }
    }
  }

  async function create(input: CreateChatWorkflowRequest): Promise<ChatWorkflow> {
    const id = input.clientRequestId
      ? createHash("sha256").update(JSON.stringify([input.sessionId, input.clientRequestId])).digest("hex").slice(0, 32)
      : randomUUID();
    const existing = input.clientRequestId ? await options.store.getChatWorkflow(id) : null;
    if (existing) return existing;
    const session = await options.getSession(input.sessionId);
    const timestamp = now();
    const next = safeNextOccurrence(input.recurrence, new Date(), 0);
    if (!next.value) {
      throw new Error(next.error ?? "This workflow has no future occurrence.");
    }
    if (input.executionPlan?.actions?.length) await resolveLocalActions(session, input.executionPlan.actions);
    const pins = input.executionPlan ? await resolveAutomationToolPins(input.executionPlan, session.cwd) : {};
    const executionConversation = input.conversationMode === "new" || input.executionPlan
      ? { ...automationWorkConversationSeed(session, input.name), mcpPins: pins }
      : undefined;
    if (executionConversation && !options.automation) throw new Error("Desktop automation execution is unavailable.");
    const owner = executionConversation ? null : await options.resolveProfileOwner(session);
    const projectOrigin = ProjectMembershipOriginSchema.safeParse(session.metadata?.desktopProjectOrigin).data;
    const workflow: ChatWorkflow = {
      id,
      sessionId: session.id,
      sessionTitle: session.title,
      localProjectId: session.localProjectId ?? null,
      ...(projectOrigin ? { projectOrigin } : {}),
      sourceTurnId: input.sourceTurnId ?? null,
      name: input.name,
      prompt: input.prompt,
      ...(owner ? { profileRef: owner.ref, profileWorkflowId: `chat-${id}` } : {}),
      ...(executionConversation ? { executionConversation, executionPlan: input.executionPlan ?? { version: 1 } } : {}),
      recurrence: input.recurrence,
      enabled: true,
      nextRunAt: next.value,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunId: null,
      lastError: next.error,
      scheduledRunCount: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    if (owner) await options.saveProfilePackage(owner.sourcePath, workflow);
    return options.store.upsertChatWorkflow(workflow);
  }

  async function runTick(): Promise<void> {
    if (options.isClosing()) return;
    if (options.automation) {
      for (const run of await options.store.listUnfinishedAutomationWorkRuns()) {
        if (run.definitionSnapshot && !runningIds.has(run.workflowId)) queueRun(run.definitionSnapshot, run);
      }
    }
    const due = await options.store.listDueChatWorkflows(now());
    for (const workflow of due) {
      if (runningIds.has(workflow.id)) continue;
      if (!workflow.executionConversation && options.isSessionTurnActive(workflow.sessionId)) {
        await options.store.patchChatWorkflow(workflow.id, (current) => ({
          ...current,
          nextRunAt: new Date(Date.now() + BUSY_RETRY_MS).toISOString(),
          lastError: "Waiting for the attached chat to finish its current turn.",
          updatedAt: now(),
        }));
        continue;
      }
      await enqueue(workflow, workflow.nextRunAt ?? now(), "schedule");
    }
  }

  function trackedTick(): Promise<void> {
    if (activeTick) return activeTick;
    const operation = runTick().finally(() => {
      if (activeTick === operation) activeTick = null;
    });
    activeTick = operation;
    return operation;
  }

  async function enqueue(
    workflow: ChatWorkflow,
    scheduledFor: string,
    trigger: ChatWorkflowRun["trigger"],
  ): Promise<ChatWorkflowRun> {
    if (runningIds.has(workflow.id)) throw new Error("This automation already has an active run.");
    runningIds.add(workflow.id);
    try {
      workflow = workflow.executionConversation ? workflow : await authoredWorkflow(workflow);
      const timestamp = now();
      const configuration = options.store.home ? await resolveEffectiveConfig(options.store.home) : undefined;
      const id = randomUUID();
      const run: ChatWorkflowRun = {
        definitionSnapshot: structuredClone(workflow),
        ...(configuration ? { configurationSnapshot: { effectiveRevision: configuration.effectiveRevision, sources: configuration.sources } } : {}),
        id,
        workflowId: workflow.id,
        sessionId: workflow.executionConversation ? `automation-${id}` : workflow.sessionId,
        scheduledFor,
        trigger,
        status: "queued",
        turnId: null,
        error: null,
        createdAt: timestamp,
        startedAt: null,
        completedAt: null,
        updatedAt: timestamp,
      };
      const inserted = await options.store.insertChatWorkflowRun(run);
      queueRun(workflow, inserted);
      return inserted;
    } catch (error) {
      runningIds.delete(workflow.id);
      throw error;
    }
  }

  function queueRun(workflow: ChatWorkflow, run: ChatWorkflowRun) {
    runningIds.add(workflow.id);
    options.queue.enqueue(
      {
        label: "chat-workflow-run",
        metadata: {
          workflowId: workflow.id,
          sessionId: run.sessionId,
          trigger: run.trigger,
          scheduledFor: run.scheduledFor,
        },
      },
      async () => {
        try {
          await execute(workflow, run);
        } finally {
          runningIds.delete(workflow.id);
        }
      },
    );
  }

  async function execute(workflow: ChatWorkflow, run: ChatWorkflowRun) {
    const startedAt = run.startedAt ?? now();
    if (workflow.executionConversation) {
      await executePublishedWork({ ...run, startedAt });
      return;
    }
    await options.store.patchChatWorkflowRun(run.id, (current) => ({
      ...current,
      status: "running",
      startedAt,
      updatedAt: startedAt,
    }));
    let turn: Turn | null = null;
    let error: string | null = null;
    try {
      turn = await options.sendTurn(workflow.sessionId, {
        prompt: workflow.prompt,
        metadata: {
          interactionKind: "scheduled_workflow",
          chatWorkflowId: workflow.id,
          chatWorkflowName: workflow.name,
          chatWorkflowRunId: run.id,
          scheduledFor: run.scheduledFor,
        },
      });
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    const completedAt = now();
    const status = turn?.status === "completed" ? "succeeded" : "failed";
    await options.store.patchChatWorkflowRun(run.id, (current) => ({
      ...current,
      status,
      turnId: turn?.id ?? null,
      error: error ?? turn?.error ?? null,
      completedAt,
      updatedAt: completedAt,
    }));
    await options.store.patchChatWorkflow(workflow.id, (current) => {
      const scheduledRunCount =
        current.scheduledRunCount + (run.trigger === "schedule" ? 1 : 0);
      const next =
        run.trigger === "manual"
          ? { value: current.nextRunAt, error: null }
          : safeNextOccurrence(current.recurrence, new Date(), scheduledRunCount);
      return {
        ...current,
        enabled: next.value ? current.enabled : false,
        nextRunAt: current.enabled ? next.value : null,
        lastRunAt: completedAt,
        lastRunStatus: status,
        lastRunId: run.id,
        lastError: next.error ?? error ?? turn?.error ?? null,
        scheduledRunCount,
        updatedAt: completedAt,
      };
    });
  }

  async function executePublishedWork(run: ChatWorkflowRun) {
    const automation = options.automation;
    const results: AutomationStepResults = { ...run.stepResults };
    const save = async () => {
      await options.store.patchChatWorkflowRun(run.id, (current) => ({
        ...current, status: "running", startedAt: run.startedAt, stepResults: results,
        turnId: results.work?.turnId ?? current.turnId, updatedAt: now(),
      }));
    };
    let status: ChatWorkflowRun["status"] = "failed";
    let error: string | null = null;
    try {
      if (!automation) throw new Error("Desktop automation execution is unavailable.");
      await save();
      status = await executeAutomationWork({
        run, results, save, steps: automation.steps,
        openConversation: async (entry) => {
          const conversation = await openAutomationWorkConversation(automation.createReservedSession, entry);
          await options.store.patchChatWorkflowRun(run.id, (current) => ({ ...current, turnId: run.id, updatedAt: now() }));
          return conversation;
        },
        getTurn: (id) => options.store.getTurn(id), sendTurn: automation.sendTurn, compose: automation.compose, readOutput: automation.readOutput,
      });
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    const completedAt = now();
    const archivedTurn = await options.store.getTurn(run.id);
    await options.store.settleChatWorkflowRun({
      ...run, status, error, stepResults: results, turnId: archivedTurn?.id ?? null, completedAt, updatedAt: completedAt,
    }, (current) => {
      const advance = run.trigger === "schedule" && current.nextRunAt === run.scheduledFor;
      const scheduledRunCount = current.scheduledRunCount + (advance ? 1 : 0);
      const next = advance ? safeNextOccurrence(current.recurrence, new Date(), scheduledRunCount) : { value: current.nextRunAt, error: null };
      return {
        ...current, enabled: current.enabled && Boolean(next.value), nextRunAt: next.value,
        scheduledRunCount, lastRunAt: completedAt, lastRunId: run.id, lastRunStatus: status,
        lastError: error ?? next.error, updatedAt: completedAt,
      };
    });
  }

  return {
    async start() {
      if (interval) return;
      await migrateExistingWorkflows();
      void trackedTick().catch((error) =>
        options.logger?.warn("chat workflow tick failed", { error: String(error) }),
      );
      interval = setInterval(() => {
        void trackedTick().catch((error) =>
          options.logger?.warn("chat workflow tick failed", { error: String(error) }),
        );
      }, options.tickMs ?? DEFAULT_TICK_MS);
      interval.unref?.();
    },
    async stop() {
      if (interval) clearInterval(interval);
      interval = null;
      await activeTick?.catch(() => undefined);
    },
    create,
    async list(sessionId) {
      const workflows = await options.store.listChatWorkflows({ sessionId });
      return Promise.all(workflows.map(async (workflow) => {
        try { return await authoredWorkflow(workflow); }
        catch (error) { return { ...workflow, profileMigrationError: error instanceof Error ? error.message : String(error) }; }
      }));
    },
    listRuns: (workflowId) => options.store.listChatWorkflowRuns(workflowId),
    async patch(id, input) {
      const existing = await options.store.getChatWorkflow(id);
      if (!existing) return null;
      const timestamp = now();
      if ("enabled" in input) {
        const next = input.enabled
          ? safeNextOccurrence(existing.recurrence, new Date(), existing.scheduledRunCount)
          : { value: null, error: null };
        return options.store.patchChatWorkflow(id, (current) => ({
          ...current,
          enabled: input.enabled && Boolean(next.value),
          nextRunAt: input.enabled ? next.value : null,
          lastError: next.error,
          updatedAt: timestamp,
        }));
      }
      const next = safeNextOccurrence(input.recurrence, new Date(), 0);
      let executionConversation = existing.executionConversation;
      if (existing.executionConversation) {
        if (input.executionPlan) {
          if (input.executionPlan.actions?.length) {
            await resolveLocalActions(await options.getSession(existing.sessionId), input.executionPlan.actions);
          }
          const request = existing.executionConversation.request as { cwd?: string | null } | undefined;
          executionConversation = { ...existing.executionConversation, mcpPins: await resolveAutomationToolPins(input.executionPlan, request?.cwd) };
        }
      } else {
        if (input.executionPlan || !existing.profileRef || !existing.profileWorkflowId) {
          throw new Error(`Chat Workflow ${id} requires an installed Profile and uses an attached conversation.`);
        }
        const session = await options.getSession(existing.sessionId);
        const owner = await options.resolveProfileOwner(session, existing.profileRef);
        await options.saveProfilePackage(owner.sourcePath, { ...existing, name: input.name, prompt: input.prompt });
      }
      return options.store.patchChatWorkflow(id, (current) => ({
        ...current,
        name: input.name,
        prompt: input.prompt,
        ...(input.executionPlan ? { executionPlan: input.executionPlan } : {}),
        ...(executionConversation ? { executionConversation } : {}),
        recurrence: input.recurrence,
        enabled: Boolean(next.value),
        nextRunAt: next.value,
        lastError: next.error,
        scheduledRunCount: 0,
        updatedAt: timestamp,
      }));
    },
    async remove(id) {
      if (runningIds.has(id)) throw new Error("Wait for the active run to settle before deleting the automation.");
      return options.store.deleteChatWorkflow(id);
    },
    async runNow(id) {
      const workflow = await options.store.getChatWorkflow(id);
      if (!workflow) throw new Error("Chat workflow not found.");
      if (!workflow.executionConversation && options.isSessionTurnActive(workflow.sessionId)) {
        throw new Error("The attached chat is currently running a turn.");
      }
      return enqueue(workflow, now(), "manual");
    },
    async retryDelivery(id, runId) {
      if (runningIds.has(id)) throw new Error("This automation already has an active run.");
      runningIds.add(id);
      try {
        const current = await options.store.getChatWorkflowRun(runId);
        if (current?.workflowId !== id || current.status !== "failed" || !current.stepResults?.work ||
          current.definitionSnapshot?.executionPlan?.delivery?.kind !== "report-file") {
          throw new Error("Only a failed local report delivery with saved Work output can be retried.");
        }
        const run = await options.store.patchChatWorkflowRun(runId, (record) => ({
          ...record, status: "queued", completedAt: null, error: null, updatedAt: now(),
        }));
        if (!run) throw new Error("The automation run is unavailable.");
        queueRun(current.definitionSnapshot, run);
        return run;
      } catch (error) {
        runningIds.delete(id);
        throw error;
      }
    },
  };
}

const WEEKDAY_NUMBER: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

function safeNextOccurrence(
  recurrence: SavedWorkRecurrence,
  after: Date,
  scheduledRunCount: number,
): { value: string | null; error: string | null } {
  try {
    return {
      value: nextOccurrence(recurrence, after, scheduledRunCount),
      error: null,
    };
  } catch (error) {
    return {
      value: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function nextOccurrence(
  recurrence: SavedWorkRecurrence,
  after: Date,
  scheduledRunCount: number,
): string | null {
  if (
    recurrence.end.kind === "after_occurrences" &&
    scheduledRunCount >= recurrence.end.occurrences
  ) {
    return null;
  }
  const start = zonedLocalDateTime(
    recurrence.startDate,
    recurrence.localTime,
    recurrence.timeZone,
  );
  if (recurrence.kind === "once") {
    return start.getTime() > after.getTime() ? start.toISOString() : null;
  }
  const [hour, minute] = recurrence.localTime.split(":").map(Number);
  const expression =
    recurrence.kind === "daily"
      ? `${minute} ${hour} * * *`
      : recurrence.kind === "weekdays"
        ? `${minute} ${hour} * * 1-5`
        : recurrence.kind === "weekly"
          ? `${minute} ${hour} * * ${(recurrence.weekdays ?? [])
              .map((day) => WEEKDAY_NUMBER[day])
              .join(",")}`
          : `${minute} ${hour} ${recurrence.dayOfMonth} * *`;
  const currentDate = new Date(
    Math.max(after.getTime(), start.getTime() - 1_000),
  );
  const candidate = CronExpressionParser.parse(expression, {
    currentDate,
    tz: recurrence.timeZone,
  })
    .next()
    .toDate();
  if (recurrence.end.kind === "on_date") {
    const end = zonedLocalDateTime(
      recurrence.end.date,
      "23:59",
      recurrence.timeZone,
    );
    if (candidate.getTime() > end.getTime() + 59_999) return null;
  }
  return candidate.toISOString();
}

function zonedLocalDateTime(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const utcGuess = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let candidate = new Date(utcGuess);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(candidate);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
    );
    const adjustment = utcGuess - represented;
    if (adjustment === 0) return candidate;
    candidate = new Date(candidate.getTime() + adjustment);
  }
  return candidate;
}
