import type { MentionedConnectedAppRef } from "@openpond/contracts";
import { workRuntimes } from "./connected-app-runtimes";

export const remoteToolLimit = 20;

function grantKey(owner: string, team: string, runtime: string) {
  return JSON.stringify(["openpond.remote-mcp", owner, team, runtime]);
}

export function selectedGrants(owner: string, team: string, runtime: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(grantKey(owner, team, runtime)) ?? "[]");
    if (Array.isArray(ids) && ids.length <= remoteToolLimit && ids.every(id => typeof id === "string")) return ids;
  } catch {
    // Corrupt or inaccessible preferences grant no tools.
  }
  return [];
}

export function saveGrants(owner: string, team: string, runtime: string, grants: string[]) {
  const key = grantKey(owner, team, runtime);
  if (grants.length) localStorage.setItem(key, JSON.stringify(grants));
  else localStorage.removeItem(key);
}

export function remoteMcpForTurn(owner: string | null, teamId: string | null | undefined, runtime: string): MentionedConnectedAppRef | null {
  if (!owner || !teamId || !workRuntimes.some(([id]) => id === runtime)) return null;
  const grants = selectedGrants(owner, teamId, runtime);
  if (!grants.length) return null;
  return { kind: "integration", provider: "mcp", teamId, appIds: ["mcp"],
    setupSurfaces: ["remote_mcp"], capabilities: grants };
}
