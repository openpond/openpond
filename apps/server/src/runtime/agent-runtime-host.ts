import { bindHomeCallbacks, resolveOpenPondHome } from "@openpond/persistence";
import { AGENT_PROTOCOL_VERSION, AGENT_RPC_METHODS, type AgentProtocolCapabilities, type JsonRpcNotification } from "@openpond/agent-runtime/protocol";
import { CanonicalAgentEventSchema, canonicalEventHash, type CanonicalAgentEvent } from "@openpond/agent-runtime/events";
import { canonicalHash } from "@openpond/agent-runtime/canonical";
import { type AgentRuntimeServicePorts } from "@openpond/agent-runtime/service";
import { CONNECTED_APP_PROVIDER_ORDER } from "@openpond/contracts/connected-apps";
import { type Approval } from "@openpond/contracts/approvals";
import { type RuntimeEvent } from "@openpond/contracts/runtime";
import { type Session, type Turn } from "@openpond/contracts/sessions";
import { z } from "zod";
import { TaskInputMutationSchema } from "@openpond/contracts/task-inbox";
import type { TurnRunner } from "./turns/ports.js";
import { isProjectAgentSessionId, requirePublicSessionId } from "../openpond/project-agent-origin.js";

function publicSession<TArgs extends unknown[], T>(action: (id: string, ...args: TArgs) => T) {
  return (id: string, ...args: TArgs): T => {
    requirePublicSessionId(id);
    return action(id, ...args);
  };
}

export function createAgentRuntimePorts(deps: {
  bindHome?: boolean;
  placement?: AgentProtocolCapabilities["placement"];
  connectedAppProviders?: AgentProtocolCapabilities["connectedAppProviders"];
  featureOverrides?: Partial<AgentProtocolCapabilities["features"]>;
  createSession(payload: unknown): Promise<Session>;
  getSession(sessionId: string): Promise<Session>;
  turnsForSession(sessionId: string): Promise<Turn[]>;
  runtimeEventsForSession(sessionId: string): Promise<RuntimeEvent[]>;
  sendTurn(sessionId: string, payload: unknown): Promise<Turn>;
  steerSessionTurn: TurnRunner["steerSessionTurn"];
  readTaskInbox: TurnRunner["readTaskInbox"];
  queueTaskInput: TurnRunner["queueTaskInput"];
  updateTaskInput: TurnRunner["updateTaskInput"];
  isSessionTurnActive(sessionId: string): boolean;
  waitForSessionTurnSettlement(sessionId: string): Promise<void>;
  interruptSessionTurn(sessionId: string, reason?: string): Promise<Turn>;
  resolveApproval(approvalId: string, payload: unknown): Promise<Approval>;
  listProfileWorkflows(): Promise<unknown>;
  listProfileEvaluations(params?: unknown): Promise<unknown>;
  loadProfileTrainingSource(): Promise<unknown>;
  prepareProfileEvaluationRun(params: unknown): Promise<unknown>;
  runPreparedProfileEvaluation(params: unknown): Promise<unknown>;
  executeExperimentCase?(params: unknown): Promise<unknown>;
  cancelExperimentCase?(params: unknown): Promise<unknown>;
  runProfileEvaluationSuite(params: unknown): Promise<unknown>;
  executeProfileEvaluationCase(params: unknown): Promise<unknown>;
  executeProfileEvaluationRun(params: unknown): Promise<unknown>;
  compareProfileEvaluationRuns(params: unknown): Promise<unknown>;
  buildProfileEvaluationReport(params: unknown): Promise<unknown>;
  inspectHarness(): Promise<unknown>;
  reviewHarnessProposal(params: unknown): Promise<unknown>;
  reviewHarness(params: unknown): Promise<unknown>;
  acceptHarnessEvaluationReview(params: unknown): Promise<unknown>;
  materializeHarnessEvaluationTaskset(params: unknown): Promise<unknown>;
  runHarnessEvaluationBaseline(params: unknown): Promise<unknown>;
  validateHarness(): Promise<unknown>;
  updateHarnessBackgroundReview(payload: unknown): Promise<unknown>;
  diffHarness(payload: unknown): Promise<unknown>;
  rollbackHarness(payload: unknown): Promise<unknown>;
  inspectRefiner(): Promise<unknown>;
  updateRefiner(payload: unknown): Promise<unknown>;
  activateRefiner(payload: unknown): Promise<unknown>;
  rollbackRefiner(payload: unknown): Promise<unknown>;
  subscribeRuntimeEvents(listener: (event: RuntimeEvent) => void): () => void;
  observeRuntimeOperation?(event: import("@openpond/agent-runtime").AgentRuntimeTelemetryEvent): void;
}): AgentRuntimeServicePorts<Session, Turn, RuntimeEvent, Approval> {
  const toolCatalogHash = canonicalHash([]);
  const capabilities = async (params?: unknown): Promise<AgentProtocolCapabilities> => {
    const parsed = z.object({ threadId: z.string().trim().min(1).optional() }).passthrough().safeParse(params ?? {});
    const latestTurn = parsed.success && parsed.data.threadId
      ? (await publicSession(deps.turnsForSession)(parsed.data.threadId))[0]
      : null;
    const recordedTools = Array.isArray(latestTurn?.metadata.toolCapabilities)
      ? latestTurn.metadata.toolCapabilities.filter(
          (tool): tool is Record<string, unknown> => Boolean(tool) && typeof tool === "object" && !Array.isArray(tool),
        )
      : [];
    const recordedHash = typeof latestTurn?.metadata.toolCatalogHash === "string"
      ? latestTurn.metadata.toolCatalogHash
      : toolCatalogHash;
    return {
      protocolVersion: AGENT_PROTOCOL_VERSION,
      placement: deps.placement ?? "local",
      methods: AGENT_RPC_METHODS.filter(method =>
        (method !== "experiments/executeCase" || Boolean(deps.executeExperimentCase)) &&
        (method !== "experiments/cancelCase" || Boolean(deps.cancelExperimentCase))),
      features: {
        streamingEvents: true,
        interruption: true,
        activeTurnSteering: true,
        durableTaskInbox: true,
        approvals: true,
        userInput: true,
        compaction: true,
        harnessInspection: true,
        profileWorkflows: true,
        profileEvaluations: true,
        harnessProposalReview: true,
        harnessEvaluationReview: true,
        harnessEvaluationReviewAcceptance: true,
        harnessEvaluationTasksetMaterialization: true,
        harnessEvaluationBaseline: true,
        harnessValidation: true,
        immutableHarnessAdmission: true,
        harnessBackgroundReview: true,
        harnessDiff: true,
        harnessRollback: true,
        harnessReview: true,
        refinerProfiles: true,
        immutableRefinerAdmission: true,
        ...deps.featureOverrides,
      },
      connectedAppProviders: deps.connectedAppProviders ?? [...CONNECTED_APP_PROVIDER_ORDER],
      tools: recordedTools,
      toolCatalogHash: recordedHash,
    };
  };

  const callbacks = {
    capabilities,
    createThread: deps.createSession,
    readThread: publicSession(deps.getSession),
    listTurns: publicSession(deps.turnsForSession),
    listEvents: publicSession(deps.runtimeEventsForSession),
    startTurn: publicSession(deps.sendTurn),
    steerTurn: publicSession(deps.steerSessionTurn),
    readTaskInbox: publicSession(deps.readTaskInbox),
    queueTaskInput: publicSession(deps.queueTaskInput),
    updateTaskInput: publicSession((sessionId: string, inputId: string, input: unknown) => deps.updateTaskInput(sessionId, inputId, TaskInputMutationSchema.parse(input))),
    isTurnActive: publicSession(deps.isSessionTurnActive),
    waitForTurnSettlement: publicSession(deps.waitForSessionTurnSettlement),
    interruptTurn: publicSession(deps.interruptSessionTurn),
    resolveApproval: deps.resolveApproval,
    listProfileWorkflows: deps.listProfileWorkflows,
    listProfileEvaluations: deps.listProfileEvaluations,
    loadProfileTrainingSource: deps.loadProfileTrainingSource,
    prepareProfileEvaluationRun: deps.prepareProfileEvaluationRun,
    runPreparedProfileEvaluation: deps.runPreparedProfileEvaluation,
    executeExperimentCase: deps.executeExperimentCase,
    cancelExperimentCase: deps.cancelExperimentCase,
    runProfileEvaluationSuite: deps.runProfileEvaluationSuite,
    executeProfileEvaluationCase: deps.executeProfileEvaluationCase,
    executeProfileEvaluationRun: deps.executeProfileEvaluationRun,
    compareProfileEvaluationRuns: deps.compareProfileEvaluationRuns,
    buildProfileEvaluationReport: deps.buildProfileEvaluationReport,
    inspectHarness: deps.inspectHarness,
    reviewHarnessProposal: deps.reviewHarnessProposal,
    reviewHarness: deps.reviewHarness,
    acceptHarnessEvaluationReview: deps.acceptHarnessEvaluationReview,
    materializeHarnessEvaluationTaskset: deps.materializeHarnessEvaluationTaskset,
    runHarnessEvaluationBaseline: deps.runHarnessEvaluationBaseline,
    validateHarness: deps.validateHarness,
    updateHarnessBackgroundReview: deps.updateHarnessBackgroundReview,
    diffHarness: deps.diffHarness,
    rollbackHarness: deps.rollbackHarness,
    inspectRefiner: deps.inspectRefiner,
    updateRefiner: deps.updateRefiner,
    activateRefiner: deps.activateRefiner,
    rollbackRefiner: deps.rollbackRefiner,
    subscribeEvents: (listener: (event: RuntimeEvent) => void) => deps.subscribeRuntimeEvents(event => {
      if (!isProjectAgentSessionId(event.sessionId)) listener(event);
    }),
    eventNotification: runtimeEventNotification,
    telemetry: deps.observeRuntimeOperation,
  };
  return deps.bindHome === false ? callbacks : bindHomeCallbacks(resolveOpenPondHome(), callbacks);
}

function runtimeEventNotification(event: RuntimeEvent): JsonRpcNotification {
  const canonicalEvent = CanonicalAgentEventSchema.parse({
    sequence: event.sequence ?? 0,
    name: canonicalEventName(event.name),
    source: canonicalEventSource(event),
    status: event.status ?? null,
    threadId: event.sessionId ?? "unscoped",
    turnId: event.turnId ?? null,
    callId: runtimeEventCallId(event),
    output: event.output ?? null,
    error: event.error ?? null,
    data: {
      eventId: event.id,
      originalName: event.name,
      timestamp: event.timestamp,
      action: event.action ?? null,
      appId: event.appId ?? null,
      args: event.args ?? null,
      payload: event.data ?? null,
      relatedDeploymentId: event.relatedDeploymentId ?? null,
    },
  });
  return {
    jsonrpc: "2.0",
    method: notificationMethod(event.name),
    params: { ...canonicalEvent, contentHash: canonicalEventHash(canonicalEvent) },
  };
}

function canonicalEventName(name: RuntimeEvent["name"]): CanonicalAgentEvent["name"] {
  if (name === "session.started") return "thread.started";
  if (name === "session.compaction.started") return "compaction.started";
  if (name === "session.compaction.completed") return "compaction.completed";
  if (name === "session.compaction.failed") return "diagnostic";
  if (name === "user_question.asked") return "user_input.requested";
  if (name === "user_question.answered" || name === "user_question.dismissed") {
    return "user_input.resolved";
  }
  if (name === "skill.selected") return "item.started";
  if (name === "skill.loaded") return "item.completed";
  if (name === "assistant.delta") return "assistant.delta";
  if (name === "assistant.reasoning.delta") return "assistant.reasoning.delta";
  if (name === "approval.requested" || name === "approval.resolved" ||
      name === "turn.started" || name === "turn.completed" || name === "turn.failed" ||
      name === "turn.interrupted" || name === "tool.started" || name === "tool.completed" ||
      name === "harness.refiner.queued" ||
      name === "harness.refiner.started" || name === "harness.refiner.completed" ||
      name === "harness.refiner.failed") {
    return name;
  }
  return "diagnostic";
}

function canonicalEventSource(event: RuntimeEvent): CanonicalAgentEvent["source"] {
  if (event.name.startsWith("harness.refiner.")) return "refiner";
  if (event.source === "provider") return "provider";
  if (event.name.startsWith("tool.") || event.name.startsWith("workspace.") ||
      event.name === "workspace_action" || event.name === "workspace_action_result" ||
      event.name === "command.output") {
    return "tool";
  }
  return event.source === "server" ? "runtime" : "host";
}

function runtimeEventCallId(event: RuntimeEvent): string | null {
  const data = event.data && typeof event.data === "object" && !Array.isArray(event.data)
    ? event.data as Record<string, unknown>
    : {};
  for (const value of [data.toolCallId, data.callId, data.id]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function notificationMethod(name: RuntimeEvent["name"]): string {
  if (name === "turn.started") return "turn/started";
  if (name === "turn.completed") return "turn/completed";
  if (name === "turn.failed") return "turn/failed";
  if (name === "turn.interrupted") return "turn/interrupted";
  if (name === "assistant.delta") return "item/assistantDelta";
  if (name === "assistant.reasoning.delta") return "item/reasoningDelta";
  if (name === "tool.started") return "item/toolStarted";
  if (name === "tool.completed") return "item/toolCompleted";
  if (name === "approval.requested") return "approval/requested";
  if (name === "approval.resolved") return "approval/resolved";
  if (name.startsWith("session.compaction.")) return name.replace("session.compaction.", "compaction/");
  if (name.startsWith("harness.")) return name.replace("harness.", "harness/").replaceAll(".", "_");
  return "turn/event";
}
