import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import { contentHash } from "@openpond/harness";
import { ProjectAssignmentPageSchema, ProjectResourceChangeSchema, ProjectResourcePageSchema, TrainingProjectDefaultsSchema, type ProjectResourceChange, type ProjectResourceKind, TrainingProjectSchema, TrainingProjectWriteSchema, TrainingProjectArchiveSchema, TrainingProjectListSchema, type TrainingProjectWrite } from "./training-project-contracts.js";

export class OpenPondTrainingProjectError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
    this.name = "OpenPondTrainingProjectError";
  }
}

export class OpenPondTrainingProjectClient {
  private readonly baseUrl: string;
  constructor(private readonly options: { baseUrl?: string; apiKey: string; teamId: string; fetch?: typeof fetch }) {
    const url = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || !options.apiKey.trim() || !options.teamId.trim()) throw new Error("A clean API origin and workspace credentials are required.");
    this.baseUrl = url.toString().replace(/\/+$/, "");
  }
  async default(signal?: AbortSignal) {
    const result = TrainingProjectDefaultsSchema.parse(await this.request("?defaults=1", "GET", undefined, signal));
    const { personalProject, sharedProject } = result;
    if ([personalProject, sharedProject].some(p => p.teamId !== this.options.teamId)
      || personalProject.ownerScope !== "personal" || sharedProject.ownerScope !== "workspace")
      throw new Error("Invalid default Project destination.");
    return result;
  }
  async backfill(options: { cursor?: string; limit?: number; signal?: AbortSignal } = {}) {
    const { cursor, limit, signal } = options;
    return ProjectAssignmentPageSchema.parse(await this.request("/backfill", "POST", { cursor, limit }, signal));
  }
  async resources(id: string, options: { kind?: ProjectResourceKind; available?: boolean; includeShareableModels?: boolean;
    search?: string; cursor?: string; limit?: number; signal?: AbortSignal }) {
    const query = new URLSearchParams();
    if (options.kind) query.set("kind", options.kind);
    if (options.available) {
      if (!options.kind) throw new Error("Available resources require a resource kind.");
      query.set("available", "1");
    }
    if (options.includeShareableModels) {
      if (!options.available || options.kind !== "model") throw new Error("Shareable Models require an available Model search.");
      query.set("includeShareableModels", "1");
    }
    if (options.search) query.set("search", options.search);
    if (options.cursor) query.set("cursor", options.cursor);
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    const page = ProjectResourcePageSchema.parse(await this.request(`/${encodeURIComponent(id)}/resources?${query}`, "GET", undefined, options.signal));
    if (options.kind && page.items.some(item => item.kind !== options.kind)) throw new Error("Project resource kind mismatch.");
    return page;
  }
  /** Sharing a private Model grants workspace visibility. Require explicit user intent before calling share. */
  async changeResource(id: string, input: ProjectResourceChange, signal?: AbortSignal) {
    const body = ProjectResourceChangeSchema.parse(input);
    return this.readback(await this.request(`/${encodeURIComponent(id)}/resources`, "POST", body, signal), id);
  }
  async list(options: { cursor?: string; signal?: AbortSignal } = {}) {
    const result = TrainingProjectListSchema.parse(await this.request(`?${new URLSearchParams(options.cursor ? { cursor: options.cursor } : {})}`, "GET", undefined, options.signal));
    if (result.teamId !== this.options.teamId || result.projects.some(p => p.teamId !== this.options.teamId)) throw new Error("Project list workspace mismatch.");
    return result;
  }
  async get(id: string, signal?: AbortSignal) { return this.readback(await this.request(`/${encodeURIComponent(id)}`, "GET", undefined, signal), id); }
  async save(input: TrainingProjectWrite, signal?: AbortSignal) {
    const request = TrainingProjectWriteSchema.parse(input);
    const result = this.readback(await this.request(`/${encodeURIComponent(request.id)}`, "PUT", request, signal), request.id);
    if (result.revision !== request.expectedRevision + 1 || contentHash(result.content) !== contentHash(request.content)) throw new Error("Project write revision mismatch.");
    if (request.ownerScope && result.ownerScope !== request.ownerScope) throw new Error("Project owner scope mismatch.");
    return result;
  }
  async archive(id: string, input: { operationId: string; expectedRevision: number; archived: boolean }, signal?: AbortSignal) {
    const request = TrainingProjectArchiveSchema.parse(input);
    const result = this.readback(await this.request(`/${encodeURIComponent(id)}/archive`, "POST", request, signal), id);
    if (result.revision !== request.expectedRevision + 1 || result.archived !== request.archived) throw new Error("Project archive receipt mismatch.");
    return result;
  }
  private readback(value: unknown, id: string) {
    const result = TrainingProjectSchema.parse(value);
    if (result.id !== id || result.teamId !== this.options.teamId) throw new Error("Project identity mismatch.");
    return result;
  }
  private async request(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    const response = await (this.options.fetch ?? fetch)(`${this.baseUrl}/v1/training-projects${path}`, {
      method, signal, redirect: "error", headers: { Authorization: `Bearer ${this.options.apiKey}`, "X-OpenPond-Team-Id": this.options.teamId, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
      throw new OpenPondTrainingProjectError(response.status,
        typeof error?.message === "string" ? error.message : `Project request failed (${response.status}).`,
        typeof error?.code === "string" ? error.code : undefined);
    }
    return response.json();
  }
}

/** Bind supported API writes to a Project without changing workspace credentials.
 * For signed draft requests also include the project in the request body. */
export function projectWriteFetch(options: {
  baseUrl?: string;
  projectId: string;
  fetch?: typeof fetch;
}): typeof fetch {
  const origin = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL).origin;
  const id = options.projectId.trim();
  if (!id || id.length > 240 || id.includes(",")) throw new Error("Invalid Project ID.");
  const send = options.fetch ?? fetch;
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return send(input, init);
    if (new URL(input instanceof Request ? input.url : input).origin !== origin)
      throw new Error("Project writes must use the configured API origin.");
    const headers = new Headers(init?.headers ?? request?.headers);
    const selected = headers.get("X-OpenPond-Project-Id");
    if (selected !== null && selected !== id) throw new Error("Conflicting Project destinations.");
    headers.set("X-OpenPond-Project-Id", id);
    return send(input, { ...init, headers, redirect: "error" });
  };
}
