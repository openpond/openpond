import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { loadAuthenticatedOpenPondAccountContext, onAccountAccessDenied } from "@openpond/runtime";
import { hostedApiAuthHeaders, resolveHostedApiAccess } from "./hosted-api-access.js";

// Only invalidation events cross this boundary. Hosted credentials stay in the local server.
export async function streamTeamChatUpdates(response: ServerResponse, teamId: string, actorId: string) {
  const controller = new AbortController();
  let unsubscribe: (() => void) | undefined;
  const disconnect = () => controller.abort();
  response.once("close", disconnect);
  response.setHeader("Cache-Control", "no-store");
  try {
    const account = await loadAuthenticatedOpenPondAccountContext();
    if (response.destroyed) return;
    if (account.accountState.profile?.id !== actorId || !account.token) {
      response.writeHead(403).end();
      return;
    }
    unsubscribe = onAccountAccessDenied(account, () => {
      if (!response.headersSent) response.writeHead(403);
      response.end();
      controller.abort();
    });
    const access = await resolveHostedApiAccess({ loadAccountContext: async () => account });
    const headers = hostedApiAuthHeaders(access.token);
    headers.set("Accept", "text/event-stream");
    headers.set("X-OpenPond-Team-Id", teamId);
    const url = new URL("/v1/team-chat/updates", access.apiBaseUrl);
    url.searchParams.set("teamId", teamId);
    const source = await fetch(url, { headers, signal: controller.signal, redirect: "error" });
    if (!source.ok || !source.body || !source.headers.get("content-type")?.startsWith("text/event-stream")) {
      await source.body?.cancel();
      response.writeHead(source.ok ? 502 : source.status).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" });
    response.flushHeaders();
    await pipeline(Readable.fromWeb(source.body as ReadableStream<Uint8Array>), response, {
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted || response.destroyed) return;
    if (response.headersSent) response.end();
    else if (error instanceof Error && "status" in error && (error.status === 401 || error.status === 403)) {
      response.writeHead(error.status).end();
    } else response.writeHead(502).end();
  } finally {
    unsubscribe?.();
    response.off("close", disconnect);
    controller.abort();
  }
}
