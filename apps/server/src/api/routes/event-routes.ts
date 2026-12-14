import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";
import { now } from "../../utils.js";
import { isProjectAgentSessionId } from "../../openpond/project-agent-origin.js";
import {
  signedChatAttachmentImageUrlPayload,
  signedLocalImageUrlPayload,
  signedLocalVideoUrlPayload,
  signedWorkspaceImageUrlPayload,
} from "../signed-workspace-image.js";
export async function handleEventRoutes({ deps, request, requestUrl, response }: HttpRouteContext): Promise<boolean> {
  const {
    eventPagePayload,
    openEventSubscriber,
    token,
  } = deps;
  if (request.method === "GET" && (requestUrl.pathname === "/v1/events" || requestUrl.pathname === "/v1/events/page")
    && isProjectAgentSessionId(normalizedSearchString(requestUrl.searchParams.get("sessionId")))) {
    sendJson(response, 404, { error: "Session not found." });
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/events/page") {
    sendJson(response, 200, await eventPagePayload(requestUrl));
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/events") {
    response.socket?.setNoDelay(true);
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Expose-Headers": "X-Accel-Buffering",
    });
    response.flushHeaders();
    response.write("retry: 1500\n\n");
    const afterSequence = eventStreamCursor(request, requestUrl);
    const sessionId = normalizedSearchString(requestUrl.searchParams.get("sessionId"));
    const closeSubscriber = await openEventSubscriber({ response, afterSequence, sessionId });
    if (response.destroyed) {
      closeSubscriber();
      return true;
    }
    const stopHistory = !sessionId && requestUrl.searchParams.get("historyChanges") === "1"
      ? deps.subscribeCodexHistoryChanges?.(id => {
          if (!response.destroyed && !response.writableNeedDrain) {
            response.write(`event: codex-history\ndata: ${JSON.stringify(id)}\n\n`);
          }
        })
      : undefined;
    response.write(`event: ready\ndata: ${JSON.stringify({ ok: true, sequence: afterSequence })}\n\n`);
    const heartbeat = setInterval(() => {
      if (response.destroyed) return;
      response.write(`: heartbeat ${now()}\n\n`);
    }, 25000);
    response.once("close", () => {
      stopHistory?.();
      clearInterval(heartbeat);
      closeSubscriber();
    });
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/local-image") {
    sendJson(response, 410, { error: "Local image route disabled. Use signed workspace image URLs." });
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/assets/workspace-image-url") {
    sendJson(response, 200, signedWorkspaceImageUrlPayload(await readJson(request), requestUrl, token));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/assets/chat-attachment-image-url") {
    sendJson(response, 200, signedChatAttachmentImageUrlPayload(await readJson(request), requestUrl, token));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/assets/chat-attachment-file") {
    sendJson(response, 200, await deps.chatAttachmentFilePayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/assets/local-image-url") {
    sendJson(response, 200, signedLocalImageUrlPayload(await readJson(request), requestUrl, token));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/assets/local-video-url") {
    sendJson(response, 200, signedLocalVideoUrlPayload(await readJson(request), requestUrl, token));
    return true;
  }
  return false;
}

function eventStreamCursor(request: HttpRouteContext["request"], requestUrl: URL): number {
  const raw = requestUrl.searchParams.get("afterSequence") ?? request.headers["last-event-id"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizedSearchString(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
