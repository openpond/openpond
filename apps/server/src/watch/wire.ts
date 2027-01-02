import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { remoteDeviceCanonicalContent, remoteDeviceProofMessage, type AppPreferences } from "@openpond/contracts";
import { createOpenPondSandboxClient, openPondOrganizationWorkspaceKind } from "@openpond/cloud";
import { loadAuthenticatedOpenPondAccountContext } from "@openpond/runtime";
import { createCapturedOpenPondPublicApiClient } from "../openpond/account-public-api-client.js";
import type { DeviceInstallation } from "../remote-relay/installation.js";
import { deviceLocalOwner } from "../remote-relay/local-scope.js";
import { deviceOwnerKey } from "../remote-relay/preference.js";

export const grantsSchema = z
  .object({
    title: z.boolean(),
    progress: z.boolean(),
    questions: z.boolean(),
    answer: z.boolean(),
    view: z.boolean(),
    steer: z.boolean(),
    stop: z.boolean(),
  })
  .strict();
export const provider = z.enum(["codex", "claude"]);
const uuid = z.string().uuid();
const number = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const commandSchema = z
  .object({
    action: z.enum(["questions", "view", "answer", "steer", "stop"]),
    requestId: uuid,
    watchId: uuid,
    epoch: uuid,
    revision: number,
    turnRef: uuid.optional(),
    questionRef: uuid.optional(),
    expiresAt: z.string().datetime(),
    answers: z
      .record(z.string().regex(/^[\w-]{1,80}$/), z.array(z.string().min(1).max(1000)).min(1).max(12))
      .optional(),
    text: z.string().trim().min(1).max(4000).optional(),
  })
  .strict();
export type WatchCommand = z.infer<typeof commandSchema>;
const response = z.object({
  v: z.literal(1),
  teamId: z.string(),
  watchId: uuid,
  revision: number,
  epoch: uuid.nullable(),
  expiresAt: z.string().datetime(),
  status: z.enum(["watching", "paused", "stopped"]),
  seq: number,
  command: commandSchema.optional(),
});
export type WatchResponse = z.infer<typeof response>;
export type WatchAccount = NonNullable<Awaited<ReturnType<typeof captureWatchAccount>>>;
export async function captureWatchAccount(
  installation: DeviceInstallation,
  preferences: () => Promise<AppPreferences>,
) {
  const context = await loadAuthenticatedOpenPondAccountContext();
  const teamId = (await preferences()).defaultTeamId?.trim() || null;
  if (!context.token || context.accountState.state !== "signed_in" || !context.accountState.activeProfile)
    return null;
  const origin = new URL(context.apiBaseUrl);
  if (
    origin.protocol !== "https:" &&
    !(origin.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname))
  )
    return null;
  const owner = deviceLocalOwner(context, installation.installationId, teamId, origin.origin);
  if (!owner) return null;
  const key = deviceOwnerKey(owner);
  const credential = createHash("sha256").update(context.token).digest("hex");
  return {
    owner,
    handle: context.accountState.activeProfile.handle,
    key,
    credential,
    async workspace() {
      const teams = (
        await createOpenPondSandboxClient({
          apiKey: context.token!,
          baseUrl: context.apiBaseUrl,
        }).listOrganizations()
      ).filter(
        (t) =>
          t.status === "active" &&
          (teamId ? t.teamId === teamId : openPondOrganizationWorkspaceKind(t) === "personal"),
      );
      if (teams.length !== 1 || !teams[0]?.teamId) throw new Error("Select an active workspace in Settings.");
      return teams[0].teamId;
    },
    channel(workspaceId: string) {
      if (teamId && workspaceId !== teamId) throw new Error("Watch workspace changed.");
      const client = createCapturedOpenPondPublicApiClient(context, workspaceId);
      const { installationId, ownerUserId, profileId } = owner;
      const scope = { installationId, ownerUserId, profileId, teamId: workspaceId };
      const runtimeId = randomUUID();
      return async (payload: { op: string; watchId: string; [key: string]: unknown }, signal?: AbortSignal) => {
        const path = "/v1/team-chat/events";
        const unsigned = {
          version: 1 as const,
          scope,
          runtimeId,
          audience: client.audience,
          nonce: randomUUID(),
          issuedAt: new Date().toISOString(),
          payloadHash: createHash("sha256")
            .update(remoteDeviceCanonicalContent({ method: "POST", path, payload }))
            .digest("hex"),
        };
        const result = response.parse(
          await client.request({
            path: "/team-chat/events",
            method: "POST",
            signal,
            timeoutMs: payload.op === "listen" ? 25_000 : 10_000,
            body: {
              live: "v1",
              teamId: workspaceId,
              action: "device",
              payload,
              proof: { ...unsigned, signature: installation.sign(remoteDeviceProofMessage(unsigned)) },
            },
          }),
        );
        if (result.teamId !== workspaceId || result.watchId !== payload.watchId)
          throw new Error("Watch identity changed.");
        return result;
      };
    },
  };
}
