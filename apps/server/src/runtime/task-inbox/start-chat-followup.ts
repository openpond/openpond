import type { SendTurnRequest } from "@openpond/contracts/requests";
import type { Session, Turn } from "@openpond/contracts/sessions";
import type { TaskInput } from "@openpond/contracts/task-inbox";
import { assertPonderDesktopExecution, PonderDesktopInputSchema } from "../../store/ponder-desktop-input.js";
import { assertDesktopWorkflowSource, desktopWorkflow } from "../../openpond/ponder-desktop-workflow-context.js";
import { assertRemoteExecution } from "../../remote-relay/session-ownership.js";
import type { StoredTurnAdmission } from "../turns/privileged-admission.js";

export async function startChatFollowup(input: {
  session: Session;
  request: SendTurnRequest;
  turnId: string;
  source: TaskInput;
  sendTurn: (id: string, payload: unknown, turnId: string, admission?: StoredTurnAdmission) => Promise<Turn>;
  latestTurn: () => Promise<Turn | null>;
  store: Parameters<typeof assertDesktopWorkflowSource>[2];
  desktopSourceStore: Parameters<typeof assertDesktopWorkflowSource>[3];
  assertPonderInput: () => Promise<unknown>;
  assertHostedResult: () => Promise<void>;
  assertTrainingWatch?: (scope: unknown) => Promise<void>;
}) {
  const { source, request, session, turnId, sendTurn } = input;
  if (source.senderKind === "user") return sendTurn(session.id, request, turnId, source.payload.remoteDevice
    ? { beforeExecute: async admitted => { assertRemoteExecution(source, admitted); } } : undefined);

  const previous = await input.latestTurn();
  const permissions = source.payload.localPonderExecutionPermissions ?? previous?.metadata.taskExecutionPermissions ?? {
    approvalPolicy: "on-request", sandbox: "read-only", codexPermissionMode: "default",
  };
  const readOnly = desktopWorkflow(source) || source.payload.taskReportingOnly === true;
  const beforeExecute: StoredTurnAdmission["beforeExecute"] | undefined = source.senderKind === "ponder" ? async admitted => {
    assertPonderDesktopExecution(source, admitted);
    await assertDesktopWorkflowSource(PonderDesktopInputSchema.parse(source.payload.ponderDesktop).operation, admitted, input.store, input.desktopSourceStore);
    assertRemoteExecution(source, admitted);
  } : source.payload.chatTrainingWatch ? async () => {
    if (!input.assertTrainingWatch) throw new Error("Chat training watcher is unavailable.");
    await input.assertTrainingWatch(source.payload.chatTrainingWatch);
  } : source.payload.localPonderHostedResult ? input.assertHostedResult
    : source.payload.localPonderControlRevision !== undefined ? async () => { await input.assertPonderInput(); } : undefined;

  return sendTurn(session.id, {
    ...request, ...(permissions as Record<string, unknown>),
    ...(readOnly ? { sandbox: "read-only", approvalPolicy: "never", codexPermissionMode: "default" } : {}),
  }, turnId, beforeExecute ? { beforeExecute } : undefined);
}
