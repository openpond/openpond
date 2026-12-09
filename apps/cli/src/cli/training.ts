import {resolveOpenPondHome, storagePaths} from "@openpond/persistence";
import { readFile } from "node:fs/promises";
import { request as requestHttp } from "node:http";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { createModelProjectSaveRequest, ModelProjectEditableSchema, ModelProjectBaseModelSchema, type ModelProjectSaveRequest } from "openpond-sdk/model-projects";

import {
  optionString,
  parseBooleanOption,
  parseIntegerOption,
  parseNumberOption,
} from "./common/options";
import { resolveApiBaseUrlOption } from "./common/urls";

export const DEFAULT_LOCAL_TRAINING_API_URL = "http://127.0.0.1:17874";
// Training state and authored packages include private task and grader assets.
export const LOCAL_TRAINING_RESPONSE_LIMIT = 128 * 1024 * 1024;
const TERMINAL_STATUSES = new Set([
  "cancelled",
  "completed",
  "failed",
  "succeeded",
]);

export type TrainingCommandDependencies = {
  request?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
  confirm?: (message: string) => Promise<boolean>;
};

export async function runTrainingCommand(
  options: Record<string, string | boolean>,
  rest: string[],
  dependencies: TrainingCommandDependencies = {},
): Promise<void> {
  const subcommand = rest[0];
  if (subcommand === "preview-model" || subcommand === "create-model") {
    return (await import("./training-model-setup")).runTrainingModelSetup(options, rest);
  }
  if (subcommand === "schema") {
    if (rest.length > 2) throw new Error("Use training schema [public-schema-name].");
    return (await import("./request-schemas")).runRequestSchemaCommand("training", rest[1]);
  }
  if (subcommand === "estimate") {
    await (await import("./training-hosted")).runHostedTrainingCommand(options, ["hosted-estimate-model", ...rest.slice(1)]);
    return;
  }
  if (subcommand === "start" && optionString(options, "teamId")) {
    await (await import("./training-hosted")).runHostedTrainingCommand(options, ["hosted-start-model", ...rest.slice(1)]);
    return;
  }
  if (subcommand?.startsWith("hosted-")) {
    await (await import("./training-hosted")).runHostedTrainingCommand(options, rest);
    return;
  }
  const id = rest[1];
  if (
    !subcommand ||
    ![
      "start",
      "status",
      "watch",
      "logs",
      "cancel",
      "resume",
      "artifacts",
      "benchmark",
      "create-project",
      "prepare-project",
      "pull-project",
      "projects",
      "inspect-project",
    ].includes(
      subcommand,
    ) ||
    (!id && subcommand !== "projects")
  ) {
    throw new Error(
      "usage: training <projects|inspect-project|create-project|prepare-project|pull-project|start|status|watch|logs|cancel|resume|artifacts|benchmark> [identifier]",
    );
  }
  if (rest.length > 2) {
    throw new Error(`training ${subcommand} accepts exactly one identifier`);
  }
  if (subcommand === "projects" && id) throw new Error("training projects does not accept an identifier; use inspect-project <id>.");
  const pullProfileId = subcommand === "pull-project" ? optionString(options, "profile") : null;
  if (subcommand === "pull-project" && !pullProfileId) throw new Error("training pull-project requires --profile <local-profile-id>.");

  const baseUrl =
    resolveApiBaseUrlOption(options) ??
    process.env.OPENPOND_LOCAL_API_URL?.replace(/\/$/, "") ??
    DEFAULT_LOCAL_TRAINING_API_URL;
  if (["pull-project", "projects", "inspect-project", "prepare-project"].includes(subcommand)) {
    const origin = new URL(baseUrl);
    if (origin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") {
      throw new Error(`training ${subcommand} uses the local app's HTTP loopback API; the app resolves its signed-in hosted account.`);
    }
  }
  const client = new TrainingApiClient({
    baseUrl,
    request:
      dependencies.request ??
      await createLocalAuthenticatedRequest(baseUrl, {
        maximumResponseBytes: LOCAL_TRAINING_RESPONSE_LIMIT,
        // Pull verifies and persists an immutable source package (up to 64 MiB)
        // and imports hosted run evidence before returning its receipt.
        timeoutMs: subcommand === "pull-project" ? 300_000 : 60_000,
      }),
  });
  const json = parseBooleanOption(options.json);

  if (subcommand === "projects" || subcommand === "inspect-project") {
    printResult(await client.inspectProjects(subcommand === "inspect-project" ? id : undefined, optionString(options, "profile") ?? undefined), json);
    return;
  }
  if (!id) throw new Error(`training ${subcommand} requires an identifier.`);

  if (subcommand === "pull-project") {
    const snapshotFile = optionString(options, "snapshotFile");
    const bytes = snapshotFile ? await readFile(snapshotFile) : null;
    if (bytes && bytes.byteLength > 64 * 1024 * 1024) throw new Error("Model pull snapshot exceeds 64 MiB.");
    const snapshot: unknown = bytes ? JSON.parse(bytes.toString("utf8")) : undefined;
    printResult(await client.pullHostedProject(id, pullProfileId!, snapshot), json);
    return;
  }

  if (subcommand === "create-project") {
    const project = await createManagedModelProject({
      client,
      options,
      tasksetId: id,
    });
    printResult(project, json);
    return;
  }
  if (subcommand === "prepare-project") {
    await (await import("./training-project-preparation")).runProjectPreparation(client, id, options);
    return;
  }

  if (subcommand === "benchmark") {
    await startHarnessRefinerBenchmark({
      client,
      modelId: id,
      options,
      json,
      sleep: dependencies.sleep,
    });
    return;
  }

  if (subcommand === "resume") {
    const run = await client.modelRun(id, "resume", "POST");
    printResult(run, json);
    await watchTraining({
      client,
      runId: id,
      json,
      intervalMs: parseIntegerOption(options.intervalMs, "interval-ms") ?? 2_000,
      sleep: dependencies.sleep,
    });
    return;
  }

  if (subcommand === "start") {
    await startTraining({
      client,
      dependencies,
      json,
      modelRunId: id,
      options,
    });
    return;
  }
  if (subcommand === "watch") {
    await watchTraining({
      client,
      runId: id,
      json,
      intervalMs:
        parseIntegerOption(options.intervalMs, "interval-ms") ?? 2_000,
      sleep: dependencies.sleep,
    });
    return;
  }

  const endpoint = subcommand === "status"
    ? "status"
    : subcommand === "logs"
      ? "logs"
      : subcommand === "artifacts"
        ? "artifacts"
        : "cancel";
  const result = await client.modelRun(
    id,
    endpoint,
    subcommand === "cancel" ? "POST" : "GET",
  );
  printResult(result, json);
}

export async function createLocalAuthenticatedRequest(
  baseUrl: string,
  options: { maximumResponseBytes?: number; timeoutMs?: number } = {},
): Promise<typeof fetch> {
  const url = new URL(baseUrl);
  if (
    url.protocol !== "http:"
    || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    return fetch;
  }
  const token = (await readFile(storagePaths(resolveOpenPondHome()).token, "utf8")).trim();
  if (!token) {
    throw new Error("OpenPond local capability token is empty.");
  }
  const maximumResponseBytes = options.maximumResponseBytes ?? 8_388_608;
  const timeoutMs = options.timeoutMs ?? 60_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 86_400_000) {
    throw new Error("Local request timeout must be between one millisecond and one day.");
  }
  return (async (
    resource: string | URL | Request,
    init: RequestInit = {},
  ) => {
    const target =
      resource instanceof Request
        ? new URL(resource.url)
        : new URL(String(resource));
    if (target.origin !== url.origin || target.username || target.password)
      throw new Error("Local capability requests must remain on the selected server origin.");
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    const nodeHeaders: Record<string, string> = {};
    headers.forEach((value, name) => {
      nodeHeaders[name] = value;
    });
    const requestSignal = init.signal ? AbortSignal.any([init.signal,AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    return new Promise<Response>((resolve, reject) => {
      let settled = false;
      const request = requestHttp(
        target,
        {
          method: init.method ?? "GET",
          headers: nodeHeaders,
        },
        (response) => {
          const chunks: Buffer[] = [];
          let responseBytes = 0;
          response.on("data", (chunk: Buffer) => {
            responseBytes += chunk.byteLength;
            if (responseBytes > maximumResponseBytes) {
              response.destroy(new Error(`Local response exceeds ${maximumResponseBytes} bytes.`));
              return;
            }
            chunks.push(chunk);
          });
          response.once("error", rejectOnce);
          response.once("end", () => {
            if (settled) return;
            settled = true;
            const responseHeaders = new Headers();
            for (const [name, value] of Object.entries(response.headers)) {
              if (Array.isArray(value)) {
                for (const item of value) responseHeaders.append(name, item);
              } else if (value !== undefined) {
                responseHeaders.set(name, value);
              }
            }
            resolve(
              new Response(new Uint8Array(Buffer.concat(chunks)), {
                status: response.statusCode ?? 500,
                statusText: response.statusMessage,
                headers: responseHeaders,
              }),
            );
          });
        },
      );
      const rejectOnce = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      request.once("error", rejectOnce);
      if (requestSignal) {
        const abort = () =>
          request.destroy(
            requestSignal.reason instanceof Error
              ? requestSignal.reason
              : new Error("Training API request aborted."),
          );
        if (requestSignal.aborted) abort();
        else requestSignal.addEventListener("abort", abort, { once: true });
      }
      if (init.body !== undefined && init.body !== null) {
        if (
          typeof init.body !== "string"
          && !(init.body instanceof Uint8Array)
        ) {
          request.destroy(
            new Error("Local Training API supports string or byte request bodies."),
          );
          return;
        }
        request.write(init.body);
      }
      request.end();
    });
  }) as typeof fetch;
}

export class TrainingApiClient {
  readonly baseUrl: string;
  readonly request: typeof fetch;

  constructor(input: { baseUrl: string; request?: typeof fetch }) {
    this.baseUrl = input.baseUrl.replace(/\/$/, "");
    this.request = input.request ?? fetch;
  }

  async modelRun(
    id: string,
    action: "status" | "logs" | "artifacts" | "cancel" | "resume",
    method: "GET" | "POST",
    body?: unknown,
  ): Promise<unknown> {
    const result = await this.json(
      `/v1/training/model-runs/${encodeURIComponent(id)}/${action}`,
      method,
      body,
    );
    await this.attachTraining({modelRunId:id});
    return result;
  }

  prepareModelProject(id: string, body: unknown): Promise<unknown> {
    return this.json(
      `/v1/training/model-projects/${encodeURIComponent(id)}/training/prepare`,
      "POST",
      body,
    );
  }

  async startModelProject(id: string, body: unknown, chatSummary = false): Promise<unknown> {
    const result = await this.json(
      `/v1/training/model-projects/${encodeURIComponent(id)}/training/start`,
      "POST",
      body,
    );
    const job = result && typeof result === "object" && "job" in result ? result.job : null;
    if (job && typeof job === "object" && "id" in job && typeof job.id === "string") await this.attachTraining({jobId:job.id,...(chatSummary ? {chatSummary:true} : {})});
    return result;
  }

  private async attachTraining(reference: {jobId?:string;modelRunId?:string;chatSummary?:boolean}): Promise<void> {
    const invocationToken = process.env.OPENPOND_CHAT_INVOCATION;
    if (!invocationToken) return;
    try {
      await this.json("/v1/chat-experiments","POST",{action:"attach_training",payload:reference,invocationToken});
    } catch (error) {
      // The owner already accepted the operation. Preserve that success so a
      // failed chat projection never invites resubmission of a paid job.
      console.error(`Training operation succeeded, but chat attachment failed: ${error instanceof Error ? error.message : String(error)}. Inspect the saved job to retry attachment; do not submit it again.`);
    }
  }

  trainingState(profileId?: string): Promise<unknown> {
    const scope = profileId ? `?profileId=${encodeURIComponent(profileId)}` : "";
    return this.json(`/v1/training${scope}`, "GET");
  }

  inspectProjects(modelId?: string, profileId?: string): Promise<unknown> {
    const scope = profileId ? `?profileId=${encodeURIComponent(profileId)}` : "";
    return this.json(`/v1/training/model-projects${modelId ? `/${encodeURIComponent(modelId)}` : ""}${scope}`, "GET");
  }

  pullHostedProject(hostedProjectId: string, profileId: string, snapshot?: unknown): Promise<unknown> {
    return this.json(`/v1/training/hosted-model-projects/${encodeURIComponent(hostedProjectId)}/pull`, "POST", { profileId, ...(snapshot !== undefined ? { snapshot } : {}) });
  }

  startHarnessRefinerBenchmark(modelId: string, body: unknown): Promise<unknown> {
    return this.json(
      `/v1/training/models/${encodeURIComponent(modelId)}/harness-refiner-benchmark`,
      "POST",
      body,
    );
  }

  importTasksetDraftPackage(body: {
    packagePath: string;
    profileId: string;
  }): Promise<unknown> {
    return this.json("/v1/training/taskset-drafts/import", "POST", body);
  }

  publishTasksetDraft(draftId: string, modelId: string | null): Promise<unknown> {
    return this.json(
      `/v1/training/taskset-drafts/${encodeURIComponent(draftId)}/publish`,
      "POST",
      modelId ? { modelId } : {},
    );
  }

  tasksetReadiness(tasksetId: string): Promise<unknown> {
    return this.json("/v1/training/readiness", "POST", { tasksetId });
  }

  deleteTasksetDraft(draftId: string): Promise<unknown> {
    return this.json(
      `/v1/training/taskset-drafts/${encodeURIComponent(draftId)}`,
      "DELETE",
    );
  }

  saveModelProject(request: ModelProjectSaveRequest): Promise<unknown> {
    return this.json("/v1/training/models", "PUT", request);
  }

  prepareLocalModelProject(body: unknown, apply: boolean): Promise<unknown> {
    return this.json(`/v1/training/model-project-preparations/${apply ? "apply" : "prepare"}`, "POST", body);
  }

  private async json(
    pathname: string,
    method: "DELETE" | "GET" | "POST" | "PUT",
    body?: unknown,
  ): Promise<unknown> {
    const response = await this.request(`${this.baseUrl}${pathname}`, {
      method,
      headers: body === undefined
        ? { Accept: "application/json" }
        : {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }
    if (!response.ok) {
      const message =
        payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : `${response.status} ${response.statusText}`.trim();
      throw new Error(`Training API request failed: ${message}`);
    }
    return payload;
  }
}

async function startHarnessRefinerBenchmark(input: {
  client: TrainingApiClient;
  modelId: string;
  options: Record<string, string | boolean>;
  json: boolean;
  sleep?: (milliseconds: number) => Promise<void>;
}) {
  const state = await input.client.trainingState(optionString(input.options, "profile"));
  const project = modelProject(state, input.modelId);
  const providerId = optionString(input.options, "provider") || "openpond";
  const modelId = optionString(input.options, "model") || "openpond-chat";
  const effort = optionString(input.options, "reasoningEffort") || "high";
  const maximumSpendUsd = parseNumberOption(input.options.maxSpend, "max-spend") ?? 10;
  if (maximumSpendUsd <= 0) throw new Error("max-spend must be greater than zero");
  if (parseBooleanOption(input.options.detach)) {
    throw new Error("Harness Refiner benchmark runs must be watched to terminal state.");
  }
  const run = await input.client.startHarnessRefinerBenchmark(input.modelId, {
    profileId: project.profileId,
    model: { providerId, modelId },
    reasoningEffort: effort === "none" ? "none" : effort,
    maximumSpendUsd,
  });
  printResult(run, input.json);
  const runId = objectString(run, "id");
  if (!runId) throw new Error("Benchmark start did not return a Model Run id.");
  await watchTraining({
    client: input.client,
    runId,
    json: input.json,
    intervalMs: parseIntegerOption(input.options.intervalMs, "interval-ms") ?? 2_000,
    sleep: input.sleep,
  });
}

function modelProject(value: unknown, modelId: string): { profileId: string } {
  if (!value || typeof value !== "object" || !("modelProjects" in value)) {
    throw new Error("Training state did not include Models.");
  }
  const projects = Array.isArray(value.modelProjects) ? value.modelProjects : [];
  const project = projects.find(
    (candidate) =>
      candidate
      && typeof candidate === "object"
      && "id" in candidate
      && candidate.id === modelId,
  );
  const profileId = project && typeof project === "object"
    ? objectString(project, "profileId")
    : null;
  if (!profileId) throw new Error(`Model ${modelId} was not found.`);
  return { profileId };
}

function objectString(value: unknown, key: string): string | null {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" && candidate ? candidate : null;
}

async function createManagedModelProject(input: {
  client: TrainingApiClient;
  options: Record<string, string | boolean>;
  tasksetId: string;
}): Promise<unknown> {
  const recipePath = optionString(input.options, "recipe");
  if (!recipePath) {
    throw new Error("training create-project requires --recipe <versioned-recipe.json>");
  }
  const recipe = await readJsonObject(recipePath, "Training recipe");
  const selectedProfileId = optionString(input.options, "profile");
  const state = await input.client.trainingState(selectedProfileId);
  const taskset = trainingStateRecord(state, "tasksets", input.tasksetId, "Taskset");
  const profileId = selectedProfileId
    || objectString(taskset, "profileId");
  if (!profileId) {
    throw new Error(
      `The Taskset has no Profile id (received ${typeof taskset.profileId}: ${String(taskset.profileId)}).`,
    );
  }
  const tasksetProfileId = objectString(taskset, "profileId");
  if (tasksetProfileId !== profileId) {
    throw new Error(
      `Taskset ${input.tasksetId} belongs to Profile ${tasksetProfileId ?? "unknown"}, not ${profileId}.`,
    );
  }
  const projectId = optionString(input.options, "projectId")
    || `model_${randomUUID()}`;
  const scopedState = selectedProfileId ? state : await input.client.trainingState(profileId);
  const projects = trainingStateRecords(scopedState, "modelProjects");
  const existingProject = projects.find(
    (project) => objectString(project, "id") === projectId,
  );
  const rolloutPlacement = enumOption(
    input.options,
    "rolloutPlacement",
    ["local", "remote"] as const,
    "local",
  );
  const gpuPlacementObjective = enumOption(
    input.options,
    "gpuPlacementObjective",
    ["fast", "balanced", "economical"] as const,
    "balanced",
  );
  const runPreset = enumOption(
    input.options,
    "runPreset",
    ["small", "standard", "custom", "small_experiment"] as const,
    "custom",
  );
  const maximumSpendUsd = parseNumberOption(input.options.maxSpend, "max-spend") ?? null;
  if (maximumSpendUsd !== null && maximumSpendUsd < 0) {
    throw new Error("max-spend must be non-negative");
  }
  const retentionDays = parseIntegerOption(
    input.options.retentionDays,
    "retention-days",
  ) ?? null;
  if (retentionDays !== null && retentionDays < 0) {
    throw new Error("retention-days must be non-negative");
  }
  const contentHash = objectString(taskset, "contentHash");
  const revision = objectNumber(taskset, "revision");
  if (!contentHash || !revision || revision < 1) {
    throw new Error("The Taskset does not have an immutable published revision.");
  }
  const method = objectString(recipe, "method");
  if (!method) throw new Error("Training recipe must declare its method.");
  const baseModel = managedBasePreferenceFromRecipe(recipe);
  if (existingProject) {
    const existingSetup = objectRecord(existingProject, "trainingSetup");
    const existingTasksetRef = objectRecord(existingSetup, "tasksetRef");
    if (
      objectString(existingTasksetRef, "id") !== input.tasksetId
      || objectString(existingProject, "profileId") !== profileId
    ) {
      throw new Error(
        `Model Project ${projectId} already exists for a different Profile or Taskset.`,
      );
    }
    if (objectRecord(existingSetup, "baseModel")) {
      throw new Error(`Model Project ${projectId} already exists.`);
    }
    return input.client.saveModelProject(await createModelProjectSaveRequest(ModelProjectEditableSchema.parse({
      ...ModelProjectEditableSchema.strip().parse(existingProject),
      defaultBaseModel: baseModel,
      trainingSetup: {
        ...existingSetup,
        baseModel,
        recipe,
      },
    }), objectNumber(existingProject, "revision") ?? 1));
  }
  return input.client.saveModelProject(await createModelProjectSaveRequest(ModelProjectEditableSchema.parse({
    id: projectId,
    profileId,
    name: optionString(input.options, "name")
      || objectString(taskset, "name")
      || "Managed Model",
    objective: optionString(input.options, "objective")
      || objectString(taskset, "objective"),
    defaultBaseModel: baseModel,
    defaultDestinationId: optionString(input.options, "destination")
      || "openpond_managed",
    trainingSetup: {
      tasksetRef: { id: input.tasksetId, revision, contentHash },
      tasksetRelease: null,
      harnessRelease: null,
      baseModel,
      method,
      destinationId: optionString(input.options, "destination")
        || "openpond_managed",
      managedRolloutPlacement: rolloutPlacement,
      managedGpuPlacementObjective: gpuPlacementObjective,
      managedGpuRequirement: "any",
      runPreset,
      recipe,
      preferredMaximumSpendUsd: maximumSpendUsd,
      preferredRetentionDays: retentionDays,
    },
  }), 0));
}

function managedBasePreferenceFromRecipe(
  recipe: Record<string, unknown>,
): ReturnType<typeof ModelProjectBaseModelSchema.parse> {
  const recipeBase = objectRecord(recipe, "baseModel");
  const modelId = objectString(recipeBase, "id");
  const revision = objectString(recipeBase, "revision");
  const tokenizerRevision = objectString(recipeBase, "tokenizerRevision");
  const chatTemplateHash = objectString(recipeBase, "chatTemplateHash");
  if (!modelId || !revision || !tokenizerRevision || !chatTemplateHash) {
    throw new Error(
      "Managed GRPO recipe must pin baseModel id, revision, tokenizerRevision, and chatTemplateHash.",
    );
  }
  return ModelProjectBaseModelSchema.parse({
    schemaVersion: "openpond.baseModelPreference.v1",
    modelId,
    revision,
    tokenizerRevision,
    chatTemplateHash,
    modelAssetId: null,
    source: "managed",
  });
}

function trainingStateRecord(
  state: unknown,
  key: string,
  id: string,
  label: string,
): Record<string, unknown> {
  const match = trainingStateRecords(state, key).find(
    (candidate) => objectString(candidate, "id") === id,
  );
  if (!match) throw new Error(`${label} ${id} was not found.`);
  return match;
}

function trainingStateRecords(state: unknown, key: string): Record<string, unknown>[] {
  if (!state || typeof state !== "object" || !(key in state)) return [];
  const value = (state as Record<string, unknown>)[key];
  return Array.isArray(value)
    ? value.filter(
        (candidate): candidate is Record<string, unknown> =>
          Boolean(candidate) && typeof candidate === "object" && !Array.isArray(candidate),
      )
    : [];
}

function objectNumber(value: unknown, key: string): number | null {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "number" && Number.isFinite(candidate)
    ? candidate
    : null;
}

function objectRecord(
  value: unknown,
  key: string,
): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const candidate = (value as Record<string, unknown>)[key];
  return candidate && typeof candidate === "object" && !Array.isArray(candidate)
    ? candidate as Record<string, unknown>
    : null;
}

function enumOption<const Values extends readonly string[]>(
  options: Record<string, string | boolean>,
  key: string,
  values: Values,
  fallback: Values[number],
): Values[number] {
  const value = optionString(options, key) || fallback;
  if (!values.includes(value)) {
    throw new Error(`${key} must be one of ${values.join(", ")}`);
  }
  return value as Values[number];
}

async function readJsonObject(file: string, label: string): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new Error(
      `Could not read ${label} ${file}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

async function startTraining(input: {
  client: TrainingApiClient;
  dependencies: TrainingCommandDependencies;
  json: boolean;
  modelRunId: string;
  options: Record<string, string | boolean>;
}): Promise<void> {
  const maximumSpendUsd = parseNumberOption(
    input.options.maxSpend,
    "max-spend",
  ) ?? null;
  if (maximumSpendUsd !== null && maximumSpendUsd < 0) {
    throw new Error("max-spend must be non-negative");
  }
  const retentionDays =
    parseIntegerOption(input.options.retentionDays, "retention-days") ?? null;
  if (retentionDays !== null && retentionDays <= 0) {
    throw new Error("retention-days must be a positive integer");
  }
  const manifestPath = optionString(input.options, "manifest");
  const manifest = manifestPath
    ? await readManifest(manifestPath)
    : undefined;
  const comparisonSeriesEntryId = optionString(
    input.options,
    "comparisonSeriesEntry",
  ) || null;
  const controls = { maximumSpendUsd, retentionDays };
  const preparation = await input.client.prepareModelProject(
    input.modelRunId,
    controls,
  );
  if (!input.json) {
    console.log("Preparation:");
    console.log(JSON.stringify(preparation, null, 2));
  }

  const confirmed = parseBooleanOption(input.options.yes) ||
    await confirmStart(input.dependencies.confirm);
  if (!confirmed) {
    throw new Error("Training start cancelled.");
  }
  const result = await input.client.startModelProject(
    input.modelRunId,
    {
      ...controls,
      exportApproved: parseBooleanOption(input.options.exportApproved),
      manifest,
      comparisonSeriesEntryId,
    },
    parseBooleanOption(input.options.chatSummary),
  );
  printResult(result, input.json);
  if (parseBooleanOption(input.options.detach)) return;

  const runId = readRunId(result) ?? input.modelRunId;
  await watchTraining({
    client: input.client,
    runId,
    json: input.json,
    intervalMs: 2_000,
    sleep: input.dependencies.sleep,
  });
}

async function watchTraining(input: {
  client: TrainingApiClient;
  runId: string;
  json: boolean;
  intervalMs: number;
  sleep?: (milliseconds: number) => Promise<void>;
}): Promise<void> {
  if (input.intervalMs < 250) {
    throw new Error("interval-ms must be at least 250");
  }
  const sleep = input.sleep ?? ((milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  let previous = "";
  for (;;) {
    const status = await input.client.modelRun(
      input.runId,
      "status",
      "GET",
    );
    const serialized = JSON.stringify(status);
    if (input.json || serialized !== previous) {
      printResult(status, input.json);
      previous = serialized;
    }
    if (TERMINAL_STATUSES.has(readStatus(status))) return;
    await sleep(input.intervalMs);
  }
}

async function readManifest(path: string): Promise<unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(
      `Could not read Harness Run Manifest ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Harness Run Manifest must be a JSON object.");
  }
  return parsed;
}

async function confirmStart(
  injected?: (message: string) => Promise<boolean>,
): Promise<boolean> {
  const message =
    "Start this exact prepared training run? Downloads, provisioning, or spend may begin.";
  if (injected) return injected(message);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      "training start requires --yes when standard input is not interactive",
    );
  }
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await prompt.question(`${message} [y/N] `);
    return answer.trim().toLowerCase() === "y" ||
      answer.trim().toLowerCase() === "yes";
  } finally {
    prompt.close();
  }
}

function readRunId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const job = "job" in value ? value.job : null;
  if (!job || typeof job !== "object" || !("id" in job)) return null;
  return typeof job.id === "string" ? job.id : null;
}

function readStatus(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  if ("state" in value && typeof value.state === "string") {
    return value.state;
  }
  return "status" in value && typeof value.status === "string"
    ? value.status
    : "";
}

function printResult(value: unknown, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(value));
    return;
  }
  console.log(JSON.stringify(value, null, 2));
}
