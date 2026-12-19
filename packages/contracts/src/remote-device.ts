import { deferredStrictObject } from "./deferred-object.js";
// Generated remote-device protocol. Do not edit.
// Source SHA256: 0065cfe0a56c9326564d3ebb34719a3fc1cd5b10c26dbd8f07540efa2ce3bda8
// Refresh: node scripts/sync-remote-device-contract.mjs
import { z } from "zod";
export const REMOTE_DEVICE_PROTOCOL_VERSION = 1 as const;
/** Minimum supported desktop wire protocol; application versions are independent. */
export const REMOTE_DEVICE_MINIMUM_SUPPORTED_PROTOCOL_VERSION = 1 as const;
export const REMOTE_DEVICE_PROTOCOL_UNSUPPORTED_CLOSE_CODE = 4006 as const;
export const RemoteProtocolUnsupportedSchema = deferredStrictObject(() => ({
    error: z.literal("protocol_unsupported"),
    minimumSupportedProtocolVersion: z.literal(1),
    supportedProtocolVersion: z.literal(1),
    upgradeRequired: z.literal(true),
  }));
export const REMOTE_DEVICE_LIMITS = {
  frameBytes: 262144,
  socketQueueBytes: 1048576,
  workerQueueBytes: 67108864,
  viewerSubscriptions: 20,
  deviceSubscriptions: 100,
  ticketMs: 30000,
  leaseMs: 60000,
  permitMs: 15000,
  historyTaskBytes: 10485760,
  historyDeviceBytes: 104857600,
  artifactBytes: 26214400,
} as const;
const id = z.string().min(1).max(200);
export const RemoteDeviceScopeSchema = deferredStrictObject(() => ({
    installationId: z.string().uuid(),
    profileId: id,
    ownerUserId: id,
    teamId: id.nullable(),
  }));
export type RemoteDeviceScope = z.infer<typeof RemoteDeviceScopeSchema>;
export const RemoteDeviceProofSchema = deferredStrictObject(() => ({
    version: z.literal(1),
    scope: RemoteDeviceScopeSchema,
    runtimeId: z.string().uuid(),
    audience: z.string().url(),
    nonce: z.string().uuid(),
    issuedAt: z.string().datetime(),
    payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
    signature: z.string().max(256),
  }));
export type RemoteDeviceProof = z.infer<typeof RemoteDeviceProofSchema>;
export function remoteDeviceProofMessage(
  proof: Omit<RemoteDeviceProof, "signature">,
): string {
  return JSON.stringify([
    "remote-device",
    proof.version,
    proof.scope.installationId,
    proof.scope.profileId,
    proof.scope.ownerUserId,
    proof.scope.teamId,
    proof.runtimeId,
    proof.audience,
    proof.nonce,
    proof.issuedAt,
    proof.payloadHash,
  ]);
}
export function remoteDeviceCanonicalContent(value: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => [k, canonical(x)]),
      );
    return v;
  };
  return JSON.stringify(canonical(value));
}
export const RemoteTaskCapabilitiesSchema = deferredStrictObject(() => ({
    followUp: z.boolean(),
    resume: z.boolean().optional(),
    steer: z.boolean(),
    stop: z.boolean(),
    approval: z.boolean(),
    artifacts: z.boolean(),
    start: z.boolean().optional(),
  }));
export type RemoteTaskCapabilities = z.infer<
  typeof RemoteTaskCapabilitiesSchema
>;
export const RemoteTaskSchema = deferredStrictObject(() => ({
    id: id,
    localSessionId: id,
    title: z.string().max(1000),
    projectId: id.nullable(),
    projectLabel: z.string().max(1000).nullable(),
    provider: z.string().max(100),
    capabilities: RemoteTaskCapabilitiesSchema,
    state: z.enum(["idle", "running", "completed", "failed", "attention"]),
    paused: z.boolean().optional(),
    latestTurnId: id.nullable().optional(),
    revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    historyGeneration: id,
    lastEventSequence: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    activeTurnId: id.nullable().optional(),
    approvalId: id.nullable().optional(),
    createdAt: z.string().datetime().optional(),
    updatedAt: z.string().datetime().optional(),
    archived: z.boolean().default(false),
    deleted: z.boolean().default(false),
  }));
export type RemoteTask = z.infer<typeof RemoteTaskSchema>;
export const RemoteCommandInputSchema = deferredStrictObject(() => ({
    idempotencyKey: id,
    action: z.enum(["follow_up", "steer", "stop", "start", "approval"]),
    targetId: id,
    expectedRevision: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    expectedTurnId: id.nullable().optional(),
    expectedApprovalId: id.nullable().optional(),
    expiresAt: z.string().datetime().optional(),
    payload: z
      .object({
        text: z.string().max(100000).optional(),
        resume: z.boolean().optional(),
        response: z.enum(["approve", "reject"]).optional(),
        projectId: id.optional(),
        starterId: id.optional(),
        teamTask: z.object({
          id, revision: z.number().int().positive(), ruleId: id.optional(),
          files: z.array(z.object({ id, version: id }).strict()).max(10),
        }).strict().optional(),
        starterRevision: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .optional(),
      })
      .strict(),
  }))
  .superRefine((command, context) => {
    if (command.payload.teamTask && command.action !== "start") {
      context.addIssue({ code: "custom", path: ["payload", "teamTask"], message: "Task inputs require a new start." });
    }
    if (command.payload.resume === true && (command.action !== "follow_up" || !command.expectedTurnId)) {
      context.addIssue({ code: "custom", path: ["payload", "resume"], message: "Explicit resume requires a follow-up targeting the observed paused turn." });
    }
  });
export type RemoteCommandInput = z.infer<typeof RemoteCommandInputSchema>;
export type RemoteCommandState =
  | "accepted"
  | "dispatching"
  | "admitted"
  | "applied"
  | "rejected"
  | "expired"
  | "cancelled"
  | "reconciling";
export type RemoteCommandReceipt = {
  id: string;
  deviceId: string;
  state: RemoteCommandState;
  revision: number;
  payloadHash: string;
  action: RemoteCommandInput["action"];
  targetId: string;
  localSessionId?: string;
  remoteTaskId?: string;
  inputId?: string;
  turnId?: string;
  approvalId?: string;
  error?: string;
  createdAt: string;
  expiresAt: string;
};
export type RemoteDevice = {
  id: string;
  installationId: string;
  profileId: string;
  name: string;
  platform: string;
  status:
    | "connected"
    | "offline"
    | "off"
    | "connecting"
    | "reconnecting"
    | "update_required";
  enabled: boolean;
  removed: boolean;
  revision: number;
  lastSeenAt: string | null;
  lastCatalogSyncAt: string | null;
  taskCount: number;
};
export type RemoteHistoryItem = {
  id: string;
  timestamp?: string;
  sequence: number;
  messageId?: string;
  turnId?: string;
  textMode?: "append" | "replace";
  fragmentIndex?: number;
  fragmentCount?: number;
  type: "message" | "tool" | "state" | "approval";
  role?: "user" | "assistant" | "system";
  text?: string;
  toolName?: string;
  status?: string;
  approvalId?: string;
  artifactIds?: string[];
  truncated?: boolean;
};
export const RemoteHistoryItemSchema = deferredStrictObject(() => ({
    id,
    timestamp: z.string().optional(),
    sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    messageId: id.optional(),
    turnId: id.optional(),
    textMode: z.enum(["append", "replace"]).optional(),
    fragmentIndex: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    fragmentCount: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    type: z.enum(["message", "tool", "state", "approval"]),
    role: z.enum(["user", "assistant", "system"]).optional(),
    text: z.string().max(100000).optional(),
    toolName: z.string().max(200).optional(),
    status: z.string().max(100).optional(),
    approvalId: id.optional(),
    artifactIds: z.array(id).max(100).optional(),
    truncated: z.boolean().optional(),
  }));
export type RemoteHistoryPage = {
  snapshotId: string;
  taskId: string;
  historyGeneration: string;
  watermark: number;
  items: RemoteHistoryItem[];
  nextCursor: string | null;
  capturedAt: string;
  provenance: "live" | "cached";
};
export type RemoteDispatchCommand = RemoteCommandInput & {
  id: string;
  deviceId: string;
  payloadHash: string;
  scope: RemoteDeviceScope;
  grantRevision: number;
  fence: number;
  deadline: string;
  actor: "remote-human" | "ponder" | "automation";
  automationRunId?: string;
  taskTeamId?: string;
  taskContext?: string;
  taskInputs?: { id: string; revision: number; sha256: string; title: string; sizeBytes: number }[];
  localSessionId?: string;
  localStarterId?: string;
  permit: { keyId: string; signature: string; expiresAt: string };
};
/** Device/viewer frames use JSON. Routing is derived by the relay, never client subjects. */
export type RemoteDeviceFrame = {
  protocolVersion: 1;
  type: string;
  requestId?: string;
  deviceId?: string;
  epoch?: string;
  fence?: number;
  taskId?: string;
  payload?: unknown;
};
export function remoteDevicePermitMessage(
  command: Omit<RemoteDispatchCommand, "permit">,
  expiresAt: string,
  keyId: string,
): string {
  return remoteDeviceCanonicalContent({
    domain: "remote-device-dispatch-v1",
    command,
    expiresAt,
    keyId,
  });
}
export type RemoteDeviceServicePublicKey = { keyId: string; publicKey: string };
export const RemoteStarterSchema = deferredStrictObject(() => ({
    id: z.string().min(1).max(200),
    projectId: z.string().min(1).max(200),
    projectLabel: z.string().max(1000),
    title: z.string().max(1000),
    revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }));
export type RemoteStarter = z.infer<typeof RemoteStarterSchema>;

const catalogPage = {
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  snapshotId: z.string().uuid(),
  pageIndex: z.number().int().min(0).max(99),
  pageCount: z.number().int().min(1).max(100),
  complete: z.boolean(),
  tasks: z.array(RemoteTaskSchema).max(100),
  starters: z.array(RemoteStarterSchema).max(100),
  removedIds: z.array(id).max(100),
  removedStarterIds: z.array(id).max(100),
};
/** A snapshot replaces the directory; a patch changes only its named entries.
 * Neither publication is visible until all immutable pages commit together. */
export const RemoteCatalogPublicationSchema = z
  .discriminatedUnion("mode", [
    z.object({ ...catalogPage, mode: z.literal("snapshot") }).strict(),
    z
      .object({
        ...catalogPage,
        mode: z.literal("patch"),
        baseRevision: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER),
      })
      .strict(),
  ])
  .superRefine((page, context) => {
    if (
      page.pageIndex >= page.pageCount ||
      page.complete !== (page.pageIndex === page.pageCount - 1)
    )
      context.addIssue({
        code: "custom",
        message: "catalog_page_manifest_invalid",
      });
    if (page.mode === "patch" && page.revision <= page.baseRevision)
      context.addIssue({
        code: "custom",
        message: "catalog_patch_revision_invalid",
      });
  });
export type RemoteCatalogPublication = z.infer<
  typeof RemoteCatalogPublicationSchema
>;
export const RemoteCatalogAckSchema = deferredStrictObject(() => ({
    pageIndex: z.number().int().min(0).max(99),
    mode: z.enum(["snapshot", "patch"]),
    snapshotId: z.string().uuid(),
    revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    committed: z.boolean(),
    catalogRevision: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
  }));
export type RemoteCatalogAck = z.infer<typeof RemoteCatalogAckSchema>;
