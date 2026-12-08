import { randomUUID } from "node:crypto";
import type { PonderDesktopOperation } from "@openpond/contracts/ponder-desktop";
import { CreateSessionRequestSchema, PatchSessionRequestSchema, type PatchSessionRequest } from "@openpond/contracts/requests";
import { DEFAULT_SESSION_EXPERIENCE } from "@openpond/contracts/experiences";
import { DEFAULT_OPENPOND_COMMAND_ACCESS_MODE, OpenPondCommandAccessModeSchema, type AppPreferences } from "@openpond/contracts/settings";
import { type RuntimeEvent } from "@openpond/contracts/runtime";
import { type Session, type Turn } from "@openpond/contracts/sessions";
import type { SqliteStore } from "./store.js";
import { localSessionOwnershipRevision, localSessionConfigurationRevision } from "../remote-relay/session-ownership.js";
import {
  localSessionCreationHash,
  localSessionReservationMetadata,
  readLocalSessionReservation,
  ReservedSessionIdentityMismatchError,
} from "./local-session-reservation.js";
import { event, now } from "../utils.js";
import { publicSessionMetadata, preserveDeviceSessionIdentity, DeviceLocalOwnerSchema,
  type DeviceLocalOwner } from "../remote-relay/local-scope.js";
import { ProjectAgentOriginSchema, type ProjectAgentOrigin } from "../openpond/project-agent-origin.js";

export type ReservedSessionCreation = {
  sessionId: string;
  operationId: string;
  payloadHash: string;
  owner?: DeviceLocalOwner;
  projectAgentOrigin?: ProjectAgentOrigin;
  desktopOperation?: PonderDesktopOperation;
  remoteStarterSourceSessionId?: string;
};

export function createSessionStore(deps: {
  store: Pick<SqliteStore,
    "turnsForSession" | "sessionCount" | "insertSessionAtFront" | "getSession" | "updateSession" | "getTurn" | "insertTurn" | "updateTurn">;
  defaultSessionCwd: (appId?: string | null) => string;
  qualifyNativeWorkspace?: (native: NonNullable<Session["nativeAgent"]>, cwd: string) => Promise<void>;
  createManagedLocalWorkCwd?: (sessionId: string) => Promise<string>;
  loadAppPreferences?: () => Promise<AppPreferences>;
  appendRuntimeEvent: (runtimeEvent: RuntimeEvent) => Promise<void>;
  loadLastUsedProfile?: () => Promise<Session["currentProfile"]>;
  captureUserOwner?: (payload: unknown) => Promise<DeviceLocalOwner | null>;
}) {
  const {
    store,
    defaultSessionCwd,
    createManagedLocalWorkCwd,
    loadAppPreferences,
    appendRuntimeEvent,
    loadLastUsedProfile,
  } = deps;

  async function createSession(payload: unknown): Promise<Session> {
    return createSessionInternal(payload);
  }

  async function createUserSession(payload: unknown): Promise<Session> {
    const input = CreateSessionRequestSchema.parse(payload);
    return createSessionInternal(input, undefined, await deps.captureUserOwner?.(input) ?? null);
  }

  /** Only in-process dispatch owners may reserve identities; HTTP payloads cannot choose them. */
  async function createReservedSession(payload: unknown, reservation: ReservedSessionCreation): Promise<Session> {
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(reservation.sessionId)
      || !reservation.operationId || !/^[a-f0-9]{64}$/.test(reservation.payloadHash)) {
      throw new Error("reserved_session_identity_invalid");
    }
    return createSessionInternal(payload, reservation, reservation.owner ?? null);
  }

  async function recoverReservedSession(reservation: ReservedSessionCreation, creationHash: string): Promise<Session | null> {
    const session = await store.getSession(reservation.sessionId);
    if (!session) return null;
    const identity = readLocalSessionReservation(session);
    if (!identity || identity.operationId !== reservation.operationId
      || identity.payloadHash !== reservation.payloadHash
      || identity.creationHash !== creationHash) {
      throw new ReservedSessionIdentityMismatchError();
    }
    return normalizeSession(session);
  }

  async function createSessionInternal(payload: unknown, reservation?: ReservedSessionCreation, owner: DeviceLocalOwner | null = null): Promise<Session> {
    const input = CreateSessionRequestSchema.parse(payload);
    const metadata = publicSessionMetadata(input.metadata);
    if (reservation && input.metadata?.resourceDraft !== undefined) metadata.resourceDraft = input.metadata.resourceDraft;
    const workspaceRevision = input.metadata?.ponderWorkspaceRevision;
    if (reservation && workspaceRevision !== undefined) {
      if (typeof workspaceRevision !== "string" || !/^[a-f0-9]{64}$/.test(workspaceRevision))
        throw new Error("ponder_desktop_workspace_revision_invalid");
      metadata.ponderWorkspaceRevision = workspaceRevision;
    }
    if (owner) metadata.ponderLocalOwner = DeviceLocalOwnerSchema.parse(owner);
    if (reservation?.projectAgentOrigin) metadata.projectAgentOrigin = ProjectAgentOriginSchema.parse(reservation.projectAgentOrigin);
    if (reservation?.remoteStarterSourceSessionId) metadata.remoteStarterSourceSessionId = reservation.remoteStarterSourceSessionId;
    const creationHash = reservation ? localSessionCreationHash(JSON.parse(JSON.stringify({ ...input, metadata }))) : "";
    if (reservation) {
      const existing = await recoverReservedSession(reservation, creationHash);
      if (existing) return existing;
    }
    const createdAt = now();
    const sessionId = reservation?.sessionId ?? randomUUID();
    const sessionCount = await store.sessionCount();
    const workspaceKind =
      input.workspaceKind ?? (input.appId ? "sandbox_app" : undefined);
    const openPondCommandAccessMode =
      input.openPondCommandAccessMode ??
      (loadAppPreferences
        ? (await loadAppPreferences()).openPondCommandAccessMode
        : DEFAULT_OPENPOND_COMMAND_ACCESS_MODE);
    const currentProfile =
      input.currentProfile !== undefined
        ? input.currentProfile
        : loadLastUsedProfile
        ? await loadLastUsedProfile()
        : null;
    if (input.profileWorkflowBinding &&
        input.currentProfile?.profileId !== input.profileWorkflowBinding.profileId) {
      throw new Error("Profile workflow session requires its selected Profile reference.");
    }
    if (input.profileComponentBinding && (
      input.profileWorkflowBinding
      || input.currentProfile?.profileId !== input.profileComponentBinding.profileId
    )) {
      throw new Error("Profile component session requires its selected Profile reference and a single binding.");
    }
    const experience = effectiveSessionExperience(input);
    const managedLocalWork =
      experience === "work" &&
      !workspaceKind &&
      !input.appId &&
      !input.localProjectId &&
      !input.cloudProjectId &&
      input.metadata?.workspaceTarget === "local";
    const cwd = managedLocalWork
      ? createManagedLocalWorkCwd
        ? await createManagedLocalWorkCwd(sessionId)
        : defaultSessionCwd(null)
      : input.cwd === undefined
        ? defaultSessionCwd(input.appId)
        : input.cwd;
    const session: Session = {
      id: sessionId,
      experience,
      provider: input.provider,
      modelRef: input.modelRef ?? null,
      openPondCommandAccessMode,
      systemKind: input.systemKind ?? null,
      hiddenFromDefaultSidebar: input.hiddenFromDefaultSidebar ?? false,
      parentSessionId: input.parentSessionId ?? null,
      parentTurnId: input.parentTurnId ?? null,
      subagentRunId: input.subagentRunId ?? null,
      subagentRoleId: input.subagentRoleId ?? null,
      subagentDelegationMode: input.subagentDelegationMode ?? null,
      title:
        input.title !== undefined
          ? input.title
          : input.appName || "New chat",
      appId: input.appId ?? null,
      appName: input.appName ?? null,
      workspaceKind,
      workspaceId: input.workspaceId ?? input.appId ?? null,
      workspaceName: input.workspaceName ?? input.appName ?? null,
      localProjectId: input.localProjectId ?? null,
      cloudProjectId: input.cloudProjectId ?? null,
      cloudTeamId: input.cloudTeamId ?? null,
      currentProfile,
      profileWorkflowBinding: input.profileWorkflowBinding ?? null,
      profileComponentBinding: input.profileComponentBinding ?? null,
      ...(Object.keys(metadata).length || reservation ? { metadata: {
        ...metadata,
        ...(reservation ? localSessionReservationMetadata({
          operationId: reservation.operationId, payloadHash: reservation.payloadHash, creationHash,
        }) : {}),
      } } : {}),
      cwd,
      codexThreadId: null,
      createdAt,
      updatedAt: createdAt,
      status: "idle",
      runtimeSeconds: 0,
      runtimeRunningSince: null,
      pinned: false,
      savedForLater: false,
      archived: false,
      order: sessionCount,
    };
    if (reservation) {
      const identity = readLocalSessionReservation(session)!;
      identity.sessionRevision = localSessionOwnershipRevision(session, null);
      identity.executionRevision = localSessionConfigurationRevision(session);
    }
    try {
      await store.insertSessionAtFront(session, reservation?.desktopOperation);
    } catch (error) {
      // SQLite's unique session key arbitrates concurrent owners. A lost local
      // acknowledgement recovers this session instead of starting another one.
      if (reservation) {
        const existing = await recoverReservedSession(reservation, creationHash);
        if (existing) return existing;
      }
      throw error;
    }
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        name: "session.started",
        source: "server",
        appId: session.appId,
        data: {
          provider: session.provider,
          appName: session.appName,
          cwd: session.cwd,
          session,
        },
      })
    );
    return session;
  }

  async function patchSession(
    sessionId: string,
    payload: unknown
  ): Promise<Session> {
    const input = PatchSessionRequestSchema.parse(payload);
    const original = await store.getSession(sessionId);
    if (!original) throw new Error("Session not found");
    let qualifiedNative: Session["nativeAgent"];
    if (original.nativeAgent && input.cwd !== undefined && input.cwd !== original.nativeAgent.cwd) {
      if (!input.cwd) throw new Error("A native conversation needs a local project folder. Start a new cloud chat to use a cloud project.");
      if (original.status === "active" || (await store.turnsForSession(sessionId, 10_000)).some(turn => turn.status === "in_progress"))
        throw new Error("Finish or stop the current response before changing its project.");
      if (original.nativeAgent.provider !== original.provider || (input.provider !== undefined && input.provider !== original.provider))
        throw new Error("Restore the original agent configuration before changing this conversation's project.");
      if (!deps.qualifyNativeWorkspace) throw new Error("This runtime cannot move a native conversation to another folder.");
      await deps.qualifyNativeWorkspace(original.nativeAgent, input.cwd);
      if ((await store.turnsForSession(sessionId, 10_000)).some(turn => turn.status === "in_progress"))
        throw new Error("A response started while changing projects. Stop it and try again.");
      qualifiedNative = { ...original.nativeAgent, cwd: input.cwd };
    }
    const updated = await store.updateSession(sessionId, (session) => {
      if (qualifiedNative && (session.status === "active" || session.provider !== original.provider
        || session.cwd !== original.cwd || JSON.stringify(session.nativeAgent) !== JSON.stringify(original.nativeAgent)))
        throw new Error("The conversation changed while attaching its project. Try again after the current work finishes.");
      return normalizeSession(
        {
          ...session,
          ...input,
          ...(session.metadata?.nativeWorker && input.hiddenFromDefaultSidebar !== undefined ? { metadata: { ...session.metadata, nativeWorkerPromoted: !input.hiddenFromDefaultSidebar } } : {}),
          ...(qualifiedNative ? { nativeAgent: qualifiedNative } : {}),
          ...(input.metadata !== undefined ? { metadata: preserveDeviceSessionIdentity(session.metadata, input.metadata) } : {}),
          ...(input.title !== undefined ? { metadata: { ...session.metadata, ...preserveDeviceSessionIdentity(session.metadata, input.metadata), titleSource: "manual", autoTitle: null } } : {}),
          updatedAt: session.updatedAt,
        },
        input
      );
    });
    if (!updated) throw new Error("Session not found");
    await appendRuntimeEvent(event({
      sessionId,
      name: "session.updated",
      source: "server",
      data: { session: updated },
    }));
    return updated;
  }

  async function getSession(sessionId: string): Promise<Session> {
    const session = await store.getSession(sessionId);
    if (!session) throw new Error("Session not found");
    return normalizeSession(session);
  }

  async function updateSession(
    sessionId: string,
    patch: Partial<Session>
  ): Promise<Session> {
    const updated = await store.updateSession(sessionId, (session) =>
      normalizeSession({
        ...session,
        ...patch,
        ...(patch.metadata !== undefined ? { metadata: preserveDeviceSessionIdentity(session.metadata, patch.metadata) } : {}),
        updatedAt: now(),
      })
    );
    if (!updated) throw new Error("Session not found");
    return updated;
  }

  async function completeTurn(
    sessionId: string,
    turnId: string,
    providerTurnId?: string | null
  ): Promise<Turn> {
    const completedAt = now();
    const completed = await store.updateTurn(turnId, (turn) => ({
      ...turn,
      providerTurnId: providerTurnId ?? turn.providerTurnId,
      completedAt,
      status: "completed",
    }));
    if (!completed) throw new Error("Turn not found");
    await updateSession(sessionId, { status: "idle" });
    return completed;
  }

  async function failTurn(
    session: Session,
    turnId: string,
    message: string
  ): Promise<Turn> {
    const failed = await store.updateTurn(turnId, (turn) => ({
      ...turn,
      completedAt: now(),
      status: "failed",
      error: message,
    }));
    if (!failed) throw new Error("Turn not found");
    await updateSession(session.id, { status: "failed" });
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId,
        name: "turn.failed",
        source: "provider",
        appId: session.appId,
        status: "failed",
        error: message,
      })
    );
    return failed;
  }

  async function interruptTurn(
    session: Session,
    turnId: string,
    message = "Stopped by user"
  ): Promise<Turn> {
    let changed = false;
    const interrupted = await store.updateTurn(turnId, (current) => {
      if (current.status !== "in_progress") return current;
      changed = true;
      return {
        ...current,
        completedAt: now(),
        status: "interrupted",
        error: message,
      };
    });
    if (!interrupted) throw new Error("Turn not found");
    await updateSession(session.id, { status: "idle" });
    if (changed) {
      await appendRuntimeEvent(
        event({
          sessionId: session.id,
          turnId,
          name: "turn.interrupted",
          source: "server",
          appId: session.appId,
          status: "completed",
          output: message,
        })
      );
    }
    return interrupted;
  }

  return {
    createSession,
    createUserSession,
    createReservedSession,
    patchSession,
    getSession,
    updateSession,
    completeTurn,
    failTurn,
    interruptTurn,
  };
}

function normalizeSession(
  session: Session,
  sidebarPatch?: Pick<
    PatchSessionRequest,
    "archived" | "pinned" | "savedForLater"
  >
): Session {
  const parsed = OpenPondCommandAccessModeSchema.safeParse(
    (session as Session & { openPondCommandAccessMode?: unknown })
      .openPondCommandAccessMode
  );
  let pinned = Boolean(session.pinned);
  let savedForLater = Boolean(session.savedForLater);
  let archived = Boolean(session.archived);
  if (sidebarPatch?.archived === true) {
    pinned = false;
    savedForLater = false;
    archived = true;
  } else if (sidebarPatch?.savedForLater === true) {
    pinned = false;
    savedForLater = true;
    archived = false;
  } else if (sidebarPatch?.pinned === true) {
    pinned = true;
    savedForLater = false;
    archived = false;
  } else if (archived) {
    pinned = false;
    savedForLater = false;
  } else if (savedForLater) {
    pinned = false;
  }
  return {
    ...session,
    experience: effectiveSessionExperience(session),
    openPondCommandAccessMode: parsed.success
      ? parsed.data
      : DEFAULT_OPENPOND_COMMAND_ACCESS_MODE,
    currentProfile: session.currentProfile ?? null,
    pinned,
    savedForLater,
    archived,
  };
}

/** User conversations share Work capabilities; internal system chats keep their restricted policy.
 * Resolve at the session boundary so every continuation path agrees without rewriting history.
 */
function effectiveSessionExperience(session: {
  experience?: Session["experience"];
  systemKind?: Session["systemKind"];
}): Session["experience"] {
  const experience = session.experience ?? DEFAULT_SESSION_EXPERIENCE;
  return experience === "chat" && !session.systemKind ? "work" : experience;
}
