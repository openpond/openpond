import type { AppPreferences } from "@openpond/contracts";
import type { createAccountRemoteRelayManager } from "../remote-relay/account-services.js";
import { deviceOwnsLocalSession, type DeviceLocalOwner } from "../remote-relay/local-scope.js";
import type { SqliteStore } from "../store/store.js";
import { createDesktopTeamMessaging } from "./team-messaging.js";

type MessagingDependencies = Parameters<typeof createDesktopTeamMessaging>[0];

export function createLocalTeamMessaging(input: Pick<MessagingDependencies, "upsertApproval" | "appendRuntimeEvent"> & {
  store: Pick<SqliteStore, "getSession" | "runtimeEventsForSession">;
  captureAutomationOwner(payload: null): Promise<DeviceLocalOwner | null>;
  loadAppPreferences(): Promise<AppPreferences>;
  relay(): Pick<ReturnType<typeof createAccountRemoteRelayManager>, "tracksSession" | "settings">;
}) {
  return createDesktopTeamMessaging({
    async replyHistory(id) {
      const session = await input.store.getSession(id);
      if (!session) return null;
      if (session.metadata?.ponderLocalOwner !== undefined) {
        const owner = await input.captureAutomationOwner(null);
        if (!owner || !deviceOwnsLocalSession(session, owner)) return null;
      }
      return { session, events: () => input.store.runtimeEventsForSession(id, { names: ["diagnostic"] }) };
    },
    tracksSession: id => input.relay().tracksSession(id),
    tracking: (teamId, userId) => input.relay().settings("tracking", { teamId, userId }),
    defaultTeam: async () => (await input.loadAppPreferences()).defaultTeamId ?? null,
    upsertApproval: input.upsertApproval,
    appendRuntimeEvent: input.appendRuntimeEvent,
  });
}
