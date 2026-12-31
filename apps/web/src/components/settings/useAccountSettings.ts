import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { BootstrapPayload } from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { reportDesktopAccount } from "../../lib/desktop-analytics";
import { connectionQueryScope } from "../../lib/query-scope";
import { openPondAccountScopeKey } from "../../lib/account-scope";
import { teamMemberSessionKey } from "../../lib/team-member-query";

export type SaveOpenPondAccountInput = {
  apiKey: string;
  handle?: string | null;
  baseUrl: string;
  apiBaseUrl: string;
  environment?: string | null;
};

export function useAccountSettings({
  connection,
  onError,
  onPayload,
}: {
  connection: ClientConnection | null;
  onError: (message: string | null) => void;
  onPayload: (payload: BootstrapPayload) => void;
}) {
  const [saving, setSaving] = useState(false);
  const queries = useQueryClient();
  const [refreshingAccounts, setRefreshingAccounts] = useState(false);

  async function switchAccount(
    handleValue: string,
    baseUrlValue?: string | null
  ) {
    if (!connection) return;
    setSaving(true);
    onError(null);
    try {
      const switchedPayload = await api.switchOpenPondAccount(connection, {
        handle: handleValue,
        baseUrl: baseUrlValue ?? null,
      });
      onPayload(switchedPayload);
    } catch (switchError) {
      onError(
        switchError instanceof Error ? switchError.message : String(switchError)
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeAccount(
    handleValue: string,
    baseUrlValue?: string | null
  ): Promise<boolean> {
    if (!connection) return false;
    setSaving(true);
    onError(null);
    try {
      const removedPayload = await api.removeOpenPondAccount(connection, {
        handle: handleValue,
        baseUrl: baseUrlValue ?? null,
      });
      onPayload(removedPayload);
      return true;
    } catch (removeError) {
      onError(
        removeError instanceof Error ? removeError.message : String(removeError)
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveAccount(input: SaveOpenPondAccountInput) {
    if (!connection || !input.apiKey.trim()) return;
    setSaving(true);
    onError(null);
    try {
      const handle = input.handle?.trim();
      const environment = input.environment?.trim();
      const savedPayload = await api.saveOpenPondAccount(connection, {
        apiKey: input.apiKey.trim(),
        handle: handle || undefined,
        baseUrl: input.baseUrl,
        apiBaseUrl: input.apiBaseUrl,
        environment: environment || "custom",
        setActive: true,
      });
      reportDesktopAccount(savedPayload.account, true);
      onPayload(savedPayload);
    } catch (saveError) {
      onError(
        saveError instanceof Error ? saveError.message : String(saveError)
      );
      throw saveError;
    } finally {
      setSaving(false);
    }
  }

  async function refreshAccounts() {
    if (!connection) return;
    setRefreshingAccounts(true);
    onError(null);
    try {
      const refreshed = await api.refreshOpenPondAccounts(connection);
      onPayload(refreshed);
      const { account } = refreshed;
      await queries.invalidateQueries({
        queryKey: teamMemberSessionKey(connectionQueryScope(connection), openPondAccountScopeKey(account), account.profile?.id ?? null),
      });
    } catch (refreshError) {
      onError(
        refreshError instanceof Error
          ? refreshError.message
          : String(refreshError)
      );
    } finally {
      setRefreshingAccounts(false);
    }
  }

  return {
    refreshingAccounts,
    saving,
    refreshAccounts,
    removeAccount,
    saveAccount,
    switchAccount,
  };
}
