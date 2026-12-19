import { createHash } from "node:crypto";
import { z } from "zod";
import type { Session } from "@openpond/contracts";
import { loadAuthenticatedOpenPondAccountContext } from "@openpond/runtime";
import { createCapturedOpenPondPublicApiClient } from "./account-public-api-client.js";
import type { createWorkOutputService } from "../work/work-output-service.js";

const id = z.string().min(1).max(200);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const request = z
  .object({
    actorId: id,
    teamId: id,
    sessionId: id,
    outputId: id,
    revision: z.number().int().positive(),
    sha256: sha,
    expectedRevision: z.number().int().nonnegative(),
  })
  .strict();
const input = z.object({ id, name: id.max(240), contentType: id, sizeBytes: z.number().int().positive() });
const plan = z.object({
  input,
  upload: z.object({
    url: z.string().url(),
    method: z.literal("PUT"),
    headers: z.record(z.string(), z.string()),
  }),
});
const result = z.object({ id, name: id.max(240), revision: z.number().int().positive(), sha256: sha });
const hash = (items: unknown[]) => createHash("sha256").update(JSON.stringify(items)).digest("hex");

/** Only a reviewed persisted output is eligible. The request never supplies a path or destination URL. */
export function taskFileTransfer(
  getSession: (id: string) => Promise<Session>,
  read: ReturnType<typeof createWorkOutputService>["readWorkOutput"],
) {
  return async (payload: unknown) => {
    const params = request.parse(payload);
    const account = await loadAuthenticatedOpenPondAccountContext();
    if (account.accountState.profile?.id !== params.actorId)
      throw new Error("Reopen Files in the current account.");
    const client = createCapturedOpenPondPublicApiClient(account, params.teamId);
    const session = await getSession(params.sessionId);
    const owner = session.metadata?.ponderLocalOwner as { ownerUserId?: string } | undefined;
    if (owner && owner.ownerUserId !== params.actorId)
      throw new Error("This file belongs to another account.");
    const { outputRef: file, contentsBase64 } = await read({
      session,
      outputId: params.outputId,
      revision: params.revision,
    });
    if (
      file.location.kind !== "local" ||
      file.sourceTaskId !== session.id ||
      file.id !== params.outputId ||
      file.revision !== params.revision ||
      file.sha256 !== params.sha256 ||
      /[\\/\p{Cc}]/u.test(file.title)
    )
      throw new Error("Reopen Files and review the current version.");
    const sourceId = hash([params.teamId, params.actorId, file.location.deviceId, session.id, file.id]);
    const descriptor = {
      name: file.title,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      sha256Base64: Buffer.from(file.sha256, "hex").toString("base64"),
    };
    const key = hash([sourceId, file.revision, file.sha256, params.expectedRevision]);
    const prepared = plan.parse(
      await client.request({
        path: "/work-inputs",
        method: "POST",
        idempotencyKey: "desktop-task-" + key,
        body: descriptor,
        redirect: "error",
      }),
    );
    const { upload, input: staged } = prepared;
    const url = new URL(upload.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      staged.name !== file.title ||
      staged.sizeBytes !== file.sizeBytes ||
      staged.contentType !== file.contentType
    )
      throw new Error("The file transfer destination changed.");
    const put = await fetch(url, {
      method: upload.method,
      headers: upload.headers,
      body: new Uint8Array(Buffer.from(contentsBase64, "base64")),
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (!put.ok) throw new Error("Could not upload this version. Retry the transfer.");
    const path = "/work-inputs/" + encodeURIComponent(staged.id);
    const finalized = input.parse(
      await client.request({ path: path + "/finalize", method: "POST", redirect: "error" }),
    );
    if (JSON.stringify(finalized) !== JSON.stringify(staged))
      throw new Error("Uploaded file details changed.");
    const saved = result.parse(
      await client.request({
        path: path + "/save",
        method: "POST",
        redirect: "error",
        idempotencyKey: "desktop-save-" + key,
        body: { sourceId, expectedRevision: params.expectedRevision },
      }),
    );
    if (saved.sha256 !== file.sha256 || saved.name !== file.title)
      throw new Error("The saved revision differs from the approved file.");
    return saved;
  };
}
