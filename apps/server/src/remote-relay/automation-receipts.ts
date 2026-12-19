import type { RemoteCommandReceipt, RemoteDispatchCommand, Session, Turn } from "@openpond/contracts";
import { readLocalSessionReservation } from "../store/local-session-reservation.js";
import type { SqliteStore } from "../store/store.js";
import type { RemoteLocalAuthority } from "./admission.js";
import { deviceOwnsLocalSession } from "./local-scope.js";

// The hosted relay retains settled receipts for 30 days. Never republish expired history.
const retentionMs = 30 * 86_400_000;

/** A start is applied when the original queued input and persisted turn name each other.
 * Completion, failure and subsequent turns remain separate catalog state. */
export async function automationStartReceipt(
  store: Pick<SqliteStore, "getRemoteDeviceReceipt" | "getTaskInput" | "saveRemoteDeviceReceipt">,
  session: Session,
  turn: Turn,
  authority: RemoteLocalAuthority,
  current: () => boolean,
): Promise<RemoteCommandReceipt | "human" | null> {
  const reservation = readLocalSessionReservation(session);
  if (
    !reservation ||
    !session.metadata?.remoteStarterSourceSessionId ||
    !deviceOwnsLocalSession(session, authority.owner)
  )
    return null;
  const id = reservation.operationId;
  const inputId = "remote-input:" + id;
  if (turn.sessionId !== session.id || turn.metadata?.taskInputId !== inputId) return null;
  const prior = await store.getRemoteDeviceReceipt(id);
  if (
    !current() ||
    !prior ||
    prior.id !== id ||
    prior.action !== "start" ||
    prior.deviceId !== authority.deviceId ||
    prior.localSessionId !== session.id ||
    prior.inputId !== inputId ||
    prior.payloadHash !== reservation.payloadHash ||
    (prior.turnId && prior.turnId !== turn.id) ||
    !["admitted", "applied"].includes(prior.state) ||
    !(Date.parse(prior.createdAt) > Date.now() - retentionMs)
  )
    return null;
  const input = await store.getTaskInput(inputId);
  const command = input?.payload.remoteDevice as RemoteDispatchCommand | undefined;
  if (command?.actor === "remote-human") return "human";
  if (
    !current() ||
    !input ||
    input.id !== inputId ||
    input.sessionId !== session.id ||
    input.turnId !== turn.id ||
    input.kind !== "queued" ||
    input.senderKind !== "user" ||
    input.senderSessionId !== null ||
    input.idempotencyKey !== "remote:" + id ||
    input.revision !== 1 ||
    ["cancelled", "rejected"].includes(input.state) ||
    !command ||
    command.actor !== "automation" ||
    !command.automationRunId ||
    command.action !== "start" ||
    command.id !== id ||
    command.deviceId !== authority.deviceId ||
    command.payloadHash !== prior.payloadHash ||
    command.targetId !== prior.targetId ||
    command.scope.ownerUserId !== authority.owner.ownerUserId ||
    command.scope.teamId !== authority.owner.teamId ||
    command.scope.profileId !== authority.owner.profileId ||
    command.scope.installationId !== authority.owner.installationId
  )
    return null;
  if (prior.state === "applied" && prior.turnId === turn.id) return prior;
  const receipt: RemoteCommandReceipt = {
    ...prior,
    turnId: turn.id,
    state: "applied",
    revision: prior.revision + 1,
  };
  await store.saveRemoteDeviceReceipt(command, receipt);
  return receipt;
}
