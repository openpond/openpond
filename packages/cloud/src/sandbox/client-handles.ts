import type { OpenPondSandboxClient } from "./client.js";
import type {
  SandboxAgentRunInput,
  SandboxAgentSourceChecksRequestInput,
  SandboxAgentSourcePublishInput,
  SandboxAgentSourceSetupConfigureInput,
  SandboxAgentUpdateInput,
  SandboxAgentUpsertInput,
  SandboxCreateInput,
  SandboxAsyncRequestOptions,
  SandboxProjectUpdateInput,
  SandboxProjectUpsertInput,
  SandboxProjectSourceUploadInput,
  SandboxRuntime,
  SandboxRuntimeCheckpointInput,
  SandboxRuntimeCreateInput,
  SandboxRuntimeEventInput,
  SandboxRuntimePromoteInput,
  SandboxRuntimeSourcePreserveInput,
  SandboxRuntimeSandboxCreateInput,
  SandboxRuntimeTransitionInput,
  OpenPondHostedProfilePushInput,
  OpenPondHostedProfilePushResponse,
  OpenPondHostedProfileSummary,
} from "./types/index.js";

export function createSandboxRuntimeNamespace(client: OpenPondSandboxClient) {
  return {
    list: (
      input: {
        teamId?: string;
        projectId?: string;
        agentId?: string;
      } = {}
    ) => client.listSandboxRuntimes(input),
    create: (input: SandboxRuntimeCreateInput) =>
      client.createSandboxRuntime(input),
    handle: (runtimeId: string, initial: SandboxRuntime | null = null) =>
      client.sandboxRuntime(runtimeId, initial),
    get: (runtimeId: string) => client.getSandboxRuntime(runtimeId),
    createSandbox: (
      runtimeId: string,
      input: SandboxRuntimeSandboxCreateInput = {},
      options: SandboxAsyncRequestOptions = {}
    ) => client.createSandboxRuntimeSandbox(runtimeId, input, options),
    updateStatus: (runtimeId: string, input: SandboxRuntimeTransitionInput) =>
      client.updateSandboxRuntimeStatus(runtimeId, input),
    events: (runtimeId: string) => client.listSandboxRuntimeEvents(runtimeId),
    event: (runtimeId: string, input: SandboxRuntimeEventInput) =>
      client.emitSandboxRuntimeEvent(runtimeId, input),
    checkpoint: (
      runtimeId: string,
      input: SandboxRuntimeCheckpointInput = {}
    ) => client.checkpointSandboxRuntime(runtimeId, input),
    promote: (
      runtimeId: string,
      input: SandboxRuntimePromoteInput,
      options: { teamId?: string } = {}
    ) => client.promoteSandboxRuntime(runtimeId, input, options),
    preserveSource: (
      runtimeId: string,
      input: SandboxRuntimeSourcePreserveInput = {},
      options: { teamId?: string } = {}
    ) => client.preserveSandboxRuntimeSource(runtimeId, input, options),
  };
}

export function createSandboxNamespace(client: OpenPondSandboxClient) {
  return {
    list: (
      input: {
        teamId?: string;
        projectId?: string;
        agentId?: string;
      } = {}
    ) => client.list(input),
    create: (input: SandboxCreateInput) => client.create(input),
    get: (sandboxId: string) => client.get(sandboxId),
    pricing: () => client.pricing(),
    costs: (
      input: {
        teamId?: string;
        projectId?: string;
        agentId?: string;
      } = {}
    ) => client.costs(input),
  };
}

export function createSandboxProjectNamespace(client: OpenPondSandboxClient) {
  return {
    list: (input: { teamId: string }) => client.listProjects(input),
    upsert: (input: SandboxProjectUpsertInput) => client.upsertProject(input),
    upsertGitRemote: (input: SandboxProjectUpsertInput) =>
      client.upsertProjectGitRemote(input),
    get: (projectId: string, input: { teamId: string }) =>
      client.getProject(projectId, input),
    update: (projectId: string, input: SandboxProjectUpdateInput) =>
      client.updateProject(projectId, input),
    sync: (projectId: string, input: { teamId: string }) =>
      client.syncProject(projectId, input),
    ensureGitRemote: (projectId: string, input: { teamId: string }) =>
      client.ensureProjectGitRemote(projectId, input),
    getGitRemote: (projectId: string, input: { teamId: string }) =>
      client.ensureProjectGitRemote(projectId, input),
    git: (projectId: string, input: { teamId: string }) =>
      client.ensureProjectGitRemote(projectId, input),
    uploadSource: (
      projectId: string,
      input: SandboxProjectSourceUploadInput
    ) => client.uploadProjectSource(projectId, input),
    archive: (projectId: string, input: { teamId: string }) =>
      client.archiveProject(projectId, input),
  };
}

type HostedProfileScope = { teamId: string; audience?: "member"; projectId?: string };

export function createSandboxProfileNamespace(client: OpenPondSandboxClient): {
  get(input: HostedProfileScope): Promise<OpenPondHostedProfileSummary | null>;
  status(input: HostedProfileScope): Promise<OpenPondHostedProfileSummary | null>;
  ensureHosted(input: HostedProfileScope): Promise<OpenPondHostedProfileSummary>;
  push(input: OpenPondHostedProfilePushInput): Promise<OpenPondHostedProfilePushResponse>;
} {
  return {
    get: (input: HostedProfileScope) => client.getHostedProfile(input),
    status: (input: HostedProfileScope) => client.getHostedProfile(input),
    ensureHosted: (input: HostedProfileScope) =>
      client.ensureHostedProfile(input),
    push: (input: OpenPondHostedProfilePushInput) =>
      client.pushHostedProfile(input),
  };
}

export function createSandboxAgentNamespace(client: OpenPondSandboxClient) {
  return {
    list: (input: { teamId: string }) => client.listAgents(input),
    upsert: (input: SandboxAgentUpsertInput) => client.upsertAgent(input),
    get: (agentId: string, input: { teamId: string }) =>
      client.getAgent(agentId, input),
    update: (agentId: string, input: SandboxAgentUpdateInput) =>
      client.updateAgent(agentId, input),
    archive: (agentId: string, input: { teamId: string }) =>
      client.archiveAgent(agentId, input),
    run: (agentId: string, input: SandboxAgentRunInput) =>
      client.runAgent(agentId, input),
    sourceDeployPlan: (agentId: string, input: { teamId: string }) =>
      client.getAgentSourceDeployPlan(agentId, input),
    manifestSnapshots: (
      agentId: string,
      input: { teamId: string; limit?: number }
    ) => client.listAgentManifestSnapshots(agentId, input),
    requestSourceChecks: (
      agentId: string,
      input: SandboxAgentSourceChecksRequestInput
    ) => client.requestAgentSourceChecks(agentId, input),
    configureSourceSetup: (
      agentId: string,
      input: SandboxAgentSourceSetupConfigureInput
    ) => client.configureAgentSourceSetup(agentId, input),
    publishSource: (agentId: string, input: SandboxAgentSourcePublishInput) =>
      client.publishAgentSource(agentId, input),
  };
}
