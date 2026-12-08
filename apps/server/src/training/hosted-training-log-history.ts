import { contentHash } from "@openpond/harness";
import { createTrainingClient, OpenPondProtocolError, OpenPondTrainingApiError } from "openpond-sdk/training";
import { OpenPondTrainingProjectClient, OpenPondTrainingProjectError } from "openpond-sdk/training-projects";
import { z } from "zod";
import type { createCurrentWorkspaceIdentity } from "../human-review/current-workspace-identity.js";
import { hostedApiAuthHeaders } from "../openpond/hosted-api-access.js";
import { DesktopCatalogAccessError } from "./desktop-catalog-cache.js";

const Hash = z.string().regex(/^[a-f0-9]{64}$/);
const Offset = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(1_000_001));
const Version = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative());
const Request = z.object({
  teamId: z.string().trim().min(1).max(240),
  actorId: z.string().trim().min(1).max(240),
  projectId: z.string().trim().min(1).max(240).optional(),
  jobId: z.string().trim().min(1).max(200),
  modelProjectId: z.string().trim().min(1).max(240),
  manifestHash: Hash,
  after: Offset.optional(),
  version: Version.optional(),
  anchorHash: Hash.optional(),
}).strict().refine(({ after, version, anchorHash }) => after === undefined
  ? version === undefined && anchorHash === undefined
  : version !== undefined && anchorHash !== undefined);

const pageSize = 50;

function historyChanged() {
  return new OpenPondTrainingApiError(409, {
    schemaVersion: "openpond.trainingApiError.v2",
    code: "training_log_history_changed",
    message: "The retained log order may have changed. Restart history to read it again.",
    retryable: false, requestId: null, details: {},
  });
}

export async function readHostedTrainingLogHistory(
  raw: unknown,
  catalogAccess: ReturnType<typeof createCurrentWorkspaceIdentity>["catalogAccess"] | undefined,
  signal?: AbortSignal,
) {
  const request = Request.safeParse(raw);
  if (!request.success) throw new OpenPondProtocolError("training_log_history_request_invalid", "The log history request is invalid.");
  const input = request.data;
  const timeout = AbortSignal.timeout(20_000);
  const readSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  readSignal.throwIfAborted();
  const access = await catalogAccess?.();
  if (!access || access.teamId !== input.teamId || access.actorId !== input.actorId) throw new DesktopCatalogAccessError();
  const checkProject = async () => {
    if (!input.projectId) return;
    const projects = new OpenPondTrainingProjectClient({ baseUrl: access.apiBaseUrl, apiKey: access.token, teamId: access.teamId });
    const project = await projects.get(input.projectId, readSignal);
    if (project.archived || !project.content.resources.some(link => link.kind === "training_run" && link.resourceId === input.jobId)) {
      throw new OpenPondTrainingProjectError(404, "This training run is unavailable in the selected Project.");
    }
  };
  await checkProject();
  const headers = hostedApiAuthHeaders(access.token);
  headers.set("x-openpond-team-id", access.teamId);
  const client = createTrainingClient({
    baseUrl: access.apiBaseUrl, headers,
    fetch: async (url, init) => {
      readSignal.throwIfAborted();
      if (!await access.isCurrent(false)) throw new DesktopCatalogAccessError();
      return fetch(url, { ...init, redirect: "error", signal: readSignal });
    },
  });
  const job = await client.getJob(input.jobId);
  if (job.id !== input.jobId || job.teamId !== input.teamId || job.modelProjectId !== input.modelProjectId ||
      job.submissionHash !== input.manifestHash) throw new OpenPondTrainingProjectError(404, "Training history differs from the selected run.");
  if (input.version !== undefined && job.version !== input.version) throw historyChanged();

  // The upstream order can change while a job is active. Read the previous
  // boundary again before accepting the next window, without combining it
  // with the separate recent snapshot.
  const offset = input.after ?? 0;
  const page = await client.logsPage(input.jobId, { after: offset ? offset - 1 : 0, limit: offset ? pageSize + 1 : pageSize });
  readSignal.throwIfAborted();
  if (input.projectId && !await access.isCurrent(false)) throw new DesktopCatalogAccessError();
  await checkProject();
  if (!await access.isCurrent(true)) throw new DesktopCatalogAccessError();
  readSignal.throwIfAborted();
  if (offset && (!page.items[0] || contentHash(page.items[0]) !== input.anchorHash)) throw historyChanged();
  const items = offset ? page.items.slice(1) : page.items;
  const last = items.at(-1);
  const next = last && page.nextOffset && page.nextOffset <= 1_000_001
    ? { after: page.nextOffset, version: job.version, anchorHash: contentHash(last) } : null;
  return { items, next };
}
