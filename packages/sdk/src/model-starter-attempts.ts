import { deferredStrictObject } from "@openpond/harness/common";
import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import {ClaudeCodeRuntimeSchema} from "./claude-code-runtime.js";
import {CodexExperimentRuntimeSchema} from "./codex-experiment-runtime.js";
import { z } from "zod";
import { EvaluationProjectContextSchema, EvaluationMessagesSchema } from "./evaluation-project-context.js";
export { EvaluationProjectContextSchema, EvaluationMessagesSchema, type EvaluationProjectContext } from "./evaluation-project-context.js";
import { RewardCompositionSchema } from "@openpond/evals/rewards";
import { TaskGradeSchema } from "@openpond/evals/graders";
import { TaskSplitSchema } from "@openpond/evals/tasksets";
import { ExperimentAttemptGradeSchema } from "./experiment-grading-contracts.js";
import { ModelProjectVersionedRefSchema, ModelProjectBaseModelSchema } from "./model-projects.js";
import { canonicalJson, canonicalSha256 } from "./protocol.js";
import { StandaloneHarnessExperimentSourceSchema, NativeHarnessExperimentEvidenceSchema } from "@openpond/evals/experiments";
import { contentHash } from "@openpond/harness";

const IdSchema = z.string().trim().min(1).max(200);
const HashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const LocalSftBenchmarkRuntimeSchema = deferredStrictObject(() => ({
  providerId: z.literal("local-sft-adapter"),
  configurationHash: HashSchema,
  projectId: IdSchema,
  versionId: IdSchema,
  artifactId: IdSchema,
  bundleHash: HashSchema,
  device: z.enum(["cpu", "cuda"]),
  requestTimeoutMs: z.number().int().min(1000).max(300000),
}));
export const ModelStarterAttemptPolicySchema = z.discriminatedUnion("kind", [
  deferredStrictObject(() => ({ kind: z.literal("hosted_chat"), modelId: IdSchema, localRuntime:z.union([z.object({providerId:z.literal("custom-openai-compatible"),configurationHash:HashSchema,maximumRequestCostUsd:z.number().finite().positive().max(10000),requestTimeoutMs:z.number().int().min(1000).max(300000)}).strict(),ClaudeCodeRuntimeSchema,CodexExperimentRuntimeSchema,LocalSftBenchmarkRuntimeSchema]).optional(), candidate: z.object({ artifactId: IdSchema, contentHash: HashSchema, preparationId: IdSchema, dispatchId: IdSchema, baseProfileId: IdSchema, workerImageDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).strict().optional(), harness: StandaloneHarnessExperimentSourceSchema.optional(), messages: EvaluationMessagesSchema.optional(), maxOutputTokens: z.number().int().min(1).max(1_000_000).default(100_000), temperature: z.number().min(0).max(2).default(0), topP: z.number().gt(0).max(1).default(1) })),
  deferredStrictObject(() => ({ kind: z.literal("fixture"), fixtureId: IdSchema })),
]);
/** The server resolves task input, private state, verifier and fixture script.
 * A caller can select releases, but cannot submit replacement execution bytes. */
export const ModelStarterAttemptRequestSchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.modelStarterAttemptRequest.v1"),
  operationId: IdSchema, teamId: IdSchema, modelProjectId: IdSchema.nullable(),
  project: EvaluationProjectContextSchema.optional(),
  taskset: ModelProjectVersionedRefSchema, taskId: IdSchema,
  environmentSeed: z.number().int().min(0).max(2_147_483_647).default(0),
  policy: ModelStarterAttemptPolicySchema,
}));
export type ModelStarterAttemptRequest = z.infer<typeof ModelStarterAttemptRequestSchema>;
export const ModelStarterAttemptChoicesQuerySchema = deferredStrictObject(() => ({ modelProjectId: IdSchema.nullable(), taskset: ModelProjectVersionedRefSchema, afterTaskId: IdSchema.optional(), limit: z.number().int().min(1).max(100).default(25) }));
export const ModelStarterAttemptChoicesSchema = deferredStrictObject(() => ({
  modelProjectId: IdSchema.nullable(), taskset: ModelProjectVersionedRefSchema, available: z.boolean(), unavailableReason: z.string().max(1_000).nullable(),
  models: z.array(z.object({ id: IdSchema, name: z.string().max(500), maximumOutputTokens: z.number().int().min(1).max(1_000_000).optional(), baseModel: ModelProjectBaseModelSchema.nullable().optional() }).strict()).max(200),
  tasks: z.array(z.object({ id: IdSchema, split: TaskSplitSchema, inputPreview: z.string().max(500), fixtures: z.array(z.object({ id: IdSchema, label: z.string().max(200) }).strict()).max(1_000) }).strict()).max(100),
  nextCursor: IdSchema.nullable(),
}));
export const ModelStarterAttemptSummarySchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.modelStarterAttemptSummary.v1"),
  id: IdSchema, revision: z.number().int().positive(), request: ModelStarterAttemptRequestSchema,
  status: z.enum(["queued", "running", "cancelling", "completed", "failed", "cancelled"]),
  policySnapshot: z.object({ modelId: IdSchema, provider: IdSchema, upstreamModelId: z.string().min(1).max(500), configurationHash: HashSchema }).strict().nullable(),
  createdAt: z.iso.datetime(), startedAt: z.iso.datetime().nullable(), completedAt: z.iso.datetime().nullable(),
  cleanupComplete: z.boolean(), resultAvailable: z.boolean(), score: z.number().min(0).max(1).nullable(),
  gradingStatus: z.enum(["not_started", "pending", "scored", "unscorable", "not_configured"]).default("not_started"),
  passed: z.boolean().nullable(), outputPreview: z.string().max(500).nullable(),
  error: z.object({ code: IdSchema, message: z.string().max(2_000) }).strict().nullable(),
})).superRefine((value, context) => {
  if ((value.request.policy.kind === "fixture") !== (value.policySnapshot === null)) context.addIssue({ code: "custom", path: ["policySnapshot"], message: "Fixture execution must not claim a model identity." });
  if (value.status === "completed" && (!value.cleanupComplete || !value.resultAvailable || !value.completedAt)) context.addIssue({ code: "custom", message: "Completed attempts require retained results and confirmed cleanup." });
});
export type ModelStarterAttemptSummary = z.infer<typeof ModelStarterAttemptSummarySchema>;
export const ModelStarterAttemptListQuerySchema = deferredStrictObject(() => ({ modelProjectId: IdSchema, afterId: IdSchema.optional(), limit: z.number().int().min(1).max(100).default(25) }));
export const ModelStarterAttemptPageSchema = deferredStrictObject(() => ({ items: z.array(ModelStarterAttemptSummarySchema).max(100), nextCursor: IdSchema.nullable() }));
export const ModelStarterAttemptResultSchema = deferredStrictObject(() => ({
  schemaVersion: z.literal("openpond.modelStarterAttemptResult.v1"),
  attempt: ModelStarterAttemptSummarySchema,
  output: z.string().max(1_048_576).nullable(),
  // Only model-facing messages, never the private environment snapshot.
  messages: z.array(z.record(z.string(), z.unknown())).max(4_002),
  composition: RewardCompositionSchema.nullable(),
  // Ordinary Tasksets have no Reward binding. Absence preserves the hash of
  // already retained v1 results; new producers explicitly return null or a grade.
  grade: TaskGradeSchema.nullable().optional(),
  experimentGrade: ExperimentAttemptGradeSchema.nullable().optional(),
  environment: z.object({ status: z.enum(["completed", "budget_exhausted", "cancelled", "timed_out", "policy_failure", "environment_failure"]), collected: z.boolean(), definition: ModelProjectVersionedRefSchema, initialStateHash: HashSchema.nullable(), finalStateHash: HashSchema.nullable(), attemptHash: HashSchema }).strict(),
  native: NativeHarnessExperimentEvidenceSchema.optional(),
  providerRequestIds: z.array(IdSchema).max(1_001),
  contentHash: HashSchema,
})).superRefine((value, context) => {
  const source = value.attempt.request.policy.kind === "hosted_chat" ? value.attempt.request.policy.harness : undefined;
  if (Boolean(source) !== Boolean(value.native))
    context.addIssue({ code: "custom", path: ["native"], message: "Standalone Harness results require their exact native evidence." });
  if (value.native && (!source || contentHash(source) !== contentHash(value.native.source)
    || value.native.modelConfigurationHash !== value.attempt.policySnapshot?.configurationHash
    || value.environment.initialStateHash !== null || value.environment.finalStateHash !== null
    || (value.environment.status === "completed" && (!value.environment.collected || value.output === null
      || value.native.partialOutputAvailable || value.native.outputHash !== contentHash(value.output)))))
    context.addIssue({ code: "custom", path: ["native"], message: "Native evidence differs from the admitted source, model or output." });
  if (value.experimentGrade) {
    if (value.grade || value.composition) context.addIssue({ code: "custom", message: "Selected Experiment grading cannot claim another grade population." });
    if (!["completed", "failed"].includes(value.attempt.status) || !value.attempt.resultAvailable || value.attempt.score !== value.experimentGrade.score
      || value.attempt.gradingStatus !== value.experimentGrade.gradingStatus || value.attempt.passed !== (value.experimentGrade.score === null ? null : value.experimentGrade.passed))
      context.addIssue({ code: "custom", message: "Experiment grading differs from its retained attempt summary." });
  }
  if (!value.grade) return;
  if (value.composition) context.addIssue({ code: "custom", path: ["grade"], message: "An ordinary grade cannot also claim a Reward composition." });
  if (!["completed", "failed"].includes(value.attempt.status) || !value.attempt.resultAvailable || value.attempt.score !== value.grade.score || value.attempt.gradingStatus !== value.grade.gradingStatus || value.attempt.passed !== (value.grade.score === null ? null : value.grade.passed)) context.addIssue({ code: "custom", path: ["grade"], message: "Ordinary grade differs from its terminal attempt summary." });
});
export type ModelStarterAttemptResult = z.infer<typeof ModelStarterAttemptResultSchema>;

export class OpenPondModelStarterAttemptError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); this.name = "OpenPondModelStarterAttemptError"; }
}

export class OpenPondModelStarterAttemptsClient {
  readonly #options: { baseUrl: string; apiKey: string; teamId: string; fetch?: typeof globalThis.fetch };
  constructor(options: { baseUrl?: string; apiKey: string; teamId: string; fetch?: typeof globalThis.fetch }) {
    const url = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL);
    if (!options.apiKey.trim() || !options.teamId.trim() || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Starter attempts require an HTTP(S) endpoint and workspace credentials.");
    this.#options = { ...options, baseUrl: url.toString().replace(/\/+$/, "") };
  }
  async create(value: z.input<typeof ModelStarterAttemptRequestSchema>, options: { signal?: AbortSignal } = {}) {
    const request = ModelStarterAttemptRequestSchema.parse(value);
    if (request.teamId !== this.#options.teamId) throw new Error("Attempt belongs to another workspace.");
    const result = this.#summary(await this.#request("", "POST", request, options.signal));
    if (canonicalJson(result.request) !== canonicalJson(request)) throw new OpenPondModelStarterAttemptError(502, "attempt_request_mismatch", "Attempt receipt differs from the submitted request.");
    return result;
  }
  async get(id: string, options: { signal?: AbortSignal } = {}) { return this.#summary(await this.#request(`/${encodeURIComponent(IdSchema.parse(id))}`, "GET", undefined, options.signal), id); }
  async choices(value: z.input<typeof ModelStarterAttemptChoicesQuerySchema>, options: { signal?: AbortSignal } = {}) {
    const query = ModelStarterAttemptChoicesQuerySchema.parse(value);
    const params = new URLSearchParams({ ...(query.modelProjectId ? { modelProjectId: query.modelProjectId } : {}), tasksetId: query.taskset.id, revision: String(query.taskset.revision), contentHash: query.taskset.contentHash, limit: String(query.limit) });
    if (query.afterTaskId) params.set("afterTaskId", query.afterTaskId);
    const result = ModelStarterAttemptChoicesSchema.parse(await this.#request(`/choices?${params}`, "GET", undefined, options.signal));
    if (result.modelProjectId !== query.modelProjectId || canonicalJson(result.taskset) !== canonicalJson(query.taskset) || result.tasks.length > query.limit || new Set(result.tasks.map(task => task.id)).size !== result.tasks.length) throw new OpenPondModelStarterAttemptError(502, "attempt_choices_mismatch", "Attempt choices differ from the selected model or Taskset.");
    return result;
  }
  async cancel(id: string, options: { signal?: AbortSignal } = {}) { return this.#summary(await this.#request(`/${encodeURIComponent(IdSchema.parse(id))}/cancel`, "POST", undefined, options.signal), id); }
  async result(id: string, options: { signal?: AbortSignal } = {}) {
    const value = ModelStarterAttemptResultSchema.parse(await this.#request(`/${encodeURIComponent(IdSchema.parse(id))}/result`, "GET", undefined, options.signal));
    this.#summary(value.attempt, id);
    const { contentHash, ...content } = value;
    if (!value.attempt.resultAvailable || await canonicalSha256(content) !== contentHash) throw new OpenPondModelStarterAttemptError(502, "attempt_result_integrity", "Attempt result integrity failed.");
    return value;
  }
  async list(value: z.input<typeof ModelStarterAttemptListQuerySchema>, options: { signal?: AbortSignal } = {}) {
    const query = ModelStarterAttemptListQuerySchema.parse(value);
    const params = new URLSearchParams({ modelProjectId: query.modelProjectId, limit: String(query.limit) });
    if (query.afterId) params.set("afterId", query.afterId);
    const page = ModelStarterAttemptPageSchema.parse(await this.#request(`?${params}`, "GET", undefined, options.signal));
    if (page.items.length > query.limit || new Set(page.items.map(item => item.id)).size !== page.items.length || page.items.some(item => this.#summary(item).request.modelProjectId !== query.modelProjectId)) throw new OpenPondModelStarterAttemptError(502, "attempt_page_mismatch", "Attempt page differs from the selected model.");
    return page;
  }
  #summary(value: unknown, id?: string): ModelStarterAttemptSummary {
    const result = ModelStarterAttemptSummarySchema.parse(value);
    if (result.request.teamId !== this.#options.teamId || (id && result.id !== id)) throw new OpenPondModelStarterAttemptError(502, "attempt_identity_mismatch", "Attempt receipt belongs to another identity or workspace.");
    return result;
  }
  async #request(path: string, method: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    const response = await (this.#options.fetch ?? globalThis.fetch)(`${this.#options.baseUrl}/v1/model-starter-attempts${path}`, { method, headers: { Authorization: `Bearer ${this.#options.apiKey}`, "X-OpenPond-Team-Id": this.#options.teamId, "Content-Type": "application/json", Accept: "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: "error" });
    const reader = response.body?.getReader();
    if (!reader) throw new OpenPondModelStarterAttemptError(response.status, "attempt_empty_response", "Attempt response was empty.");
    let bytes = 0; let text = ""; const decoder = new TextDecoder();
    try {
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 16_777_216) throw new OpenPondModelStarterAttemptError(502, "attempt_response_too_large", "Attempt response exceeded its byte limit.");
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally { await reader.cancel(); reader.releaseLock(); }
    const value: unknown = JSON.parse(text);
    if (!response.ok) {
      const error = z.object({ code: IdSchema, message: z.string().max(2_000) }).safeParse(value);
      throw new OpenPondModelStarterAttemptError(response.status, error.success ? error.data.code : "attempt_request_failed", error.success ? error.data.message : "Attempt request failed.");
    }
    return value;
  }
}
