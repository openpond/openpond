import { useCallback } from "react";
import type {
  BootstrapPayload,
  TeamChatAgentCatalogEntry,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import {
  teamProfileAgentPublicationError,
} from "../lib/team-chat-profile-agents";

const DIRECTORY_REFRESH_ATTEMPTS = 5;

export function useTeamProfileAgentPublisher(input: {
  connection: ClientConnection | null;
  teamId: string | null;
  applyBootstrapPayload: (payload: BootstrapPayload) => void;
  refreshDirectory: () => Promise<{
    members: unknown[];
    agents: TeamChatAgentCatalogEntry[];
  }>;
}) {
  return useCallback(
    async (agentId: string): Promise<string> => {
      if (!input.connection || !input.teamId) {
        throw new Error("Connect OpenPond to a Team before publishing an agent.");
      }

      const checkedProfile = await api.profileCheck(input.connection, {
        kind: "all",
      });
      const publicationError = teamProfileAgentPublicationError(
        checkedProfile,
        agentId,
      );
      if (publicationError) throw new Error(publicationError);

      const profileAgent = checkedProfile?.agents.find(
        (agent) => agent.id === agentId,
      );
      if (!profileAgent) {
        throw new Error(`Profile agent not found: ${agentId}`);
      }

      const pushed = await api.profilePush(input.connection, {
        teamId: input.teamId,
        ensureHosted: true,
        hostedSourceAgentId: agentId,
        message: null,
      });
      const hosted = pushed.localProfile?.hosted;
      const materialization = hosted?.hostedSourceMaterialization;
      const runtimeAgentId = materialization?.runtimeAgentId;
      if (hosted?.teamId !== input.teamId || materialization?.agentId !== agentId ||
          materialization.status !== "uploaded" || !runtimeAgentId?.trim()) {
        throw new Error("Could not confirm the published agent in this workspace. Nothing was sent.");
      }

      input.applyBootstrapPayload(await api.bootstrap(input.connection));
      for (let attempt = 0; attempt < DIRECTORY_REFRESH_ATTEMPTS; attempt += 1) {
        const directory = await input.refreshDirectory();
        if (directory.agents.some(({ implementation }) =>
          implementation.type === "openpond-agent" && implementation.agentId === runtimeAgentId)) {
          return runtimeAgentId;
        }
        if (attempt < DIRECTORY_REFRESH_ATTEMPTS - 1) {
          await waitForDirectoryRefresh(200 * (attempt + 1));
        }
      }
      throw new Error(`${profileAgent.name} was published. Wait for the Team directory to refresh and retry the mention.`);
    },
    [
      input.applyBootstrapPayload,
      input.connection,
      input.refreshDirectory,
      input.teamId,
    ],
  );
}

function waitForDirectoryRefresh(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}
