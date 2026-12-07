import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import {
  addDatasetTask,
  type DatasetTaskInput,
  type AddTaskOptions,
} from "./dataset-task-ingestion.js";
import {
  DatasetWorkspaceListQuerySchema,
  DatasetWorkspaceBeginVersionSchema,
  DatasetWorkspaceVersionsSchema,
  DatasetWorkspaceListSchema,
  DatasetWorkspacePublishSchema,
  DatasetWorkspaceReceiptSchema,
  DatasetWorkspaceValidationSchema,
  DatasetWorkspaceWriteSchema,
  DatasetCreateSchema,
  type DatasetCreateInput,
} from "./dataset-workspace-contracts.js";
import { validateTasksetDraftWorkspace } from "./taskset-draft-workspace.js";
import { z } from "zod";
import {
  DatasetWorkspaceOperationKindSchema,
  DatasetWorkspaceOperationResultSchema,
} from "./dataset-workspace-operations.js";
import { OpenPondDatasetPreparationClient } from "./dataset-preparation-client.js";
import { readDatasetWorkspaceFailure } from "./dataset-workspace-error.js";
import { CorrectionsDefaultSchema } from "./corrections-default.js";
import { DatasetWorkspaceRowsQuerySchema, DatasetWorkspaceRowsSchema } from "./dataset-workspace-rows.js";
import { DatasetWorkspaceSourcesSchema } from "./dataset-workspace-sources.js";
import { CreateDatasetVersionSchema, DatasetVersionManifestSchema, DatasetVersionValidationSchema } from "./dataset-workspace-versions.js";

type RowOptions = z.input<typeof DatasetWorkspaceRowsQuerySchema> & { signal?: AbortSignal };
const datasetRevision = DatasetWorkspaceSourcesSchema.shape.revision;

/** Hosted independent authoring. Writes use explicit revision/operation identity;
 * callers retain the operation ID when retrying an uncertain response. */
export class OpenPondDatasetWorkspaceClient {
  private readonly baseUrl: string;
  readonly preparations: OpenPondDatasetPreparationClient;
  constructor(
    private readonly options: {
      baseUrl?: string;
      apiKey: string;
      teamId: string;
      fetch?: typeof fetch;
    },
  ) {
    const url = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !options.apiKey.trim() ||
      !options.teamId.trim()
    )
      throw new Error("A clean API origin and workspace credentials are required.");
    this.baseUrl = url.toString().replace(/\/+$/, "");
    this.preparations = new OpenPondDatasetPreparationClient(options);
  }
  async addTask(id: string, task: DatasetTaskInput, options?: AddTaskOptions) {
    return addDatasetTask(this.options, id, task, options);
  }
  async create(input: DatasetCreateInput, signal?: AbortSignal) {
    const request = DatasetCreateSchema.parse(input);
    const result = this.readback(await this.request("", "POST", request, signal, 128 * 1024), request.id);
    if (result.revision !== 1 || result.workspace.draft.status !== "draft" ||
        result.workspace.draft.name !== request.name || result.publication !== null)
      throw new Error("Dataset creation receipt mismatch.");
    return result;
  }
  async list(
    options: z.input<typeof DatasetWorkspaceListQuerySchema> & { signal?: AbortSignal } = {},
  ) {
    const { signal, ...input } = options;
    const query = DatasetWorkspaceListQuerySchema.parse(input);
    const params = new URLSearchParams(
      Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    const result = DatasetWorkspaceListSchema.parse(
      await this.request(`?${params}`, "GET", undefined, signal),
    );
    if (
      result.teamId !== this.options.teamId ||
      result.datasets.length > query.limit ||
      new Set(result.datasets.map((item) => item.id)).size !== result.datasets.length
    )
      throw new Error("Dataset list workspace/page mismatch.");
    return result;
  }
  async get(id: string, signal?: AbortSignal) {
    return this.readback(
      await this.request(`/${encodeURIComponent(id)}`, "GET", undefined, signal),
      id,
    );
  }
  /** List the verified originals retained by the current saved import. */
  async sources(id: string, options: { revision?: number; signal?: AbortSignal } = {}) {
    const { revision, signal } = options;
    const query = revision === undefined ? "" : `?revision=${datasetRevision.parse(revision)}`;
    return this.readSources(id, `/${encodeURIComponent(id)}/sources${query}`, revision, signal);
  }
  /** List the verified originals retained by one immutable version. */
  async versionSources(id: string, revision: number, signal?: AbortSignal) {
    const pinned = datasetRevision.parse(revision);
    return this.readSources(id, `/${encodeURIComponent(id)}/versions/${pinned}/sources`, pinned, signal);
  }
  private async readSources(id: string, path: string, revision?: number, signal?: AbortSignal) {
    const result = DatasetWorkspaceSourcesSchema.parse(await this.request(
      path, "GET", undefined, signal, 512 * 1024,
    ));
    if (result.teamId !== this.options.teamId || result.datasetId !== id ||
        (revision !== undefined && result.revision !== revision))
      throw new Error("Dataset source file scope mismatch.");
    return result;
  }
  /** Browse a saved import. Keep the revision and split selection on later pages. */
  async rows(
    id: string,
    options: RowOptions = {},
  ) {
    return this.readRowPage(id, `/${encodeURIComponent(id)}/rows`, options);
  }
  /** Read policy-visible rows from one immutable published revision. */
  async versionRows(id: string, revision: number, options: Omit<RowOptions, "revision"> = {}) {
    const pinned = z.number().int().positive().parse(revision);
    return this.readRowPage(id, `/${encodeURIComponent(id)}/versions/${pinned}/rows`, { ...options, revision: pinned });
  }
  private async readRowPage(id: string, path: string, options: RowOptions) {
    const { signal, ...input } = options;
    const query = DatasetWorkspaceRowsQuerySchema.parse(input);
    const params = new URLSearchParams({ limit: String(query.limit) });
    if (query.revision !== undefined) params.set("revision", String(query.revision));
    if (query.cursor) params.set("cursor", query.cursor);
    if (query.splits.length) params.set("split", query.splits.join(","));
    if (query.fileId) params.set("fileId", query.fileId);
    const page = DatasetWorkspaceRowsSchema.parse(
      await this.request(`${path}?${params}`, "GET", undefined, signal, 512 * 1024),
    );
    if (page.teamId !== this.options.teamId || page.datasetId !== id ||
        (query.revision !== undefined && page.revision !== query.revision) ||
        page.rows.length > Math.min(query.limit, page.total) ||
        (page.rows.length === 0) !== (page.total === 0) ||
        (page.nextCursor !== null && (page.nextCursor === query.cursor || page.rows.length === page.total)) ||
        page.rows.some(row => (query.splits.length > 0 && !query.splits.includes(row.split)) ||
          (query.fileId !== undefined && row.source.fileId !== query.fileId)) ||
        new Set(page.rows.map(row => row.id)).size !== page.rows.length)
      throw new Error("Dataset row page scope or contents mismatch.");
    return page;
  }
  /** Resolve this actor's account-provisioned Dataset and untrained Model. */
  async defaultCorrections(signal?: AbortSignal) {
    const result = CorrectionsDefaultSchema.parse(await this.request("/defaults/corrections", "GET", undefined, signal));
    if (result.teamId !== this.options.teamId)
      throw new Error("Corrections default workspace/owner mismatch.");
    return result;
  }
  async selectCorrectionsDataset(datasetId: string, expectedSelectionRevision: number, signal?: AbortSignal) {
    const result = CorrectionsDefaultSchema.parse(await this.request("/defaults/corrections", "POST", {
      datasetId: z.string().trim().min(1).max(240).parse(datasetId),
      expectedSelectionRevision: z.number().int().nonnegative().parse(expectedSelectionRevision),
    }, signal));
    if (result.teamId !== this.options.teamId) throw new Error("Corrections default workspace mismatch.");
    return result;
  }
  /** Recover only this actor's retained operation; base bytes allow adapters to
   * reconstruct and verify the identical original CAS request before replay. */
  async operationResult(
    operationId: string,
    options: {
      datasetId?: string;
      kind: z.infer<typeof DatasetWorkspaceOperationKindSchema>;
      requestHash?: string;
      signal?: AbortSignal;
    },
  ) {
    const kind = DatasetWorkspaceOperationKindSchema.parse(options.kind);
    const params = new URLSearchParams({
      kind,
      ...(options.datasetId ? { datasetId: options.datasetId } : {}),
    });
    const raw = await this.request(
      `/operations/${encodeURIComponent(operationId)}?${params}`,
      "GET",
      undefined,
      options.signal,
      132 * 1024 * 1024,
    );
    if (raw === null) return null;
    const value = DatasetWorkspaceOperationResultSchema.parse(raw);
    this.readback(value.receipt, value.receipt.datasetId);
    if (value.base) this.readback(value.base, value.receipt.datasetId);
    if (
      value.operationId !== operationId ||
      value.kind !== kind ||
      (options.datasetId && value.receipt.datasetId !== options.datasetId) ||
      (options.requestHash && value.requestHash !== options.requestHash)
    )
      throw new Error("Dataset operation recovery identity/request mismatch.");
    return value;
  }
  async beginVersion(
    id: string,
    input: z.input<typeof DatasetWorkspaceBeginVersionSchema>,
    signal?: AbortSignal,
  ) {
    const request = DatasetWorkspaceBeginVersionSchema.parse(input);
    const result = this.readback(
      await this.request(`/${encodeURIComponent(id)}/begin-version`, "POST", request, signal),
      id,
    );
    if (
      result.revision !== request.expectedRevision + 1 ||
      result.workspace.draft.status !== "draft" ||
      !result.publication ||
      !result.workspace.draft.publishedTasksetRef
    )
      throw new Error("Editable version receipt mismatch.");
    return result;
  }
  async versions(id: string, options: { beforeRevision?: number; signal?: AbortSignal } = {}) {
    const query = new URLSearchParams(
      options.beforeRevision === undefined
        ? {}
        : { beforeRevision: String(options.beforeRevision) },
    );
    const result = DatasetWorkspaceVersionsSchema.parse(
      await this.request(
        `/${encodeURIComponent(id)}/versions?${query}`,
        "GET",
        undefined,
        options.signal,
      ),
    );
    if (
      result.teamId !== this.options.teamId ||
      result.datasetId !== id ||
      result.items.some(
        (item, index) =>
          (index > 0 && item.workspaceRevision >= result.items[index - 1]!.workspaceRevision) ||
          (options.beforeRevision !== undefined &&
            item.workspaceRevision >= options.beforeRevision),
      )
    )
      throw new Error("Dataset version history scope/order mismatch.");
    return result;
  }
  async version(id: string, workspaceRevision: number, signal?: AbortSignal) {
    const result = this.readback(
      await this.request(
        `/${encodeURIComponent(id)}/versions/${workspaceRevision}`,
        "GET",
        undefined,
        signal,
      ),
      id,
    );
    if (result.revision !== workspaceRevision || result.workspace.draft.status !== "published")
      throw new Error("Dataset immutable version mismatch.");
    return result;
  }
  /** Validate the exact saved draft and its retained shard index. */
  async validateVersion(id: string, expectedRevision: number, signal?: AbortSignal) {
    z.number().int().positive().parse(expectedRevision);
    const result = DatasetVersionValidationSchema.parse(await this.request(
      `/${encodeURIComponent(id)}/versions/validate`, "POST", { expectedRevision }, signal, 16 * 1024,
    ));
    if (result.teamId !== this.options.teamId || result.datasetId !== id || result.revision !== expectedRevision ||
        result.release.id !== id || result.release.revision !== expectedRevision + 1 || result.release.contentHash !== result.packageHash)
      throw new Error("Dataset version validation receipt mismatch.");
    return result;
  }
  /** Publish the validated shard manifest. Reuse the pinned request on retry. */
  async createVersion(id: string, input: z.input<typeof CreateDatasetVersionSchema>, signal?: AbortSignal) {
    const request = CreateDatasetVersionSchema.parse(input);
    const result = this.readback(await this.request(
      `/${encodeURIComponent(id)}/versions`, "POST", request, signal, 64 * 1024,
    ), id);
    const release = result.publication?.release;
    const hosted = z.object({ indexHash: DatasetVersionValidationSchema.shape.indexHash }).safeParse(result.workspace.draft.metadata.hostedImport);
    if (result.revision !== request.expectedRevision + 1 || result.workspace.draft.status !== "published" ||
        result.publication?.packageHash !== request.packageHash || release?.contentHash !== request.packageHash ||
        release.id !== id || release.revision !== result.revision || !hosted.success || hosted.data.indexHash !== request.indexHash)
      throw new Error("Dataset version creation receipt mismatch.");
    return result;
  }
  async versionManifest(id: string, revision: number, signal?: AbortSignal) {
    const pinned = z.number().int().positive().parse(revision);
    const result = DatasetVersionManifestSchema.parse(await this.request(
      `/${encodeURIComponent(id)}/versions/${pinned}/manifest`, "GET", undefined, signal, 16 * 1024,
    ));
    if (result.teamId !== this.options.teamId || result.datasetId !== id || result.revision !== pinned ||
        result.release.id !== id || result.release.revision !== pinned || result.draftRevision !== pinned - 1 ||
        result.release.contentHash !== result.packageHash ||
        Object.values(result.splitCounts).reduce((sum, value) => sum + value, 0) !== result.acceptedRows)
      throw new Error("Dataset version manifest mismatch.");
    return result;
  }
  async save(input: z.input<typeof DatasetWorkspaceWriteSchema>, signal?: AbortSignal) {
    return (await this.saveWithDestination(input, signal)).receipt;
  }
  async saveWithDestination(input: z.input<typeof DatasetWorkspaceWriteSchema>, signal?: AbortSignal) {
    const request = DatasetWorkspaceWriteSchema.parse(input);
    const workspace = validateTasksetDraftWorkspace(request.workspace);
    if (
      workspace.draft.profileId !== this.options.teamId ||
      workspace.draft.revision !== request.expectedRevision + 1
    )
      throw new Error("Dataset write scope or revision mismatch.");
    let destinationProjectId: string | undefined;
    const result = this.readback(
      await this.request(`/${encodeURIComponent(workspace.draft.id)}`, "PUT", request, signal, undefined, headers => {
        const id = headers.get("X-OpenPond-Project-Id");
        if (id !== null) destinationProjectId = DatasetWorkspaceWriteSchema.shape.originProjectId.parse(id);
      }),
      workspace.draft.id,
    );
    if (request.originProjectId && (result.originProjectId !== request.originProjectId ||
        (destinationProjectId && destinationProjectId !== request.originProjectId)))
      throw new Error("Dataset origin Project mismatch.");
    if (request.ownerScope && result.ownerScope !== request.ownerScope)
      throw new Error("Dataset owner scope mismatch.");
    if (result.workspace.contentHash !== workspace.contentHash)
      throw new Error("Dataset write receipt differs from the saved bytes.");
    return { receipt: result, destinationProjectId };
  }
  async validate(id: string, expectedRevision: number, signal?: AbortSignal) {
    const result = DatasetWorkspaceValidationSchema.parse(
      await this.request(
        `/${encodeURIComponent(id)}/validate`,
        "POST",
        { expectedRevision },
        signal,
      ),
    );
    if (
      result.teamId !== this.options.teamId ||
      result.datasetId !== id ||
      result.revision !== expectedRevision
    )
      throw new Error("Dataset validation receipt mismatch.");
    return result;
  }
  async publish(
    id: string,
    input: z.input<typeof DatasetWorkspacePublishSchema>,
    signal?: AbortSignal,
  ) {
    const request = DatasetWorkspacePublishSchema.parse(input);
    const result = this.readback(
      await this.request(`/${encodeURIComponent(id)}/publish`, "POST", request, signal),
      id,
    );
    if (
      result.revision !== request.expectedRevision + 1 ||
      result.workspace.draft.status !== "published" ||
      result.publication?.packageHash !== request.packageHash
    )
      throw new Error("Dataset publication receipt mismatch.");
    return result;
  }
  private readback(value: unknown, id: string) {
    const result = DatasetWorkspaceReceiptSchema.parse(value);
    validateTasksetDraftWorkspace(result.workspace);
    if (result.datasetId !== id || result.teamId !== this.options.teamId)
      throw new Error("Dataset identity mismatch.");
    return result;
  }
  private async request(
    path: string,
    method: string,
    body?: unknown,
    signal?: AbortSignal,
    maxResponseBytes?: number,
    onResponse?: (headers: Headers) => void,
  ): Promise<unknown> {
    const response = await (this.options.fetch ?? fetch)(
      `${this.baseUrl}/v1/dataset-workspaces${path}`,
      {
        method,
        signal,
        redirect: "error",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "X-OpenPond-Team-Id": this.options.teamId,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
    if (!response.ok) throw await readDatasetWorkspaceFailure(response);
    onResponse?.(response.headers);
    if (maxResponseBytes !== undefined) {
      if (!response.body) throw new Error("Dataset response is empty.");
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          length += part.value.byteLength;
          if (length > maxResponseBytes)
            throw new Error("Dataset recovery exceeds its bounded response.");
          chunks.push(part.value);
        }
      } finally {
        await reader.cancel();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    }
    return response.json();
  }
}
