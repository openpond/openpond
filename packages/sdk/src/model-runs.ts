import { z } from "zod";
import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import { OpenPondProtocolError, readBoundedJsonResponse } from "./protocol.js";

const id = z.string().trim().min(1).max(256);
const timestamp = z.iso.datetime({ offset: true });
const status = z.enum(["queued", "running", "cancelling", "succeeded", "failed", "cancelled", "unknown"]);
const count = z.number().int().nonnegative().nullable();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const cursor = z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/);
const filters = z.strictObject({
  requestId: id.optional(), projectId: id.optional(), modelProjectId: id.optional(),
  modelId: z.string().trim().min(1).max(500).optional(), versionHash: hash.optional(),
  status: status.or(z.literal("active")).optional(),
  since: timestamp.optional(), until: timestamp.optional(),
  limit: z.number().int().min(1).max(100).optional(), cursor: cursor.optional(),
});
const run = z.object({
  kind: z.literal("inference"), requestId: id, actorUserId: id,
  actorName: z.string().nullable().optional(),
  viewerAccess: z.enum(["creator", "shared"]),
  modelId: z.string().min(1), modelName: z.string(), modelProjectId: id.nullable(),
  versionHash: hash.nullable(), servingMode: z.enum(["serverless", "deployment"]).nullable(),
  status, createdAt: timestamp, submittedAt: timestamp.nullable(), completedAt: timestamp.nullable(),
  providerExecutionMs: count, failureCode: z.string().nullable(), hostedTurnId: id.nullable(),
  outputRetained: z.boolean(),
  usage: z.object({ inputTokens: count, outputTokens: count, totalTokens: count }).nullable(),
});
const page = z.object({
  schemaVersion: z.literal("openpond.modelRuns.v1"), teamId: id,
  runs: z.array(run).max(100), nextCursor: cursor.nullable(),
});
export type HostedInferenceRun = z.infer<typeof run>;
export type ModelRunsPage = z.infer<typeof page>;
export type ModelRunFilters = z.input<typeof filters>;

/** List authorized inference summaries without fetching or replaying a completion. */
export async function listModelRuns(connection: {
  apiKey: string; baseUrl?: string; teamId: string; fetch?: typeof fetch;
}, query: ModelRunFilters = {}, signal?: AbortSignal): Promise<ModelRunsPage> {
  const url = new URL(connection.baseUrl ?? DEFAULT_API_BASE_URL);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) throw new Error("Provide a clean OpenPond API origin.");
  const teamId = z.string().regex(/^[A-Za-z0-9_-]{3,191}$/).parse(connection.teamId);
  if (!connection.apiKey.trim()) throw new Error("OpenPond authentication is required.");
  url.pathname = "/v1/model-runs";
  for (const [key, value] of Object.entries(filters.parse(query))) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const timeout = AbortSignal.timeout(30_000);
  const response = await (connection.fetch ?? fetch)(url, {
    method: "GET", redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { authorization: `Bearer ${connection.apiKey}`, "x-openpond-team-id": teamId, accept: "application/json" },
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new OpenPondProtocolError("model_runs_unavailable", `Hosted model history unavailable (HTTP ${response.status}).`);
  }
  const parsed = page.safeParse(await readBoundedJsonResponse(response, 2_097_152, "Hosted model history"));
  if (!parsed.success || parsed.data.teamId !== teamId ||
      parsed.data.runs.some(row => query.requestId && row.requestId !== query.requestId)) {
    throw new OpenPondProtocolError("model_runs_invalid", "Invalid model history for this workspace.");
  }
  return parsed.data;
}
