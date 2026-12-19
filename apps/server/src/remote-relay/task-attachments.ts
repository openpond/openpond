import { createHash } from "node:crypto";
import { z } from "zod";
import type { ChatAttachment, RemoteDispatchCommand, Session } from "@openpond/contracts";
import { CHAT_ATTACHMENT_LIMITS, ChatAttachmentSchema } from "@openpond/contracts/requests";
import { deviceOwnsLocalSession } from "./local-scope.js";
import type { Selected } from "./manager-types.js";

const manifest = z
  .array(
    z.object({
      id: z.string().regex(/^[\w-]{1,191}$/),
      revision: z.number().int().positive(),
      title: z.string().min(1),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      sizeBytes: z.number().int().positive().max(CHAT_ATTACHMENT_LIMITS.maxAttachmentBytes),
    }),
  )
  .max(CHAT_ATTACHMENT_LIMITS.maxAttachments);

const download = z.object({
  id: z.string(),
  revision: z.number(),
  byteCount: z.number(),
  mediaType: z.string(),
  downloadURL: z.string().url(),
});

/** The server signs the exact revisions. Only the current owner's authenticated client resolves them. */
export async function remoteTaskAttachments(
  command: RemoteDispatchCommand,
  session: Session,
  account: (Selected & { taskWorkspace(id: string): Selected["request"] }) | null,
) {
  const task = command.payload.teamTask;
  if (!task || !account || !deviceOwnsLocalSession(session, account.owner))
    throw new Error("remote_task_not_owned");
  const teamId = command.taskTeamId ?? account.owner.teamId;
  if (!teamId || (account.owner.teamId && account.owner.teamId !== teamId))
    throw new Error("remote_task_workspace_mismatch");
  const request = account.taskWorkspace(teamId);
  const files = manifest.parse(command.taskInputs ?? []);
  if (
    files.length !== task.files.length ||
    files.reduce((sum, f) => sum + f.sizeBytes, 0) > 50_000_000 ||
    new Set(files.map((f) => f.id)).size !== files.length ||
    files.some((f) => !task.files.some((pin) => pin.id === f.id && pin.version === String(f.revision)))
  )
    throw new Error("remote_task_inputs_changed");

  const attachments: ChatAttachment[] = [];
  for (const file of files) {
    const remaining =
      Math.min(Date.parse(command.deadline), Date.parse(command.permit.expiresAt)) - Date.now();
    if (remaining <= 0) throw new Error("remote_authority_expired_or_changed");
    const signal = AbortSignal.timeout(Math.min(30_000, remaining));
    const metadata = download.parse(await request({ path: "/work-outputs/" + file.id }));
    const url = new URL(metadata.downloadURL);
    if (
      metadata.id !== file.id ||
      metadata.revision !== file.revision ||
      metadata.byteCount !== file.sizeBytes ||
      url.protocol !== "https:" ||
      url.username ||
      url.password
    )
      throw new Error("remote_task_inputs_changed");
    const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
    if (!response.ok || !response.body) throw new Error("remote_task_input_unavailable");
    const reader = response.body.getReader();
    const bytes = Buffer.alloc(file.sizeBytes);
    let offset = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (offset + chunk.value.length > bytes.length) throw new Error("remote_task_inputs_changed");
        bytes.set(chunk.value, offset);
        offset += chunk.value.length;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (offset !== bytes.length || createHash("sha256").update(bytes).digest("hex") !== file.sha256)
      throw new Error("remote_task_inputs_changed");
    const name = file.title.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(-210);
    attachments.push(
      ChatAttachmentSchema.parse({
        id: file.id,
        name: attachments.length + 1 + "-" + name,
        mediaType: metadata.mediaType,
        kind: "file",
        sizeBytes: file.sizeBytes,
        contentsBase64: bytes.toString("base64"),
      }),
    );
  }
  return attachments;
}
