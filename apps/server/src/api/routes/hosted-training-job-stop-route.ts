import { z, ZodError } from "zod";
import { OpenPondTrainingApiError } from "openpond-sdk/training";
import { OpenPondTrainingProjectError } from "openpond-sdk/training-projects";
import { DesktopCatalogAccessError } from "../../training/desktop-catalog-cache.js";
import { readJson, sendJson } from "../http.js";
import type { HttpRouteContext } from "../http-route-types.js";

export async function handleHostedTrainingJobStopRoute({ deps, request, requestUrl, response }: HttpRouteContext): Promise<boolean> {
  const match = /^\/v1\/training\/hosted-jobs\/([^/]+)\/stop$/.exec(requestUrl.pathname);
  if (!match) return false;
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    sendJson(response, 405, { code: "method_not_allowed", error: "Stopping this training job requires POST." });
    return true;
  }
  const controller = new AbortController();
  response.once("close", () => { if (!response.writableEnded) controller.abort(); });
  try {
    const body = z.record(z.string(), z.unknown()).parse(await readJson(request, { maxBytes: 8192 }));
    const result = await deps.trainingPayload("hosted_training_job_stop", { ...body, jobId: decodeURIComponent(match[1]!) }, requestUrl, controller.signal);
    if (!controller.signal.aborted) sendJson(response, 200, result);
  } catch (error) {
    if (controller.signal.aborted) return true;
    if (error instanceof ZodError || error instanceof URIError)
      sendJson(response, 400, { code: "training_stop_request_invalid", error: "The reviewed training job does not match its control contract." });
    else if (error instanceof OpenPondTrainingApiError || error instanceof OpenPondTrainingProjectError)
      sendJson(response, error.status, { code: error.code, error: error.message });
    else if (error instanceof DesktopCatalogAccessError) sendJson(response, error.status, { error: error.message });
    else throw error;
  }
  return true;
}
