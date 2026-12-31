import { ProjectMembershipError } from "../workspace/project-memberships.js";
import { WorkspaceAccessError } from "../workspace/workspace-common.js";
import { AccountRequestError } from "../openpond/account-public-api-client.js";
import { SavedWorkScopeError } from "../openpond/saved-work.js";
import { PersistenceError } from "@openpond/persistence";
import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { createReadStream } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpBodyError, applyCorsHeaders, hasAuth, sendBinary, sendJson, sendText } from "./http.js";
import type { HttpRouteDeps } from "./http-route-types.js";
import { AUTHENTICATED_ROUTE_TABLE } from "./routes/index.js";
import { handleLearningProducerRoutes } from "./routes/learning-routes.js";
import {
  verifySignedChatAttachmentImageRequest,
  verifySignedLocalImageRequest,
  verifySignedLocalVideoRequest,
  verifySignedWorkspaceImageRequest,
} from "./signed-workspace-image.js";

export type { HttpRouteDeps } from "./http-route-types.js";
export {
  signedChatAttachmentImageUrlPayload,
  signedLocalImageUrlPayload,
  signedLocalVideoUrlPayload,
  signedWorkspaceImageUrlPayload,
  verifySignedChatAttachmentImageRequest,
  verifySignedLocalImageRequest,
  verifySignedLocalVideoRequest,
  verifySignedWorkspaceImageRequest,
} from "./signed-workspace-image.js";

const DEFAULT_SLOW_ROUTE_THRESHOLD_MS = 750;

export function createHttpRequestHandler(
  deps: HttpRouteDeps,
): (request: IncomingMessage, response: ServerResponse) => void {
  const {
    host,
    getActualPort,
    token,
    version,
    runtimeVersion,
    logger,
    slowRouteThresholdMs,
    chatAttachmentImagePayload,
    localImagePayload,
    localVideoPayload,
    workspaceImagePayload,
  } = deps;

  return (request, response) => {
    const requestId = randomUUID();
    const started = Date.now();
    let requestPath = request.url ?? "/";
    let routeId = routeIdFor(request.method ?? "GET", requestPath);
    const requestBytes = requestContentLength(request);
    const responseBytes = trackResponseBytes(response);
    const slowThresholdMs = normalizedSlowRouteThresholdMs(slowRouteThresholdMs);
    response.setHeader("X-Request-Id", requestId);
    response.on("finish", () => {
      const durationMs = Date.now() - started;
      const metadata = {
        requestId,
        routeId,
        method: request.method,
        path: requestPath,
        status: response.statusCode,
        durationMs,
        requestBytes,
        responseBytes: responseBytes(),
      };
      const level =
        response.statusCode >= 500 ? "error" : response.statusCode >= 400 ? "warn" : "info";
      logger[level]("http request", metadata);
      if (durationMs >= slowThresholdMs) logger.warn("http slow request", metadata);
    });
    void (async () => {
      const requestUrl = new URL(
        request.url ?? "/",
        `http://${request.headers.host ?? `${host}:${getActualPort()}`}`,
      );
      requestPath = requestUrl.pathname;
      routeId = routeIdFor(request.method ?? "GET", requestUrl.pathname);
      const cors = applyCorsHeaders(request, response, {
        allowedOrigins: [
          requestUrl.origin,
          process.env.OPENPOND_WEB_URL,
          process.env.OPENPOND_REMOTE_ACCESS_TARGET,
        ],
      });
      if (request.method === "OPTIONS") {
        sendText(response, cors.allowed ? 204 : 403, "");
        return;
      }
      if (!cors.allowed) {
        sendJson(response, 403, { error: "CORS origin not allowed" });
        return;
      }
      if (requestUrl.pathname === "/health") {
        sendJson(response, 200, {
          ok: true,
          server: "openpond-app-server",
          version,
          runtimeVersion,
        });
        return;
      }
      if (request.method === "GET" && requestUrl.pathname === "/v1/assets/workspace-image") {
        const signedImage = verifySignedWorkspaceImageRequest(requestUrl, token);
        if (!signedImage.ok) {
          sendJson(response, signedImage.status, { error: signedImage.error });
          return;
        }
        try {
          const image = await workspaceImagePayload(signedImage.claims.appId, signedImage.claims.path);
          sendBinary(response, 200, image.bytes, image.contentType);
        } catch {
          sendJson(response, 404, { error: "Image not found" });
        }
        return;
      }
      if (request.method === "GET" && requestUrl.pathname === "/v1/assets/chat-attachment-image") {
        const signedImage = verifySignedChatAttachmentImageRequest(requestUrl, token);
        if (!signedImage.ok) {
          sendJson(response, signedImage.status, { error: signedImage.error });
          return;
        }
        try {
          const image = await chatAttachmentImagePayload(signedImage.claims);
          sendBinary(response, 200, image.bytes, image.contentType);
        } catch {
          sendJson(response, 404, { error: "Image not found" });
        }
        return;
      }
      if (request.method === "GET" && requestUrl.pathname === "/v1/assets/local-image") {
        const signedImage = verifySignedLocalImageRequest(requestUrl, token);
        if (!signedImage.ok) {
          sendJson(response, signedImage.status, { error: signedImage.error });
          return;
        }
        try {
          const image = await localImagePayload(signedImage.claims.path);
          sendBinary(response, 200, image.bytes, image.contentType);
        } catch {
          sendJson(response, 404, { error: "Image not found" });
        }
        return;
      }
      if (request.method === "GET" && requestUrl.pathname === "/v1/assets/local-video") {
        const signedVideo = verifySignedLocalVideoRequest(requestUrl, token);
        if (!signedVideo.ok) {
          sendJson(response, signedVideo.status, { error: signedVideo.error });
          return;
        }
        try {
          const video = await localVideoPayload(signedVideo.claims.path);
          sendLocalVideo(request, response, video);
        } catch {
          sendJson(response, 404, { error: "Video not found" });
        }
        return;
      }
      if (!hasAuth(request, requestUrl, token)) {
        if (await handleLearningProducerRoutes({ deps, request, requestUrl, response })) return;
        sendJson(response, 401, { error: "Unauthorized" });
        return;
      }
      for (const route of AUTHENTICATED_ROUTE_TABLE) {
        if (await route.handle({ deps, request, requestUrl, response })) return;
      }
      sendJson(response, 404, { error: "Not found" });
    })().catch((error) => {
      if (error instanceof HttpBodyError) {
        sendJson(response, error.status, { error: error.code, message: error.message });
        return;
      }
      if (error instanceof ProjectMembershipError) {
        sendJson(response, error.status, { error: error.message, code: error.code });
        return;
      }
      if (error instanceof AccountRequestError && error.status >= 400 && error.status < 600) {
        sendJson(response, error.status, {
          error: error.message,
          code: error.code ?? undefined,
          retryable: error.retryable,
        });
        return;
      }
      if (error instanceof SavedWorkScopeError || error instanceof WorkspaceAccessError) {
        sendJson(response, error.status, { error: error.message });
        return;
      }
      logger.error("http request failed", {
        requestId,
        method: request.method,
        path: requestPath,
        durationMs: Date.now() - started,
        error,
      });
      if (error instanceof PersistenceError) {
        sendJson(response, error.issue.code.endsWith("CONFLICT") ? 409 : 422, { error: `${error.issue.message} ${error.issue.action}`, issue: error.issue });
        return;
      }
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    });
  };
}

function sendLocalVideo(
  request: IncomingMessage,
  response: ServerResponse,
  video: { path: string; contentType: string; sizeBytes: number },
): void {
  const range = parseByteRange(request.headers.range, video.sizeBytes);
  if (range === "invalid") {
    response.writeHead(416, {
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes */${video.sizeBytes}`,
    });
    response.end();
    return;
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? Math.max(0, video.sizeBytes - 1);
  const contentLength = video.sizeBytes === 0 ? 0 : end - start + 1;
  response.writeHead(range ? 206 : 200, {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300",
    "Content-Length": contentLength,
    "Content-Type": video.contentType,
    ...(range ? { "Content-Range": `bytes ${start}-${end}/${video.sizeBytes}` } : {}),
  });
  if (video.sizeBytes === 0) {
    response.end();
    return;
  }
  const stream = createReadStream(video.path, { start, end });
  stream.on("error", () => response.destroy());
  stream.pipe(response);
}

function parseByteRange(
  value: string | string[] | undefined,
  sizeBytes: number,
): { start: number; end: number } | "invalid" | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  if (sizeBytes <= 0 || raw.includes(",")) return "invalid";
  const match = /^bytes=(\d*)-(\d*)$/.exec(raw.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return "invalid";
    return { start: Math.max(0, sizeBytes - suffixLength), end: sizeBytes - 1 };
  }
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : sizeBytes - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start < 0 ||
    start >= sizeBytes ||
    requestedEnd < start
  ) return "invalid";
  return { start, end: Math.min(requestedEnd, sizeBytes - 1) };
}

function trackResponseBytes(response: ServerResponse): () => number {
  let bytes = 0;
  const originalWrite = response.write.bind(response) as (...args: unknown[]) => boolean;
  const originalEnd = response.end.bind(response) as (...args: unknown[]) => ServerResponse;
  response.write = ((chunk: unknown, ...args: unknown[]) => {
    bytes += byteLength(chunk);
    return originalWrite(chunk, ...args);
  }) as typeof response.write;
  response.end = ((chunk?: unknown, ...args: unknown[]) => {
    bytes += byteLength(chunk);
    return originalEnd(chunk, ...args);
  }) as typeof response.end;
  return () => bytes;
}

function byteLength(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (Buffer.isBuffer(value)) return value.byteLength;
  if (typeof value === "string") return Buffer.byteLength(value, "utf8");
  if (value instanceof Uint8Array) return value.byteLength;
  return 0;
}

function requestContentLength(request: IncomingMessage): number {
  const raw = Array.isArray(request.headers["content-length"])
    ? request.headers["content-length"][0]
    : request.headers["content-length"];
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizedSlowRouteThresholdMs(value: number | undefined): number {
  if (value !== undefined && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  const envValue = Number(process.env.OPENPOND_SLOW_ROUTE_MS);
  if (Number.isFinite(envValue)) return Math.max(0, Math.trunc(envValue));
  return DEFAULT_SLOW_ROUTE_THRESHOLD_MS;
}

function routeIdFor(method: string, pathValue: string): string {
  const pathOnly = pathValue.split("?")[0] || "/";
  const normalized = normalizeRoutePath(pathOnly);
  return `${method.toUpperCase()} ${normalized}`;
}

function normalizeRoutePath(pathValue: string): string {
  const patterns: Array<[RegExp, string]> = [
    [/^\/v1\/openpond\/apps\/[^/]+\/template-config$/, "/v1/openpond/apps/:appId/template-config"],
    [/^\/v1\/codex-history\/[^/]+$/, "/v1/codex-history/:sessionId"],
    [/^\/v1\/codex-history\/[^/]+\/turns$/, "/v1/codex-history/:sessionId/turns"],
    [/^\/v1\/codex-history\/[^/]+\/turns\/interrupt$/, "/v1/codex-history/:sessionId/turns/interrupt"],
    [/^\/v1\/organizations\/[^/]+$/, "/v1/organizations/:slug"],
    [/^\/v1\/organizations\/[^/]+\/mcp-server$/, "/v1/organizations/:slug/mcp-server"],
    [/^\/v1\/organizations\/[^/]+\/members$/, "/v1/organizations/:slug/members"],
    [/^\/v1\/organizations\/[^/]+\/mcp-server\/rotate$/, "/v1/organizations/:slug/mcp-server/rotate"],
    [/^\/v1\/organizations\/[^/]+\/mcp-server\/disable$/, "/v1/organizations/:slug/mcp-server/disable"],
    [/^\/v1\/organizations\/[^/]+\/mcp-server\/enable$/, "/v1/organizations/:slug/mcp-server/enable"],
    [/^\/v1\/diagnostics\/client$/, "/v1/diagnostics/client"],
    [/^\/v1\/sandbox-projects\/[^/]+$/, "/v1/sandbox-projects/:projectId"],
    [/^\/v1\/sandbox-projects\/[^/]+\/workspace$/, "/v1/sandbox-projects/:projectId/workspace"],
    [/^\/v1\/sandbox-projects\/[^/]+\/sync$/, "/v1/sandbox-projects/:projectId/sync"],
    [/^\/v1\/sandbox-projects\/[^/]+\/source$/, "/v1/sandbox-projects/:projectId/source"],
    [/^\/v1\/projects\/[^/]+$/, "/v1/projects/:projectId"],
    [/^\/v1\/projects\/[^/]+\/cloud-source$/, "/v1/projects/:projectId/cloud-source"],
    [/^\/v1\/sidebar\/apps\/[^/]+$/, "/v1/sidebar/apps/:appId"],
    [/^\/v1\/workspaces\/[^/]+$/, "/v1/workspaces/:workspaceId"],
    [/^\/v1\/workspaces\/[^/]+\/branches$/, "/v1/workspaces/:workspaceId/branches"],
    [/^\/v1\/workspaces\/[^/]+\/branch$/, "/v1/workspaces/:workspaceId/branch"],
    [/^\/v1\/workspaces\/[^/]+\/diff$/, "/v1/workspaces/:workspaceId/diff"],
    [/^\/v1\/workspaces\/[^/]+\/file$/, "/v1/workspaces/:workspaceId/file"],
    [/^\/v1\/workspaces\/[^/]+\/file-image$/, "/v1/workspaces/:workspaceId/file-image"],
    [/^\/v1\/workspaces\/[^/]+\/lsp\/touch$/, "/v1/workspaces/:workspaceId/lsp/touch"],
    [/^\/v1\/workspaces\/[^/]+\/lsp\/action$/, "/v1/workspaces/:workspaceId/lsp/action"],
    [/^\/v1\/sessions\/[^/]+$/, "/v1/sessions/:sessionId"],
    [/^\/v1\/sessions\/[^/]+\/resource-draft$/, "/v1/sessions/:sessionId/resource-draft"],
    [/^\/v1\/sessions\/[^/]+\/turns\/steer$/, "/v1/sessions/:sessionId/turns/steer"],
    [/^\/v1\/sessions\/[^/]+\/inbox$/, "/v1/sessions/:sessionId/inbox"],
    [/^\/v1\/sessions\/[^/]+\/inbox\/[^/]+$/, "/v1/sessions/:sessionId/inbox/:inputId"],
    [/^\/v1\/sessions\/[^/]+\/turns$/, "/v1/sessions/:sessionId/turns"],
    [/^\/v1\/create-improve-runs\/[^/]+\/actions$/, "/v1/create-improve-runs/:runId/actions"],
    [/^\/v1\/create-improve-runs\/[^/]+$/, "/v1/create-improve-runs/:runId"],
    [/^\/v1\/sessions\/[^/]+\/turns\/interrupt$/, "/v1/sessions/:sessionId/turns/interrupt"],
    [/^\/v1\/sessions\/[^/]+\/compact$/, "/v1/sessions/:sessionId/compact"],
    [/^\/v1\/sessions\/[^/]+\/codex-recovery$/, "/v1/sessions/:sessionId/codex-recovery"],
    [/^\/v1\/sessions\/[^/]+\/workspace-tools$/, "/v1/sessions/:sessionId/workspace-tools"],
    [/^\/v1\/subagents\/[^/]+\/lifecycle$/, "/v1/subagents/:runId/lifecycle"],
    [/^\/v1\/approvals\/[^/]+$/, "/v1/approvals/:approvalId"],
  ];
  return patterns.find(([pattern]) => pattern.test(pathValue))?.[1] ?? pathValue;
}
