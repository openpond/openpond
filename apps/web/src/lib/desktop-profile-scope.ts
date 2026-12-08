import type { BootstrapPayload } from "@openpond/contracts";
import { openPondAccountScopeKey } from "./account-scope";

export function desktopProfileScope(
  payload: BootstrapPayload | null,
  workspaceId = payload?.preferences.defaultTeamId ?? null,
): string {
  return JSON.stringify([
    payload?.server.id,
    openPondAccountScopeKey(payload?.account),
    payload?.account.state,
    workspaceId,
    payload?.profile.activeProfile,
    payload?.profile.repoPath,
    payload?.profile.sourcePath,
  ]);
}
