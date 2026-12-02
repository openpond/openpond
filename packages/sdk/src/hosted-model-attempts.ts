import { z } from "zod";
import { LearningJsonObjectSchema } from "@openpond/evals/learning";
import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import { HostedModelSetupError } from "./hosted-model-setup-client.js";
import { MODEL_PROJECT_API_RESPONSE_MAX_BYTES, OpenPondProtocolError, readBoundedJsonResponse } from "./protocol.js";

const id = z.string().trim().min(1).max(191);
const attemptId = z.string().regex(/^attempt:(?:pinf_[A-Za-z0-9-]{8,191}|external:[a-f0-9]{64})$/);
const json = LearningJsonObjectSchema;
const traceStep = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("model"), model: id, input: json, output: json }),
  z.strictObject({ kind: z.literal("hosted"), attemptId }),
  z.strictObject({ kind: z.literal("tool"), tool: id, input: json, output: json }),
]);
const external = z.strictObject({
  id, task: z.strictObject({ id, input: json }), output: json, trace: z.array(traceStep).max(100).optional(),
});
const feedback = z.strictObject({ attemptId, eventId: id, expectedOutput: json });
const lookup = z.strictObject({ attemptId, eventId: id.optional() });
const receipt = z.strictObject({
  schemaVersion: z.literal("openpond.modelAttemptReceipt.v1"),
  attemptId, datasetId: id, taskId: id, modelProjectId: id, requestId: id.nullable(), receivedAt: z.iso.datetime(),
});
const collection = z.enum(["pending", "saved", "unavailable"]);
const feedbackReceipt = feedback.extend({
  schemaVersion: z.literal("openpond.modelAttemptFeedback.v1"), receivedAt: z.iso.datetime(),
  datasetId: id, taskId: id.nullable(), collection: z.enum(["pending", "saved"]),
});
const inspection = receipt.omit({ schemaVersion: true }).partial({ taskId: true }).extend({
  taskId: id.nullable(), collection, observedOutput: json.nullable(), feedback: feedbackReceipt.nullable(), learningFeedback: z.strictObject({ id, initialRevision: z.number().int().positive() }).nullable(),
});

export type ExternalModelAttempt = z.input<typeof external>;
export type ModelAttemptFeedback = z.input<typeof feedback>;
export type ModelAttemptReceipt = z.infer<typeof receipt>;
export type ModelAttemptFeedbackReceipt = z.infer<typeof feedbackReceipt>;

export function createHostedModelAttempts(options: {
  apiKey: string; baseUrl?: string; fetch?: typeof fetch;
  resolveTeam: () => Promise<string>;
}) {
  const origin = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL).origin;
  async function call(action: string, request: unknown) {
    const team = await options.resolveTeam();
    const response = await (options.fetch ?? fetch)(`${origin}/v1/model-projects/configuration/${action}`, {
      method: "POST", redirect: "error",
      headers: { authorization: `Bearer ${options.apiKey}`, "x-openpond-team-id": team, "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    const result = await readBoundedJsonResponse(response, MODEL_PROJECT_API_RESPONSE_MAX_BYTES, "Model attempt response");
    if (!response.ok) {
      const error = z.object({ code: z.string().optional(), message: z.string().optional(), error: z.string().optional() }).parse(result);
      const code = error.code ?? error.error ?? "model_attempt_request_failed";
      throw new HostedModelSetupError(response.status, code, error.message ?? code);
    }
    return result;
  }
  return {
    async recordAttempt(modelProjectId: string, attempt: ExternalModelAttempt) {
      return receipt.parse(await call("record-attempt", { ...external.parse(attempt), modelProjectId: id.parse(modelProjectId) }));
    },
    async feedback(input: ModelAttemptFeedback) {
      const request = feedback.parse(input);
      const result = feedbackReceipt.parse(await call("attempt-feedback", request));
      if (result.attemptId !== request.attemptId || result.eventId !== request.eventId)
        throw new OpenPondProtocolError("model_feedback_receipt_mismatch", "Feedback returned a different attempt or event.");
      return result;
    },
    async inspectAttempt(id: string, options?: { eventId?: string }) {
      const request = lookup.parse({ attemptId: id, eventId: options?.eventId });
      const result = inspection.parse(await call("read-attempt", request));
      if (result.attemptId !== id || (result.feedback && result.feedback.eventId !== request.eventId))
        throw new OpenPondProtocolError("model_attempt_receipt_mismatch", "Attempt inspection returned a different attempt or feedback event.");
      return result;
    },
  };
}
