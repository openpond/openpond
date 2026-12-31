import { loadAuthenticatedOpenPondAccountContext } from "@openpond/runtime";
import type { HostedPonderBinding } from "../store/store-ponder-hosted.js";
import { createCapturedOpenPondPublicApiClient } from "./account-public-api-client.js";

export type HostedPonderAccess = {
  account: HostedPonderBinding;
  client: ReturnType<typeof createCapturedOpenPondPublicApiClient>;
};

export async function captureHostedPonderAccess(
  preferences: () => Promise<{ defaultTeamId?: string | null }>,
): Promise<HostedPonderAccess | null> {
  const context = await loadAuthenticatedOpenPondAccountContext();
  const id = context.accountState.profile?.id;
  if (context.accountState.state !== "signed_in" || !id) return null;
  const teamId = (await preferences()).defaultTeamId ?? null;
  const client = createCapturedOpenPondPublicApiClient(context, teamId ?? undefined);
  return { client, account: { id, apiBaseUrl: client.audience, teamId } };
}
