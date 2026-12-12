import type { Approval, ContextUsageSnapshot, RuntimeEvent } from "@openpond/contracts";
import { latestContextUsageFromEvents } from "./context-window";
import {
  latestGoalRuntimeFromEvents,
  latestKnownActiveGoalRuntimeFromEvents,
  type GoalRuntimeStatus,
} from "./goal-runtime";
import { latestCreateImproveRuntimeFromEvents } from "./create-pipeline-runtime";
import { latestSubagentRuntimeFromEvents, type SubagentRuntimeStatus } from "./subagent-runtime";

export type ApprovalStatus = Approval["status"];

export type RuntimeIndexes = {
  eventsBySessionId: Map<string, RuntimeEvent[]>;
  latestContextUsageBySessionId: Map<string, ContextUsageSnapshot>;
  latestGoalRuntimeBySessionId: Map<string, GoalRuntimeStatus>;
  latestSubagentRuntimeBySessionId: Map<string, SubagentRuntimeStatus>;
  activeGoalSessionIds: Set<string>;
  activeSubagentSessionIds: Set<string>;
  approvalsById: Map<string, Approval>;
  approvalsByStatus: Map<ApprovalStatus, Approval[]>;
  pendingApprovalsBySessionId: Map<string, Approval[]>;
  latestPendingApprovalBySessionId: Map<string, Approval>;
};

export type RuntimeIndexReuseState = {
  events: RuntimeEvent[];
  indexes: RuntimeIndexes;
};

const EMPTY_RUNTIME_EVENTS: RuntimeEvent[] = [];
const EMPTY_APPROVALS: Approval[] = [];

export function buildRuntimeIndexes(events: RuntimeEvent[], approvals: Approval[]): RuntimeIndexes {
  return buildRuntimeIndexesWithReuse(events, approvals, null);
}

export function buildRuntimeIndexesWithReuse(
  events: RuntimeEvent[],
  approvals: Approval[],
  previous: RuntimeIndexReuseState | null,
): RuntimeIndexes {
  const approvalIndexes = buildApprovalIndexes(approvals);
  if (previous?.events === events) return { ...previous.indexes, ...approvalIndexes };

  // The global window can roll, reorder or recover a missing event in the
  // middle. Match each session independently so those changes don't rebuild
  // the goals, usage and subagent reports for all other conversations.
  const prior = previous?.indexes;
  const prefix = previous && previous.events.length < events.length &&
    previous.events.every((event, i) => event === events[i]) ? previous.events.length : 0;
  const eventsBySessionId = new Map<string, RuntimeEvent[]>(prefix ? prior?.eventsBySessionId : undefined);
  for (let i = prefix; i < events.length; i++) {
    const event = events[i];
    if (!event.sessionId) continue;
    const sessionEvents = eventsBySessionId.get(event.sessionId);
    if (!sessionEvents) eventsBySessionId.set(event.sessionId, [event]);
    else if (prefix && sessionEvents === prior?.eventsBySessionId.get(event.sessionId)) {
      eventsBySessionId.set(event.sessionId, [...sessionEvents, event]);
    } else sessionEvents.push(event);
  }

  const latestContextUsageBySessionId = new Map<string, ContextUsageSnapshot>();
  const latestGoalRuntimeBySessionId = new Map<string, GoalRuntimeStatus>();
  const latestSubagentRuntimeBySessionId = new Map<string, SubagentRuntimeStatus>();
  const activeGoalSessionIds = new Set<string>();
  const activeSubagentSessionIds = new Set<string>();
  for (const [id, sessionEvents] of eventsBySessionId) {
    const old = prior?.eventsBySessionId.get(id);
    const reuse = old && (old === sessionEvents ||
      (old.length === sessionEvents.length && old.every((event, i) => event === sessionEvents[i]))) ? prior : null;
    if (reuse && old) eventsBySessionId.set(id, old);
    const usage = reuse ? reuse.latestContextUsageBySessionId.get(id) : latestContextUsageFromEvents(sessionEvents);
    if (usage) latestContextUsageBySessionId.set(id, usage);
    const goal = reuse ? reuse.latestGoalRuntimeBySessionId.get(id) : latestVisibleGoalRuntimeFromEvents(sessionEvents);
    if (goal) latestGoalRuntimeBySessionId.set(id, goal);
    if (goal?.tone === "active") activeGoalSessionIds.add(id);
    const subagent = reuse ? reuse.latestSubagentRuntimeBySessionId.get(id) : latestSubagentRuntimeFromEvents(sessionEvents, id);
    if (subagent) latestSubagentRuntimeBySessionId.set(id, subagent);
    if (subagent && subagent.activeCount > 0) activeSubagentSessionIds.add(id);
  }

  return {
    eventsBySessionId,
    latestContextUsageBySessionId,
    latestGoalRuntimeBySessionId,
    latestSubagentRuntimeBySessionId,
    activeGoalSessionIds,
    activeSubagentSessionIds,
    ...approvalIndexes,
  };
}

function latestVisibleGoalRuntimeFromEvents(events: RuntimeEvent[]): GoalRuntimeStatus | null {
  return (
    latestCreateImproveRuntimeFromEvents(events) ??
    latestGoalRuntimeFromEvents(events) ??
    latestKnownActiveGoalRuntimeFromEvents(events)
  );
}

function buildApprovalIndexes(approvals: Approval[]): Pick<
  RuntimeIndexes,
  "approvalsById" | "approvalsByStatus" | "pendingApprovalsBySessionId" | "latestPendingApprovalBySessionId"
> {
  const approvalsById = new Map<string, Approval>();
  const approvalsByStatus = new Map<ApprovalStatus, Approval[]>();
  const pendingApprovalsBySessionId = new Map<string, Approval[]>();
  const latestPendingApprovalBySessionId = new Map<string, Approval>();
  for (const approval of approvals) {
    approvalsById.set(approval.id, approval);

    const statusApprovals = approvalsByStatus.get(approval.status);
    if (statusApprovals) {
      statusApprovals.push(approval);
    } else {
      approvalsByStatus.set(approval.status, [approval]);
    }

    if (approval.status !== "pending") continue;
    const sessionApprovals = pendingApprovalsBySessionId.get(approval.sessionId);
    if (sessionApprovals) {
      sessionApprovals.push(approval);
    } else {
      pendingApprovalsBySessionId.set(approval.sessionId, [approval]);
    }

    const currentLatest = latestPendingApprovalBySessionId.get(approval.sessionId);
    if (!currentLatest || approvalCreatedAtMs(approval.createdAt) > approvalCreatedAtMs(currentLatest.createdAt)) {
      latestPendingApprovalBySessionId.set(approval.sessionId, approval);
    }
  }

  return {
    approvalsById,
    approvalsByStatus,
    pendingApprovalsBySessionId,
    latestPendingApprovalBySessionId,
  };
}

export function runtimeEventsForSession(indexes: RuntimeIndexes, sessionId: string | null): RuntimeEvent[] {
  if (!sessionId) return EMPTY_RUNTIME_EVENTS;
  return indexes.eventsBySessionId.get(sessionId) ?? EMPTY_RUNTIME_EVENTS;
}

export function latestContextUsageForSession(
  indexes: RuntimeIndexes,
  sessionId: string | null,
): ContextUsageSnapshot | null {
  if (!sessionId) return null;
  return indexes.latestContextUsageBySessionId.get(sessionId) ?? null;
}

export function latestGoalRuntimeForSession(
  indexes: RuntimeIndexes,
  sessionId: string | null,
): GoalRuntimeStatus | null {
  if (!sessionId) return null;
  return indexes.latestGoalRuntimeBySessionId.get(sessionId) ?? null;
}

export function latestSubagentRuntimeForSession(
  indexes: RuntimeIndexes,
  sessionId: string | null,
): SubagentRuntimeStatus | null {
  if (!sessionId) return null;
  return indexes.latestSubagentRuntimeBySessionId.get(sessionId) ?? null;
}

export function approvalsWithStatus(indexes: RuntimeIndexes, status: ApprovalStatus): Approval[] {
  return indexes.approvalsByStatus.get(status) ?? EMPTY_APPROVALS;
}

export function latestPendingApprovalForSession(indexes: RuntimeIndexes, sessionId: string | null): Approval | null {
  if (!sessionId) return null;
  return indexes.latestPendingApprovalBySessionId.get(sessionId) ?? null;
}

function approvalCreatedAtMs(value: string): number {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}
