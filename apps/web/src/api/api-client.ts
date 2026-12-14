import { ConnectionRequestError, connectionStatus, reportConnectionFailure } from "./connection-status";

export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryable?: boolean) { super(message); this.name = "ApiRequestError"; }
}

export function isApiAccessDenied(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 401 || error.status === 403);
}

export type ClientConnection = {
  serverUrl: string;
  token: string;
  platform: string;
  arch?: string;
};

export type ConnectionBase = Pick<ClientConnection, "serverUrl" | "token">;

export type SandboxScopeInput = {
  teamId?: string;
  projectId?: string;
  agentId?: string;
};

/** Shared transport boundary for JSON APIs, downloads, and SDK adapters. */
export async function fetchApiResponse(connection: ConnectionBase, path: string, init?: RequestInit): Promise<Response> {
  // Give mount/cleanup pairs a chance to cancel before dispatch. In particular,
  // StrictMode immediately disposes the first observer of each startup query.
  if (init?.signal) {
    await Promise.resolve();
    init.signal.throwIfAborted();
  }
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${connection.token}`);
  const recovery = connectionStatus(connection).recovery;
  try {
    return await fetch(`${connection.serverUrl}${path}`, { ...init, headers });
  } catch (error) {
    if (init?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    reportConnectionFailure(connection, recovery);
    throw new ConnectionRequestError(error);
  }
}

export function sandboxScopeQuery(input: SandboxScopeInput = {}): URLSearchParams {
  const query = new URLSearchParams();
  if (input.teamId) query.set("teamId", input.teamId);
  if (input.projectId) query.set("projectId", input.projectId);
  if (input.agentId) query.set("agentId", input.agentId);
  return query;
}

const preferenceRevisions = new WeakMap<ClientConnection, string>();
const responseOrders = new WeakMap<ClientConnection, number>();
const preferenceWrites = new WeakMap<ClientConnection, Promise<unknown>>();
let requestOrder = 0;

export async function apiFetch<T>(
  connection: ClientConnection,
  path: string,
  init?: RequestInit,
): Promise<T> {
  if (path === "/v1/preferences" && typeof init?.body === "string") {
    const previous = preferenceWrites.get(connection) ?? Promise.resolve();
    const write = previous.catch(() => undefined).then(() => performFetch<T>(connection, path, init));
    preferenceWrites.set(connection, write);
    try { return await write; }
    finally { if (preferenceWrites.get(connection) === write) preferenceWrites.delete(connection); }
  }
  return performFetch<T>(connection, path, init);
}

export type RevalidatedApiData<T> = { data: T; etag: string | null };

export async function apiFetchRevalidated<T>(
  connection: ClientConnection,
  path: string,
  previous: RevalidatedApiData<T> | undefined,
  signal?: AbortSignal,
): Promise<RevalidatedApiData<T>> {
  const recovery = connectionStatus(connection).recovery;
  const response = await fetchApiResponse(connection, path, {
    cache: "no-store",
    headers: previous?.etag ? { "If-None-Match": previous.etag } : undefined,
    signal,
  });
  if (response.status === 304 && previous?.etag) return previous;
  return {
    data: await readApiJson<T>(response, connection, recovery, signal),
    etag: response.headers.get("ETag"),
  };
}

async function performFetch<T>(connection: ClientConnection, path: string, init?: RequestInit): Promise<T> {
  const order = ++requestOrder;
  if (path === "/v1/preferences" && typeof init?.body === "string") {
    const expectedRevision = preferenceRevisions.get(connection);
    if (!expectedRevision) throw new Error("Reload settings before saving so changes can be checked against the current file.");
    init = { ...init, body: JSON.stringify({ expectedRevision, ...JSON.parse(init.body) }) };
  }
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  const recovery = connectionStatus(connection).recovery;
  const response = await fetchApiResponse(connection, path, { ...init, headers });
  const payload = await readApiJson<T>(response, connection, recovery, init?.signal);
  const preferences = payload as { configuration?: { rawRevision?: unknown }; rawRevision?: unknown } | undefined;
  const revision = preferences?.configuration?.rawRevision ?? (path === "/v1/preferences" ? preferences?.rawRevision : undefined);
  if (typeof revision === "string" && order >= (responseOrders.get(connection) ?? 0)) {
    preferenceRevisions.set(connection, revision); responseOrders.set(connection, order);
  }
  return payload;
}

async function readApiJson<T>(
  response: Response,
  connection: ClientConnection,
  recovery: ReturnType<typeof connectionStatus>["recovery"],
  signal?: AbortSignal | null,
): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const detail = payload && typeof payload === "object" ? payload.error : undefined;
    const message = typeof detail === "string" ? detail : detail?.message;
    const error = typeof message === "string" && message.trim()
      ? message
      : response.statusText || `Request failed (${response.status}).`;
    throw new ApiRequestError(error, response.status, typeof payload?.code === "string" ? payload.code : undefined, typeof payload?.retryable === "boolean" ? payload.retryable : undefined);
  }
  if (response.status === 204) return undefined as T;
  try { return await response.json() as T; }
  catch (error) {
    if (!signal?.aborted && error instanceof TypeError) {
      reportConnectionFailure(connection, recovery);
      throw new ConnectionRequestError(error);
    }
    throw error;
  }
}

export {
  openEventStream,
  readRuntimeEventStream,
  runtimeEventReconnectDelayMs,
  runtimeEventStreamRequest,
  validateRuntimeEventResponse,
  type RuntimeEventStreamHandle,
} from "./event-stream";

export function terminalWebSocketUrl(connection: ClientConnection): string {
  const url = new URL("/v1/terminal", connection.serverUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export function terminalWebSocketProtocols(connection: ClientConnection): string[] {
  return ["openpond-terminal", `openpond-token.${textToBase64Url(connection.token)}`];
}

export function textToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    const chunk = bytes.subarray(index, index + 0x8000);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function textToBase64Url(value: string): string {
  return textToBase64(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64ToText(value: string): string {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}
