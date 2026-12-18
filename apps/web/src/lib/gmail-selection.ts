import type { MentionedConnectedAppRef } from "@openpond/contracts";

export const mailboxRuntimes = [
  ["openpond", "OpenPond"],
  ["claude-code", "Claude Code"],
  ["codex", "Codex"],
] as const;

function mailboxKey(owner: string, team: string, runtime: string) {
  return JSON.stringify(["openpond.gmail.account", owner, team, runtime]);
}

// Store only the opaque Sandbox reference. The service checks the grant on every call.
export function selectMailbox(owner: string, team: string, runtime: string, connectionId: string) {
  const key = mailboxKey(owner, team, runtime);
  if (connectionId) localStorage.setItem(key, connectionId);
  else localStorage.removeItem(key);
}

export function selectedMailbox(owner: string, team: string, runtime: string) {
  return localStorage.getItem(mailboxKey(owner, team, runtime)) ?? "";
}

export function mailboxForTurn(owner: string | null, teamId: string | null | undefined,
  runtime: string): MentionedConnectedAppRef | null {
  if (!owner || !teamId || !mailboxRuntimes.some(([id])=>id===runtime)) return null;
  const id = selectedMailbox(owner, teamId, runtime);
  if (!id) return null;
  return { kind:"integration", provider:"gmail", teamId, appIds:["gmail"],
    setupSurfaces:["oauth_connector"], connectionIds:[id], capabilities:["gmail.thread.read"] };
}
