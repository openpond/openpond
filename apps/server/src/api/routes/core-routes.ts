import { loadOpenPondAccountContext } from "@openpond/runtime";
import { ProfileRevisionUnavailable } from "../../harness/local-profile-workflow-runtime.js";
import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";
import { isDesktopLocalRequest } from "../local-human-authority.js";
import { readWorkspaceCredits } from "../../openpond/workspace-credits.js";

export async function handleCoreRoutes({
  deps,
  request,
  requestUrl,
  response,
}: HttpRouteContext): Promise<boolean> {
  const {
    refreshCodexStatus,
    bootstrapPayload,
    skillSourceFilePayload,
    profileCurrentPayload,
    profileCatalogPayload,
    profileWorkflowsPayload,
    profileEvaluationsPayload,
    profileEvaluationPreparePayload,
    profileEvaluationRunPayload,
    profileEvaluationRunSuitePayload,
    profileEvaluationComparePayload,
    profileEvaluationSaveReportPayload,
    profileSelectPayload,
    profileRemovePayload,
    profilePublicationPreviewPayload,
    profilePublicationPublishPayload,
    profileInstallPayload,
    profileUpdatePayload,
    profileInitPayload,
    profileLoadPayload,
    profileCheckPayload,
    profileRenameAgentPayload,
    profileCommitPayload,
    profilePushPayload,
    profileRunPayload,
    remoteAccessPayload,
    enableRemoteAccessPayload,
    disableRemoteAccessPayload,
    loadMoreOpenPondAppsPayload,
    codexHistoryThreadPayload,
    sendCodexHistoryTurnPayload,
    interruptCodexHistoryTurnPayload,
    workspaceTemplateConfigPayload,
  } = deps;
  if (request.method === "GET" && requestUrl.pathname === "/v1/bootstrap") {
    const projection = requestUrl.searchParams.get("projection");
    response.setHeader("Cache-Control", "no-store");
    if (projection === "history" && deps.desktopHistoryPayload) {
      sendJson(response, 200, await deps.desktopHistoryPayload());
      return true;
    }
    const deferHistory = projection === "workspace" && Boolean(deps.desktopHistoryPayload);
    if (requestUrl.searchParams.get("refreshCodex") === "1")
      await refreshCodexStatus(true);
    const payload = await bootstrapPayload({
      forceOpenPond: requestUrl.searchParams.get("refreshOpenPond") === "1",
      ensureProfile: requestUrl.searchParams.get("ensureProfile") !== "0",
      deferProviderDiscovery: requestUrl.searchParams.get("deferProviderDiscovery") === "1",
      deferHistory,
      includeClientState: projection === "workspace" && requestUrl.searchParams.get("clientState") === "1",
      resolveAccountProfile: true,
    });
    sendJson(response, 200, deferHistory ? { ...payload, historyDeferred: true } : payload);
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/status") {
    await refreshCodexStatus(true);
    const payload = await bootstrapPayload();
    sendJson(response, 200, {
      server: payload.server,
      codex: payload.codex,
      account: payload.account,
    });
    return true;
  }
  const skillSourceFileMatch = /^\/v1\/skills\/(codex|profile|extension|builtin)\/([^/]+)\/source$/.exec(
    requestUrl.pathname,
  );
  if (request.method === "GET" && skillSourceFileMatch) {
    const filePath = requestUrl.searchParams.get("path");
    if (!filePath) throw new Error("Skill source path is required.");
    sendJson(
      response,
      200,
      await skillSourceFilePayload(
        skillSourceFileMatch[1] as "codex" | "profile" | "extension" | "builtin",
        decodeURIComponent(skillSourceFileMatch[2]!),
        filePath,
      ),
    );
    return true;
  }
  if (requestUrl.pathname === "/v1/profile") {
    if (request.method === "GET") {
      sendJson(response, 200, await profileCurrentPayload());
      return true;
    }
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/v1/profile/catalog"
  ) {
    sendJson(response, 200, await profileCatalogPayload());
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/profile/workflows") {
    // Automations also lists schedules that work without a committed Profile.
    const catalog = await profileWorkflowsPayload().catch((error: unknown) => {
      if (requestUrl.searchParams.get("optional") === "true" && error instanceof ProfileRevisionUnavailable) return null;
      throw error;
    });
    sendJson(response, 200, catalog);
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/profile/evaluations") {
    sendJson(response, 200, await profileEvaluationsPayload());
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/evaluations/discover") {
    sendJson(response, 200, await profileEvaluationsPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/evaluations/prepare") {
    sendJson(response, 200, await profileEvaluationPreparePayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/evaluations/run") {
    sendJson(response, 200, await profileEvaluationRunPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/evaluations/run-suite") {
    sendJson(response, 200, await profileEvaluationRunSuitePayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/evaluations/compare") {
    sendJson(response, 200, await profileEvaluationComparePayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/evaluations/reports") {
    sendJson(response, 201, await profileEvaluationSaveReportPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/init") {
    sendJson(response, 200, await profileInitPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/load") {
    sendJson(response, 200, await profileLoadPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/select") {
    sendJson(response, 200, await profileSelectPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/remove") {
    sendJson(response, 200, await profileRemovePayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/publication/preview") {
    sendJson(response, 200, await profilePublicationPreviewPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/publication/publish") {
    sendJson(response, 200, await profilePublicationPublishPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/install") {
    sendJson(response, 200, await profileInstallPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/update") {
    sendJson(response, 200, await profileUpdatePayload(await readJson(request)));
    return true;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/v1/profile/check"
  ) {
    sendJson(response, 200, await profileCheckPayload(await readJson(request)));
    return true;
  }
  const profileAgentNameMatch = /^\/v1\/profile\/agents\/([^/]+)\/name$/.exec(
    requestUrl.pathname
  );
  if (request.method === "PATCH" && profileAgentNameMatch) {
    sendJson(
      response,
      200,
      await profileRenameAgentPayload(
        decodeURIComponent(profileAgentNameMatch[1]!),
        await readJson(request)
      )
    );
    return true;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/v1/profile/commit"
  ) {
    sendJson(
      response,
      200,
      await profileCommitPayload(await readJson(request))
    );
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/push") {
    sendJson(response, 200, await profilePushPayload(await readJson(request)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/profile/run") {
    sendJson(response, 200, await profileRunPayload(await readJson(request)));
    return true;
  }
  if (requestUrl.pathname === "/v1/watch" && request.method === "POST" && deps.watchPayload) {
    response.setHeader("Cache-Control", "no-store");
    if (!isDesktopLocalRequest(request)) {
      sendJson(response, 403, { error: "Manage Watch on this computer." });
      return true;
    }
    try {
      sendJson(response, 200, await deps.watchPayload(await readJson(request)));
    } catch {
      sendJson(response, 409, { error: "Check the active account, workspace and local thread, then retry Watch." });
    }
    return true;
  }
  if (requestUrl.pathname === "/v1/remote-access") {
    if (request.method === "GET") {
      sendJson(response, 200, await remoteAccessPayload());
      return true;
    }
  }
  if (requestUrl.pathname.startsWith("/v1/account-remote-access") && deps.accountRemoteAccessPayload) {
    if (!isDesktopLocalRequest(request)) { sendJson(response, 403, { error: "Change this computer's remote access from its local desktop app." }); return true; }
    response.setHeader("Cache-Control", "no-store");
    const action = requestUrl.pathname.slice("/v1/account-remote-access".length).replace(/^\//, "") || "status";
    if (action === "status" && request.method === "GET") {
      sendJson(response, 200, await deps.accountRemoteAccessPayload("status")); return true;
    }
    if (["enable", "disable", "retry", "selection", "tracking", "attach", "rename", "remove", "disable-device"].includes(action) && request.method === "POST") {
      sendJson(response, 200, await deps.accountRemoteAccessPayload(action as import("@openpond/contracts").RemoteAccessSettingsAction, await readJson(request)));
      return true;
    }
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/v1/remote-access/enable"
  ) {
    sendJson(response, 200, await enableRemoteAccessPayload());
    return true;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/v1/remote-access/disable"
  ) {
    sendJson(response, 200, await disableRemoteAccessPayload());
    return true;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/v1/openpond/account"
  ) {
    const payload = await bootstrapPayload({
      forceOpenPond: requestUrl.searchParams.get("refresh") === "1",
      refreshCloudProjects: false,
    });
    sendJson(response, 200, {
      account: payload.account,
      accountMeta: payload.accountMeta,
    });
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/openpond/workspace-credits") {
    if (!isDesktopLocalRequest(request)) {
      sendJson(response, 403, { error: "Workspace credits are available on the local desktop." });
      return true;
    }
    response.setHeader("Cache-Control", "no-store");
    sendJson(response, 200, await readWorkspaceCredits(requestUrl, loadOpenPondAccountContext));
    return true;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/v1/openpond/apps/more"
  ) {
    sendJson(response, 200, await loadMoreOpenPondAppsPayload(requestUrl));
    return true;
  }
  const codexHistoryThreadMatch = /^\/v1\/codex-history\/([^/]+)$/.exec(
    requestUrl.pathname
  );
  if (request.method === "GET" && codexHistoryThreadMatch) {
    sendJson(
      response,
      200,
      await codexHistoryThreadPayload(
        decodeURIComponent(codexHistoryThreadMatch[1]!),
        requestUrl
      )
    );
    return true;
  }
  const codexHistoryTurnMatch = /^\/v1\/codex-history\/([^/]+)\/turns$/.exec(
    requestUrl.pathname
  );
  if (request.method === "POST" && codexHistoryTurnMatch) {
    sendJson(
      response,
      202,
      await sendCodexHistoryTurnPayload(
        decodeURIComponent(codexHistoryTurnMatch[1]!),
        await readJson(request)
      )
    );
    return true;
  }
  const codexHistoryTurnInterruptMatch =
    /^\/v1\/codex-history\/([^/]+)\/turns\/interrupt$/.exec(
      requestUrl.pathname
    );
  if (request.method === "POST" && codexHistoryTurnInterruptMatch) {
    sendJson(
      response,
      202,
      await interruptCodexHistoryTurnPayload(
        decodeURIComponent(codexHistoryTurnInterruptMatch[1]!)
      )
    );
    return true;
  }
  const appTemplateConfigMatch =
    /^\/v1\/openpond\/apps\/([^/]+)\/template-config$/.exec(
      requestUrl.pathname
    );
  if (request.method === "GET" && appTemplateConfigMatch) {
    sendJson(
      response,
      200,
      await workspaceTemplateConfigPayload(
        decodeURIComponent(appTemplateConfigMatch[1]!)
      )
    );
    return true;
  }
  return false;
}
