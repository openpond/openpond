import { z } from "zod";
import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import {
  compileHostedModelSetup, HostedModelSetupPreviewSchema, HostedModelSetupReceiptSchema, ReviewedHostedModelSetupSchema,
  HostedModelSetupInputSchema, HostedModelSetupResolutionSchema, HostedModelSetupSchema,
  type HostedModelSetupInput, type ReviewedHostedModelSetup,
} from "./hosted-model-setup.js";
import { modelProjectConfigurationHash } from "./model-projects.js";
import { canonicalSha256, MODEL_PROJECT_API_RESPONSE_MAX_BYTES, OpenPondProtocolError, readBoundedJsonResponse } from "./protocol.js";

type Options = { apiKey: string; baseUrl?: string; teamId?: string; fetch?: typeof fetch };
const workspaceSchema = z.strictObject({ teamId: z.string().regex(/^[A-Za-z0-9_-]{3,191}$/) });

export class HostedModelSetupError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "HostedModelSetupError";
  }
}

export function createHostedModelSetupClient(options: Options) {
  const originUrl = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL);
  if (!["https:", "http:"].includes(originUrl.protocol) || originUrl.username ||
      originUrl.password || originUrl.pathname !== "/" || originUrl.search || originUrl.hash)
    throw new Error("Provide a clean OpenPond API origin.");
  const origin = originUrl.origin;
  let activeTeam = options.teamId?.trim() || undefined;
  let selecting: Promise<string> | undefined;

  async function call(path: string, body?: unknown, teamId?: string) {
    if (!options.apiKey) throw new Error("An OpenPond API key is required.");
    const response = await (options.fetch ?? fetch)(origin + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: {
        accept: "application/json", authorization: `Bearer ${options.apiKey}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(teamId ? { "x-openpond-team-id": teamId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await readBoundedJsonResponse(response, MODEL_PROJECT_API_RESPONSE_MAX_BYTES, "Hosted Model setup response");
    if (!response.ok) {
      const failure = z.object({ code: z.string().optional(), error: z.string().optional(), message: z.string().optional() }).parse(result);
      const code = failure.code ?? failure.error ?? "model_setup_request_failed";
      throw new HostedModelSetupError(response.status, code, failure.message ?? code);
    }
    return result;
  }

  async function resolveTeam(): Promise<string> {
    if (activeTeam) return activeTeam;
    return selecting ??= call("/v1/teams?select=first")
      .then(result => activeTeam ??= workspaceSchema.parse(result).teamId)
      .finally(() => { selecting = undefined; });
  }

  async function previewModel(setup: HostedModelSetupInput): Promise<ReviewedHostedModelSetup> {
    const input = HostedModelSetupInputSchema.parse(setup);
    const teamId = await resolveTeam();
    const { baseModel, dataset, evaluation } = input;
    const selections = {
      baseModel: typeof baseModel === "string" ? baseModel : undefined,
      dataset: typeof dataset === "string" || "version" in dataset ? dataset : undefined,
      evaluationDataset: "dataset" in evaluation ? evaluation.dataset : undefined,
    };
    const resolved = selections.baseModel || selections.dataset || selections.evaluationDataset
      ? HostedModelSetupResolutionSchema.parse(
          await call("/v1/model-projects/configuration/resolve", selections, teamId),
        )
      : undefined;
    if (resolved && (resolved.teamId !== teamId ||
        (selections.baseModel && resolved.baseModel?.modelId !== selections.baseModel) ||
        (selections.dataset && !resolved.dataset) ||
        (selections.evaluationDataset && !resolved.evaluationDataset))) {
      throw new OpenPondProtocolError("model_setup_resolution_mismatch", "The resolved inputs did not match the Model setup request.");
    }
    const pinned = HostedModelSetupSchema.parse({
      ...input,
      baseModel: typeof baseModel === "string" ? resolved?.baseModel : baseModel,
      dataset: selections.dataset ? resolved?.dataset : dataset,
      evaluation: "dataset" in evaluation
        ? { release: resolved?.evaluationDataset, split: evaluation.split ?? "frozen_eval" }
        : evaluation,
    });
    const request = await compileHostedModelSetup(pinned, teamId);
    const preview = HostedModelSetupPreviewSchema.parse(
      await call("/v1/model-projects/configuration/check?preview=true", request, teamId),
    );
    if (preview.check.projectId !== request.project.id ||
        preview.check.expectedRevision !== request.expectedRevision ||
        preview.check.configurationHash !== await modelProjectConfigurationHash(request) ||
        (preview.check.canSave && preview.effectiveHash !== await canonicalSha256(preview.effectiveTraining))) {
      throw new OpenPondProtocolError("model_preview_mismatch", "The preview did not match the requested Model configuration.");
    }
    return { schemaVersion: "openpond.reviewedModelSetup.v1", origin, teamId, request, preview };
  }

  async function applyModel(value: ReviewedHostedModelSetup) {
    const { origin: reviewedOrigin, teamId, request, preview } = ReviewedHostedModelSetupSchema.parse(value);
    const configurationHash = await modelProjectConfigurationHash(request);
    if (reviewedOrigin !== origin || (activeTeam && activeTeam !== teamId) ||
        request.project.profileId !== teamId || request.expectedRevision !== 0 ||
        request.operationId !== `model-save:${configurationHash}` ||
        preview.check.configurationHash !== configurationHash ||
        preview.check.projectId !== request.project.id || preview.check.expectedRevision !== 0) {
      throw new OpenPondProtocolError("model_preview_mismatch", "The reviewed configuration belongs to a different origin, workspace or operation.");
    }
    if (!preview.check.canSave || !preview.effectiveHash) {
      const failure = preview.check.findings.find(finding => finding.severity === "error");
      throw new HostedModelSetupError(422, failure?.code ?? "model_preview_rejected", failure?.message ?? "Review a valid Model configuration before saving.");
    }
    if (preview.effectiveHash !== await canonicalSha256(preview.effectiveTraining))
      throw new OpenPondProtocolError("model_preview_mismatch", "The effective training configuration differs from the reviewed configuration.");

    // A reopened preview keeps its original workspace even if the account's
    // default changed. The API still checks the current permission to save.
    if (selecting && await selecting !== teamId)
      throw new OpenPondProtocolError("model_preview_mismatch", "The reviewed configuration belongs to a different workspace.");
    activeTeam ??= teamId;
    if (activeTeam !== teamId)
      throw new OpenPondProtocolError("model_preview_mismatch", "The reviewed configuration belongs to a different workspace.");
    const receipt = HostedModelSetupReceiptSchema.parse(await call(
      `/v1/model-projects/configuration/save?receipt=true&effectiveHash=${preview.effectiveHash}`, request, teamId,
    ));
    if (receipt.project.teamId !== teamId || receipt.project.portableProjectId !== request.project.id ||
        receipt.operationId !== request.operationId || receipt.configurationHash !== configurationHash ||
        Boolean(receipt.policy) !== Boolean(request.learning) ||
        await canonicalSha256(receipt.project.trainingSetup) !== preview.effectiveHash) {
      throw new OpenPondProtocolError("model_receipt_mismatch", "The Model receipt differs from the reviewed configuration.");
    }
    return receipt;
  }

  return {
    resolveTeam,
    previewModel,
    applyModel,
    async createModel(setup: HostedModelSetupInput) { return applyModel(await previewModel(setup)); },
  };
}
