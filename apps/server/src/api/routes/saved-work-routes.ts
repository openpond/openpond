import {
  CreateHostedSavedWorkRequestSchema,
  UpdateHostedSavedWorkRequestSchema,
} from "@openpond/contracts";
import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";

export async function handleSavedWorkRoutes({
  deps,
  request,
  requestUrl,
  response,
}: HttpRouteContext): Promise<boolean> {
  const agentRoute = /^\/v1\/workflows\/(activity(?:\/[\w-]+)?|agents(?:\/(?:visibility|connections|suggestions)|\/[\w-]+\/(?:run|shares|use|inbox))?)$/.exec(requestUrl.pathname);
  const agentAction = /^\/v1\/(work-inputs(?:\/[\w-]+\/(?:finalize|import))?|saved-work\/drafts\/[\w-]+\/turn)$/.exec(requestUrl.pathname);
  const chat = /^\/v1\/agent-chat\/(conversations\/[\w-]+(?:\/turns)?|turns\/[\w-]+\/waits\/[\w-]+\/resolve)$/.exec(requestUrl.pathname);
  const detail = chat && /^conversations\/[\w-]+$/.test(chat[1]!);
  if (((agentRoute || detail) && request.method === "GET") || ((agentRoute || agentAction || (chat && !detail)) && request.method === "POST")) {
    const search = requestUrl.searchParams;
    sendJson(response, 200, await deps.automationDraftPayload({
      method: request.method,
      scope: { teamId: search.get("teamId") ?? "", actorId: search.get("actorId") ?? "" },
      agentRoute: chat ? chat[1] : agentRoute ? "workflows/" + agentRoute[1] : agentAction![1],
      requestId: search.get("requestId") ?? undefined,
      payload: request.method === "POST" ? await readJson(request) : undefined,
    }));
    return true;
  }
  if (requestUrl.pathname === "/v1/saved-work") {
    if (request.method === "GET") {
      sendJson(response, 200, await deps.listHostedSavedWorkPayload());
      return true;
    }
    if (request.method === "POST") {
      sendJson(
        response,
        201,
        await deps.createHostedSavedWorkPayload(
          CreateHostedSavedWorkRequestSchema.parse(await readJson(request))
        )
      );
      return true;
    }
  }

  if (request.method === "GET" && requestUrl.pathname === "/v1/saved-work/actions") {
    sendJson(response, 200, await deps.automationDraftPayload({
      method: "GET", actions: true,
      scope: { teamId: requestUrl.searchParams.get("teamId") ?? "", actorId: requestUrl.searchParams.get("actorId") ?? "" },
    }));
    return true;
  }
  const draftMatch = /^\/v1\/saved-work\/drafts(?:\/([^/]+)(\/publish)?)?$/.exec(requestUrl.pathname);
  if (draftMatch) {
    const taskId = draftMatch[1] ? decodeURIComponent(draftMatch[1]) : undefined;
    const publish = Boolean(draftMatch[2]);
    const method = request.method;
    if (method === "GET" && !publish ||
        method === "POST" && (!taskId || publish) ||
        method === "PATCH" && taskId && !publish) {
      const result = await deps.automationDraftPayload({
        method,
        scope: requestUrl.searchParams.has("teamId") || requestUrl.searchParams.has("actorId")
          ? { teamId: requestUrl.searchParams.get("teamId") ?? "", actorId: requestUrl.searchParams.get("actorId") ?? "" }
          : undefined,
        taskId,
        publish,
        payload: method === "GET" ? undefined : await readJson(request),
      });
      sendJson(response, method === "POST" && !taskId ? 201 : 200, result);
      return true;
    }
  }

  const definitionRun = /^\/v1\/saved-work\/definitions\/([^/]+)\/run$/.exec(requestUrl.pathname);
  if (request.method === "POST" && definitionRun) {
    sendJson(
      response,
      201,
      await deps.automationDraftPayload({
        method: "POST",
        definitionId: decodeURIComponent(definitionRun[1]!),
        scope: requestUrl.searchParams.has("teamId")
          ? {
              teamId: requestUrl.searchParams.get("teamId")!,
              actorId: requestUrl.searchParams.get("actorId") ?? "",
            }
          : undefined,
        payload: await readJson(request),
      }),
    );
    return true;
  }

  const runMatch = /^\/v1\/saved-work\/schedules\/([^/]+)\/run$/.exec(
    requestUrl.pathname
  );
  if (request.method === "POST" && runMatch) {
    const input = (await readJson(request)) as { clientRequestId?: unknown };
    sendJson(
      response,
      201,
      await deps.runHostedSavedWorkPayload(
        decodeURIComponent(runMatch[1]!),
        requestUrl.searchParams.get("teamId"),
        typeof input.clientRequestId === "string" ? input.clientRequestId : ""
      )
    );
    return true;
  }

  const scheduleMatch = /^\/v1\/saved-work\/schedules\/([^/]+)$/.exec(
    requestUrl.pathname
  );
  if (scheduleMatch && request.method === "PATCH") {
    sendJson(
      response,
      200,
      await deps.updateHostedSavedWorkPayload(
        decodeURIComponent(scheduleMatch[1]!),
        requestUrl.searchParams.get("teamId"),
        UpdateHostedSavedWorkRequestSchema.parse(await readJson(request))
      )
    );
    return true;
  }
  if (scheduleMatch && request.method === "DELETE") {
    sendJson(
      response,
      200,
      await deps.deleteHostedSavedWorkPayload(
        decodeURIComponent(scheduleMatch[1]!),
        requestUrl.searchParams.get("teamId")
      )
    );
    return true;
  }

  return false;
}
