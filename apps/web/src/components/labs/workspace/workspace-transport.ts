import { apiFetch, type ClientConnection } from "../../../api/api-client";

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
  const location = scope.executionLocation ?? "hosted";
  return {
    key: JSON.stringify([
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
      return apiFetch<T>(connection, "/v1/training/evaluation-workspace", {
        method: "POST",
        body: JSON.stringify({
          teamId: scope.teamId,
          projectId: scope.projectId,
          operation,
          ...(value === undefined ? {} : { value }),
        }),
        signal,
      });
    },
  };
}
