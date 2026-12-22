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
import { createDesktopSavedWork, createHostedSavedWork } from "./saved-work.js";

export function createHostedSavedWorkRoutePayloads(defaultTeam: () => Promise<string | null>) {
  const savedWork = createDesktopSavedWork(defaultTeam);
  return {
    automationDraftPayload: (input: DraftRequest) => automationDraftPayload(input, savedWork.draftRequest),
    listHostedSavedWorkPayload: savedWork.list,
    createHostedSavedWorkPayload: (payload: unknown) =>
      createHostedSavedWork(CreateHostedSavedWorkRequestSchema.parse(payload)),
    updateHostedSavedWorkPayload: savedWork.update,
    deleteHostedSavedWorkPayload: savedWork.remove,
    runHostedSavedWorkPayload: (scheduleId: string, teamId: string | null, clientRequestId: string) => {
      if (!clientRequestId.trim()) throw new Error("clientRequestId is required to run scheduled Work.");
      return savedWork.run(scheduleId, teamId, clientRequestId);
    },
  };
}

type DraftRequest = {
  method: "GET" | "POST" | "PATCH";
  scope?: { teamId: string; actorId: string };
  taskId?: string;
  publish?: boolean;
  definitionId?: string;
  actions?: boolean;
  agentRoute?: string;
  requestId?: string;
  payload?: unknown;
};

async function automationDraftPayload(input: DraftRequest,
  scopedRequest: ReturnType<typeof createDesktopSavedWork>["draftRequest"]) {
  const { scope } = input;
  if (input.agentRoute) {
    if (!scope?.teamId || !scope.actorId) throw new Error("Choose a workspace for this agent.");
    return scopedRequest(scope, {
      method: input.method,
      path: "/" + input.agentRoute + "?" + new URLSearchParams({ teamId: scope.teamId }),
      ...(input.method === "POST" ? {
        idempotencyKey: z.string().uuid().parse(input.requestId),
        body: z.record(z.string(), z.unknown()).parse(input.payload),
      } : {}),
    });
  }
  const request = (params: Parameters<typeof scopedRequest>[1]) =>
    scope ? scopedRequest(scope, params) : requestOpenPondPublicApi(params);
  if (input.actions && scope) return scopedRequest(scope, { path: "/saved-work/actions" });
  if (input.definitionId) {
    const body = z
      .object({
        clientRequestId: z.string().uuid(),
        readDigest: z.string().length(64).optional(),
        linkRun: z.boolean().optional(),
        afterRunId: z.string().min(1).max(191).optional(),
        teamTask: z
          .object({ id: z.string().min(1).max(191), revision: z.number().int().positive(),
            outputIds: z.array(z.string().min(1).max(191)).max(40).optional(),
            includeNotes: z.boolean().optional() })
          .strict()
          .optional(),
      })
      .strict()
      .parse(input.payload);
    if (body.teamTask && !scope) throw new Error("Choose a workspace to run this task.");
    return request({
      method: "POST",
      path: `/saved-work/definitions/${encodeURIComponent(input.definitionId)}/run` +
        (scope ? "?" + new URLSearchParams({ teamId: scope.teamId }) : ""),
      body,
    });
  }
  const base = "/saved-work/drafts";
  const path = input.taskId ? `${base}/${encodeURIComponent(input.taskId)}` : base;
  if (input.publish) {
    const body = PublishAutomationDraftRequestSchema.parse(input.payload);
    return PublishAutomationDraftResponseSchema.parse(
      await request({ path: `${path}/publish`, method: "POST", body }),
    );
  }
  if (input.method === "GET") {
    const response = await request({ path });
    return input.taskId ? AutomationDraftResponseSchema.parse(response) : AutomationDraftListSchema.parse(response);
  }
  const body = input.method === "POST"
    ? CreateAutomationDraftRequestSchema.parse(input.payload)
    : SaveAutomationDraftRequestSchema.parse(input.payload);
  return AutomationDraftResponseSchema.parse(
    await request({ path, method: input.method, body }),
  );
}
