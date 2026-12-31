import type { BootstrapPayload } from "@openpond/contracts";
import type { SandboxActionCatalogEntry } from "./sandbox-types";

const LOCAL_PROFILE_AGENT_IMPLEMENTATION = "local-profile-agent";

type ProfileState = NonNullable<BootstrapPayload["profile"]>;

export function teamChatActionCatalogWithProfileAgents(input: {
  hostedActions: SandboxActionCatalogEntry[];
  profile: BootstrapPayload["profile"] | null | undefined;
  teamId: string | null;
}): SandboxActionCatalogEntry[] {
  // Mentions choose a recipient. Only a separate, named action selection
  // may carry an action key into Team Chat.
  const recipients = new Map<string, SandboxActionCatalogEntry>();
  for (const action of input.hostedActions) {
    const implementation = action.implementation;
    if (implementation?.type !== "openpond-agent") continue;
    const { agentId, agentName } = implementation;
    if (typeof agentId !== "string" || !agentId.trim() || recipients.has(agentId)) continue;
    recipients.set(agentId, {
      id: "team-chat:" + agentId,
      name: typeof agentName === "string" && agentName.trim() ? agentName : agentId,
      description: "Ask this agent in Team Chat",
      implementation: { type: "team-chat-recipient", agentId },
    });
  }
  const catalog = [...input.hostedActions, ...recipients.values()];
  const profile = input.profile;
  if (!profile || profile.mode !== "local") return catalog;
  const published = profile.hosted?.teamId === input.teamId ? profile.hosted.hostedSourceMaterialization : null;
  for (const agent of profile.agents) {
    if (!agent.enabled) continue;
    if (published?.agentId === agent.id && published.runtimeAgentId && recipients.has(published.runtimeAgentId)) continue;
    catalog.push(localProfileAgentAction(profile, agent));
  }
  return catalog;
}

export function teamChatRecipientId(action: SandboxActionCatalogEntry | null): string | null {
  const implementation = action?.implementation;
  return implementation?.type === "team-chat-recipient" && typeof implementation.agentId === "string"
    ? implementation.agentId : null;
}

export function isLocalTeamProfileAgentAction(
  action: SandboxActionCatalogEntry | null | undefined,
): action is SandboxActionCatalogEntry & { implementation: { type: typeof LOCAL_PROFILE_AGENT_IMPLEMENTATION } } {
  return action?.implementation?.type === LOCAL_PROFILE_AGENT_IMPLEMENTATION;
}

export function localTeamProfileAgentId(
  action: SandboxActionCatalogEntry,
): string | null {
  const value = action.implementation?.profileAgentId;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function teamProfileAgentPublicationError(
  profile: BootstrapPayload["profile"] | null | undefined,
  agentId: string,
): string | null {
  if (!profile || profile.mode !== "local") {
    return "Load a local OpenPond profile before publishing an agent to Team.";
  }
  const agent = profile.agents.find((candidate) => candidate.id === agentId);
  if (!agent) return `Profile agent not found: ${agentId}`;
  if (!agent.enabled) return `${agent.name} is disabled in the active profile.`;
  if (!profile.git?.head) {
    return `Commit ${agent.name} before publishing it to Team.`;
  }
  if (profile.git.dirty) {
    return `Commit your profile changes before publishing ${agent.name} to Team.`;
  }
  if (profile.setupGate.blockingCount > 0) {
    return `${agent.name} has ${profile.setupGate.blockingCount} blocking setup requirement${
      profile.setupGate.blockingCount === 1 ? "" : "s"
    }. Complete setup before publishing it to Team.`;
  }
  return null;
}

function localProfileAgentAction(
  profile: ProfileState,
  agent: ProfileState["agents"][number],
): SandboxActionCatalogEntry {
  return {
    id: `local-profile:${profile.activeProfile ?? "default"}:${agent.id}:chat`,
    name: agent.name,
    label: agent.name,
    description: localProfileAgentDescription(profile),
    approvalPolicy: {
      required: false,
      risk: "write",
    },
    setupRequirements: profile.setupGate.blockingRequirements,
    invokesModel: true,
    implementation: {
      type: LOCAL_PROFILE_AGENT_IMPLEMENTATION,
      profileAgentId: agent.id,
      profileName: profile.activeProfile ?? "default",
    },
  };
}

function localProfileAgentDescription(profile: ProfileState): string {
  if (!profile.git?.head) {
    return "My Agent, Commit the profile before publishing to this Team";
  }
  if (profile.git.dirty) {
    return "My Agent, Commit profile changes before publishing to this Team";
  }
  if (profile.setupGate.blockingCount > 0) {
    return "My Agent, Complete required setup before publishing to this Team";
  }
  return "My Agent, Publishes to this Team on first use";
}
