import {
  AutomationDraftListSchema,
  AutomationDraftResponseSchema,
  PublishAutomationDraftRequestSchema,
  CreateAutomationDraftRequestSchema,
  CreateHostedSavedWorkRequestSchema,
  PublishAutomationDraftResponseSchema,
  SaveAutomationDraftRequestSchema,
} from "@openpond/contracts";
import { z } from "zod";
import { requestOpenPondPublicApi } from "./sandboxes.js";
import {
  createHostedSavedWork,
  deleteHostedSavedWork,
  listHostedSavedWork,
  runHostedSavedWork,
  updateHostedSavedWork,
} from "./saved-work.js";

export const hostedSavedWorkRoutePayloads = {
  automationDraftPayload,
  listHostedSavedWorkPayload: () => listHostedSavedWork(),
  createHostedSavedWorkPayload: (payload: unknown) =>
    createHostedSavedWork(CreateHostedSavedWorkRequestSchema.parse(payload)),
  updateHostedSavedWorkPayload: (scheduleId: string, payload: unknown) =>
    updateHostedSavedWork(scheduleId, payload),
  deleteHostedSavedWorkPayload: (scheduleId: string) =>
    deleteHostedSavedWork(scheduleId),
  runHostedSavedWorkPayload: (scheduleId: string, clientRequestId: string) => {
    if (!clientRequestId.trim()) {
      throw new Error("clientRequestId is required to run scheduled Work.");
    }
    return runHostedSavedWork(scheduleId, clientRequestId);
  },
};

async function automationDraftPayload(input: {
  method: "GET" | "POST" | "PATCH";
  taskId?: string;
  publish?: boolean;
  definitionId?: string;
  payload?: unknown;
}) {
  if (input.definitionId) {
    const body = z.object({ clientRequestId: z.string().uuid() }).strict().parse(input.payload);
    return requestOpenPondPublicApi({
      method: "POST",
      path: `/saved-work/definitions/${encodeURIComponent(input.definitionId)}/run`,
      body,
    });
  }
  const base = "/saved-work/drafts";
  const path = input.taskId ? `${base}/${encodeURIComponent(input.taskId)}` : base;
  if (input.publish) {
    const body = PublishAutomationDraftRequestSchema.parse(input.payload);
    return PublishAutomationDraftResponseSchema.parse(
      await requestOpenPondPublicApi({ path: `${path}/publish`, method: "POST", body }),
    );
  }
  if (input.method === "GET") {
    const response = await requestOpenPondPublicApi({ path });
    return input.taskId ? AutomationDraftResponseSchema.parse(response) : AutomationDraftListSchema.parse(response);
  }
  const body = input.method === "POST"
    ? CreateAutomationDraftRequestSchema.parse(input.payload)
    : SaveAutomationDraftRequestSchema.parse(input.payload);
  return AutomationDraftResponseSchema.parse(
    await requestOpenPondPublicApi({ path, method: input.method, body }),
  );
}
