import { realpath, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { Approval, RuntimeEvent, Session, TaskInput, TaskInputAdmission } from "@openpond/contracts";
import { ResolveApprovalRequestSchema, SendTurnRequestSchema, type SendTurnRequest } from "@openpond/contracts/requests";
import { z } from "zod";
import { runtimeEventsPagePayloadFromEntries, type RuntimeEventPageRequest } from "../api/event-page.js";
import { DeviceLocalOwnerSchema, type DeviceLocalOwner } from "../remote-relay/local-scope.js";
import type { ReservedSessionCreation } from "../store/session-store.js";
import type { SqliteStore } from "../store/store.js";
import { ProjectMembershipError } from "../workspace/project-membership-store.js";
import type { createProjectMemberships } from "../workspace/project-memberships.js";
import { LocalAgentProjectKeySchema, ProjectAgentOriginSchema, projectAgentHash, isProjectAgentSessionId, type ProjectAgentOrigin } from "./project-agent-origin.js";

const StartSchema = z.object({
  projectKey: LocalAgentProjectKeySchema,
  projectCreatedAt: z.string().min(1).max(100),
  scopeId: z.string().regex(/^[a-f0-9]{64}$/),
  requestId: z.string().uuid(),
  assignment: z.string().trim().min(1).max(16_000),
}).strict();
const ApprovalDecisionSchema = ResolveApprovalRequestSchema.extend({ approvalId: z.string().min(1).max(200) }).strict();

const eventNames = new Set<RuntimeEvent["name"]>([
  "session.started", "session.closed", "turn.started", "turn.completed", "turn.failed", "turn.interrupted",
  "approval.requested", "approval.resolved",
]);

function publicEvent(event: RuntimeEvent): RuntimeEvent | null {
  if (!eventNames.has(event.name)) return null;
  return { id: event.id, name: event.name, timestamp: event.timestamp, source: event.source,
    sessionId: event.sessionId, sequence: event.sequence };
}

function unavailable() {
  return new ProjectMembershipError(404, "The selected Project agent is unavailable.");
}

function sessionId(role: ProjectAgentOrigin["role"], operationId: string, ownerKey: string) {
  return `project-agent-${role}-${projectAgentHash(JSON.stringify([operationId, ownerKey]))}`;
}

function launchInputId(sessionId: string) {
  return `launch:${sessionId}`;
}

function readOrigin(session: Session | null) {
  return ProjectAgentOriginSchema.safeParse(session?.metadata?.projectAgentOrigin).data;
}

export function createProjectAgents(deps: {
  store: Pick<SqliteStore, "localPonderState" | "projectAgentWorkers" | "getSession" | "getTaskInput" | "runtimeEventPageRows" | "pendingApprovals" | "getApproval">;
  projects: Pick<ReturnType<typeof createProjectMemberships>, "localAgentProject">;
  installationId: string;
  captureOwner(): Promise<DeviceLocalOwner | null>;
  reserve(payload: unknown, reservation: ReservedSessionCreation): Promise<Session>;
  admit(input: TaskInputAdmission): Promise<TaskInput>;
  resolveApproval(id: string, payload: unknown): Promise<Approval>;
}) {
  async function authorize(projectKey: string, refresh: boolean) {
    const access = await deps.projects.localAgentProject(LocalAgentProjectKeySchema.parse(projectKey), refresh);
    // The stored project is the authority. The browser supplies a key, never a path.
    const cwd = await realpath(access.project.workspacePath).catch(() => null);
    if (!cwd || !(await stat(cwd).catch(() => null))?.isDirectory()) throw unavailable();
    if (access.signal.aborted) throw unavailable();
    return { ...access, cwd };
  }
  type Access = Awaited<ReturnType<typeof authorize>>;

  function matchesProject(origin: ProjectAgentOrigin, access: Access) {
    return origin.ownerKey === access.ownerKey && origin.projectKey === `local:${access.project.id}`
      && origin.projectCreatedAt === access.project.createdAt && origin.cwd === access.cwd;
  }

  async function getWorker(access: Access, id: string, candidate?: Session) {
    const worker = candidate ?? await deps.store.getSession(id);
    const origin = readOrigin(worker);
    const owner = DeviceLocalOwnerSchema.safeParse(worker?.metadata?.ponderLocalOwner).data;
    if (!worker || !origin || origin.role !== "worker" || !matchesProject(origin, access)
      || owner?.installationId !== deps.installationId || owner?.ownerUserId !== access.actorId
      || worker.id !== sessionId("worker", origin.operationId, origin.ownerKey) || worker.localProjectId !== access.project.id
      || worker.cwd !== access.cwd || worker.archived) throw unavailable();
    const parentId = sessionId("launch", origin.operationId, origin.ownerKey);
    const [parent, input] = await Promise.all([deps.store.getSession(parentId), deps.store.getTaskInput(launchInputId(id))]);
    if (!parent || worker.parentSessionId !== parent.id || parent.localProjectId !== worker.localProjectId
      || parent.cwd !== worker.cwd || !isDeepStrictEqual(readOrigin(parent), { ...origin, role: "launch" })
      || !parent.metadata?.ponderLocalOwner || !isDeepStrictEqual(worker.metadata?.ponderLocalOwner, parent.metadata.ponderLocalOwner)
      || !input || input.sessionId !== id || projectAgentHash(input.body) !== origin.inputHash) throw unavailable();
    return { worker, origin, input };
  }

  async function start(payload: unknown) {
    const request = StartSchema.parse(payload);
    const first = await authorize(request.projectKey, true);
    if (first.project.createdAt !== request.projectCreatedAt || first.ownerKey !== request.scopeId) throw unavailable();

    const [coordinator, owner] = await Promise.all([deps.store.localPonderState(), deps.captureOwner()]);
    if (!owner || owner.installationId !== deps.installationId || owner.ownerUserId !== first.actorId) throw unavailable();
    if (!coordinator?.modelRef) {
      throw new ProjectMembershipError(409, "Set up a local Pal model before starting a Project agent.");
    }

    async function current() {
      const access = await authorize(request.projectKey, false);
      if (access.ownerKey !== first.ownerKey || access.cwd !== first.cwd ||
          access.project.createdAt !== request.projectCreatedAt || first.signal.aborted) throw unavailable();
      return access;
    }

    const inputHash = projectAgentHash(request.assignment);
    const origin = {
      version: 1, ownerKey: first.ownerKey, projectKey: request.projectKey,
      projectCreatedAt: request.projectCreatedAt, cwd: first.cwd, operationId: request.requestId, inputHash,
    } as const;
    const id = sessionId("worker", origin.operationId, origin.ownerKey);
    const parentId = sessionId("launch", origin.operationId, origin.ownerKey);
    const existing = await deps.store.getSession(id) ?? await deps.store.getSession(parentId);
    if (existing && readOrigin(existing)?.inputHash !== inputHash) throw unavailable();
    const modelRef = existing?.modelRef ?? coordinator.modelRef;
    const session = { title: "Project agent", experience: "work", provider: modelRef.providerId,
      modelRef, localProjectId: first.project.id, cwd: origin.cwd, hiddenFromDefaultSidebar: true, currentProfile: null };
    const reserve = (role: ProjectAgentOrigin["role"], id: string, payload: object) => deps.reserve(payload, {
      sessionId: id, operationId: `project-agent:${role}:${origin.operationId}`, owner,
      projectAgentOrigin: { ...origin, role }, payloadHash: projectAgentHash(JSON.stringify({ ...origin, role, modelRef })),
    });
    await current();
    await reserve("launch", parentId, session);
    await current();
    await reserve("worker", id, { ...session, parentSessionId: parentId });
    await current();
    await deps.admit({
      id: launchInputId(id), sessionId: id, senderSessionId: null, senderKind: "user", kind: "queued",
      body: request.assignment, payload: { modelRef, approvalPolicy: "on-request", sandbox: "workspace-write",
        codexPermissionMode: "default" },
      expectedTurnId: null, replyTo: null, idempotencyKey: request.requestId,
    });
    await current();
    return { id };
  }

  async function list(projectKey: string) {
    const access = await authorize(projectKey, true);
    const [candidates, approvals] = await Promise.all([deps.store.projectAgentWorkers(access.ownerKey, projectKey), deps.store.pendingApprovals()]);
    const workers = await Promise.all(candidates.map(async session => {
      try { return await getWorker(access, session.id, session); }
      catch (error) { if (error instanceof ProjectMembershipError && error.status === 404) return null; throw error; }
    }));
    const current = await authorize(projectKey, false);
    if (access.signal.aborted || current.ownerKey !== access.ownerKey || current.cwd !== access.cwd ||
        current.project.createdAt !== access.project.createdAt) throw unavailable();
    return { projectCreatedAt: access.project.createdAt, projectName: access.project.name, scopeId: access.ownerKey,
      agents: workers.flatMap(entry => entry ? [{ id: entry.worker.id, createdAt: entry.worker.createdAt,
        title: entry.worker.title, status: entry.worker.status,
        needsApproval: approvals.some(approval => approval.sessionId === entry.worker.id && approval.turnId === entry.input.turnId) }] : []) };
  }

  async function authorizeWorker(projectKey: string, id: string, refresh: boolean) {
    const access = await authorize(projectKey, refresh);
    const selected = await getWorker(access, id);
    if (access.signal.aborted) throw unavailable();
    return { ...selected, signal: access.signal };
  }

  async function events(projectKey: string, id: string, window: RuntimeEventPageRequest, refresh: boolean) {
    const selected = await authorizeWorker(projectKey, id, refresh);
    const request = { ...window, sessionId: selected.worker.id, limit: Math.min(100, window.limit) };
    const page = runtimeEventsPagePayloadFromEntries({ ...await deps.store.runtimeEventPageRows(request), request });
    const current = await authorizeWorker(projectKey, id, false);
    if (selected.signal.aborted || !isDeepStrictEqual(selected.origin, current.origin)) throw unavailable();
    return { ...page, events: page.events.flatMap(({ sequence, event }) => {
      if (event.sessionId !== id) return [];
      const projected = publicEvent(event);
      return projected ? [{ sequence, event: projected }] : [];
    }) };
  }

  async function requireTurn(session: Session, turnId: string, request: SendTurnRequest) {
    const origin = readOrigin(session);
    if (!session.metadata?.projectAgentOrigin) return;
    if (!origin || origin.role !== "worker" || request.metadata?.taskInputId !== launchInputId(session.id)) throw unavailable();
    const current = await authorizeWorker(origin.projectKey, session.id, true);
    const owner = await deps.captureOwner();
    if (current.signal.aborted || !owner || !isDeepStrictEqual(current.worker.metadata?.ponderLocalOwner, owner) || current.input.turnId !== turnId) throw unavailable();
    const admitted = SendTurnRequestSchema.parse({ ...current.input.payload, prompt: current.input.body, metadata: { taskInputId: current.input.id } });
    if (!isDeepStrictEqual(admitted, request)) throw unavailable();
    await authorizeWorker(origin.projectKey, session.id, false);
  }

  async function approval(projectKey: string, id: string, action?: unknown) {
    const selected = await authorizeWorker(projectKey, id, true);
    const pending = (await deps.store.pendingApprovals()).find(row => row.sessionId === id && row.turnId === selected.input.turnId);
    await authorizeWorker(projectKey, id, false);
    if (selected.signal.aborted) throw unavailable();
    if (action === undefined) return { approval: pending ?? null };
    const { approvalId, ...decision } = ApprovalDecisionSchema.parse(action);
    if (!pending || pending.id !== approvalId) throw unavailable();
    await deps.resolveApproval(approvalId, decision);
    return { ok: true };
  }

  async function resolvePublicApproval(id: string, payload: unknown) {
    if (isProjectAgentSessionId((await deps.store.getApproval(id))?.sessionId)) throw unavailable();
    return deps.resolveApproval(id, payload);
  }

  return { start, list, events, authorizeWorker, requireTurn, approval, resolvePublicApproval };
}
