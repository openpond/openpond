import { readJson, sendBinary, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";

export async function handleWorkspaceRoutes({ deps, request, requestUrl, response }: HttpRouteContext): Promise<boolean> {
  const {
    workspaceLspSettingsStatusPayload,
    workspaceLspRuntimeStatusPayload,
    restartWorkspaceLspPayload,
    reorderSidebarApps,
    patchSidebarAppPreference,
    listSidebarFileBookmarksPayload,
    patchSidebarFileBookmarkPayload,
    workspaceStatePayload,
    createWorkspaceBranchPayload,
    checkoutWorkspaceBranchPayload,
    workspaceDiffResource,
    workspaceFilePayload,
    saveWorkspaceFilePayload,
    workspaceImagePayload,
    workspaceLspTouchPayload,
    workspaceLspActionPayload,
  } = deps;
  if (request.method === "GET" && requestUrl.pathname === "/v1/lsp/settings-status") {
    sendJson(response, 200, await workspaceLspSettingsStatusPayload());
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/lsp/status") {
    sendJson(response, 200, await workspaceLspRuntimeStatusPayload());
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/lsp/restart") {
    sendJson(response, 200, await restartWorkspaceLspPayload());
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/sidebar/apps/reorder") {
    sendJson(response, 200, await reorderSidebarApps(await readJson(request)));
    return true;
  }
  if (request.method === "GET" && requestUrl.pathname === "/v1/sidebar/files") {
    sendJson(response, 200, await listSidebarFileBookmarksPayload());
    return true;
  }
  if (request.method === "PATCH" && requestUrl.pathname === "/v1/sidebar/files") {
    sendJson(response, 200, await patchSidebarFileBookmarkPayload(await readJson(request)));
    return true;
  }
  const sidebarAppPatchMatch = /^\/v1\/sidebar\/apps\/([^/]+)$/.exec(requestUrl.pathname);
  if (request.method === "PATCH" && sidebarAppPatchMatch) {
    sendJson(
      response,
      200,
      await patchSidebarAppPreference(
        decodeURIComponent(sidebarAppPatchMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const workspaceMatch = /^\/v1\/workspaces\/([^/]+)$/.exec(requestUrl.pathname);
  if (request.method === "GET" && workspaceMatch) {
    sendJson(
      response,
      200,
      await workspaceStatePayload(
        decodeURIComponent(workspaceMatch[1]!),
        requestUrl.searchParams.get("ensure") === "1",
      ),
    );
    return true;
  }
  const workspaceBranchesMatch = /^\/v1\/workspaces\/([^/]+)\/branches$/.exec(
    requestUrl.pathname,
  );
  if (request.method === "POST" && workspaceBranchesMatch) {
    sendJson(
      response,
      201,
      await createWorkspaceBranchPayload(
        decodeURIComponent(workspaceBranchesMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const workspaceBranchMatch = /^\/v1\/workspaces\/([^/]+)\/branch$/.exec(requestUrl.pathname);
  if (request.method === "PATCH" && workspaceBranchMatch) {
    sendJson(
      response,
      200,
      await checkoutWorkspaceBranchPayload(
        decodeURIComponent(workspaceBranchMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const workspaceDiffMatch = /^\/v1\/workspaces\/([^/]+)\/diff$/.exec(requestUrl.pathname);
  if (request.method === "GET" && workspaceDiffMatch) {
    const { summary, etag } = await workspaceDiffResource(decodeURIComponent(workspaceDiffMatch[1]!), {
      refreshPlainFiles: requestUrl.searchParams.get("refresh") === "1",
    });
    if (etag) {
      response.setHeader("ETag", etag);
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("Access-Control-Expose-Headers", "ETag");
      const validator = request.headers["if-none-match"];
      if (validator?.trim() === "*" || validator?.match(/(?:W\/)?"[^"]*"/g)?.some(tag => tag.replace(/^W\//, "") === etag)) {
        response.writeHead(304).end();
        return true;
      }
    }
    sendJson(response, 200, summary);
    return true;
  }
  const localRunsMatch = /^\/v1\/workspaces\/([^/]+)\/local-runs$/.exec(requestUrl.pathname);
  if (request.method === "GET" && localRunsMatch) {
    sendJson(response, 200, await deps.workspaceLocalRunsPayload(decodeURIComponent(localRunsMatch[1]!)));
    return true;
  }
  const localArtifactsMatch = /^\/v1\/workspaces\/([^/]+)\/local-experiment-artifacts$/.exec(requestUrl.pathname);
  if (request.method === "GET" && localArtifactsMatch) {
    sendJson(response, 200, await deps.workspaceLocalExperimentArtifactsPayload(decodeURIComponent(localArtifactsMatch[1]!)));
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/html-previews") {
    sendJson(response, 200, await deps.htmlContentPreviewPayload(await readJson(request)));
    return true;
  }
  const sandboxHtmlPreviewMatch = /^\/v1\/sandboxes\/([^/]+)\/html-preview$/.exec(requestUrl.pathname);
  if (request.method === "POST" && sandboxHtmlPreviewMatch) {
    const body = await readJson(request) as { path?: unknown };
    sendJson(response, 200, await deps.sandboxHtmlPreviewPayload(decodeURIComponent(sandboxHtmlPreviewMatch[1]!), typeof body?.path === "string" ? body.path : null));
    return true;
  }
  const htmlPreviewMatch = /^\/v1\/workspaces\/([^/]+)\/html-preview$/.exec(requestUrl.pathname);
  if (request.method === "POST" && htmlPreviewMatch) {
    const body = await readJson(request) as { path?: unknown };
    sendJson(response, 200, await deps.workspaceHtmlPreviewPayload(decodeURIComponent(htmlPreviewMatch[1]!), typeof body?.path === "string" ? body.path : null));
    return true;
  }
  const resolveFileMatch = /^\/v1\/workspaces\/([^/]+)\/resolve-file$/.exec(requestUrl.pathname);
  if (request.method === "GET" && resolveFileMatch) {
    sendJson(response, 200, await deps.resolveWorkspaceFilePayload(decodeURIComponent(resolveFileMatch[1]!), requestUrl.searchParams.get("path")));
    return true;
  }
  const workspaceFileVersionMatch = /^\/v1\/workspaces\/([^/]+)\/file-version$/.exec(requestUrl.pathname);
  if (request.method === "GET" && workspaceFileVersionMatch) {
    sendJson(response, 200, await deps.workspaceFileVersionPayload(decodeURIComponent(workspaceFileVersionMatch[1]!), requestUrl.searchParams.get("path")));
    return true;
  }
  const workspaceFileMatch = /^\/v1\/workspaces\/([^/]+)\/file$/.exec(requestUrl.pathname);
  if (request.method === "GET" && workspaceFileMatch) {
    sendJson(
      response,
      200,
      await workspaceFilePayload(
        decodeURIComponent(workspaceFileMatch[1]!),
        requestUrl.searchParams.get("path"),
      ),
    );
    return true;
  }
  if (request.method === "PATCH" && workspaceFileMatch) {
    sendJson(
      response,
      200,
      await saveWorkspaceFilePayload(
        decodeURIComponent(workspaceFileMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const workspaceImageMatch = /^\/v1\/workspaces\/([^/]+)\/file-image$/.exec(requestUrl.pathname);
  if (request.method === "GET" && workspaceImageMatch) {
    const image = await workspaceImagePayload(
      decodeURIComponent(workspaceImageMatch[1]!),
      requestUrl.searchParams.get("path"),
    );
    sendBinary(response, 200, image.bytes, image.contentType);
    return true;
  }
  const workspaceLspTouchMatch = /^\/v1\/workspaces\/([^/]+)\/lsp\/touch$/.exec(requestUrl.pathname);
  if (request.method === "POST" && workspaceLspTouchMatch) {
    sendJson(
      response,
      200,
      await workspaceLspTouchPayload(
        decodeURIComponent(workspaceLspTouchMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  const workspaceLspActionMatch = /^\/v1\/workspaces\/([^/]+)\/lsp\/action$/.exec(requestUrl.pathname);
  if (request.method === "POST" && workspaceLspActionMatch) {
    sendJson(
      response,
      200,
      await workspaceLspActionPayload(
        decodeURIComponent(workspaceLspActionMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  return false;
}
