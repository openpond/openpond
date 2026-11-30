import { WorkspaceCreditsSchema } from "@openpond/contracts";
import type { RuntimeAccountContext } from "@openpond/runtime";
import { createCapturedOpenPondPublicApiClient } from "./account-public-api-client.js";

export async function readWorkspaceCredits(url: URL, loadAccount: () => Promise<RuntimeAccountContext>) {
  const teamId = url.searchParams.get("teamId");
  const actorId = url.searchParams.get("actorId");
  const apiOrigin = url.searchParams.get("apiOrigin");
  if (!teamId || !/^[A-Za-z0-9_-]{3,191}$/.test(teamId) || !actorId || !apiOrigin) return null;
  const context = await loadAccount();
  if (context.accountState.state !== "signed_in" || !context.token) return null;
  const client = createCapturedOpenPondPublicApiClient(context, teamId);
  if (client.audience !== apiOrigin) return null;
  const credits = WorkspaceCreditsSchema.parse(await client.request({
    path: "/account/workspace-credits",
    timeoutMs: 10_000,
    redirect: "error",
  }));
  const active = await loadAccount();
  if (credits.teamId !== teamId || credits.actorId !== actorId || active.token !== context.token ||
    active.apiBaseUrl !== context.apiBaseUrl || active.accountState.baseUrl !== context.accountState.baseUrl ||
    active.accountState.activeProfile?.handle !== context.accountState.activeProfile?.handle) return null;
  return credits;
}
