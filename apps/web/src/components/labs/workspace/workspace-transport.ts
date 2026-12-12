import { apiFetch, ApiRequestError, type ClientConnection } from "../../../api/api-client";
import { connectionQueryScope } from "../../../lib/query-scope";

export const datasetCatalogPageSize = 30;

export type CatalogStatus = { updatedAt: string; refreshing: boolean; cached: boolean; refreshFailed?: boolean; snapshotId?: string };
type CatalogSnapshot<T> = CatalogStatus & { value: T };
const catalogStatuses = new WeakMap<object, CatalogStatus>();
const catalogRequests = new WeakMap<ClientConnection, Map<string, string>>();
const explicitRefreshes = new WeakMap<ClientConnection, Map<string, number>>();
const settled = new Map<string, number>();
export function catalogStatus(value: object | undefined) { return value && catalogStatuses.get(value); }
export function markCatalogSettled(snapshotId: string) {
  if (settled.size >= 256) settled.delete(settled.keys().next().value!);
  settled.set(snapshotId, Date.now() + 10_000);
}
export function catalogSettled(snapshotId: string | undefined) {
  return Boolean(snapshotId && (settled.get(snapshotId) ?? 0) > Date.now());
}
export function catalogAccessDenied(error: unknown) {
  return error instanceof ApiRequestError && [401, 403, 404].includes(error.status);
}

export function isHostedWorkspaceQueryKey(key: unknown, connectionScope: string): boolean {
  return matchesWorkspaceQueryKey(key, connectionScope, "hosted");
}

export function matchesWorkspaceQueryKey(key: unknown, connectionScope: string, location: "local" | "hosted"): boolean {
  if (typeof key !== "string") return false;
  try {
    const fields: unknown = JSON.parse(key);
    return Array.isArray(fields) && fields[0] === connectionScope && fields[5] === location;
  } catch {
    return false;
  }
}

export type WorkspaceScope = {
  teamId: string;
  projectId: string | null;
  modelProjectId?: string | null;
  accountKey: string;
  actorId?: string | null;
  executionLocation?: "local" | "hosted";
};

export type WorkspaceTransport = ReturnType<typeof createWorkspaceTransport>;

export function createWorkspaceTransport(connection: ClientConnection, scope: WorkspaceScope) {
  const actorId = scope.actorId ?? null;
  const connectionScope = connectionQueryScope(connection);
  const location = scope.executionLocation ?? "hosted";
  return {
    key: JSON.stringify([
      connectionScope,
      scope.accountKey,
      actorId,
      scope.teamId,
      scope.projectId,
      location,
      ...(scope.modelProjectId ? [scope.modelProjectId] : []),
    ]),
    connection,
    actorId,
    teamId: scope.teamId,
    projectId: scope.projectId,
    modelProjectId: scope.modelProjectId ?? null,
    location,
    accountKey: scope.accountKey,
    local<T>(action: string, payload: unknown = {}, signal?: AbortSignal) {
      return apiFetch<T>(connection, "/v1/local-experiments", {
        method: "POST",
        body: JSON.stringify({ teamId: scope.teamId, projectId: scope.projectId, action, payload }),
        signal,
      });
    },
    request<T>(operation: string, value?: unknown, signal?: AbortSignal) {
      return request<T>(operation, value, signal);
    },
    refreshCatalog(operation: string) {
      let refreshes = explicitRefreshes.get(connection);
      if (!refreshes) { refreshes = new Map(); explicitRefreshes.set(connection, refreshes); }
      if (refreshes.size >= 64) refreshes.delete(refreshes.keys().next().value!);
      refreshes.set(catalogKey(operation), Date.now() + 10_000);
    },
    async readCatalog<T extends object>(operation: string, value: unknown, signal?: AbortSignal, parse?: (value: unknown) => T) {
      let requests = catalogRequests.get(connection);
      if (!requests) { requests = new Map(); catalogRequests.set(connection, requests); }
      const key = JSON.stringify([catalogKey(operation), value]);
      const refreshes = explicitRefreshes.get(connection);
      const refreshKey = catalogKey(operation);
      const force = (refreshes?.get(refreshKey) ?? 0) > Date.now();
      if (force) refreshes?.delete(refreshKey);
      const snapshot = await request<CatalogSnapshot<T>>(operation, value, signal,
        force ? "fresh" : catalogSettled(requests.get(key)) ? "latest" : "snapshot");
      const page = parse ? parse(snapshot.value) : snapshot.value;
      const { value: _value, ...status } = snapshot;
      if (status.snapshotId) {
        if (requests.size >= 256) requests.delete(requests.keys().next().value!);
        requests.set(key, status.snapshotId);
      }
      catalogStatuses.set(page, status);
      return page;
    },
  };
  function catalogKey(operation: string) { return JSON.stringify([connectionScope, scope.teamId, scope.projectId, actorId, operation]); }
  function request<T>(operation: string, value: unknown, signal?: AbortSignal, catalog?: "snapshot" | "latest" | "fresh") {
    return apiFetch<T>(connection, "/v1/training/evaluation-workspace", {
      method: "POST",
      body: JSON.stringify({ teamId: scope.teamId, projectId: scope.projectId, operation, value, catalog }),
      signal,
    });
  }
}
