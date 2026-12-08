import { ReservedSessionIdentityMismatchError } from "../../store/local-session-reservation.js";
import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";
import { isProjectAgentSessionId } from "../../openpond/project-agent-origin.js";

export async function handleSessionRoutes({ deps, request, requestUrl, response }: HttpRouteContext): Promise<boolean> {
  const target = /^\/v1\/sessions\/([^/]+)/.exec(requestUrl.pathname)?.[1];
  if (target && isProjectAgentSessionId(decodeURIComponent(target))) {
    sendJson(response, 404, { error: "Session not found." });
    return true;
  }
  const {
    patchSession,
    runSessionCommand,
    ensureCloudWorkspaceReady,
    recordPreflightTurnFailure,
    compactSession,
    executeWorkspaceTool,
    runSubagentLifecycleAction,
    agentRuntime,
  } = deps;
  // Desktop remains on HTTP during the Local migration. Agent lifecycle routes
  // are adapters to the same runtime exposed canonically through JSON-RPC.
  const markTransitionalAgentAdapter = () =>
    response.setHeader("X-OpenPond-Agent-Transport", "transitional-http-adapter");
  if (request.method === "POST" && requestUrl.pathname === "/v1/sessions/resource-draft" && deps.createSessionResourceDraft) {
    const payload = await readJson(request);
    try {
      sendJson(response, 201, await deps.createSessionResourceDraft(payload));
    } catch (error) {
      if (!(error instanceof ReservedSessionIdentityMismatchError)) throw error;
      sendJson(response, 409, { error: error.message, code: ReservedSessionIdentityMismatchError.code });
    }
    return true;
  }
  const resourceDraftMatch = /^\/v1\/sessions\/([^/]+)\/resource-draft$/.exec(requestUrl.pathname);
  if (request.method === "PATCH" && resourceDraftMatch && deps.renameResourceDraft) {
    sendJson(response, 200, await deps.renameResourceDraft(decodeURIComponent(resourceDraftMatch[1]!), await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/sessions") {
    markTransitionalAgentAdapter();
    const result = await agentRuntime.threadStart({ session: await readJson(request) }) as { thread: unknown };
    sendJson(response, 201, result.thread);
    return true;
  }
  const sessionFilesMatch = /^\/v1\/sessions\/([^/]+)\/files$/.exec(requestUrl.pathname);
  if (request.method === "GET" && sessionFilesMatch) {
    sendJson(response, 200, await deps.sessionFilesPayload(decodeURIComponent(sessionFilesMatch[1]!)));
    return true;
  }
  const sessionPatchMatch = /^\/v1\/sessions\/([^/]+)$/.exec(requestUrl.pathname);
  const recoveryMatch = /^\/v1\/sessions\/([^/]+)\/codex-recovery$/.exec(requestUrl.pathname);
  if (request.method === "POST" && recoveryMatch) {
    sendJson(response, 200, await deps.recoverCodexSession(decodeURIComponent(recoveryMatch[1]!), await readJson(request)));
    return true;
  }
  const goalMatch = /^\/v1\/sessions\/([^/]+)\/goal$/.exec(requestUrl.pathname);
  if (request.method === "GET" && goalMatch) {
    sendJson(response, 200, await deps.patchSessionGoal(decodeURIComponent(goalMatch[1]!), undefined));
    return true;
  }
  if (request.method === "PATCH" && goalMatch) {
    sendJson(response, 200, await deps.patchSessionGoal(decodeURIComponent(goalMatch[1]!), await readJson(request)));
    return true;
  }
  if (request.method === "PATCH" && sessionPatchMatch) {
    markTransitionalAgentAdapter();
    sendJson(response, 200, await patchSession(sessionPatchMatch[1]!, await readJson(request)));
    return true;
  }
  const turnMatch = /^\/v1\/sessions\/([^/]+)\/turns$/.exec(requestUrl.pathname);
  const steerMatch = /^\/v1\/sessions\/([^/]+)\/turns\/steer$/.exec(requestUrl.pathname);
  if (request.method === "POST" && steerMatch) {
    markTransitionalAgentAdapter();
    const result = await agentRuntime.turnSteer({ threadId: decodeURIComponent(steerMatch[1]!), input: await readJson(request) }) as { receipt: unknown };
    sendJson(response, 202, result.receipt);
    return true;
  }
  const inboxMatch = /^\/v1\/sessions\/([^/]+)\/inbox$/.exec(requestUrl.pathname);
  if (inboxMatch && request.method === "GET") {
    sendJson(response, 200, await agentRuntime.taskInbox({ threadId: decodeURIComponent(inboxMatch[1]!) }));
    return true;
  }
  if (inboxMatch && request.method === "POST") {
    const body = await readJson(request) as { input?: unknown; idempotencyKey?: unknown };
    sendJson(response, 202, await agentRuntime.taskQueue({ ...body, threadId: decodeURIComponent(inboxMatch[1]!) }));
    return true;
  }
  const inboxInputMatch = /^\/v1\/sessions\/([^/]+)\/inbox\/([^/]+)$/.exec(requestUrl.pathname);
  if (inboxInputMatch && request.method === "PATCH") {
    sendJson(response, 200, await agentRuntime.taskInputUpdate({ threadId: decodeURIComponent(inboxInputMatch[1]!), inputId: decodeURIComponent(inboxInputMatch[2]!), input: await readJson(request) }));
    return true;
  }
  if (request.method === "POST" && turnMatch) {
    markTransitionalAgentAdapter();
    const result = await agentRuntime.turnStart({
      threadId: turnMatch[1]!,
      input: await readJson(request),
    }) as { turn: unknown };
    sendJson(response, 202, result.turn);
    return true;
  }
  const commandMatch = /^\/v1\/sessions\/([^/]+)\/commands$/.exec(requestUrl.pathname);
  if (request.method === "POST" && commandMatch) {
    sendJson(response, 202, await runSessionCommand(decodeURIComponent(commandMatch[1]!), await readJson(request)));
    return true;
  }
  const preflightFailureMatch =
    /^\/v1\/sessions\/([^/]+)\/preflight-turns\/failure$/.exec(requestUrl.pathname);
  if (request.method === "POST" && preflightFailureMatch) {
    sendJson(
      response,
      200,
      await recordPreflightTurnFailure(
        decodeURIComponent(preflightFailureMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const workspaceReadyMatch = /^\/v1\/sessions\/([^/]+)\/workspace\/ensure-ready$/.exec(requestUrl.pathname);
  if (request.method === "POST" && workspaceReadyMatch) {
    sendJson(
      response,
      200,
      await ensureCloudWorkspaceReady(
        decodeURIComponent(workspaceReadyMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const turnInterruptMatch = /^\/v1\/sessions\/([^/]+)\/turns\/interrupt$/.exec(
    requestUrl.pathname,
  );
  if (request.method === "POST" && turnInterruptMatch) {
    markTransitionalAgentAdapter();
    const input = await readJson(request) as { reason?: unknown };
    const reason = typeof input.reason === "string" && input.reason.trim()
      ? input.reason.trim()
      : undefined;
    const result = await agentRuntime.turnInterrupt({
      threadId: turnInterruptMatch[1]!,
      ...(reason ? { reason } : {}),
    }) as { turn: unknown };
    sendJson(response, 202, result.turn);
    return true;
  }
  const compactMatch = /^\/v1\/sessions\/([^/]+)\/compact$/.exec(requestUrl.pathname);
  if (request.method === "POST" && compactMatch) {
    markTransitionalAgentAdapter();
    sendJson(response, 202, await compactSession(compactMatch[1]!, await readJson(request)));
    return true;
  }
  const workspaceToolMatch = /^\/v1\/sessions\/([^/]+)\/workspace-tools$/.exec(
    requestUrl.pathname,
  );
  if (request.method === "POST" && workspaceToolMatch) {
    sendJson(
      response,
      200,
      await executeWorkspaceTool(workspaceToolMatch[1]!, await readJson(request)),
    );
    return true;
  }
  const subagentLifecycleMatch = /^\/v1\/subagents\/([^/]+)\/lifecycle$/.exec(requestUrl.pathname);
  if (request.method === "POST" && subagentLifecycleMatch) {
    sendJson(
      response,
      200,
      await runSubagentLifecycleAction(
        decodeURIComponent(subagentLifecycleMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const approvalMatch = /^\/v1\/approvals\/([^/]+)$/.exec(requestUrl.pathname);
  if (request.method === "POST" && approvalMatch) {
    markTransitionalAgentAdapter();
    const result = await agentRuntime.approvalResolve({
      approvalId: approvalMatch[1]!,
      input: await readJson(request),
    }) as { approval: unknown };
    sendJson(response, 200, result.approval);
    return true;
  }
  return false;
}
