import { ZodError } from "zod";
import { runtimeEventPageRequestFromUrl } from "../event-page.js";
import { readJson, sendJson } from "../http.js";
import { isDesktopLocalRequest } from "../local-human-authority.js";
import type { HttpRouteContext } from "../http-route-types.js";
import { ProjectMembershipError } from "../../workspace/project-membership-store.js";

const route = /^\/v1\/ponder\/project-agents(?:\/([^/]+)\/(page|events|approval|conversation))?$/;
const pollInterval = 2_000;
const authorityInterval = 15_000;

export async function handleProjectAgentRoutes({ deps, request, response, requestUrl }: HttpRouteContext) {
  const match = route.exec(requestUrl.pathname);
  const agents = deps.projectAgents;
  if (!match || !agents) return false;
  if (!isDesktopLocalRequest(request)) {
    sendJson(response, 403, { error: "Project agents are available on this device." });
    return true;
  }
  const projectKey = requestUrl.searchParams.get("projectKey") ?? "";
  response.setHeader("Cache-Control", "no-store");
  try {
    if (!match[1] && request.method === "POST") {
      sendJson(response, 201, await agents.start(await readJson(request, { maxBytes: 96_000 })));
      return true;
    }
    if (match[2] === "conversation" && (request.method === "GET" || request.method === "POST")) {
      sendJson(response, 200, await agents.conversation(projectKey, decodeURIComponent(match[1]!),
        request.method === "POST" ? await readJson(request, { maxBytes: 96_000 }) : undefined));
      return true;
    }
    if (match[2] === "approval" && (request.method === "GET" || request.method === "POST")) {
      sendJson(response, 200, await agents.approval(projectKey, decodeURIComponent(match[1]!),
        request.method === "POST" ? await readJson(request) : undefined));
      return true;
    }
    if (request.method !== "GET") return false;
    if (!match[1]) {
      sendJson(response, 200, await agents.list(projectKey));
      return true;
    }

    const id = decodeURIComponent(match[1]);
    const window = runtimeEventPageRequestFromUrl(requestUrl);
    if (match[2] === "page") {
      const page = await agents.events(projectKey, id, window, true);
      sendJson(response, 200, page);
      return true;
    }

    const { signal } = await agents.authorizeWorker(projectKey, id, true);
    if (response.destroyed || signal.aborted) return true;
    let cursor = window.afterSequence;
    let nextAuthorityRead = Date.now() + authorityInterval;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close = () => { if (!response.destroyed) response.destroy(); };
    signal.addEventListener("abort", close, { once: true });
    response.once("close", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", close);
    });
    response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" });
    response.write(`event: ready\ndata: ${JSON.stringify({ sequence: cursor })}\n\n`);

    async function emit() {
      if (response.destroyed || signal.aborted) return;
      try {
        const refresh = Date.now() >= nextAuthorityRead;
        if (refresh) nextAuthorityRead = Date.now() + authorityInterval;
        const page = await agents!.events(projectKey, id, { ...window, afterSequence: cursor, beforeSequence: null }, refresh);
        if (response.destroyed || signal.aborted) return;
        cursor = page.nextSequence;
        const frames = page.events.map(({ sequence, event }) => `id: ${sequence}\nevent: runtime\ndata: ${JSON.stringify(event)}\n\n`);
        if (!response.write(frames.join("") || ": heartbeat\n\n")) {
          response.once("drain", () => { if (!response.destroyed) void emit(); });
        } else {
          timer = setTimeout(() => void emit(), page.hasMore ? 0 : pollInterval);
        }
      } catch {
        close();
      }
    }

    void emit();
    return true;
  } catch (error) {
    if (error instanceof ZodError || error instanceof URIError) sendJson(response, 422, { error: "Invalid Project agent request." });
    else if (error instanceof ProjectMembershipError) sendJson(response, error.status, { error: error.message });
    else throw error;
    return true;
  }
}
