import { createHash } from "node:crypto";
import { ZodError } from "zod";
import { ProjectFolderError } from "../../workspace/local-projects.js";
import { LocalProjectSourceReviewError } from "../../workspace/local-project-source-upload.js";
import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";

export async function handleProjectCloudRoutes({ deps, request, requestUrl, response }: HttpRouteContext): Promise<boolean> {
  const {
    createLocalProjectPayload,
    previewLocalProjectCloudSourcePayload,
    uploadLocalProjectCloudSourcePayload,
    localProjectActionCatalogPayload,
    updateLocalProjectAgentSetupPayload,
    deleteLocalProjectPayload,
  } = deps;
  const folders = /^\/v1\/projects\/([^/]+)\/folders$/.exec(requestUrl.pathname);
  if (request.method === "PATCH" && folders) {
    try {
      sendJson(response, 200, await deps.changeLocalProjectFolderPayload(decodeURIComponent(folders[1]!), await readJson(request)));
    } catch (error) {
      if (error instanceof ZodError) sendJson(response, 400, { error: "Invalid project folder request." });
      else if (error instanceof ProjectFolderError) sendJson(response, error.status, { error: error.message });
      else throw error;
    }
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/project-memberships" && deps.projectMemberships) {
    response.setHeader("Cache-Control", "no-store");
    try {
      const command = await readJson(request);
      // Always re-authorize the read, even when the client has a matching list.
      const payload = await deps.projectMemberships.request(command);
      const revision = requestUrl.searchParams.get("revision");
      if (revision !== null && command && typeof command === "object" && "action" in command && command.action === "list") {
        const current = createHash("sha256").update(JSON.stringify(payload)).digest("base64url");
        sendJson(response, 200, current === revision ? { unchanged: true, revision } : { revision: current, list: payload });
      } else {
        sendJson(response, 200, payload);
      }
    } catch (error) {
      if (error instanceof ZodError) sendJson(response, 400, { error: "Invalid project membership request." });
      else throw error;
    }
    return true;
  }
  const localProjectActionsMatch = /^\/v1\/projects\/([^/]+)\/actions$/.exec(
    requestUrl.pathname,
  );
  if (request.method === "GET" && localProjectActionsMatch) {
    sendJson(
      response,
      200,
      await localProjectActionCatalogPayload(
        decodeURIComponent(localProjectActionsMatch[1]!),
      ),
    );
    return true;
  }
  if (request.method === "POST" && requestUrl.pathname === "/v1/projects") {
    sendJson(response, 201, await createLocalProjectPayload(await readJson(request)));
    return true;
  }
  const localProjectCloudSourceMatch = /^\/v1\/projects\/([^/]+)\/cloud-source$/.exec(
    requestUrl.pathname,
  );
  const localProjectCloudSourcePreviewMatch = /^\/v1\/projects\/([^/]+)\/cloud-source\/preview$/.exec(
    requestUrl.pathname,
  );
  if (request.method === "GET" && localProjectCloudSourcePreviewMatch) {
    sendJson(
      response,
      200,
      await previewLocalProjectCloudSourcePayload(
        decodeURIComponent(localProjectCloudSourcePreviewMatch[1]!),
        {
          branch: requestUrl.searchParams.get("branch") ?? undefined,
          teamId: requestUrl.searchParams.get("teamId") ?? undefined,
        },
      ),
    );
    return true;
  }
  if (request.method === "POST" && localProjectCloudSourceMatch) {
    try {
      sendJson(response, 200, await uploadLocalProjectCloudSourcePayload(
        decodeURIComponent(localProjectCloudSourceMatch[1]!), await readJson(request),
      ));
    } catch (error) {
      if (!(error instanceof LocalProjectSourceReviewError)) throw error;
      sendJson(response, 409, { error: error.message, code: "cloud_source_review_changed" });
    }
    return true;
  }
  const localProjectMatch = /^\/v1\/projects\/([^/]+)$/.exec(requestUrl.pathname);
  if (request.method === "PATCH" && localProjectMatch) {
    sendJson(
      response,
      200,
      await updateLocalProjectAgentSetupPayload(
        decodeURIComponent(localProjectMatch[1]!),
        await readJson(request),
      ),
    );
    return true;
  }
  if (request.method === "DELETE" && localProjectMatch) {
    sendJson(
      response,
      200,
      await deleteLocalProjectPayload(decodeURIComponent(localProjectMatch[1]!)),
    );
    return true;
  }
  return false;
}
