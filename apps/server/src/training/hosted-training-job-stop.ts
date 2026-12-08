import { z } from "zod";
import { createTrainingClient, OpenPondTrainingApiError, TrainingJobSchema } from "openpond-sdk/training";
import { OpenPondTrainingProjectClient, OpenPondTrainingProjectError } from "openpond-sdk/training-projects";
import type { createCurrentWorkspaceIdentity } from "../human-review/current-workspace-identity.js";
import { hostedApiAuthHeaders } from "../openpond/hosted-api-access.js";
import { DesktopCatalogAccessError } from "./desktop-catalog-cache.js";

const StopRequest = TrainingJobSchema.pick({ teamId: true, modelProjectId: true, submissionHash: true }).extend({
  jobId: TrainingJobSchema.shape.id,
  expectedVersion: TrainingJobSchema.shape.version,
  actorId: z.string().trim().min(1).max(240),
  apiOrigin: z.url(),
  projectId: z.string().trim().min(1).max(240).nullable(),
}).strict();

export async function stopHostedTrainingJob(raw: unknown,
  catalogAccess: ReturnType<typeof createCurrentWorkspaceIdentity>["catalogAccess"] | undefined,
  signal?: AbortSignal,
) {
  const input = StopRequest.parse(raw);
  const access = await catalogAccess?.();
  if (!access || access.teamId !== input.teamId || access.actorId !== input.actorId ||
      new URL(access.apiBaseUrl).origin !== input.apiOrigin) throw new DesktopCatalogAccessError();
  if (input.projectId) {
    const projects = new OpenPondTrainingProjectClient({ baseUrl: access.apiBaseUrl, apiKey: access.token, teamId: access.teamId });
    const project = await projects.get(input.projectId, signal);
    if (project.archived || !project.content.resources.some(link => link.kind === "training_run" && link.resourceId === input.jobId))
      throw new OpenPondTrainingProjectError(404, "This training run is unavailable in the selected Project.");
  }
  const headers = hostedApiAuthHeaders(access.token);
  headers.set("x-openpond-team-id", access.teamId);
  const client = createTrainingClient({ baseUrl: access.apiBaseUrl, headers,
    fetch: async (url, init) => {
      signal?.throwIfAborted();
      if (!await access.isCurrent(init?.method === "POST")) throw new DesktopCatalogAccessError();
      const timeout = AbortSignal.timeout(20_000);
      return fetch(url, { ...init, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    },
  });
  function verify(job: Awaited<ReturnType<typeof client.getJob>>) {
    if (job.id !== input.jobId || job.teamId !== input.teamId || job.modelProjectId !== input.modelProjectId ||
        job.submissionHash !== input.submissionHash)
      throw new OpenPondTrainingProjectError(404, "Training job differs from the reviewed execution.");
    return job;
  }
  const job = verify(await client.getJob(input.jobId));
  if (!await access.isCurrent(false)) throw new DesktopCatalogAccessError();
  if (["cancelling", "cancelled", "succeeded", "failed"].includes(job.state)) return job;
  if (job.version !== input.expectedVersion)
    throw new OpenPondTrainingApiError(409, {
      schemaVersion: "openpond.trainingApiError.v2", code: "stale_version", retryable: false,
      message: "The training job changed. Review its current state before requesting Stop again.", requestId: null, details: {},
    });
  const stopped = verify(await client.cancelJob(job.id, job.version));
  if (!await access.isCurrent(false)) throw new DesktopCatalogAccessError();
  return stopped;
}
