import type { MentionedConnectedAppRef } from "@openpond/contracts";

import { workRuntimes } from "./connected-app-runtimes";

type PersonalProvider = "drive" | "gmail";

function accountKey(provider: PersonalProvider, owner: string, team: string, runtime: string) {
  return JSON.stringify(["openpond." + provider + ".account", owner, team, runtime]);
}

// Store only the opaque Sandbox reference. The service checks the grant on every call.
export function selectAccount(provider: PersonalProvider, owner: string, team: string, runtime: string, connectionId: string) {
  const key = accountKey(provider, owner, team, runtime);
  if (connectionId) localStorage.setItem(key, connectionId);
  else localStorage.removeItem(key);
}

export function selectedAccount(provider: PersonalProvider, owner: string, team: string, runtime: string) {
  return localStorage.getItem(accountKey(provider, owner, team, runtime)) ?? "";
}

export function accountForTurn(provider: PersonalProvider, owner: string | null, teamId: string | null | undefined,
  runtime: string): MentionedConnectedAppRef | null {
  if (!owner || !teamId || !workRuntimes.some(([id])=>id===runtime)) return null;
  const saved = selectedAccount(provider, owner, teamId, runtime);
  const write = provider === "drive" && saved.startsWith("write:");
  const id = write ? saved.slice("write:".length) : saved;
  if (!id) return null;
  return { kind:"integration", provider, teamId, appIds:[provider],
    setupSurfaces:["oauth_connector"], connectionIds:[id], capabilities: provider === "gmail" ? ["gmail.thread.read"]
      : write ? ["drive.file.read", "drive.file.write"] : ["drive.file.read"] };
}
