import { useQueryClient } from "@tanstack/react-query";
import { trainingNavigationQuery } from "./useTrainingNavigation";
import { afterWorkspacePaint } from "../startup/after-workspace-paint";
import { preloadHomeLayout } from "../components/workspace/dock/layout-store";
import { projectMembershipScope } from "./useProjectMemberships";
import { retainedProjectScopeKey, savedProjectFocusQuery } from "./useDesktopTrainingProjects";
import { CHAT_SELECTION_KEY, preferredChatModel, readChatSelectionPreference } from "../lib/chat-selection-preference";
import { reportDesktopAccount } from "../lib/desktop-analytics";
import { connectClientChoices, useHydratedClientChoice, clientChoiceSaveIssue, clientChoiceStorage, subscribeClientChoices } from "../lib/client-choice-storage";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  Approval,
  BootstrapPayload,
  ChatProvider,
  CodexPermissionMode,
  CodexReasoningEffort,
  OpenPondCommandAccessMode,
  RuntimeEvent,
  Session,
  SidebarAppPreferences,
} from "@openpond/contracts";
import { api, resolveConnection, type ClientConnection, type PreferencesPayload } from "../api";
import { normalizePreferences, parseProjectSelection, projectSelectionKey, providerOptionsFromSettings } from "../lib/app-models";
import { latestReadyLocalCreateImproveProfileRefreshKey } from "../lib/create-pipeline-profile-refresh";
import {
  normalizeOpenPondOrganization,
  resolveDefaultOpenPondOrganization,
} from "../lib/cloud-project-utils";
import { isSameConnection } from "../lib/layout";
import { isConnectionErrorMessage } from "../lib/error-messages";
import { reportConnectionRestored } from "../api/connection-status";
import { useConnectionRecovery } from "./useConnectionRecovery";
import type { OpenPondOrganization } from "../lib/organization-types";
import {
  openPondOrganizationCacheKey,
  preloadOpenPondOrganizations,
} from "../lib/openpond-organization-memory";
import { preloadSandboxAgents } from "../lib/sandbox-agent-memory";
import {
  mergeSidebarAppPreferencesPreservingRecentLocal,
  recordSidebarAppPreferenceChanges,
  type SidebarAppPreferenceChangeTimes,
} from "../lib/sidebar-preference-state";
import {
  mergeBootstrapSessionListPreservingLocalState,
  mergeSessionListPreservingLocalSidebarState,
  recordSessionSidebarStateChanges,
  shouldPreserveMissingBootstrapSession,
  type SessionSidebarStateChangeTimes,
} from "../lib/session-state";
import {
  latestRuntimeEventSequence,
} from "../lib/runtime-event-lists";
import { RuntimeEventStore } from "../lib/runtime-event-store";
import { signedResourceUrlCache } from "../lib/signed-resource-url-cache";
import {
  appStartupState,
  type AppStartupStageId,
} from "../startup/app-startup";
import { apiFetch } from "../api/api-client";
import { isCodexHistorySessionId } from "../lib/sidebar-session-projects";
import { desktopBootstrapPreload, hasDeferredHistory, loadDesktopStartup, releaseDesktopBootstrapPreload } from "../startup/desktop-bootstrap";
import { useRuntimeEvents } from "./useAppEffects";
import { useStartupRecovery } from "./useStartupRecovery";
import { useAccountScopeRefresh } from "./useAccountScopeRefresh";
import type { AccountScopeRefresh } from "../lib/account-scope-refresh";

type SetState<T> = Dispatch<SetStateAction<T>>;

const ORGANIZATION_REFRESH_INTERVAL_MS = 60_000;

export function useAppBootstrap(params: {
  onInitialWorkspace: (payload: BootstrapPayload) => void;
  selectedSessionId: string | null;
  setDraftModel: SetState<string>;
  setDraftProvider: SetState<ChatProvider>;
  setCodexPermissionMode: SetState<CodexPermissionMode>;
  setCodexReasoningEffort: SetState<CodexReasoningEffort>;
  setOpenPondCommandAccessMode: SetState<OpenPondCommandAccessMode>;
  setError: SetState<string | null>;
  setSelectedAppId: SetState<string | null>;
  setSelectedProjectId: SetState<string | null>;
  setSelectedSessionId: SetState<string | null>;
}) {
  const {
    selectedSessionId,
    setDraftModel,
    setDraftProvider,
    setCodexPermissionMode,
    setCodexReasoningEffort,
    setOpenPondCommandAccessMode,
    setError,
    setSelectedAppId,
    setSelectedProjectId,
    setSelectedSessionId,
  } = params;
  const queryClient = useQueryClient();
  const onInitialWorkspace = useRef(params.onInitialWorkspace);
  onInitialWorkspace.current = params.onInitialWorkspace;
  const [connection, setConnection] = useState<ClientConnection | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [runtimeEventStore] = useState(() => new RuntimeEventStore());
  const events = useSyncExternalStore(
    runtimeEventStore.subscribeSummary,
    runtimeEventStore.getSummaryEvents,
    runtimeEventStore.getSummaryEvents,
  );
  const mergeSessionEvents = useCallback((page: readonly RuntimeEvent[]) => {
    runtimeEventStore.mergeBootstrap(page);
  }, [runtimeEventStore]);
  const appendRuntimeEvents = useCallback((nextEvents: readonly RuntimeEvent[]) => {
    runtimeEventStore.appendLive(nextEvents);
  }, [runtimeEventStore]);
  const [runtimeEventStreamStart, setRuntimeEventStreamStart] = useState<{
    afterSequence: number;
    serverId: string;
  } | null>(null);
  const [sessions, setSessionsState] = useState<Session[]>([]);
  const [codexHistorySessions, setCodexHistorySessionsState] = useState<Session[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [appPreferences, setAppPreferencesState] = useState<SidebarAppPreferences>({});
  const [startupStage, setStartupStage] = useState<AppStartupStageId>("connecting");
  const organizationRefreshAccountKey = openPondOrganizationCacheKey(bootstrap?.account);
  const analyticsAccount = bootstrap?.account;
  useEffect(() => {
    if (analyticsAccount) reportDesktopAccount(analyticsAccount);
  }, [analyticsAccount]);
  const appPreferenceChangeTimesRef = useRef<SidebarAppPreferenceChangeTimes>({});
  const sessionSidebarChangeTimesRef = useRef<SessionSidebarStateChangeTimes>({});
  const codexHistorySessionSidebarChangeTimesRef = useRef<SessionSidebarStateChangeTimes>({});
  const sessionsRef = useRef<Session[]>([]);
  const codexHistorySessionsRef = useRef<Session[]>([]);
  const bootstrapServerIdRef = useRef<string | null>(null);
  const defaultTeamSyncKeyRef = useRef<string | null>(null);
  const startupReadyRef = useRef(false);
  const clientChoiceAccountKeyRef = useRef<string | null>(null);
  const profileRefreshCreatePipelineKeyRef = useRef<string | null>(null);
  const accountScopeRefreshRef = useRef<AccountScopeRefresh | null>(null);
  const startupProviderRefreshRef = useRef<AbortController | null>(null);

  useEffect(() => () => startupProviderRefreshRef.current?.abort(), []);

  useEffect(() => {
    signedResourceUrlCache.activateConnection(connection);
    signedResourceUrlCache.activateAccountScope(organizationRefreshAccountKey);
  }, [connection, organizationRefreshAccountKey]);

  const setBlockingStartupStage = useCallback((stage: Exclude<AppStartupStageId, "ready">) => {
    if (!startupReadyRef.current) setStartupStage(stage);
  }, []);

  const setAppPreferences = useCallback<Dispatch<SetStateAction<SidebarAppPreferences>>>((action) => {
    setAppPreferencesState((current) => {
      const next = typeof action === "function" ? action(current) : action;
      recordSidebarAppPreferenceChanges(appPreferenceChangeTimesRef.current, current, next);
      return next;
    });
  }, []);

  const setSessions = useCallback<Dispatch<SetStateAction<Session[]>>>((action) => {
    setSessionsState((current) => {
      const next = typeof action === "function" ? action(current) : action;
      recordSessionSidebarStateChanges(sessionSidebarChangeTimesRef.current, current, next);
      sessionsRef.current = next;
      return next;
    });
  }, []);

  const setCodexHistorySessions = useCallback<Dispatch<SetStateAction<Session[]>>>((action) => {
    setCodexHistorySessionsState((current) => {
      const next = typeof action === "function" ? action(current) : action;
      recordSessionSidebarStateChanges(codexHistorySessionSidebarChangeTimesRef.current, current, next);
      codexHistorySessionsRef.current = next;
      return next;
    });
  }, []);

  const completeStartup = useCallback(() => {
    if (startupReadyRef.current) return;
    startupReadyRef.current = true;
    setStartupStage("ready");
  }, []);

  const expectedHistory = useRef<Session[] | undefined>(undefined);
  const pendingHistory = hasDeferredHistory(bootstrap) ? bootstrap?.codexHistorySessions : null;
  const serverId = bootstrap?.server.id;
  useEffect(() => {
    if (!pendingHistory || !connection || !serverId) return;
    const controller = new AbortController();
    const stillCurrent = () => !controller.signal.aborted && expectedHistory.current === pendingHistory;
    const loadHistory = () => {
      if (!stillCurrent()) return;
      performance.mark("openpond.startup.history.start");
      void apiFetch<{ serverId: string; sessions: Session[] }>(connection, "/v1/bootstrap?projection=history", {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
      }).then(result => {
        if (!stillCurrent()) return;
        if (result.serverId !== serverId) throw new Error("The server changed while loading conversation history.");
        // Keep newer live rows and any sidebar changes made during the scan.
        setCodexHistorySessionsState(current => {
          const next = mergeBootstrapSessionListPreservingLocalState(
            current, result.sessions, codexHistorySessionSidebarChangeTimesRef.current,
          );
          codexHistorySessionsRef.current = next;
          return next;
        });
        setBootstrap(current => current?.codexHistorySessions === pendingHistory
          ? { ...current, historyDeferred: false, codexHistorySessions: result.sessions }
          : current);
        performance.mark("openpond.startup.history.end");
      }).catch(error => {
        if (!stillCurrent()) return;
        setBootstrap(current => current?.codexHistorySessions === pendingHistory
          ? { ...current, historyDeferred: false }
          : current);
        setError(error instanceof Error ? error.message : String(error));
      });
    };
    const cancel = window.openpond ? afterWorkspacePaint(loadHistory) : undefined;
    if (!cancel) loadHistory();
    return () => {
      cancel?.();
      controller.abort();
    };
  }, [connection, serverId, pendingHistory, organizationRefreshAccountKey, setError]);

  const applyBootstrapPayload = useCallback(
    (payload: BootstrapPayload) => {
      accountScopeRefreshRef.current?.invalidate();
      const previousServerId = bootstrapServerIdRef.current;
      const sameServer = !previousServerId || previousServerId === payload.server.id;
      bootstrapServerIdRef.current = payload.server.id;
      expectedHistory.current = hasDeferredHistory(payload) ? payload.codexHistorySessions : undefined;
      setRuntimeEventStreamStart((current) =>
        current?.serverId === payload.server.id
          ? current
          : {
              afterSequence:
                payload.eventWindow?.latestSequence
                ?? latestRuntimeEventSequence(payload.events)
                ?? 0,
              serverId: payload.server.id,
            },
      );
      setBootstrap(payload);
      if (sameServer) runtimeEventStore.mergeBootstrap(payload.events);
      else runtimeEventStore.replace(payload.events);
      setSessionsState((current) => {
        const next = sameServer
          ? mergeBootstrapSessionListPreservingLocalState(
              current,
              payload.sessions,
              sessionSidebarChangeTimesRef.current,
            )
          : mergeSessionListPreservingLocalSidebarState(
              current,
              payload.sessions,
              sessionSidebarChangeTimesRef.current,
            );
        sessionsRef.current = next;
        return next;
      });
      setCodexHistorySessionsState((current) => {
        const next = sameServer
          ? mergeBootstrapSessionListPreservingLocalState(
              current,
              payload.codexHistorySessions ?? [],
              codexHistorySessionSidebarChangeTimesRef.current,
            )
          : mergeSessionListPreservingLocalSidebarState(
              current,
              payload.codexHistorySessions ?? [],
              codexHistorySessionSidebarChangeTimesRef.current,
            );
        codexHistorySessionsRef.current = next;
        return next;
      });
      setApprovals(payload.approvals);
      setAppPreferencesState((current) =>
        mergeSidebarAppPreferencesPreservingRecentLocal(
          current,
          payload.sidebarAppPreferences,
          appPreferenceChangeTimesRef.current,
        ),
      );
      setSelectedAppId((current) => (current && payload.apps.some((app) => app.id === current) ? current : null));
      setSelectedProjectId((current) => {
        if (!current) return null;
        const selection = parseProjectSelection(current);
        if (selection?.kind === "local" && payload.localProjects.some((project) => project.id === selection.id)) {
          return projectSelectionKey("local", selection.id);
        }
        if (selection?.kind === "cloud" && (payload.cloudProjects ?? []).some((project) => project.id === selection.id)) {
          return projectSelectionKey("cloud", selection.id);
        }
        if (payload.localProjects.some((project) => project.id === current)) return projectSelectionKey("local", current);
        if ((payload.cloudProjects ?? []).some((project) => project.id === current)) return projectSelectionKey("cloud", current);
        return null;
      });
      setSelectedSessionId((current) => {
        if (!current) return null;
        if (sameServer && hasDeferredHistory(payload) && isCodexHistorySessionId(current)) return current;
        const incomingSessions = [...payload.sessions, ...(payload.codexHistorySessions ?? [])];
        if (incomingSessions.some((session) => session.id === current && !session.archived)) return current;
        if (!sameServer) return null;
        const existingSession =
          sessionsRef.current.find((session) => session.id === current) ??
          codexHistorySessionsRef.current.find((session) => session.id === current) ??
          null;
        return existingSession &&
          !existingSession.archived &&
          shouldPreserveMissingBootstrapSession(existingSession, incomingSessions)
          ? current
          : null;
      });
    },
    [runtimeEventStore, setSelectedAppId, setSelectedProjectId, setSelectedSessionId]
  );

  const applyPreferencesPayload = useCallback((payload: PreferencesPayload) => {
    accountScopeRefreshRef.current?.invalidate();
    setBootstrap((current) => (current ? { ...current, preferences: payload.preferences } : current));
  }, []);

  useAccountScopeRefresh({ connection, events, afterSequence: runtimeEventStreamStart?.afterSequence ?? null,
    refreshRef: accountScopeRefreshRef, setBootstrap, setError });

  const rememberedChatSelection = useSyncExternalStore(
    subscribeClientChoices,
    () => clientChoiceStorage.getItem(CHAT_SELECTION_KEY),
    () => null,
  );
  useEffect(() => {
    if (selectedSessionId) return;
    const preferences = normalizePreferences(bootstrap?.preferences);
    const remembered = readChatSelectionPreference();
    const selectedProvider = remembered?.provider ?? bootstrap?.preferences.defaultChatProvider;
    const selectedModel = remembered?.model ?? bootstrap?.preferences.defaultChatModel;
    const hiddenProvider = selectedProvider === "openpond" && !(selectedModel?.startsWith("managed:") || selectedModel?.startsWith("managed-"))
      && !bootstrap?.providers?.modelCaches.openpond?.models.some(model => model.id === selectedModel && model.raw?.managedServing === true);
    const fallbackProvider = providerOptionsFromSettings(bootstrap?.providers, { enabledOnly: true })[0]!.value;
    const selection = hiddenProvider
      ? { provider: fallbackProvider, model: preferredChatModel(fallbackProvider, bootstrap?.providers) }
      : remembered ?? { provider: preferences.defaultChatProvider, model: preferences.defaultChatModel };
    setDraftProvider(selection.provider);
    setDraftModel(selection.model);
  }, [
    selectedSessionId,
    bootstrap?.preferences.defaultChatProvider,
    bootstrap?.preferences.defaultChatModel,
    bootstrap?.providers,
    rememberedChatSelection,
    setDraftModel,
    setDraftProvider,
  ]);

  useEffect(() => {
    setCodexPermissionMode(normalizePreferences(bootstrap?.preferences).codexPermissionMode);
  }, [
    bootstrap?.preferences.codexPermissionMode,
    setCodexPermissionMode,
  ]);

  useEffect(() => {
    setCodexReasoningEffort(normalizePreferences(bootstrap?.preferences).codexReasoningEffort);
  }, [
    bootstrap?.preferences.codexReasoningEffort,
    setCodexReasoningEffort,
  ]);

  useEffect(() => {
    setOpenPondCommandAccessMode(
      normalizePreferences(bootstrap?.preferences).openPondCommandAccessMode,
    );
  }, [
    bootstrap?.preferences.openPondCommandAccessMode,
    setOpenPondCommandAccessMode,
  ]);

  useEffect(() => {
    if (!connection || !bootstrap) {
      defaultTeamSyncKeyRef.current = null;
      return;
    }

    if (bootstrap.account.state !== "signed_in") {
      defaultTeamSyncKeyRef.current = null;
      return;
    }

    const accountKey = openPondOrganizationCacheKey(bootstrap.account);
    if (!accountKey) {
      defaultTeamSyncKeyRef.current = null;
      return;
    }

    const currentDefaultTeamId = bootstrap.preferences.defaultTeamId?.trim() ?? "";
    const syncKey = defaultTeamPreferenceSyncKey(
      accountKey,
      currentDefaultTeamId,
      bootstrap.accountMeta.asOf ?? "initial",
    );
    if (defaultTeamSyncKeyRef.current === syncKey) return;
    defaultTeamSyncKeyRef.current = syncKey;

    let cancelled = false;
    const preloadTeamAgents = (teamId: string) =>
      preloadSandboxAgents({
        teamId,
        accountKey,
        fetchAgents: async (nextTeamId) => {
          const agentsPayload = await api.listSandboxAgents(connection, { teamId: nextTeamId });
          return agentsPayload.agents;
        },
      }).catch(() => {
        if (!cancelled && defaultTeamSyncKeyRef.current === syncKey) {
          defaultTeamSyncKeyRef.current = null;
        }
      });

    void preloadOpenPondOrganizations({
      accountKey,
      force: true,
      fetchOrganizations: () => fetchActiveOpenPondOrganizations(connection),
    })
      .then(async (activeOrganizations) => {
        if (cancelled) return;
        if (activeOrganizations.length === 0) return;

        const currentDefaultStillActive =
          Boolean(currentDefaultTeamId) &&
          activeOrganizations.some((organization) => organization.teamId === currentDefaultTeamId);
        if (currentDefaultStillActive) {
          await preloadTeamAgents(currentDefaultTeamId);
          return;
        }

        const fallbackTeamId = resolveDefaultOpenPondOrganization(activeOrganizations)?.teamId;
        if (!fallbackTeamId) return;
        if (currentDefaultTeamId) {
          setError("The configured default team is unavailable for this account. Select an available team in account settings.");
          return;
        }
        await preloadTeamAgents(fallbackTeamId);
      })
      .catch((defaultTeamError) => {
        if (cancelled) return;
        defaultTeamSyncKeyRef.current = null;
        setError(defaultTeamError instanceof Error ? defaultTeamError.message : String(defaultTeamError));
      });
    return () => {
      cancelled = true;
    };
  }, [
    bootstrap?.account,
    bootstrap?.accountMeta.asOf,
    bootstrap?.preferences.defaultTeamId,
    connection,
    setError,
  ]);

  useEffect(() => {
    if (!connection || !organizationRefreshAccountKey) return;
    let refreshing = false;
    const refreshOrganizations = () => {
      if (refreshing) return;
      refreshing = true;
      void preloadOpenPondOrganizations({
        accountKey: organizationRefreshAccountKey,
        force: true,
        fetchOrganizations: () => fetchActiveOpenPondOrganizations(connection),
      })
        .catch(() => undefined)
        .finally(() => {
          refreshing = false;
        });
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshOrganizations();
    };
    const intervalId = window.setInterval(
      refreshOrganizations,
      ORGANIZATION_REFRESH_INTERVAL_MS,
    );
    window.addEventListener("focus", refreshOrganizations);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshOrganizations);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [connection, organizationRefreshAccountKey]);

  useHydratedClientChoice(() => {
    const issue = clientChoiceSaveIssue();
    if (issue) setError(issue);
    else setError((current) => current?.startsWith("Preference changes have not been saved.") ? null : current);
  });
  useEffect(() => {
    if (!connection || organizationRefreshAccountKey === clientChoiceAccountKeyRef.current) return;
    clientChoiceAccountKeyRef.current = organizationRefreshAccountKey;
    // An account switch keeps the local server token, but changes the owner of
    // these choices. It must supersede any hydration for the previous account.
    void connectClientChoices(connection, { force: true }).catch((error) => setError(String(error)));
  }, [connection, organizationRefreshAccountKey, setError]);

  const load = useCallback(async (signal: AbortSignal) => {
    startupProviderRefreshRef.current?.abort();
    setBlockingStartupStage("connecting");
    setRuntimeEventStreamStart(null);
    const preload = desktopBootstrapPreload();
    const nextConnection = await (preload?.connection ?? resolveConnection());
    signal.throwIfAborted();
    setBlockingStartupStage("account");
    const payload = await (preload?.payload ?? loadDesktopStartup(nextConnection, signal)).catch((error: unknown) => {
      if (!signal.aborted) releaseDesktopBootstrapPreload(preload);
      throw error;
    });
    signal.throwIfAborted();
    releaseDesktopBootstrapPreload(preload);
    clientChoiceAccountKeyRef.current = openPondOrganizationCacheKey(payload.account);
    if (!startupReadyRef.current) {
      performance.mark("openpond.startup.data");
      void window.openpond?.beginStartupExit?.();
      // The shell is keyed by project. Resolve the local selection during
      // the splash exit so the first keystroke is never sent to a temporary
      // dock that is about to be replaced. Reuse the normal scoped query.
      if (window.openpond) {
        const { account, profile, preferences } = payload;
        const teamId = preferences.defaultTeamId ?? null;
        preloadHomeLayout(payload);
        void queryClient.prefetchQuery(trainingNavigationQuery(nextConnection, profile.activeProfile ?? "default"));
        const scope = projectMembershipScope(account, profile, teamId);
        const localKey = retainedProjectScopeKey(account, profile, teamId);
        await queryClient.prefetchQuery(savedProjectFocusQuery(nextConnection, scope, localKey, signal));
        signal.throwIfAborted();
        // Restore the correct draft before mounting the editor for the first time.
        onInitialWorkspace.current(payload);
      }
    }
    // Publish the connection and its owner in one commit. Queries must not
    // start against a temporary signed-out scope during account hydration.
    setConnection(current => isSameConnection(current, nextConnection) ? current : nextConnection);
    applyBootstrapPayload(payload);
    completeStartup();
    reportConnectionRestored(nextConnection);
    setError((current) =>
      current && (isConnectionErrorMessage(current) || current === "Event stream disconnected") ? null : current
    );
    const controller = new AbortController();
    startupProviderRefreshRef.current = controller;
    const accountKey = openPondOrganizationCacheKey(payload.account);
    const workspaceTeamId = payload.preferences.defaultTeamId ?? null;
    const refreshProviders = () => {
      void api.desktopProviderSnapshot(nextConnection, controller.signal).then(snapshot => {
        if (controller.signal.aborted || snapshot.workspaceTeamId !== workspaceTeamId ||
            openPondOrganizationCacheKey(snapshot.account) !== accountKey) return;
        setBootstrap(current => {
          if (!current || current.server.id !== payload.server.id || current.providers !== payload.providers ||
              (current.preferences.defaultTeamId ?? null) !== workspaceTeamId ||
              openPondOrganizationCacheKey(current.account) !== accountKey) return current;
          return { ...current, providers: snapshot.providers, codex: snapshot.codex };
        });
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        if (!isConnectionErrorMessage(message)) setError(current => current ?? message);
      }).finally(() => {
        if (startupProviderRefreshRef.current === controller) startupProviderRefreshRef.current = null;
      });
    };
    if (window.openpond) {
      const cancel = afterWorkspacePaint(refreshProviders);
      controller.signal.addEventListener("abort", cancel, { once: true });
    } else refreshProviders();
  }, [applyBootstrapPayload, completeStartup, queryClient, setBlockingStartupStage, setError]);
  const recovery = useStartupRecovery(load);
  useConnectionRecovery(connection, recovery.recover);

  useRuntimeEvents({
    afterSequence: runtimeEventStreamStart?.afterSequence ?? null,
    appendEvents: appendRuntimeEvents,
    connection,
    setApprovals,
    setSessions,
    setError,
    onDisconnected: recovery.recover,
  });

  useEffect(() => {
    if (!connection || !bootstrap) {
      profileRefreshCreatePipelineKeyRef.current = null;
      return;
    }
    const refreshKey = latestReadyLocalCreateImproveProfileRefreshKey(events);
    if (!refreshKey || profileRefreshCreatePipelineKeyRef.current === refreshKey) return;
    profileRefreshCreatePipelineKeyRef.current = refreshKey;
    void api
      .profileCurrent(connection)
      .then((profile) => {
        setBootstrap((current) => (current ? { ...current, profile } : current));
      })
      .catch((refreshError) => {
        profileRefreshCreatePipelineKeyRef.current = null;
        setError(refreshError instanceof Error ? refreshError.message : String(refreshError));
      });
  }, [bootstrap, connection, events, setError]);

  const refreshOpenPondAccount = useCallback(() => {
    if (!connection) return;
    void api
      .refreshOpenPondAccount(connection)
      .then(({ account, accountMeta }) => {
        setBootstrap((current) => (current ? { ...current, account, accountMeta } : current));
      })
      .catch((refreshError) => setError(refreshError instanceof Error ? refreshError.message : String(refreshError)));
  }, [connection, setError]);

  return {
    appPreferences,
    applyBootstrapPayload,
    applyPreferencesPayload,
    approvals,
    bootstrap,
    codexHistorySessions,
    connection,
    events,
    runtimeEventStore,
    notificationAfterSequence: runtimeEventStreamStart?.afterSequence ?? null,
    refreshOpenPondAccount,
    sessions,
    startup: { ...appStartupState(startupStage), error: recovery.error, retrying: recovery.retrying, retry: recovery.retry },
    setAppPreferences,
    setBootstrap,
    setCodexHistorySessions,
    mergeSessionEvents,
    setSessions,
  };
}

async function fetchActiveOpenPondOrganizations(
  connection: ClientConnection,
): Promise<OpenPondOrganization[]> {
  const payload = await api.organizations(connection);
  return payload.organizations
    .map(normalizeOpenPondOrganization)
    .filter((organization): organization is OpenPondOrganization => Boolean(organization))
    .filter((organization) => organization.status === "active");
}

function defaultTeamPreferenceSyncKey(
  accountKey: string,
  defaultTeamId: string,
  accountRefreshKey: string,
): string {
  return `${accountKey}::${defaultTeamId || "none"}::${accountRefreshKey}`;
}
