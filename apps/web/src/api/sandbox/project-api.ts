import type {
  SandboxAgentRunInput,
  SandboxAgentRunResponse,
  SandboxAgentListResponse,
  SandboxAgentResponse,
  SandboxAgentUpsertInput,
  SandboxProjectListResponse,
  SandboxProjectResponse,
  SandboxProjectSourceUploadInput,
  SandboxProjectWorkspaceResponse,
  SandboxProjectUpsertInput,
} from "../../lib/sandbox-types";
import {
  apiFetch,
  type ClientConnection,
} from "../api-client";

export const sandboxProjectApi = {
  listSandboxProjects: (connection: ClientConnection, input: { teamId: string }) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    return apiFetch<SandboxProjectListResponse>(
      connection,
      `/v1/sandbox-projects?${query.toString()}`,
    );
  },
  getSandboxProject: (
    connection: ClientConnection,
    projectId: string,
    input: { teamId: string },
  ) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    return apiFetch<SandboxProjectResponse>(
      connection,
      `/v1/sandbox-projects/${encodeURIComponent(projectId)}?${query.toString()}`,
    );
  },
  getSandboxProjectWorkspace: (
    connection: ClientConnection,
    projectId: string,
    input: { teamId: string },
  ) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    return apiFetch<SandboxProjectWorkspaceResponse>(
      connection,
      `/v1/sandbox-projects/${encodeURIComponent(projectId)}/workspace?${query.toString()}`,
    );
  },
  upsertSandboxProject: (connection: ClientConnection, input: SandboxProjectUpsertInput) =>
    apiFetch<SandboxProjectResponse>(connection, "/v1/sandbox-projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  syncSandboxProject: (
    connection: ClientConnection,
    projectId: string,
    input: { teamId: string },
  ) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    return apiFetch<SandboxProjectResponse>(
      connection,
      `/v1/sandbox-projects/${encodeURIComponent(projectId)}/sync?${query.toString()}`,
      { method: "POST" },
    );
  },
  uploadSandboxProjectSource: (
    connection: ClientConnection,
    projectId: string,
    input: SandboxProjectSourceUploadInput,
  ) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    const { teamId: _teamId, ...body } = input;
    return apiFetch<SandboxProjectResponse>(
      connection,
      `/v1/sandbox-projects/${encodeURIComponent(projectId)}/source?${query.toString()}`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },
  archiveSandboxProject: (
    connection: ClientConnection,
    projectId: string,
    input: { teamId: string },
  ) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    return apiFetch<SandboxProjectResponse>(
      connection,
      `/v1/sandbox-projects/${encodeURIComponent(projectId)}?${query.toString()}`,
      { method: "DELETE" },
    );
  },
  listSandboxAgents: (connection: ClientConnection, input: { teamId: string; priority?: RequestPriority }) => {
    const query = new URLSearchParams({ teamId: input.teamId });
    return apiFetch<SandboxAgentListResponse>(
      connection,
      `/v1/sandbox-agents?${query.toString()}`,
      { priority: input.priority },
    );
  },
  upsertSandboxAgent: (connection: ClientConnection, input: SandboxAgentUpsertInput) =>
    apiFetch<SandboxAgentResponse>(connection, "/v1/sandbox-agents", {
      method: "POST",
      body: JSON.stringify(input),
    }),
	  runSandboxAgent: (
	    connection: ClientConnection,
	    agentId: string,
	    input: SandboxAgentRunInput,
	  ) =>
    apiFetch<SandboxAgentRunResponse>(
      connection,
      `/v1/sandbox-agents/${encodeURIComponent(agentId)}/run`,
      {
        method: "POST",
        body: JSON.stringify(input),
	      },
	    ),
	  runProfileAction: (
	    connection: ClientConnection,
	    input: { action: string; input?: Record<string, unknown>; metadata?: Record<string, unknown> },
	  ) =>
	    apiFetch<{ action: string; stdout: string; stderr: string; code: number | null }>(
	      connection,
	      "/v1/profile/run",
	      {
	        method: "POST",
	        body: JSON.stringify(input),
	      },
	    ),
};
