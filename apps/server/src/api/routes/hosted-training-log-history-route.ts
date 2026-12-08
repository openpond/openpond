import { OpenPondProtocolError, OpenPondTrainingApiError } from "openpond-sdk/training";
import { OpenPondTrainingProjectError } from "openpond-sdk/training-projects";
import { ZodError } from "zod";
import { DesktopCatalogAccessError } from "../../training/desktop-catalog-cache.js";
import type { HttpRouteContext } from "../http-route-types.js";
import { sendJson } from "../http.js";

export async function handleHostedTrainingLogHistoryRoute({ deps, request, requestUrl, response }: HttpRouteContext) {
  const match = /^\/v1\/training\/hosted-jobs\/([^/]+)\/log-history$/.exec(requestUrl.pathname);
  if (!match) return false;
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Training log history is read-only." });
    return true;
  }
  const controller = new AbortController();
  response.once("close", () => { if (!response.writableEnded) controller.abort(); });
  try {
    const query = requestUrl.searchParams;
    if (query.has("jobId") || [...query.keys()].some(key => query.getAll(key).length !== 1)) {
      sendJson(response, 400, { error: "Provide each log history query field exactly once." });
      return true;
    }
    const payload = { ...Object.fromEntries(query), jobId: decodeURIComponent(match[1]!) };
    const page = await deps.trainingPayload("hosted_training_log_history", payload, requestUrl, controller.signal);
    if (!controller.signal.aborted) sendJson(response, 200, page);
  } catch (error) {
    if (controller.signal.aborted) return true;
    if (error instanceof URIError || error instanceof OpenPondProtocolError && error.code === "training_log_history_request_invalid")
      sendJson(response, 400, { error: "The log history request is invalid." });
    else if (error instanceof OpenPondTrainingApiError || error instanceof OpenPondTrainingProjectError)
      sendJson(response, error.status, { code: error.code, error: error.message });
    else if (error instanceof DesktopCatalogAccessError) sendJson(response, error.status, { error: error.message });
    else if (error instanceof OpenPondProtocolError || error instanceof ZodError)
      sendJson(response, 502, { error: "The hosted log history response could not be verified." });
    else throw error;
  }
  return true;
}
