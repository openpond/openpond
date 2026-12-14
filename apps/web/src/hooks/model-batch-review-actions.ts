import type { ModelBatchReviewRequest } from "openpond-sdk/model-batch-review";
import { api, type ClientConnection } from "../api";

export function modelBatchReviewActions(connection: ClientConnection | null, profileId: string, save: (request: ModelBatchReviewRequest) => Promise<unknown>) {
  return {
    inspectModelBatch: async (modelId: string) => {
      if (!connection) throw new Error("Connect to OpenPond to inspect this batch.");
      const [{ ModelBatchReviewInspectionSchema }, result] = await Promise.all([
        import("openpond-sdk/model-batch-review"),
        api.trainingRequest(connection, "/models/batch-review/inspect", { profileId, modelId }, "POST"),
      ]);
      return ModelBatchReviewInspectionSchema.parse(result);
    },
    beginModelBatchReview: async (request: ModelBatchReviewRequest) => {
      const { ModelBatchReviewReceiptSchema } = await import("openpond-sdk/model-batch-review");
      const result = await save(request);
      return result ? ModelBatchReviewReceiptSchema.parse(result) : null;
    },
  };
}
