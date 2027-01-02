import { isDesktopLocalRequest } from "../local-human-authority.js";
import { streamTeamChatUpdates } from "../../openpond/team-chat-updates.js";
import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";
import { ChatAttachmentSchema } from "@openpond/contracts";

const THREAD_PATH = /^\/v1\/team-chat\/threads\/([^/]+)$/;
const MESSAGE_COLLECTION_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/messages$/;
const ATTACHMENT_UPLOAD_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/attachments\/upload$/;
const ATTACHMENT_DOWNLOAD_PATH = /^\/v1\/team-chat\/attachments\/([^/]+)\/download$/;
const MESSAGE_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/messages\/([^/]+)$/;
const READ_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/read$/;
const MUTE_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/mute$/;
const AGENT_RUN_CREATE_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/agent-runs$/;
const AGENT_RUN_PATH = /^\/v1\/team-chat\/agent-runs\/([^/]+)$/;
const AI_THREAD_CREATE_PATH = /^\/v1\/team-chat\/threads\/([^/]+)\/ai-threads$/;
const AI_THREAD_PATH = /^\/v1\/team-chat\/ai-threads\/([^/]+)$/;
const AI_TURN_COLLECTION_PATH = /^\/v1\/team-chat\/ai-threads\/([^/]+)\/turns$/;
const AI_TURN_ACTION_PATH =
  /^\/v1\/team-chat\/ai-turns\/([^/]+)\/(claim|partial|complete|fail|cancel)$/;
const AI_TURN_EXECUTE_PATH = /^\/v1\/team-chat\/ai-turns\/([^/]+)\/execute$/;
const AI_TURN_EXECUTION_CANCEL_PATH = /^\/v1\/team-chat\/ai-turns\/([^/]+)\/execute\/cancel$/;

export async function handleTeamChatRoutes({
  deps,
  request,
  requestUrl,
  response,
}: HttpRouteContext): Promise<boolean> {
  if (!requestUrl.pathname.startsWith("/v1/team-chat")) return false;

  if (requestUrl.pathname === "/v1/team-chat/updates" && request.method === "GET") {
    await streamTeamChatUpdates(response, requiredTeamId(requestUrl), requiredString(requestUrl.searchParams.get("actorId")));
    return true;
  }
  if (requestUrl.pathname === "/v1/team-chat/task-library" && request.method === "GET") {
    const fileId = requestUrl.searchParams.get("fileId") || undefined;
    if (fileId && !/^[a-zA-Z0-9_-]{1,191}$/.test(fileId)) throw new Error("Invalid file ID.");
    response.setHeader("Cache-Control", "no-store");
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "task_library",
        teamId: requiredTeamId(requestUrl),
        kind: fileId || requestUrl.searchParams.get("kind") === "files" ? "files" : "chats",
        fileId,
        cursor: requestUrl.searchParams.get("cursor") || undefined,
      }),
    );
    return true;
  }
  if (requestUrl.pathname === "/v1/team-chat/tasks/transfer" && request.method === "POST" && deps.transferTaskFile) {
    response.setHeader("Cache-Control", "no-store");
    if (!isDesktopLocalRequest(request)) {
      sendJson(response, 403, {error:"Confirm transfers on the computer holding this file."});
      return true;
    }
    sendJson(response, 200, await deps.transferTaskFile(await readJson(request)));
    return true;
  }
  if (requestUrl.pathname === "/v1/team-chat/tasks/share-file" && request.method === "POST") {
    const command = asRecord(await readJson(request));
    response.setHeader("Cache-Control", "no-store");
    sendJson(
      response,
      200,
      await deps.teamChatPayload({ type: "task_share", teamId: requiredString(command.teamId), command }),
    );
    return true;
  }
  if (requestUrl.pathname === "/v1/team-chat/tasks/propose" && request.method === "POST") {
    const command = asRecord(await readJson(request));
    response.setHeader("Cache-Control", "no-store");
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "task_proposals",
        teamId: requiredString(command.teamId),
        command,
      }),
    );
    return true;
  }
  if (
    requestUrl.pathname === "/v1/team-chat/tasks" &&
    (request.method === "GET" || request.method === "POST")
  ) {
    const command = request.method === "POST" ? asRecord(await readJson(request)) : undefined;
    const teamId = command ? requiredString(command.teamId) : requiredTeamId(requestUrl);
    response.setHeader("Cache-Control", "no-store");
    const taskId=requestUrl.searchParams.get("activity");
    sendJson(response, 200, await deps.teamChatPayload(taskId!==null&&!command
      ? {
          type: "task_activity",
          teamId,
          taskId: requiredString(taskId),
          cursor: requestUrl.searchParams.get("cursor") ?? undefined,
        }
      : { type: "tasks", teamId, command, usage: !command && requestUrl.searchParams.get("usage") === "1" }));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/team-chat/live" && deps.desktopLive) {
    response.setHeader("Cache-Control", "no-store");
    if (!isDesktopLocalRequest(request)) {
      sendJson(response, 403, { error: "Open Live on this computer." });
      return true;
    }
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const data = await deps.desktopLive(await readJson(request), controller.signal);
    if (!response.destroyed) sendJson(response, 200, data);
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/team-chat/session-replies" && deps.sessionReplies) {
    response.setHeader("Cache-Control", "no-store");
    if (!isDesktopLocalRequest(request)) {
      sendJson(response, 403, { error: "Open this conversation on the sending computer." });
      return true;
    }
    sendJson(response, 200, await deps.sessionReplies(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/team-chat/share-pdf" && deps.shareTeamPdf) {
    sendJson(response, 201, await deps.shareTeamPdf(await readJson(request)));
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/team-chat/members") {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({ type: "members", teamId: requiredTeamId(requestUrl) }),
    );
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/team-chat/agents") {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({ type: "agents", teamId: requiredTeamId(requestUrl) }),
    );
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/team-chat/threads") {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "threads",
        teamId: requiredTeamId(requestUrl),
        includeArchived: requestUrl.searchParams.get("includeArchived") === "true",
      }),
    );
    return true;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/v1/team-chat/realtime-session"
  ) {
    const teamId = requiredTeamId(requestUrl);
    try {
      sendJson(response, 200, await deps.teamChatPayload({ type: "realtime_session", teamId }));
    } catch (error) {
      if (!(error instanceof Error) || (error.message !== "team_chat_realtime_unconfigured" &&
          error.message !== "team_chat_realtime_auth_unconfigured")) throw error;
      sendJson(response, 503, { code: error.message, error: error.message, retryable: false });
    }
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/team-chat/threads/general") {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({ type: "general", teamId: requiredString(body.teamId) }),
    );
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/team-chat/threads/dm") {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({
        type: "dm",
        teamId: requiredString(body.teamId),
        otherUserId: requiredString(body.otherUserId),
      }),
    );
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/team-chat/events") {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "events",
        teamId: requiredTeamId(requestUrl),
        after: optionalInt(requestUrl.searchParams.get("after")),
        limit: optionalInt(requestUrl.searchParams.get("limit")),
      }),
    );
    return true;
  }

  const pdf = /^\/v1\/team-chat\/pdf\/([^/]+)$/.exec(requestUrl.pathname);
  if (request.method === "GET" && pdf) {
    const grant = await deps.teamChatPayload({ type: "attachment_download",
      teamId: requiredTeamId(requestUrl), attachmentId: decode(pdf[1]) }) as { url: string };
    const url = new URL(grant.url);
    if (url.protocol !== "https:" || !(url.hostname.endsWith(".amazonaws.com") || url.hostname.endsWith(".r2.cloudflarestorage.com")) || !url.searchParams.has("X-Amz-Signature")) {
      throw new Error("Invalid PDF download location.");
    }
    const file = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
    const size = Number(file.headers.get("content-length"));
    if (!file.ok || size <= 0 || size > 12 * 1024 * 1024 || file.headers.get("content-type") !== "application/pdf") {
      throw new Error("PDF is unavailable.");
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length !== size || bytes.subarray(0,5).toString() !== "%PDF-") throw new Error("Invalid PDF.");
    response.setHeader("Cache-Control", "no-store");
    sendJson(response, 200, {contentsBase64:bytes.toString("base64")});
    return true;
  }

  const attachmentDownloadMatch = ATTACHMENT_DOWNLOAD_PATH.exec(requestUrl.pathname);
  if (request.method === "GET" && attachmentDownloadMatch) {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "attachment_download",
        teamId: requiredTeamId(requestUrl),
        attachmentId: decode(attachmentDownloadMatch[1]),
      }),
    );
    return true;
  }

  const attachmentUploadMatch = ATTACHMENT_UPLOAD_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && attachmentUploadMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({
        type: "attachment_upload",
        teamId: requiredString(body.teamId),
        threadId: decode(attachmentUploadMatch[1]),
        attachment: ChatAttachmentSchema.parse(body.attachment),
      }),
    );
    return true;
  }

  const threadMatch = THREAD_PATH.exec(requestUrl.pathname);
  if (request.method === "GET" && threadMatch) {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "thread",
        teamId: requiredTeamId(requestUrl),
        threadId: decode(threadMatch[1]),
        beforeSequence: optionalInt(requestUrl.searchParams.get("beforeSequence")),
        limit: optionalInt(requestUrl.searchParams.get("limit")),
      }),
    );
    return true;
  }
  const messageCollectionMatch = MESSAGE_COLLECTION_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && messageCollectionMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({
        type: "message_send",
        teamId: requiredString(body.teamId),
        threadId: decode(messageCollectionMatch[1]),
        body: rawString(body.body),
        clientRequestId: requiredString(body.clientRequestId),
        mentionUserIds: stringArray(body.mentionUserIds),
        attachmentIds: stringArray(body.attachmentIds),
        replyToMessageId: optionalString(body.replyToMessageId),
      }),
    );
    return true;
  }
  const messageMatch = MESSAGE_PATH.exec(requestUrl.pathname);
  if ((request.method === "PATCH" || request.method === "DELETE") && messageMatch) {
    const body = asRecord(await readJson(request));
    const common = {
      teamId: requiredString(body.teamId),
      threadId: decode(messageMatch[1]),
      messageId: decode(messageMatch[2]),
    };
    sendJson(
      response,
      200,
      await deps.teamChatPayload(
        request.method === "PATCH"
          ? { type: "message_edit", ...common, body: requiredString(body.body) }
          : { type: "message_delete", ...common },
      ),
    );
    return true;
  }
  const readMatch = READ_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && readMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "read",
        teamId: requiredString(body.teamId),
        threadId: decode(readMatch[1]),
        sequence: requiredInt(body.sequence),
      }),
    );
    return true;
  }
  const muteMatch = MUTE_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && muteMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "thread_mute",
        teamId: requiredString(body.teamId),
        threadId: decode(muteMatch[1]),
        muted: requiredBoolean(body.muted),
      }),
    );
    return true;
  }
  const agentRunCreateMatch = AGENT_RUN_CREATE_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && agentRunCreateMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({
        type: "agent_run_create",
        teamId: requiredString(body.teamId),
        threadId: decode(agentRunCreateMatch[1]),
        body: requiredString(body.body),
        clientRequestId: requiredString(body.clientRequestId),
        selectedActionKey: optionalString(body.selectedActionKey),
        selectedAgentId: optionalString(body.selectedAgentId),
        conversationId: optionalString(body.conversationId),
        targetProjectId: optionalString(body.targetProjectId),
        approvalId: optionalString(body.approvalId),
      }),
    );
    return true;
  }
  const agentRunMatch = AGENT_RUN_PATH.exec(requestUrl.pathname);
  if (request.method === "GET" && agentRunMatch) {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "agent_run",
        teamId: requiredTeamId(requestUrl),
        agentRunId: decode(agentRunMatch[1]),
      }),
    );
    return true;
  }
  const aiThreadCreateMatch = AI_THREAD_CREATE_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && aiThreadCreateMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({
        type: "ai_thread_create",
        teamId: requiredString(body.teamId),
        threadId: decode(aiThreadCreateMatch[1]),
        body: requiredString(body.body),
        clientRequestId: requiredString(body.clientRequestId),
        providerId: requiredString(body.providerId),
        modelId: requiredString(body.modelId),
      }),
    );
    return true;
  }
  const aiThreadMatch = AI_THREAD_PATH.exec(requestUrl.pathname);
  if (request.method === "GET" && aiThreadMatch) {
    sendJson(
      response,
      200,
      await deps.teamChatPayload({
        type: "ai_thread",
        teamId: requiredTeamId(requestUrl),
        conversationId: decode(aiThreadMatch[1]),
      }),
    );
    return true;
  }
  const aiTurnCollectionMatch = AI_TURN_COLLECTION_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && aiTurnCollectionMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      201,
      await deps.teamChatPayload({
        type: "ai_turn_create",
        teamId: requiredString(body.teamId),
        conversationId: decode(aiTurnCollectionMatch[1]),
        body: requiredString(body.body),
        clientRequestId: requiredString(body.clientRequestId),
        providerId: requiredString(body.providerId),
        modelId: requiredString(body.modelId),
      }),
    );
    return true;
  }
  const executeCancelMatch = AI_TURN_EXECUTION_CANCEL_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && executeCancelMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      200,
      await deps.cancelTeamChatAiTurnExecution(
        decode(executeCancelMatch[1]),
        requiredString(body.teamId),
      ),
    );
    return true;
  }
  const executeMatch = AI_TURN_EXECUTE_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && executeMatch) {
    const body = asRecord(await readJson(request));
    sendJson(
      response,
      202,
      deps.executeTeamChatAiTurn(decode(executeMatch[1]), requiredString(body.teamId)),
    );
    return true;
  }
  const aiTurnActionMatch = AI_TURN_ACTION_PATH.exec(requestUrl.pathname);
  if (request.method === "POST" && aiTurnActionMatch) {
    const turnId = decode(aiTurnActionMatch[1]);
    const action = aiTurnActionMatch[2];
    const body = asRecord(await readJson(request));
    const teamId = requiredString(body.teamId);
    const payload =
      action === "claim"
        ? {
            type: "ai_turn_claim" as const,
            teamId,
            turnId,
            leaseSeconds: optionalNumber(body.leaseSeconds),
          }
        : action === "partial"
          ? {
              type: "ai_turn_partial" as const,
              teamId,
              turnId,
              body: rawString(body.body),
              leaseSeconds: optionalNumber(body.leaseSeconds),
            }
          : action === "complete"
            ? { type: "ai_turn_complete" as const, teamId, turnId, body: requiredString(body.body) }
            : action === "fail"
              ? {
                  type: "ai_turn_fail" as const,
                  teamId,
                  turnId,
                  errorCode: requiredString(body.errorCode),
                  interrupted: body.interrupted === true,
                }
              : { type: "ai_turn_cancel" as const, teamId, turnId };
    sendJson(response, 200, await deps.teamChatPayload(payload));
    return true;
  }
  return false;
}

function requiredTeamId(url: URL): string {
  return requiredString(url.searchParams.get("teamId"));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function requiredString(value: unknown): string {
  const result = stringValue(value);
  if (!result) throw new Error("team_chat_invalid_request");
  return result;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function rawString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function requiredBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("team_chat_invalid_request");
  return value;
}

function optionalString(value: unknown): string | null {
  const result = stringValue(value);
  return result || null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

function requiredInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error("team_chat_invalid_request");
  }
  return value;
}

function optionalInt(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function decode(value: string | undefined): string {
  return value ? decodeURIComponent(value) : "";
}
