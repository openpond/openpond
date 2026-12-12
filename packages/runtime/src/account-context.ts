import { configuredProfilesFromConfig, loadGlobalConfig, setActiveProfile } from "@openpond/cloud";
import type { RuntimeAccountContext, RuntimeLocalConfig } from "./types.js";
import { toAccountState } from "./account-state.js";
import { accountToken, findActiveAccount, normalizeProfiles } from "./selectors.js";
import { normalizeBaseUrl, resolveHostedChatApiBaseUrl, resolvePublicApiBaseUrl } from "./urls.js";

export async function loadOpenPondAccountContext(
  requestedHandle?: string | null,
  requestedBaseUrl?: string | null
): Promise<RuntimeAccountContext> {
  // Derive the profile selector and credentials from the same account snapshot.
  const global = await loadGlobalConfig();
  const config = global as RuntimeLocalConfig;
  const profiles = normalizeProfiles(configuredProfilesFromConfig(global));
  const account = findActiveAccount(config, requestedHandle, requestedBaseUrl);
  const token = accountToken(account);
  const apiBaseUrl = resolvePublicApiBaseUrl(account, config);
  const chatApiBaseUrl = resolveHostedChatApiBaseUrl(account, config, apiBaseUrl);
  return {
    config,
    profiles,
    account,
    token,
    apiBaseUrl,
    chatApiBaseUrl,
    accountState: toAccountState({ config, profiles, account, token, apiBaseUrl }),
  };
}

export async function switchOpenPondAccount(input: {
  handle: string;
  baseUrl?: string | null;
}): Promise<RuntimeAccountContext> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  await setActiveProfile(input.handle, {
    baseUrl,
  });
  return loadOpenPondAccountContext(input.handle, baseUrl);
}
