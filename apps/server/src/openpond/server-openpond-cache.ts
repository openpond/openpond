import { getLocalRecord, putLocalRecord } from "@openpond/persistence";
import {
  AccountStateSchema,
  OpenPondAppSchema,
  type AccountState,
  type CacheMetadata,
  type OpenPondApp,
  type RuntimeEvent,
} from "@openpond/contracts";
import {
  loadOpenPondAccountState,
  loadOpenPondAccountContext,
} from "@openpond/runtime";
import type { SqliteStore } from "../store/store.js";
import type { CacheEntry, OpenPondCachedData } from "../types.js";
import { event } from "../utils.js";

type AccountRow = AccountState["accounts"][number];

function accountIdentityKey(
  account: Pick<AccountRow, "handle" | "baseUrl">
): string {
  return `${account.handle.trim().toLowerCase()}|${
    account.baseUrl?.trim().replace(/\/+$/, "").toLowerCase() ?? "default"
  }`;
}

function hasResolvedDisplayLabel(account: AccountRow): boolean {
  const label = account.displayLabel?.trim();
  return Boolean(
    label && label.toLowerCase() !== account.handle.trim().toLowerCase()
  );
}

export function preserveCachedAccountIdentities(
  account: AccountState,
  cachedAccounts: AccountState[]
): AccountState {
  const fallbackRows = new Map<string, AccountRow>();
  for (const cached of cachedAccounts) {
    for (const candidate of cached.accounts) {
      const key = accountIdentityKey(candidate);
      const existing = fallbackRows.get(key);
      if (
        !existing ||
        (!existing.email && candidate.email) ||
        (!hasResolvedDisplayLabel(existing) &&
          hasResolvedDisplayLabel(candidate))
      ) {
        fallbackRows.set(key, candidate);
      }
    }
  }

  const accounts = account.accounts.map((candidate) => {
    const fallback = fallbackRows.get(accountIdentityKey(candidate));
    if (!fallback) return candidate;
    return {
      ...candidate,
      displayLabel: hasResolvedDisplayLabel(candidate)
        ? candidate.displayLabel
        : fallback.displayLabel,
      email: candidate.email ?? fallback.email,
      avatarUrl: candidate.avatarUrl ?? fallback.avatarUrl,
    };
  });
  const activeAccount =
    accounts.find((candidate) => candidate.isActive) ?? null;
  const unresolvedActiveLabel =
    !account.label.trim() ||
    account.label.trim().toLowerCase() ===
      account.activeProfile?.handle.trim().toLowerCase();

  return {
    ...account,
    accounts,
    label:
      unresolvedActiveLabel && activeAccount?.displayLabel
        ? activeAccount.displayLabel
        : account.label,
    email: account.email ?? activeAccount?.email ?? null,
    avatarUrl: account.avatarUrl ?? activeAccount?.avatarUrl ?? null,
  };
}

export function createOpenPondCache(deps: {
  store: SqliteStore;
  appendRuntimeEvent: (runtimeEvent: RuntimeEvent) => Promise<void>;
  isClosing: () => boolean;
}) {
  const { store, appendRuntimeEvent, isClosing } = deps;
  let refreshPromise: {
    scope: string | null;
    promise: Promise<OpenPondCachedData>;
  } | null = null;

  function openPondCacheScope(account: AccountState): string {
    const activeProfile = account.activeProfile;
    return `${activeProfile?.handle ?? "signed_out"}|${
      activeProfile?.baseUrl ?? "default"
    }|${account.apiBaseUrl ?? "default"}|${
      account.chatApiBaseUrl ?? "default"
    }`;
  }

  async function loadScaffoldApps(scope: string): Promise<OpenPondApp[]> {
    const entry = getLocalRecord<unknown>(store.home, "scaffold_registrations", scope);
    const rawApps = Array.isArray(entry?.value) ? entry.value : [];
    return rawApps
      .map((app) => OpenPondAppSchema.safeParse(app))
      .filter((result) => result.success)
      .map((result) => result.data);
  }

  async function upsertScaffoldApp(
    scope: string,
    app: OpenPondApp
  ): Promise<void> {
    const existing = await loadScaffoldApps(scope);
    const next = [
      app,
      ...existing.filter((candidate) => candidate.id !== app.id),
    ];
    putLocalRecord(store.home, "scaffold_registrations", scope, next);
  }

  async function mergeScaffoldApps(
    scope: string,
    apps: OpenPondApp[]
  ): Promise<OpenPondApp[]> {
    const scaffoldApps = await loadScaffoldApps(scope);
    const byId = new Map<string, OpenPondApp>();
    for (const app of scaffoldApps) byId.set(app.id, app);
    for (const app of apps) byId.set(app.id, app);
    return Array.from(byId.values());
  }

  function appendAppPage(
    existing: OpenPondApp[],
    page: OpenPondApp[]
  ): { apps: OpenPondApp[]; addedCount: number } {
    const existingIds = new Set(existing.map((app) => app.id));
    const appended = page.filter((app) => !existingIds.has(app.id));
    return { apps: [...existing, ...appended], addedCount: appended.length };
  }

  function metaFromCache(
    entry: CacheEntry<unknown> | null,
    source: CacheMetadata["source"],
    refreshing: boolean,
    lastRefreshError?: string | null
  ): CacheMetadata {
    return {
      asOf: entry?.updatedAt ?? null,
      refreshing,
      lastRefreshError: lastRefreshError ?? entry?.error ?? null,
      source,
    };
  }

  async function refreshOpenPondCache(
    expectedScope?: string | null
  ): Promise<OpenPondCachedData> {
    const normalizedExpectedScope = expectedScope?.trim() || null;
    if (
      refreshPromise &&
      (!normalizedExpectedScope ||
        refreshPromise.scope === normalizedExpectedScope)
    ) {
      return refreshPromise.promise;
    }

    const promise = (async () => {
      const result = await loadOpenPondAccountState();
      const cachedAccounts = Object.values(
        await store.getCacheEntriesByType<AccountState>("openpond.account")
      )
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .map((entry) => entry.payload);
      const account = preserveCachedAccountIdentities(
        AccountStateSchema.parse(result.account),
        cachedAccounts
      );
      const scope = openPondCacheScope(account);
      const [accountEntry, appsEntry] = await Promise.all([
        store.setCacheEntry(
          "openpond.account",
          scope,
          account,
          account.error
        ),
        store.getCacheEntry<OpenPondApp[]>("openpond.apps", scope),
      ]);

      return {
        account: accountEntry.payload,
        apps: await mergeScaffoldApps(scope, appsEntry?.payload ?? []),
        appsError: appsEntry?.error ?? null,
        accountMeta: metaFromCache(accountEntry, "fresh", false),
        appsMeta: metaFromCache(
          appsEntry,
          appsEntry ? "cache" : "empty",
          false
        ),
      };
    })().finally(() => {
      if (refreshPromise?.promise === promise) refreshPromise = null;
    });

    refreshPromise = { scope: normalizedExpectedScope, promise };
    return promise;
  }

  function refreshOpenPondCacheInBackground(scope: string): void {
    if (refreshPromise?.scope === scope || isClosing()) return;
    void refreshOpenPondCache(scope).catch((error) => {
      if (isClosing()) return;
      void appendRuntimeEvent(
        event({
          name: "diagnostic",
          source: "server",
          status: "failed",
          output: error instanceof Error ? error.message : String(error),
        })
      );
    });
  }

  async function loadOpenPondData(
    options: { force?: boolean; resolveAccountProfile?: boolean } = {}
  ): Promise<OpenPondCachedData> {
    const context = await loadOpenPondAccountContext();
    const scope = openPondCacheScope(context.accountState);
    const [cachedAccount, cachedApps] = await Promise.all([
      store.getCacheEntry<AccountState>("openpond.account", scope),
      store.getCacheEntry<OpenPondApp[]>("openpond.apps", scope),
    ]);
    const needsFreshAccountProfile = Boolean(
      context.token &&
        (!cachedAccount ||
          (cachedAccount.payload.state === "signed_in" &&
            !cachedAccount.payload.profile?.id))
    );

    // Desktop startup needs a verified actor before it can restore a workspace layout.
    if (options.force || (options.resolveAccountProfile && needsFreshAccountProfile)) {
      return refreshOpenPondCache(scope);
    }

    if (needsFreshAccountProfile) {
      refreshOpenPondCacheInBackground(scope);
    }

    const refreshingThisScope = Boolean(
      refreshPromise && refreshPromise.scope === scope
    );
    return {
      account: cachedAccount?.payload ?? context.accountState,
      apps: await mergeScaffoldApps(scope, cachedApps?.payload ?? []),
      appsError: cachedApps?.error ?? null,
      accountMeta: metaFromCache(
        cachedAccount,
        cachedAccount ? "cache" : "empty",
        refreshingThisScope
      ),
      appsMeta: metaFromCache(
        cachedApps,
        cachedApps ? "cache" : "empty",
        refreshingThisScope
      ),
    };
  }

  async function waitForOpenPondRefresh(): Promise<void> {
    await refreshPromise?.promise.catch(() => undefined);
  }

  return {
    appendAppPage,
    loadOpenPondData,
    mergeScaffoldApps,
    metaFromCache,
    openPondCacheScope,
    upsertScaffoldApp,
    waitForOpenPondRefresh,
  };
}
