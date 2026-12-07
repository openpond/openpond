import { createHash } from "node:crypto";
import { CreateSessionRequestSchema, remoteDeviceCanonicalContent, type ChatWorkflowRun, type Session } from "@openpond/contracts";
import { DeviceLocalOwnerSchema } from "../remote-relay/local-scope.js";
import type { ReservedSessionCreation } from "../store/session-store.js";

export function automationWorkConversationSeed(source: Session, name: string) {
  if (source.experience !== "work" || source.archived || source.status === "closed" || source.systemKind ||
    ["sandbox", "sandbox_template", "sandbox_app"].includes(source.workspaceKind ?? "")) {
    throw new Error("Select an active local Work conversation as the automation's harness configuration.");
  }
  const owner = DeviceLocalOwnerSchema.safeParse(source.metadata?.ponderLocalOwner);
  return {
    request: CreateSessionRequestSchema.parse({
      title: name,
      experience: "work",
      provider: source.provider,
      modelRef: source.modelRef ?? undefined,
      cwd: source.cwd,
      localProjectId: source.localProjectId,
      workspaceId: source.workspaceId,
      workspaceKind: source.workspaceKind,
      workspaceName: source.workspaceName,
      currentProfile: source.currentProfile ?? null,
      openPondCommandAccessMode: source.openPondCommandAccessMode,
    }),
    ...(owner.success ? { owner: owner.data } : {}),
  };
}

export function openAutomationWorkConversation(
  createReservedSession: (request: unknown, reservation: ReservedSessionCreation) => Promise<Session>,
  run: ChatWorkflowRun,
) {
  const seed = run.definitionSnapshot?.executionConversation;
  if (!seed) throw new Error("The automation's Work configuration is missing.");
  const request = CreateSessionRequestSchema.parse(seed.request);
  const owner = seed.owner ? DeviceLocalOwnerSchema.parse(seed.owner) : undefined;
  const origin = run.definitionSnapshot?.projectOrigin;
  return createReservedSession({ ...request, title: run.definitionSnapshot?.name ?? request.title, metadata: {
    source: "automation-work", chatWorkflowId: run.workflowId, chatWorkflowRunId: run.id,
    ...(origin ? { desktopProjectOrigin: origin } : {}),
  } }, {
    sessionId: run.sessionId,
    operationId: `automation-work:${run.id}`,
    payloadHash: createHash("sha256").update(remoteDeviceCanonicalContent(seed)).digest("hex"),
    owner,
  });
}
