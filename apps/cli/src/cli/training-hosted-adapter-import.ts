import { getOpenPondAccount } from "@openpond/cloud";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createModelProjectsClient, OpenPondModelProjectApiError, uploadLocalAdapterToRegistry } from "openpond-sdk/model-projects";
import { canonicalJson, canonicalSha256 } from "openpond-sdk/training";
import { z } from "zod";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().trim().min(1).max(191).regex(/^[a-zA-Z0-9_.:-]+$/);
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const adapterBytes = 256 * 1024 * 1024;
const inputSchema = z.object({
  modelProjectId: id,
  operationId: id,
  label: z.string().trim().min(1).max(191),
  exportDirectory: z.string().refine(isAbsolute, "Use an absolute adapter export directory"),
  exportReceiptHash: hash,
  approvedReviewHash: hash.optional(),
}).strict();
const exportFile = z.object({ path: z.enum(["adapter_config.json", "adapter_model.safetensors"]),
  sizeBytes: z.number().int().positive().max(adapterBytes), sha256: hash, mediaType: z.string() }).strict();
const exportReceipt = z.object({
  schemaVersion: z.literal("openpond.developerAdapterExport.v1"),
  contentHash: hash,
  baseProfileId: id,
  files: z.array(exportFile).length(2),
  source: z.object({
    baseModel: z.object({ repoId: z.string().min(1), revision, configHash: hash, tokenizerHash: hash }).passthrough(),
    provenance: z.object({ sourceArtifactSha256: hash }).passthrough(),
  }).passthrough(),
}).passthrough();
const capabilities = z.object({
  schemaVersion: z.literal("openpond.modelAdapterPlatformCapabilities.v1"),
  publisherAdapterBaseProfileIds: z.array(id),
  baseProfiles: z.array(z.object({ id, status: z.string(), repository: z.string().min(1), revision,
    configHash: hash, tokenizerHash: hash, tokenizerConfigHash: hash, chatTemplateHash: hash, modelIndexHash: hash })),
});

async function readBoundedFile(path: string, maximum: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > maximum) throw new Error("The adapter export contains an invalid file.");
    const bytes = new Uint8Array(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error("An adapter export file changed while being read.");
      offset += bytesRead;
    }
    if ((await file.stat()).size !== stat.size) throw new Error("An adapter export file changed while being read.");
    return bytes;
  } finally {
    await file.close();
  }
}

/** Stage the exact reviewed adapter as a direct upload, then save a Model version. */
export async function importHostedAdapter(input: {
  raw: unknown; confirmed: boolean; baseUrl: string; token: string; teamId: string; headers: Headers; request: typeof fetch;
}) {
  const command = inputSchema.parse(input.raw);
  const apiOrigin = new URL(input.baseUrl).origin;
  const receiptBytes = await readBoundedFile(join(command.exportDirectory, "export-receipt.json"), 32 * 1024);
  const { contentHash, ...receipt } = exportReceipt.parse(JSON.parse(new TextDecoder().decode(receiptBytes)));
  if (contentHash !== command.exportReceiptHash || await canonicalSha256(receipt) !== contentHash)
    throw new Error("The adapter export receipt differs from the selected hash.");
  if (new Set(receipt.files.map(file => file.path)).size !== 2 || receipt.files.reduce((size, file) => size + file.sizeBytes, 0) > adapterBytes)
    throw new Error("The export must contain one adapter configuration and one safetensors file within 256 MiB.");

  const currentActor = async () => {
    const { account } = await getOpenPondAccount(apiOrigin, input.token);
    if (!account?.id) throw new Error("The active account identity is unavailable.");
    return account.id;
  };
  const hostedFetch: typeof fetch = async (url, init) => {
    const target = new URL(String(url));
    if (target.origin !== apiOrigin) throw new Error("The hosted adapter registry origin changed.");
    const headers = new Headers(init?.headers);
    input.headers.forEach((value, name) => headers.set(name, value));
    return input.request(target, { ...init, headers, redirect: "error" });
  };
  const client = createModelProjectsClient({ baseUrl: apiOrigin, headers: input.headers, fetch: hostedFetch });
  const [actorId, { project }, response] = await Promise.all([
    currentActor(), client.get(command.modelProjectId), hostedFetch(`${apiOrigin}/v1/model-adapters/capabilities`),
  ]);
  if (project.id !== command.modelProjectId || project.teamId !== input.teamId)
    throw new Error("Select the exact hosted Model in the active workspace.");
  if (!response.ok) throw new Error(`The adapter registry is unavailable (${response.status}).`);
  const available = capabilities.parse(await response.json());
  const original = receipt.source.baseModel;
  const profile = available.baseProfiles.find(item => item.id === receipt.baseProfileId && item.status === "supported");
  if (!profile || !available.publisherAdapterBaseProfileIds.includes(profile.id) ||
    profile.repository !== original.repoId || profile.revision !== original.revision ||
    profile.configHash !== original.configHash || profile.tokenizerHash !== original.tokenizerHash)
    throw new Error("This registry does not recognize the exact base checkpoint in the adapter export.");
  const config = receipt.files.find(file => file.path === "adapter_config.json")!;
  const weights = receipt.files.find(file => file.path === "adapter_model.safetensors")!;
  const sourceArtifactHash = receipt.source.provenance.sourceArtifactSha256;
  const localVersion = { id: `checkpoint-${sourceArtifactHash}`, contentHash: sourceArtifactHash, adapterConfigSha256: config.sha256,
    base: { kind: "publisher_checkpoint" as const, repository: profile.repository, revision: profile.revision,
      configSha256: profile.configHash, tokenizerSha256: profile.tokenizerHash, tokenizerConfigSha256: profile.tokenizerConfigHash,
      chatTemplateSha256: profile.chatTemplateHash, modelIndexSha256: profile.modelIndexHash } };
  const versionId = `adapter-version-${await canonicalSha256([project.id, localVersion.id])}`;
  const existing = await client.getRegisteredAdapter(project.id, input.teamId, versionId).catch(error => {
    if (error instanceof OpenPondModelProjectApiError && error.status === 404 && error.code === "registered_adapter_version_not_found") return null;
    throw error;
  });
  if (existing) {
    if (existing.ownerUserId !== actorId || existing.artifact.baseProfileId !== profile.id ||
      existing.artifact.configSha256 !== config.sha256 || existing.artifact.weightsSha256 !== weights.sha256 ||
      canonicalJson(existing.localVersion) !== canonicalJson(localVersion)) throw new Error("The attached version differs from the reviewed export.");
    return { state: "registered", version: existing };
  }

  const files = await Promise.all(receipt.files.map(async file => {
    const bytes = await readBoundedFile(join(command.exportDirectory, file.path), file.sizeBytes);
    if (bytes.byteLength !== file.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== file.sha256)
      throw new Error("The exported adapter bytes differ from the retained receipt.");
    return { ...file, bytes };
  }));
  const review = { apiOrigin, teamId: input.teamId, actorId, modelProjectId: project.id, modelEtag: project.etag,
    operationId: command.operationId, label: command.label, exportReceiptHash: contentHash, baseProfileId: profile.id,
    sourceArtifactHash, files: receipt.files };
  const reviewHash = await canonicalSha256(review);
  if (!input.confirmed) return { state: "review", ...review, reviewHash };
  if (command.approvedReviewHash !== reviewHash) throw new Error("The adapter import review changed. Review the exact upload again.");

  const uploaded = await uploadLocalAdapterToRegistry({ apiBaseUrl: apiOrigin, teamId: input.teamId, actorId,
    baseProfileId: profile.id, label: command.label, idempotencyKey: `adapter-upload:${await canonicalSha256([actorId, project.id, command.operationId, profile.id, localVersion])}`,
    files, hostedFetch, fetch, signal: AbortSignal.timeout(180_000), verifyScope: async () => {
      if (await currentActor() !== actorId) throw new Error("The active account changed before the adapter upload.");
    } });
  const attached = await client.attachRegisteredAdapter(project.id, { schemaVersion: "openpond.registeredAdapterAttach.v1",
    teamId: input.teamId, operationId: command.operationId, expectedModelEtag: project.etag, localVersion, artifact: uploaded });
  if (attached.version.ownerUserId !== actorId) throw new Error("The saved adapter belongs to a different account.");
  return { state: "registered", version: attached.version, receipt: attached };
}
