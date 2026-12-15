import { cloudSourceUploadSummary } from "./cloud-source-upload-summary.js";
import { loadBuiltInSkill, loadBuiltInSkillCatalog } from "../runtime/built-in-skill-catalog.js";
import { resolveNativeWorkerParents } from "../native-worker-sessions.js";
import { isProjectAgentSessionId } from "../openpond/project-agent-origin.js";
import { isRegisteredAcpProvider } from "@openpond/contracts/providers";
import { z } from "zod";
import { createAcpRegistrationService } from "../runtime/native-agents/acp-registrations.js";
import { createAntigravityService } from "../runtime/native-agents/antigravity-service.js";
import { withUrlModels } from "../enclave/provider.js";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {createLocalExternalDatasetPreparation} from "../harness/local-external-dataset-preparation.js";
import {createInstallationLocalProfileDatasets} from "../harness/installation-local-profile-datasets.js";
import {resolveHostedApiAccess} from "../openpond/hosted-api-access.js";

import { nativeTerminalCommand } from "../runtime/native-agents/terminal-command.js";
import { NATIVE_AGENTS, nativeAgentLaunch } from "../runtime/native-agents/config.js";
import { applyNativeAgentStatus, probeNativeAgent } from "../runtime/native-agents/setup.js";
import { checkNativeUpdate, updateNativeAgent } from "../runtime/native-agents/native-updater.js";
import { withCodexModelCatalog } from "../providers/codex-model-catalog.js";
import { withOpenAiSubscriptionCatalog } from "../providers/openai-subscription-catalog.js";
import { isNativeAgentId } from "../runtime/native-agents/config.js";
import { createNativeHistory } from "../runtime/native-agents/history.js";
import { createNativeHistoryWorkspace } from "../runtime/native-agents/history-workspace.js";
import {
  AccountStateSchema,
  BootstrapPayloadSchema,
  PatchSidebarAppPreferenceRequestSchema,
  PatchSidebarFileBookmarkRequestSchema,
  RecordClientDiagnosticRequestSchema,
  RecordPreflightTurnFailureRequestSchema,
  RemoveOpenPondAccountRequestSchema,
  PreviewLocalProjectCloudSourceRequestSchema,
  ReorderSidebarAppsRequestSchema,
  SaveOpenPondAccountRequestSchema,
  SessionSchema,
  SwitchOpenPondAccountRequestSchema,
  UpdateOpenPondAccountConfigRequestSchema,
  UpdateAppPreferencesRequestSchema,
  UploadLocalProjectCloudSourceRequestSchema,
  UpdatePersonalizationRequestSchema,
  UpdateProviderSettingsRequestSchema,
  OpenPondExtensionSourceRequestSchema,
  CONNECTED_APP_INTEGRATION_SKILLS,
  SHIPPED_OPENPOND_SKILL_NAMES,
  ProviderModelCacheSchema,
  createPlaceholderPanes,
  type AccountState,
  type AppPreferences,
  type BootstrapPayload,
  type CloudProject,
  type CodexStatus,
  type LocalProject,
  type OpenPondApp,
  type RuntimeEvent,
  type ProviderCatalog,
  type ProviderSettings,
  type Session,
  type SidebarAppPreference,
  type SidebarAppPreferences,
  type SidebarFileBookmark,
  type SidebarFileBookmarksResponse,
  type PatchSidebarFileBookmarkRequest,
  normalizeSidebarFilePath,
} from "@openpond/contracts";
import {
  loadOpenPondAccountContext,
  loadOpenPondApps,
  removeOpenPondAccount,
  signOutOpenPondAccount,
  saveOpenPondAccount,
  switchOpenPondAccount,
  updateOpenPondAccountConfig,
} from "@openpond/runtime";
import {
  createGithubExtensionManager,
  loadOpenPondProfileSnapshot,
  loadOpenPondProfileState,
} from "@openpond/cloud";
import type { WorkspaceBootstrapPayload } from "@openpond/contracts";
import { clientChoicesFromConfig, readPreferences, updatePreferences, resolveEffectiveConfig, configToPreferences, layoutPreferences } from "@openpond/persistence";
import {
  loadPersonalizationSettings,
  savePersonalizationSettings,
} from "../openpond/personalization.js";
import {
  loadCodexPersonalSkills,
  readCodexPersonalSkillFile,
  readSkillSourceFile,
} from "../codex-personal-skills.js";
import {
  mergeProviderConfigPatch,
  normalizeProvidersFile,
  readProvidersFile,
  updateProvidersFile,
} from "../openpond/provider-settings.js";
import {
  cachedProviderCatalog,
  resolveProviderCatalog,
} from "../openpond/provider-catalog.js";
import {
  buildProviderModelCache,
  buildProviderSettings,
  listProviderModels,
  parseProviderId,
  parseProviderModelsRefreshRequest,
  parseProviderModelsRequest,
  parseProviderValidationRequest,
  providerAllowsLocalCredential,
} from "../openpond/provider-registry.js";
import { sessionsWithTasksetNames } from "./session-taskset-names.js";
import {
  accountStateForClient,
  profileLibraryForClient,
  profileStateForClient,
} from "./client-payload-projection.js";
import {
  isOpenAiCompatibleProviderId,
  listOpenAiCompatibleProviderModels,
  validateOpenAiCompatibleProvider,
} from "../openpond/openai-compatible-provider.js";
import { listAnthropicProviderModels, validateAnthropicProvider } from "../openpond/anthropic-provider.js";
import { createOpenAiSubscriptionAuthService } from "../openpond/openai-subscription-auth.js";
import { ProviderDiagnosticsTracker } from "../openpond/provider-diagnostics.js";
import {
  deleteProviderCredential,
  parseProviderCredentialDeleteRequest,
  parseProviderCredentialWriteRequest,
  readLocalProviderSnapshot,
  readProviderSecrets,
  updateProviderCredentialValidation,
  writeProviderChatGptSubscriptionCredential,
  writeProviderCredential,
} from "../openpond/provider-secrets.js";
import { providerSecretsConfigPath, providerSecretsKeyPath } from "../paths.js";
import type { ServerPayloadDependencies } from "./server-payload-dependencies.js";
import type { ProvidersFile } from "../types.js";
import { event, now } from "../utils.js";
import { loadCodexHistorySessions } from "../codex-history.js";
import {
  applyCodexHistorySidebarPreferences,
  loadCodexHistorySidebarPreferences,
} from "../codex-history-sidebar-preferences.js";
import { createOpenPondCache } from "../openpond/server-openpond-cache.js";
import { sandboxRequestPayload } from "../openpond/sandboxes.js";
import {
  findLocalProject,
  inferLocalProjectOpenPondLinks,
  listLocalProjects,
  updateLocalProjectAgentSetup,
} from "../workspace/local-projects.js";
import {
  captureReviewedLocalProjectSource,
  LocalProjectSourceReviewError,
  localProjectSourceReviewHash,
  previewLocalProjectSourceUpload,
  type ReviewedLocalProjectSource,
} from "../workspace/local-project-source-upload.js";
import { createServerWorkspacePayloads } from "../workspace/server-workspace-payloads.js";
import {
  assertCurrentCloudSourceReview,
  fetchCloudProjects,
  asRecord,
  stringValue,
  internalRepoPathForLocalProject,
  uploadLocalProjectCloudSource,
  sandboxProjectRecordOrFallback,
  upsertInternalSandboxProject,
  cloudProjectFromSandboxRecord,
} from "./server-payload-helpers.js";
import { createCodexHistoryPayloads } from "./codex-history-payloads.js";
import { createProviderPlanUsagePayloads } from "./provider-plan-usage-payloads.js";
import { createProfilePayloads } from "./profile-payloads.js";
import { localProjectActionCatalog } from "../project-actions/local-project-actions.js";
import {
  listManagedAdapterProviderModels,
  withManagedAdapterProviderModels,
} from "../training/managed-adapter-models.js";

export type ServerPayloads = ReturnType<typeof createServerPayloads>;

const CLOUD_PROJECT_CACHE_TYPE = "openpond.cloudProjects";
const BOOTSTRAP_EVENT_WINDOW_LIMIT = 500;
const BOOTSTRAP_DIAGNOSTIC_LIMIT = 50;
const BOOTSTRAP_CODEX_HISTORY_LIMIT = 50;

export type BootstrapOptions = {
  forceOpenPond?: boolean;
  refreshCloudProjects?: boolean;
  ensureProfile?: boolean;
  deferProviderDiscovery?: boolean;
  deferHistory?: boolean;
  includeClientState?: boolean;
  resolveAccountProfile?: boolean;
};

export function createServerPayloads(deps: ServerPayloadDependencies) {
  const changeAccountAuthority = deps.changeAccountAuthority ?? (async <T>(mutation: () => Promise<T>) => mutation());
  const {
    store,
    storeDir,
    providersFilePath,
    serverId,
    host,
    getActualPort,
    startedAt,
    version,
    runtimeVersion,
    getCodexStatus,
    refreshCodexStatus,
    appendRuntimeEvent,
    isClosing,
  } = deps;
  const attachmentRootDir =
    deps.attachmentRootDir ?? path.join(storeDir, "attachments");
  const { providerPlanUsagePayload, cachedProviderPlanUsage } = createProviderPlanUsagePayloads(storeDir, providersFilePath);
  const nativeHistoryPayload = createNativeHistory({ store, storeDir, appendRuntimeEvent,
    ...createNativeHistoryWorkspace(providersFilePath),
  });
  const {
    appendAppPage,
    loadOpenPondData,
    mergeScaffoldApps,
    metaFromCache,
    openPondCacheScope,
    upsertScaffoldApp,
    waitForOpenPondRefresh,
  } = createOpenPondCache({ store, appendRuntimeEvent, isClosing });
  const cloudProjectRefreshes = new Map<string, Promise<CloudProject[]>>();
  const providerSecretPaths = {
    secretsFilePath: providerSecretsConfigPath(storeDir),
    keyFilePath: providerSecretsKeyPath(storeDir),
  };
  const openAiSubscriptionAuth = createOpenAiSubscriptionAuthService({
    saveCredential: async (credential) => {
      await writeProviderChatGptSubscriptionCredential({
        paths: providerSecretPaths,
        providerId: "openai",
        credential,
        timestamp: now(),
      });
      await updateProvidersFile(providersFilePath, (latest) =>
        mergeProviderConfigPatch({
          value: latest,
          providerId: "openai",
          patch: { enabled: true },
          updatedAt: now(),
        })
      );
    },
  });
  const providerDiagnostics = new ProviderDiagnosticsTracker();
  const reservedSkills = (profile: Awaited<ReturnType<typeof loadOpenPondProfileState>>) => [
    ...SHIPPED_OPENPOND_SKILL_NAMES,
    ...CONNECTED_APP_INTEGRATION_SKILLS.map(skill => skill.name),
    ...profile.skills.map(skill => skill.name),
  ];
  const extensionManager = createGithubExtensionManager({
    reservedSkillNames: async () => reservedSkills(await loadOpenPondProfileState()),
  });
  const {
    activeCodexHistoryClient, codexHistorySessionsWithLiveStatus,
    subscribeCodexHistoryChanges,
    codexHistoryThreadPayload,
    interruptCodexHistoryTurnPayload,
    patchCodexHistorySessionPayload,
    sendCodexHistoryTurnPayload,
  } = createCodexHistoryPayloads({ attachmentRootDir, store, version });

  async function loadAppPreferences(): Promise<AppPreferences> {
    return (await readPreferences(storeDir)).preferences;
  }

  async function loadProvidersFile(): Promise<ProvidersFile> {
    return readProvidersFile(providersFilePath);
  }

  async function loadProvidersFileWithCatalog(options: {
    refresh: boolean;
  }): Promise<{
    file: ProvidersFile;
    catalog: ProviderCatalog | null;
  }> {
    const file = await loadProvidersFile();
    if (!options.refresh) {
      return { file, catalog: cachedProviderCatalog(file) };
    }
    const resolved = await resolveProviderCatalog({
      file,
      timestamp: now(),
    });
    if (resolved.source === "hosted" && resolved.file !== file) {
      await updateProvidersFile(providersFilePath, (latest) => ({ ...latest, catalogCache: resolved.file.catalogCache }));
    }
    return { file: resolved.file, catalog: resolved.catalog };
  }

  async function loadProviderSettings(
    input: {
      account?: AccountState | null;
      codex?: CodexStatus | null;
      refreshCatalog?: boolean;
      local?: Awaited<ReturnType<typeof readLocalProviderSnapshot>>;
      workspaceTeamId?: string | null;
    } = {}
  ): Promise<ProviderSettings> {
    const [providerState, secrets, managedAdapterModels] = await Promise.all([
      input.local ? { file: input.local.file, catalog: cachedProviderCatalog(input.local.file) }
        : loadProvidersFileWithCatalog({ refresh: input.refreshCatalog ?? true }),
      input.local?.secrets ?? readProviderSecrets(providerSecretPaths),
      (input.workspaceTeamId === undefined
        ? loadAppPreferences().then(preferences => preferences.defaultTeamId)
        : Promise.resolve(input.workspaceTeamId))
        .then(teamId => listManagedAdapterProviderModels(store, teamId, { includeHosted: !input.local })),
    ]);
    const settings = withManagedAdapterProviderModels(
      buildProviderSettings({
        file: providerState.file,
        secrets,
        account: input.account,
        codex: input.codex ?? getCodexStatus(),
        catalog: providerState.catalog,
      }),
      managedAdapterModels
    );
    if (input.local) return withUrlModels(store.home, settings);
    return withUrlModels(store.home, await providerModelCatalogs(
      await applyNativeAgentStatus(settings), secrets, input.codex ?? getCodexStatus()
    ));
  }

  async function providerModelCatalogs(settings: ProviderSettings, secrets: Awaited<ReturnType<typeof readProviderSecrets>>, codex: CodexStatus, force = false) {
    await Promise.all([
      withCodexModelCatalog(settings, codex, force),
      withOpenAiSubscriptionCatalog(settings, { secrets, force, clientVersion: codex.version?.match(/\d+\.\d+\.\d+/)?.[0],
        saveCredential: async credential => {
          const original = secrets.providers.openai;
          await writeProviderChatGptSubscriptionCredential({ paths: providerSecretPaths, providerId: "openai", credential,
            timestamp: now(), expected: { credentialId: original?.credentialId, revision: original?.revision } });
        } }),
    ]);
    return settings;
  }

  async function updateAppPreferencesPayload(
    payload: unknown
  ): Promise<{ preferences: AppPreferences; rawRevision: string }> {
    const { expectedRevision, ...input } = UpdateAppPreferencesRequestSchema.parse(payload);
    const mutate = () => updatePreferences(storeDir, input, expectedRevision);
    const saved = input.defaultTeamId !== undefined
      ? await changeAccountAuthority(mutate)
      : await mutate();
    await appendRuntimeEvent(event({
      name: "diagnostic",
      source: "server",
      action: "openpond.preferences.update",
      status: "completed",
      output: "Updated application preferences.",
    }));
    return { preferences: saved.preferences, rawRevision: saved.config.rawRevision };
  }

  async function updateProviderSettingsPayload(
    payload: unknown
  ): Promise<ProviderSettings> {
    const input = UpdateProviderSettingsRequestSchema.parse(payload);
    await updateProvidersFile(providersFilePath, (current) => {
      let next = current;
      for (const [providerId, patch] of Object.entries(input.providers ?? {})) {
        parseProviderId(providerId);
        next = mergeProviderConfigPatch({
          value: next,
          providerId,
          patch,
          updatedAt: now(),
        });
      }
      return next;
    });
    return providerSettingsPayload();
  }

  async function providerSettingsPayload(options: { refreshCatalog?: boolean; refreshCodexModels?: boolean } = {}): Promise<ProviderSettings> {
    return providerDiagnostics.track("provider_settings", null, async () => {
      const [openPond, providerState, secrets, managedAdapterModels, probedCodex] =
        await Promise.all([
          loadOpenPondData({ force: false }),
          loadProvidersFileWithCatalog({ refresh: options.refreshCatalog ?? true }),
          readProviderSecrets(providerSecretPaths),
          loadAppPreferences().then((preferences) => listManagedAdapterProviderModels(store, preferences.defaultTeamId)),
          options.refreshCodexModels
            ? refreshCodexStatus?.(true)
            : undefined,
        ]);
      const codex = probedCodex ?? getCodexStatus();
      return withUrlModels(store.home, await providerModelCatalogs(await applyNativeAgentStatus(withManagedAdapterProviderModels(
        buildProviderSettings({
          file: providerState.file,
          secrets,
          account: openPond.account,
          codex,
          catalog: providerState.catalog,
        }),
        managedAdapterModels
      )), secrets, codex, options.refreshCodexModels));
    });
  }

  async function codexModelCatalogPayload() {
    const [file, codex] = await Promise.all([
      loadProvidersFile(),
      refreshCodexStatus?.() ?? getCodexStatus(),
    ]);
    const settings = await withCodexModelCatalog(buildProviderSettings({ file, codex }), codex);
    const cache = settings.modelCaches.codex;
    return { cache: cache?.source === "provider" ? cache : null };
  }

  async function localProviderRuntimeState(): Promise<{
    file: ProvidersFile;
    secrets: Awaited<ReturnType<typeof readProviderSecrets>>;
    catalog: ProviderCatalog | null;
    settings: ProviderSettings;
  }> {
    const [file, secrets, managedAdapterModels] = await Promise.all([
      loadProvidersFile(),
      readProviderSecrets(providerSecretPaths),
      loadAppPreferences().then((preferences) => listManagedAdapterProviderModels(store, preferences.defaultTeamId)),
    ]);
    const catalog = cachedProviderCatalog(file);
    return {
      file,
      secrets,
      catalog,
      settings: withManagedAdapterProviderModels(
        buildProviderSettings({
          file,
          secrets,
          codex: getCodexStatus(),
          catalog,
        }),
        managedAdapterModels
      ),
    };
  }

  async function listProviderModelsPayload(
    providerIdValue: string,
    payload: unknown
  ): Promise<unknown> {
    const providerId = parseProviderId(providerIdValue);
    const request = parseProviderModelsRequest(payload);
    if (request.refresh) {
      return refreshProviderModelsPayload(providerId, {
        query: request.query,
        force: true,
      });
    }
    const providers = await providerSettingsPayload();
    return {
      ...listProviderModels(providers, providerId, request),
      providers,
    };
  }

  async function refreshProviderModelsPayload(
    providerIdValue: string,
    payload: unknown
  ): Promise<unknown> {
    const providerId = parseProviderId(providerIdValue);
    return providerDiagnostics.track(
      "model_discovery",
      providerId,
      async () => {
        const request = parseProviderModelsRefreshRequest(payload);
        const state = await localProviderRuntimeState();
        if (providerId === "codex" || providerId === "openai" && state.secrets.providers.openai?.source === "chatgpt_subscription") {
          const providers = await providerSettingsPayload({ refreshCodexModels: true });
          return { ...listProviderModels(providers, providerId, { query: request.query, refresh: false, limit: 100 }), providers };
        }
        if (isNativeAgentId(providerId)) {
          await probeNativeAgent(providerId, state.file.providers[providerId], { force: true });
          const providers = await providerSettingsPayload();
          return { ...listProviderModels(providers, providerId, { query: request.query, refresh: false, limit: 100 }), providers };
        }
        let cache = buildProviderModelCache({
          providerId,
          file: state.file,
          fetchedAt: now(),
          catalog: state.catalog,
        });
        if (providerId === "anthropic" || isOpenAiCompatibleProviderId(providerId)) {
          try {
            const models = await (providerId === "anthropic" ? listAnthropicProviderModels : listOpenAiCompatibleProviderModels)({
              providerId,
              settings: state.settings,
              secrets: state.secrets,
            });
            cache = ProviderModelCacheSchema.parse({
              providerId,
              models,
              fetchedAt: now(),
              lastError: null,
              source: "provider",
            });
          } catch (error) {
            cache = ProviderModelCacheSchema.parse({
              ...cache,
              fetchedAt: now(),
              lastError: error instanceof Error ? error.message : String(error),
            });
          }
        }
        await updateProvidersFile(providersFilePath, (current) =>
          normalizeProvidersFile({
            ...current,
            modelCaches: {
              ...current.modelCaches,
              [providerId]: cache,
            },
          })
        );
        const providers = await providerSettingsPayload();
        return {
          ...listProviderModels(providers, providerId, {
            query: request.query,
            refresh: false,
            limit: 100,
          }),
          providers,
        };
      }
    );
  }

  async function writeProviderCredentialPayload(
    providerIdValue: string,
    payload: unknown
  ): Promise<ProviderSettings> {
    const providerId = parseProviderId(providerIdValue);
    const current = await loadProvidersFile();
    const catalog = cachedProviderCatalog(current);
    if (!providerAllowsLocalCredential(providerId, catalog)) {
      throw new Error(
        `Provider ${providerId} does not accept local credentials.`
      );
    }
    await writeProviderCredential({
      paths: providerSecretPaths,
      providerId,
      request: parseProviderCredentialWriteRequest(payload),
      timestamp: now(),
    });
    await updateProvidersFile(providersFilePath, (latest) =>
      mergeProviderConfigPatch({
        value: latest,
        providerId,
        patch: { enabled: true },
        updatedAt: now(),
      })
    );
    return providerSettingsPayload();
  }

  async function deleteProviderCredentialPayload(
    providerIdValue: string,
    payload: unknown
  ): Promise<ProviderSettings> {
    const providerId = parseProviderId(providerIdValue);
    const current = await loadProvidersFile();
    if (
      !providerAllowsLocalCredential(providerId, cachedProviderCatalog(current))
    ) {
      throw new Error(`Provider ${providerId} does not use local credentials.`);
    }
    await deleteProviderCredential({
      paths: providerSecretPaths,
      providerId,
      request: parseProviderCredentialDeleteRequest(payload),
    });
    return providerSettingsPayload();
  }

  async function startOpenAiSubscriptionAuthPayload(
    payload: unknown
  ): Promise<unknown> {
    const input =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {};
    const method = input.method === "device" ? "device" : "browser";
    if (method === "device") {
      const result = await openAiSubscriptionAuth.startDeviceLogin();
      return {
        providerId: "openai",
        method,
        ...result,
      };
    }
    const result = await openAiSubscriptionAuth.startBrowserLogin();
    return {
      providerId: "openai",
      method,
      ...result,
    };
  }

  async function validateProviderCredentialPayload(
    providerIdValue: string,
    payload: unknown
  ): Promise<unknown> {
    const providerId = parseProviderId(providerIdValue);
    return providerDiagnostics.track(
      "provider_validation",
      providerId,
      async () => {
        const request = parseProviderValidationRequest(payload);
        const state = await localProviderRuntimeState();
        const status = state.settings.statuses[providerId];
        const config = state.settings.providers[providerId];
        if (!status || !config)
          throw new Error(`Unknown provider: ${providerId}`);

        if (isNativeAgentId(providerId)) {
          const result = await probeNativeAgent(providerId, config, { force: true });
          return { ok: result.status === "ready", providerId, modelId: result.session?.models?.currentModelId ?? null, errors: result.error ? [result.error] : [], providers: await providerSettingsPayload() };
        }

        if (providerId === "codex") {
          const codex = refreshCodexStatus
            ? await refreshCodexStatus(true)
            : getCodexStatus();
          const modelId =
            request.modelId ??
            config.defaultModel ??
            state.settings.modelCaches[providerId]?.models[0]?.id ??
            null;
          const errors: string[] = [];
          if (!codex.available) {
            errors.push(
              "Codex CLI was not found. Install Codex or set CODEX_BINARY to the Codex executable."
            );
          } else if (codex.authHealth !== "signed_in") {
            errors.push(
              "Sign in with ChatGPT through Codex before using subscription-backed models."
            );
          }
          if (!modelId)
            errors.push("OpenAI Codex has no selected or cached model.");

          const providers = await providerSettingsPayload();
          return {
            providerId,
            ok: errors.length === 0,
            live: false,
            nativeStatus: !codex.available ? "missing" : codex.authHealth === "signed_out" ? "needs_login" : errors.length ? "unavailable" : "ready",
            baseUrl: null,
            modelId,
            credential:
              providers.statuses[providerId]?.credential ?? status.credential,
            errors,
            providers,
          };
        }

        if (providerId === "anthropic" || isOpenAiCompatibleProviderId(providerId)) {
          try {
            const validation = await (providerId === "anthropic" ? validateAnthropicProvider : validateOpenAiCompatibleProvider)({
              providerId,
              settings: state.settings,
              secrets: state.secrets,
              baseUrl: request.baseUrl,
              modelId: request.modelId,
            });
            await updateProviderCredentialValidation({
              paths: providerSecretPaths,
              providerId,
              timestamp: now(),
              expected: state.secrets.providers[providerId] ?? {},
              lastError: validation.ok ? null : validation.errors.join("; "),
            });
            const providers = await providerSettingsPayload();
            return {
              ...validation,
              credential:
                providers.statuses[providerId]?.credential ?? status.credential,
              providers,
            };
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            await updateProviderCredentialValidation({
              paths: providerSecretPaths,
              providerId,
              timestamp: now(),
              expected: state.secrets.providers[providerId] ?? {},
              lastError: message,
            });
            const providers = await providerSettingsPayload();
            return {
              providerId,
              ok: false,
              live: true,
              baseUrl: request.baseUrl ?? config.baseUrl,
              modelId: request.modelId ?? config.defaultModel ?? null,
              credential:
                providers.statuses[providerId]?.credential ?? status.credential,
              errors: [message],
              providers,
            };
          }
        }

        const baseUrl = request.baseUrl ?? config.baseUrl;
        const modelId =
          request.modelId ??
          config.defaultModel ??
          state.settings.modelCaches[providerId]?.models[0]?.id ??
          null;
        const errors: string[] = [];
        if (!status.credential.connected) {
          errors.push(
            status.credential.lastError ??
              `Provider ${providerId} has no connected credential.`
          );
        }
        if (!modelId) {
          errors.push(
            `Provider ${providerId} has no selected or cached model.`
          );
        }

        const providers = await providerSettingsPayload();
        return {
          providerId,
          ok: errors.length === 0,
          live: false,
          baseUrl,
          modelId,
          credential:
            providers.statuses[providerId]?.credential ?? status.credential,
          errors,
          providers,
        };
      }
    );
  }

  function providerSettingsBootstrapSummary(
    settings: ProviderSettings
  ): ProviderSettings {
    const modelCaches: ProviderSettings["modelCaches"] = {};
    for (const [providerId, cache] of Object.entries(settings.modelCaches)) {
      modelCaches[providerId] = {
        ...cache,
        // Native and subscription catalogs are small and needed by the chat
        // picker immediately. Broad BYOK catalogs stay lazy.
        models: providerId === "openpond" || providerId === "codex" || providerId === "tvc" || providerId === "custom-openai-compatible" || isNativeAgentId(providerId)
          || settings.statuses[providerId]?.credential.source === "chatgpt_subscription" ? cache.models : [],
      };
    }
    return {
      ...settings,
      modelCaches,
    };
  }

  async function desktopProviderSnapshotPayload() {
    const [openPond, preferences, codex] = await Promise.all([
      loadOpenPondData(),
      loadAppPreferences(),
      // Packaged startup begins discovery here. Other clients can join
      // a running probe or reuse its result until the next explicit refresh.
      refreshCodexStatus?.() ?? getCodexStatus(),
    ]);
    const workspaceTeamId = preferences.defaultTeamId;
    const settings = await loadProviderSettings({ account: openPond.account, codex, workspaceTeamId });
    return {
      account: accountStateForClient(openPond.account),
      workspaceTeamId,
      codex,
      providers: providerSettingsBootstrapSummary(settings),
    };
  }

  async function providerDiagnosticsPayload(): Promise<unknown> {
    const state = await localProviderRuntimeState();
    return providerDiagnostics.snapshot(state.settings);
  }

  async function recordClientDiagnosticPayload(
    payload: unknown
  ): Promise<{ diagnostic: RuntimeEvent }> {
    const input = RecordClientDiagnosticRequestSchema.parse(payload);
    const diagnostic = event({
      name: "diagnostic",
      source: "server",
      status: "failed",
      output: input.message,
      data: {
        kind: "client_error",
        surface: input.surface,
        stack: input.stack ?? null,
        context: input.context ?? {},
      },
    });
    await appendRuntimeEvent(diagnostic);
    return { diagnostic };
  }

  async function updatePersonalizationPayload(
    payload: unknown
  ): Promise<BootstrapPayload> {
    const input = UpdatePersonalizationRequestSchema.parse(payload);
    await savePersonalizationSettings(store, storeDir, input);
    return bootstrapPayload();
  }

  async function skillSourceFilePayload(
    scope: "codex" | "profile" | "extension" | "builtin",
    skillName: string,
    filePath: string
  ) {
    if (scope === "builtin") {
      const skill = await loadBuiltInSkill(skillName);
      if (!["SKILL.md", ...skill.resourceFiles].includes(filePath)) throw new Error("Unknown built-in skill file.");
      return readSkillSourceFile({ skillName, scope, packageRoot: skill.sourcePath, relativeFilePath: filePath });
    }
    if (scope === "codex") {
      return readCodexPersonalSkillFile(skillName, filePath);
    }
    if (scope === "extension") {
      const extension = await extensionManager.inspect(skillName);
      return readSkillSourceFile({
        skillName,
        scope,
        packageRoot: extension.sourcePath,
        relativeFilePath: filePath,
      });
    }
    const profile = await loadOpenPondProfileState();
    const skill = profile.skills.find(
      (candidate) => candidate.name === skillName
    );
    if (!skill) throw new Error(`Profile skill not found: ${skillName}`);
    const absoluteSkillPath = path.resolve(skill.sourcePath, skill.path);
    return readSkillSourceFile({
      skillName,
      scope,
      packageRoot: path.dirname(absoluteSkillPath),
      relativeFilePath: filePath,
    });
  }

  async function refreshCloudProjects(scope: string): Promise<CloudProject[]> {
    const existing = cloudProjectRefreshes.get(scope);
    if (existing) return existing;
    const refresh = (async () => {
      const projects = await fetchCloudProjects();
      const entry = await store.setCacheEntry(
        CLOUD_PROJECT_CACHE_TYPE,
        scope,
        projects,
        null
      );
      return entry.payload;
    })()
      .catch(async (error) => {
        await store.setCacheError(
          CLOUD_PROJECT_CACHE_TYPE,
          scope,
          [],
          error instanceof Error ? error.message : String(error)
        );
        throw error;
      })
      .finally(() => {
        if (cloudProjectRefreshes.get(scope) === refresh)
          cloudProjectRefreshes.delete(scope);
      });
    cloudProjectRefreshes.set(scope, refresh);
    return refresh;
  }

  function refreshCloudProjectsInBackground(scope: string): void {
    if (cloudProjectRefreshes.has(scope) || isClosing()) return;
    void refreshCloudProjects(scope).catch((error) => {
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

  async function loadCloudProjectsForBootstrap(
    account: AccountState,
    options: { force?: boolean; refreshIfMissing?: boolean } = {}
  ): Promise<CloudProject[]> {
    if (account.state !== "signed_in") return [];
    const scope = openPondCacheScope(account);
    if (options.force) return refreshCloudProjects(scope);
    const cached = await store.getCacheEntry<CloudProject[]>(
      CLOUD_PROJECT_CACHE_TYPE,
      scope
    );
    if (!cached && options.refreshIfMissing !== false) {
      refreshCloudProjectsInBackground(scope);
    }
    return cached?.payload ?? [];
  }

  async function bootstrapHistory(sessionShells: Session[]) {
    const excludeThreadIds = new Set(sessionShells.flatMap(session => session.codexThreadId ? [session.codexThreadId] : []));
    const [recent, preferences] = await Promise.all([
      loadCodexHistorySessions({ excludeThreadIds, metadataLimit: BOOTSTRAP_CODEX_HISTORY_LIMIT, summaryCacheHome: storeDir }).catch(() => []),
      loadCodexHistorySidebarPreferences(store),
    ]);
    // Explicitly promoted workers stay visible outside the recent history window.
    const recentIds = new Set(recent.map(session => session.codexThreadId));
    const onlyThreadIds = new Set(Object.entries(preferences)
      .filter(([id, preference]) => preference.hiddenFromDefaultSidebar === false && !recentIds.has(id) && !excludeThreadIds.has(id))
      .map(([id]) => id));
    const promoted = onlyThreadIds.size
      ? await loadCodexHistorySessions({ onlyThreadIds, metadataLimit: onlyThreadIds.size }) : [];
    const retained = [...recent, ...promoted];
    return validBootstrapSessions(codexHistorySessionsWithLiveStatus(
      applyCodexHistorySidebarPreferences(
        resolveNativeWorkerParents(retained, [...sessionShells, ...retained]),
        preferences,
      ),
    ));
  }

  async function desktopHistoryPayload() {
    const sessions = (await store.sessionShells()).filter(row => !isProjectAgentSessionId(row.id));
    const rows = await bootstrapHistory(sessions);
    return { serverId, sessions: rows };
  }

  async function bootstrapPayload(
    bootstrapOptions: BootstrapOptions = {}
  ): Promise<WorkspaceBootstrapPayload> {
    // Start each branch as soon as its own inputs are ready. A slow account
    // read must not serialize local history, skills or session hydration.
    const sessions = store.sessionShells().then(rows => rows.filter(row => !isProjectAgentSessionId(row.id)));
    const account = loadOpenPondData({
      force: bootstrapOptions.forceOpenPond, resolveAccountProfile: bootstrapOptions.resolveAccountProfile,
    });
    const settings = loadAppPreferences();
    const history = bootstrapOptions.deferHistory ? [] : sessions.then(bootstrapHistory);
    const snapshot = loadOpenPondProfileSnapshot(Boolean(bootstrapOptions.ensureProfile));
    // Local files belong to this home. Only the model projection depends on
    // the selected team and account. Keep live discovery out of this read.
    const localProviders = bootstrapOptions.deferProviderDiscovery
      ? readLocalProviderSnapshot(providerSecretPaths) : undefined;
    const providerRead = Promise.all([account, settings, localProviders]).then(async ([openPond, preferences, local]) => {
      const codex = getCodexStatus();
      const providers = providerSettingsBootstrapSummary(await loadProviderSettings({
        account: openPond.account, codex,
        local,
        workspaceTeamId: preferences.defaultTeamId,
      }));
      return { codex, providers, providerPlanUsage: await cachedProviderPlanUsage(providers.providers) };
    });
    const [
      eventWindow, diagnostics, pendingApprovals, openPond, preferences,
      personalization, linkedLocalProjects, { profile, profileLibrary }, codexPersonalSkills,
      builtInSkills, extensionCatalog, { codex, providers, providerPlanUsage }, cloudProjects,
      codexHistorySessions,
      namedSessionShells, sidebarAppPreferences, sidebarFileBookmarks,
    ] = await Promise.all([
      store.recentRuntimeEventWindow(BOOTSTRAP_EVENT_WINDOW_LIMIT, true),
      store.recentDiagnostics(BOOTSTRAP_DIAGNOSTIC_LIMIT, true),
      store.pendingApprovals().then(approvals => approvals.filter(approval => !isProjectAgentSessionId(approval.sessionId))),
      account,
      settings,
      loadPersonalizationSettings(store, storeDir),
      Promise.all([listLocalProjects(store), account]).then(([local, data]) => inferLocalProjectOpenPondLinks(local, data.apps)),
      snapshot,
      loadCodexPersonalSkills(),
      loadBuiltInSkillCatalog(),
      extensionManager.list(async () => reservedSkills((await snapshot).profile)),
      providerRead,
      account.then(data => loadCloudProjectsForBootstrap(data.account, {
        force: bootstrapOptions.refreshCloudProjects === true,
        refreshIfMissing: bootstrapOptions.refreshCloudProjects !== false,
      })),
      history,
      sessions.then(rows => sessionsWithTasksetNames(rows, id => store.getTasksetName(id))),
      account.then(data => store.getSidebarAppPreferences(openPondCacheScope(data.account))),
      account.then(data => listSidebarFileBookmarksForScope(openPondCacheScope(data.account))),
    ]);
    // Profile setup and provider discovery may persist a new revision.
    const configuration = await resolveEffectiveConfig(storeDir);
    const payload: BootstrapPayload = {
      configuration: { rawRevision: configuration.sources.find((source) => source.layer === "user")!.revision, effectiveRevision: configuration.effectiveRevision, sources: configuration.sources, provenance: configuration.provenance },
      server: {
        id: serverId,
        host,
        port: getActualPort(),
        startedAt,
        storePath: store.storePath,
        version: version,
        runtimeVersion: runtimeVersion,
      },
      account: accountStateForClient(openPond.account),
      codex,
      preferences: configToPreferences(configuration.document, layoutPreferences(preferences)),
      providers,
      providerPlanUsage,
      personalization,
      apps: openPond.apps,
      localProjects: linkedLocalProjects,
      cloudProjects,
      profile: profileStateForClient(profile),
      profileLibrary: profileLibraryForClient(profileLibrary),
      codexPersonalSkills,
      builtInSkills,
      extensionCatalog,
      codexHistorySessions,
      sidebarAppPreferences,
      sidebarFileBookmarks,
      appsError: openPond.appsError,
      appsMeta: openPond.appsMeta,
      accountMeta: openPond.accountMeta,
      sessions: validBootstrapSessions(namedSessionShells),
      events: eventWindow.entries.map((entry) => entry.event),
      eventWindow: {
        latestSequence: eventWindow.latestSequence,
        oldestSequence: eventWindow.oldestSequence,
        totalEvents: eventWindow.totalEvents,
        limit: eventWindow.limit,
        hasMoreBefore: eventWindow.hasMoreBefore,
      },
      approvals: pendingApprovals,
      placeholders: createPlaceholderPanes(),
      diagnostics,
    };
    const validated = BootstrapPayloadSchema.parse(payload);
    if (!bootstrapOptions.includeClientState) return validated;
    // The initial workspace has no project overlays. Scope the layout to
    // this same validated revision instead of resolving the home twice.
    return { ...validated, clientState: clientChoicesFromConfig(storeDir, configuration.document) };
  }

  async function recordPreflightTurnFailure(
    sessionId: string,
    payload: unknown
  ): Promise<BootstrapPayload> {
    const input = RecordPreflightTurnFailureRequestSchema.parse(payload);
    const session = await store.getSession(sessionId);
    if (!session) throw new Error("Session not found");
    const turnId = `preflight_${randomUUID()}`;
    await store.updateSession(sessionId, (current) => ({
      ...current,
      status: "failed",
      updatedAt: now(),
    }));
    await appendRuntimeEvent(
      event({
        sessionId,
        turnId,
        name: "turn.started",
        source: "chat_action",
        appId: session.appId,
        status: "started",
        args: {
          prompt: input.prompt,
          preflight: {
            target: input.target,
          },
        },
      })
    );
    await appendRuntimeEvent(
      event({
        sessionId,
        turnId,
        name: "turn.failed",
        source: "server",
        appId: session.appId,
        status: "failed",
        error: input.error,
        data: {
          preflight: {
            target: input.target,
          },
        },
      })
    );
    return bootstrapPayload({ forceOpenPond: false });
  }

  function validBootstrapSessions(sessions: Session[]): Session[] {
    const valid: Session[] = [];
    for (const session of sessions) {
      const parsed = SessionSchema.safeParse(session);
      if (parsed.success) valid.push(parsed.data);
    }
    return valid;
  }

  async function findOpenPondApp(appId: string): Promise<OpenPondApp> {
    let data = await loadOpenPondData();
    let app = data.apps.find((candidate) => candidate.id === appId);
    if (!app) {
      data = await loadOpenPondData({ force: true });
      app = data.apps.find((candidate) => candidate.id === appId);
    }
    if (!app) throw new Error("OpenPond app not found");
    return app;
  }

  const workspacePayloads = createServerWorkspacePayloads({
    store,
    storeDir,
    openPondCacheScope,
    findOpenPondApp,
    loadAppPreferences,
    bootstrapPayload,
  });

  async function extensionCatalogPayload() {
    return extensionManager.list();
  }

  async function extensionPreviewPayload(payload: unknown) {
    return extensionManager.preview(
      OpenPondExtensionSourceRequestSchema.parse(payload)
    );
  }

  async function extensionAddPayload(payload: unknown) {
    const extension = await extensionManager.add(
      OpenPondExtensionSourceRequestSchema.parse(payload)
    );
    return { extension, catalog: await extensionManager.list() };
  }

  async function extensionUpdatePayload(payload: unknown) {
    const extension = await extensionManager.update(
      OpenPondExtensionSourceRequestSchema.parse(payload)
    );
    return { extension, catalog: await extensionManager.list() };
  }

  async function extensionUpdateAllPayload() {
    const result = await extensionManager.updateAll();
    return { ...result, catalog: await extensionManager.list() };
  }

  async function extensionRemovePayload(source: string) {
    const removed = await extensionManager.remove(source);
    return { removed, catalog: await extensionManager.list() };
  }

  async function previewLocalProjectCloudSourcePayload(
    projectId: string,
    payload: unknown = {}
  ): Promise<{
    localProject: LocalProject;
    preview: {
      rootPath: string;
      headCommit: string | null;
      branch: string;
      reviewHash: string;
      targetProjectId: string | null;
      targetProjectName: string;
      fileCount: number;
      byteCount: number;
      skippedCount: number;
      initializedEmptyProject: boolean;
    };
  }> {
    const input = PreviewLocalProjectCloudSourceRequestSchema.parse(payload);
    const localProject = await findLocalProject(store, projectId);
    if (!localProject) throw new Error("Project workspace not found");

    const linkedProject = !input.teamId || localProject.linkedSandboxProject?.teamId === input.teamId
      ? localProject.linkedSandboxProject ?? null
      : null;
    const branch =
      input.branch?.trim() || linkedProject?.defaultBranch?.trim() || "main";
    const targetProjectName =
      linkedProject?.projectName?.trim() || localProject.name;
    const fallbackReadme = `# ${targetProjectName}\n\nUploaded from OpenPond Desktop.\n`;
    const preview = await previewLocalProjectSourceUpload(localProject);

    return {
      localProject,
      preview: {
        rootPath: preview.rootPath,
        headCommit: preview.headCommit,
        branch,
        reviewHash: localProjectSourceReviewHash(localProject.id, input.teamId ?? null,
          linkedProject?.projectId ?? null, targetProjectName, branch, preview.sourceHash),
        targetProjectId: linkedProject?.projectId ?? null,
        targetProjectName,
        fileCount: preview.initializedEmptyProject ? 1 : preview.fileCount,
        byteCount: preview.initializedEmptyProject
          ? Buffer.byteLength(fallbackReadme, "utf8")
          : preview.byteCount,
        skippedCount: preview.skippedCount,
        initializedEmptyProject: preview.initializedEmptyProject,
      },
    };
  }

  async function localProjectActionCatalogPayload(projectId: string) {
    const localProject = await findLocalProject(store, projectId);
    if (!localProject) throw new Error("Project workspace not found");
    return {
      projectId: localProject.id,
      actions: await localProjectActionCatalog(localProject),
    };
  }

  async function uploadLocalProjectCloudSourcePayload(
    projectId: string,
    payload: unknown
  ): Promise<{
    project: CloudProject;
    localProject: LocalProject;
    bootstrap: BootstrapPayload;
    upload: {
      rootPath: string;
      branch: string;
      headCommit: string | null;
      fileCount: number;
      byteCount: number;
      skippedCount: number;
      initializedEmptyProject: boolean;
      transport?: "git_head" | "snapshot" | "api_source_upload";
    };
  }> {
    const input = UploadLocalProjectCloudSourceRequestSchema.parse(payload);
    const localProject = await findLocalProject(store, projectId);
    if (!localProject) throw new Error("Project workspace not found");

    const linkedProject =
      localProject.linkedSandboxProject?.teamId === input.teamId
        ? localProject.linkedSandboxProject
        : null;
    if (input.expectedTargetProjectId !== undefined &&
      input.expectedTargetProjectId !== (linkedProject?.projectId ?? null)) {
      throw new LocalProjectSourceReviewError("The cloud project link changed. Review the current destination before uploading.");
    }
    const branch =
      input.branch?.trim() || linkedProject?.defaultBranch?.trim() || "main";
    const projectName =
      input.projectName?.trim() ||
      linkedProject?.projectName?.trim() ||
      localProject.name;
    const chatContext = input.chatSessionId
      ? {
          sessionId: input.chatSessionId,
          turnId: `cloud_source_upload_${randomUUID()}`,
          displayPrompt:
            input.displayPrompt?.trim() || `/sync-cloud ${localProject.name}`,
        }
      : null;
    if (chatContext) {
      await beginCloudSourceUploadChatOperation({
        branch,
        chatContext,
        localProject,
        projectName,
        teamId: input.teamId,
      });
    }

    let reviewed: ReviewedLocalProjectSource | undefined;
    try {
      if (input.expectedReviewHash) {
        reviewed = await captureReviewedLocalProjectSource(localProject);
        await assertCurrentCloudSourceReview({ expectedReviewHash: input.expectedReviewHash, reviewed, linkedProject,
          projectId: localProject.id, teamId: input.teamId, projectName, branch, reloadProject: () => findLocalProject(store, projectId) });
      }
      const internalRepoPath =
        linkedProject?.sourceRepoUrl?.trim() ||
        internalRepoPathForLocalProject(localProject);
      const fallbackReadme = `# ${projectName}\n\nUploaded from OpenPond Desktop.\n`;
      const initialProjectRecord = linkedProject?.projectId
        ? await sandboxProjectRecordOrFallback({
            projectId: linkedProject.projectId,
            teamId: input.teamId,
            fallback: {
              id: linkedProject.projectId,
              teamId: input.teamId,
              name: projectName,
              slug: linkedProject.projectSlug,
              sourceType: "internal_repo",
              internalRepoPath,
              defaultBranch: branch,
            },
          })
        : await upsertInternalSandboxProject({
            teamId: input.teamId,
            projectName,
            branch,
            internalRepoPath,
            localProjectId: localProject.id,
          });
      const targetProjectId = stringValue(initialProjectRecord.id);
      if (!targetProjectId)
        throw new Error("OpenPond Cloud Project was created without an id.");

      const gitPayload = asRecord(
        await sandboxRequestPayload({
          type: "project_git",
          projectId: targetProjectId,
          payload: { teamId: input.teamId },
        })
      );
      const repo = asRecord(gitPayload.repo);
      const repoUrl = stringValue(repo.repoUrl);
      if (!repoUrl)
        throw new Error(
          "OpenPond Cloud Project did not return a Git remote URL."
        );
      const accountContext = await loadOpenPondAccountContext();
      const apiKey = accountContext.token?.trim();
      if (!apiKey)
        throw new Error("OpenPond account API key is required to push source.");

      const commitMessage = `Upload ${localProject.name} from OpenPond Desktop`;
      const uploadResult = await uploadLocalProjectCloudSource({
        localProject,
        targetProjectId,
        teamId: input.teamId,
        repoUrl,
        apiKey,
        branch,
        commitMessage,
        fallbackReadme,
        reviewed,
      });
      const syncPayload = uploadResult.syncPayload;
      const uploadedProjectRecord = asRecord(syncPayload.project);
      const projectRecord =
        Object.keys(uploadedProjectRecord).length > 0
          ? uploadedProjectRecord
          : Object.keys(asRecord(gitPayload.project)).length > 0
          ? asRecord(gitPayload.project)
          : initialProjectRecord;
      const project = cloudProjectFromSandboxRecord(
        { ...projectRecord, teamId: input.teamId },
        input.teamId,
        projectName,
        branch
      );
      const updatedLocalProject = await updateLocalProjectAgentSetup(
        store,
        localProject.id,
        {
          linkedSandboxProject: {
            teamId: input.teamId,
            projectId: project.id,
            projectSlug: project.slug,
            projectName: project.name,
            sourceRepoUrl: repoUrl,
            defaultBranch:
              project.defaultBranch ??
              stringValue(repo.defaultBranch) ??
              uploadResult.branch,
            lastUploadedCommit: uploadResult.headCommit,
            lastUploadTransport: uploadResult.transport,
            manifestPath: project.manifestPath,
            manifestHash: project.manifestHash,
            syncedAt: project.syncedAt ?? now(),
            linkedAt: linkedProject?.linkedAt ?? now(),
          },
        }
      );
      const upload = {
        rootPath: uploadResult.rootPath,
        branch: uploadResult.branch,
        headCommit: uploadResult.headCommit,
        fileCount: uploadResult.fileCount,
        byteCount: uploadResult.byteCount,
        skippedCount: uploadResult.skippedCount,
        initializedEmptyProject: uploadResult.initializedEmptyProject,
        transport: uploadResult.transport,
      };
      if (chatContext) {
        await completeCloudSourceUploadChatOperation({
          chatContext,
          localProject,
          project,
          upload,
        });
      }
      return {
        project,
        localProject: updatedLocalProject,
        bootstrap: await bootstrapPayload({ forceOpenPond: true }),
        upload,
      };
    } catch (error) {
      if (chatContext) {
        await failCloudSourceUploadChatOperation({
          chatContext,
          error,
          localProject,
        });
      }
      throw error;
    } finally {
      await reviewed?.dispose();
    }
  }

  type CloudSourceUploadChatContext = {
    displayPrompt: string;
    sessionId: string;
    turnId: string;
  };

  async function updateCloudSourceUploadChatSession(
    sessionId: string,
    patch: Partial<Session>
  ): Promise<Session> {
    const updated = await store.updateSession(sessionId, (session) => ({
      ...session,
      ...patch,
      updatedAt: now(),
    }));
    if (!updated) throw new Error("Upload chat session not found.");
    return updated;
  }

  async function beginCloudSourceUploadChatOperation(input: {
    branch: string;
    chatContext: CloudSourceUploadChatContext;
    localProject: LocalProject;
    projectName: string;
    teamId: string;
  }): Promise<void> {
    const session = await updateCloudSourceUploadChatSession(
      input.chatContext.sessionId,
      {
        status: "active",
        title: `Sync ${input.localProject.name} to Cloud`,
      }
    );
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId: input.chatContext.turnId,
        name: "turn.started",
        source: "chat_action",
        appId: session.appId,
        args: {
          prompt: input.chatContext.displayPrompt,
          command: "/sync-cloud",
        },
      })
    );
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId: input.chatContext.turnId,
        name: "workspace_action",
        source: "chat_action",
        action: "upload_cloud_source",
        appId: session.appId,
        status: "started",
        output: `Uploading ${input.localProject.name} to OpenPond Git on ${input.branch}.`,
        args: {
          branch: input.branch,
          localProjectId: input.localProject.id,
          projectName: input.projectName,
          teamId: input.teamId,
        },
      })
    );
  }

  async function completeCloudSourceUploadChatOperation(input: {
    chatContext: CloudSourceUploadChatContext;
    localProject: LocalProject;
    project: CloudProject;
    upload: {
      branch: string;
      byteCount: number;
      fileCount: number;
      headCommit: string | null;
      initializedEmptyProject: boolean;
      skippedCount: number;
      transport?: "git_head" | "snapshot" | "api_source_upload";
    };
  }): Promise<void> {
    const session = await updateCloudSourceUploadChatSession(
      input.chatContext.sessionId,
      {
        cloudProjectId: input.project.id,
        cloudTeamId: input.project.teamId,
        status: "idle",
      }
    );
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId: input.chatContext.turnId,
        name: "workspace_action_result",
        source: "chat_action",
        action: "upload_cloud_source",
        appId: session.appId,
        status: "completed",
        output: cloudSourceUploadSummary({
          branch: input.upload.branch,
          byteCount: input.upload.byteCount,
          cloudProjectId: input.project.id,
          fileCount: input.upload.fileCount,
          headCommit: input.upload.headCommit,
          skippedCount: input.upload.skippedCount,
        }),
        data: {
          cloudSourceUpload: true,
          localProject: {
            id: input.localProject.id,
            name: input.localProject.name,
            path: input.localProject.workspacePath,
          },
          cloudProject: {
            id: input.project.id,
            name: input.project.name,
            teamId: input.project.teamId,
            defaultBranch: input.project.defaultBranch,
          },
          upload: input.upload,
        },
      })
    );
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId: input.chatContext.turnId,
        name: "turn.completed",
        source: "chat_action",
        appId: session.appId,
        status: "completed",
      })
    );
  }

  async function failCloudSourceUploadChatOperation(input: {
    chatContext: CloudSourceUploadChatContext;
    error: unknown;
    localProject: LocalProject;
  }): Promise<void> {
    const message =
      input.error instanceof Error ? input.error.message : String(input.error);
    const session = await updateCloudSourceUploadChatSession(
      input.chatContext.sessionId,
      {
        status: "failed",
      }
    );
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId: input.chatContext.turnId,
        name: "workspace_action_result",
        source: "chat_action",
        action: "upload_cloud_source",
        appId: session.appId,
        status: "failed",
        output: `Upload failed for ${input.localProject.name}.`,
        error: message,
      })
    );
    await appendRuntimeEvent(
      event({
        sessionId: session.id,
        turnId: input.chatContext.turnId,
        name: "turn.failed",
        source: "chat_action",
        appId: session.appId,
        status: "failed",
        error: message,
      })
    );
  }

  async function currentSidebarScope(): Promise<string> {
    const context = await loadOpenPondAccountContext();
    return openPondCacheScope(context.accountState);
  }

  async function resolveSidebarFileAvailability(
    item: SidebarFileBookmark
  ): Promise<boolean> {
    try {
      if (item.workspaceKind === "local") {
        await workspacePayloads.workspaceFilePayload(
          item.workspaceId,
          item.path
        );
      } else {
        await sandboxRequestPayload({
          type: "stat_file",
          sandboxId: item.workspaceId,
          payload: { path: item.path },
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function listSidebarFileBookmarksForScope(
    scope: string
  ): Promise<SidebarFileBookmark[]> {
    const items = await store.listSidebarFileBookmarks(scope);
    return Promise.all(
      items.map(async (item) => ({
        ...item,
        available: await resolveSidebarFileAvailability(item),
      }))
    );
  }

  async function listSidebarFileBookmarksPayload(): Promise<SidebarFileBookmarksResponse> {
    return {
      items: await listSidebarFileBookmarksForScope(
        await currentSidebarScope()
      ),
    };
  }

  async function patchSidebarFileBookmarkPayload(
    payload: unknown
  ): Promise<SidebarFileBookmarksResponse> {
    const parsed = PatchSidebarFileBookmarkRequestSchema.parse(payload);
    const input: PatchSidebarFileBookmarkRequest = {
      ...parsed,
      path: normalizeSidebarFilePath(parsed.path),
    };
    const scope = await currentSidebarScope();
    await store.patchSidebarFileBookmark(scope, input);
    return { items: await listSidebarFileBookmarksForScope(scope) };
  }

  async function patchSidebarAppPreference(
    appId: string,
    payload: unknown
  ): Promise<SidebarAppPreference> {
    const input = PatchSidebarAppPreferenceRequestSchema.parse(payload);
    return store.patchSidebarAppPreference(
      await currentSidebarScope(),
      appId,
      input
    );
  }

  async function reorderSidebarApps(
    payload: unknown
  ): Promise<SidebarAppPreferences> {
    const input = ReorderSidebarAppsRequestSchema.parse(payload);
    return store.reorderSidebarApps(await currentSidebarScope(), input.appIds);
  }

  async function refreshOpenPondPayload(): Promise<BootstrapPayload> {
    const payload = await bootstrapPayload({
      forceOpenPond: true,
      refreshCloudProjects: false,
    });
    await appendRuntimeEvent(
      event({
        name: "diagnostic",
        source: "server",
        status: payload.account.error ? "failed" : "completed",
        output: payload.account.error
          ? `OpenPond account refresh failed: ${payload.account.error}`
          : "OpenPond account refreshed.",
      })
    );
    return payload;
  }

  async function loadMoreOpenPondAppsPayload(
    requestUrl: URL
  ): Promise<unknown> {
    const limit = Math.min(
      Math.max(Number(requestUrl.searchParams.get("limit") ?? "10") || 10, 1),
      50
    );
    const offset = Math.max(
      Number(requestUrl.searchParams.get("offset") ?? "20") || 20,
      0
    );
    const result = await loadOpenPondApps({
      limit,
      offset,
      includeScheduled: true,
    });
    const account = AccountStateSchema.parse(result.account);
    const scope = openPondCacheScope(account);
    const cachedApps = await store.getCacheEntry<OpenPondApp[]>(
      "openpond.apps",
      scope
    );
    const existing = cachedApps?.payload ?? [];
    const merged = appendAppPage(existing, result.apps);
    await store.setCacheEntry(
      "openpond.account",
      scope,
      account,
      account.error
    );
    const appsEntry = await store.setCacheEntry(
      "openpond.apps",
      scope,
      merged.apps,
      result.error
    );
    const payload = await bootstrapPayload();
    return {
      bootstrap: {
        ...payload,
        apps: await mergeScaffoldApps(scope, appsEntry.payload),
        appsError: result.error ?? payload.appsError,
        appsMeta: metaFromCache(appsEntry, "fresh", false, result.error),
      },
      addedCount: merged.addedCount,
      limit,
      offset,
      hasMore: result.apps.length >= limit,
    };
  }

  async function switchOpenPondPayload(
    payload: unknown
  ): Promise<BootstrapPayload> {
    const input = SwitchOpenPondAccountRequestSchema.parse(payload);
    await changeAccountAuthority(() => switchOpenPondAccount(input));
    await appendRuntimeEvent(
      event({
        name: "diagnostic",
        source: "server",
        action: "openpond.account.switch",
        status: "completed",
        output: `Switched OpenPond account to ${input.handle}.`,
      })
    );
    return bootstrapPayload({
      forceOpenPond: true,
      refreshCloudProjects: true,
    });
  }

  async function saveOpenPondAccountPayload(
    payload: unknown
  ): Promise<BootstrapPayload> {
    const input = SaveOpenPondAccountRequestSchema.parse(payload);
    await changeAccountAuthority(() => saveOpenPondAccount({
      handle: input.handle,
      apiKey: input.apiKey,
      baseUrl: input.baseUrl ?? undefined,
      apiBaseUrl: input.apiBaseUrl ?? undefined,
      chatApiBaseUrl: input.chatApiBaseUrl ?? undefined,
      environment: input.environment ?? undefined,
      setActive: input.setActive,
    }));
    await appendRuntimeEvent(
      event({
        name: "diagnostic",
        source: "server",
        action: "openpond.account.save",
        status: "completed",
        output: "Saved OpenPond account.",
      })
    );
    return bootstrapPayload({
      forceOpenPond: true,
      refreshCloudProjects: true,
    });
  }

  async function removeOpenPondAccountPayload(
    payload: unknown
  ): Promise<BootstrapPayload> {
    const input = RemoveOpenPondAccountRequestSchema.parse(payload);
    await changeAccountAuthority(() => removeOpenPondAccount(input));
    await appendRuntimeEvent(
      event({
        name: "diagnostic",
        source: "server",
        action: "openpond.account.remove",
        status: "completed",
        output: `Removed saved OpenPond account ${input.handle}.`,
      })
    );
    return bootstrapPayload({
      forceOpenPond: true,
      refreshCloudProjects: true,
    });
  }

  async function signOutOpenPondAccountPayload(): Promise<BootstrapPayload> {
    await changeAccountAuthority(signOutOpenPondAccount);
    await appendRuntimeEvent(
      event({
        name: "diagnostic",
        source: "server",
        action: "openpond.account.logout",
        status: "completed",
        output: "Logged out of the active OpenPond account.",
      }),
    );
    return bootstrapPayload({
      forceOpenPond: true,
      refreshCloudProjects: false,
    });
  }

  async function updateOpenPondAccountConfigPayload(
    payload: unknown
  ): Promise<BootstrapPayload> {
    const input = UpdateOpenPondAccountConfigRequestSchema.parse(payload);
    await changeAccountAuthority(() => updateOpenPondAccountConfig({
      handle: input.handle,
      currentBaseUrl: input.currentBaseUrl ?? undefined,
      apiKey: input.apiKey,
      baseUrl: input.baseUrl,
      apiBaseUrl: input.apiBaseUrl,
      chatApiBaseUrl: input.chatApiBaseUrl,
      environment: input.environment,
      setActive: input.setActive,
    }));
    await appendRuntimeEvent(
      event({
        name: "diagnostic",
        source: "server",
        action: "openpond.account.config",
        status: "completed",
        output: `Updated OpenPond account config for ${input.handle}.`,
      })
    );
    return bootstrapPayload({
      forceOpenPond: true,
      refreshCloudProjects: true,
    });
  }

  const profileDatasets=createInstallationLocalProfileDatasets({store,storeDir,
    remote:createLocalExternalDatasetPreparation({store,storeDir,resolveAccess:resolveHostedApiAccess,identity:async()=>{const [bootstrap,preferences]=await Promise.all([bootstrapPayload(),loadAppPreferences()]);if(bootstrap.account.state!=="signed_in"||!bootstrap.account.profile?.id||!preferences.defaultTeamId)throw new Error("Sign in and select a workspace before preparing an external Dataset.");return{actorId:bootstrap.account.profile.id,teamId:preferences.defaultTeamId};}})});
  const profilePayloads = createProfilePayloads({ appendRuntimeEvent, store, storeDir, providerSettings: providerSettingsPayload,
    resolveExternalDataset:profileDatasets.resolveExternalDataset,prepareLocalDatasetBinding:profileDatasets.prepareBinding,
  });

  const antigravity = createAntigravityService(providersFilePath, providerSettingsPayload);
  let enclaveService: ReturnType<typeof import("../enclave/connection.js").createEnclaveConnection> | undefined;
  async function enclavePayload(action: import("../enclave/connection.js").EnclaveAction, payload?: unknown, signal?: AbortSignal) {
    const module = await import("../enclave/connection.js");
    enclaveService ??= module.createEnclaveConnection({ home: store.home });
    return enclaveService(action, payload, signal);
  }
  return {
    currentAccountPayload: async () => (await loadOpenPondData()).account,
    resolveProfileExternalDataset:profileDatasets.resolveExternalDataset,
    enclavePayload,
    openPondCacheScope,
    upsertScaffoldApp,
    loadAppPreferences,
    loadProvidersFile,
    loadProviderSettings,
    updateAppPreferencesPayload,
    providerSettingsPayload,
    desktopProviderSnapshotPayload,
    codexModelCatalogPayload,
    nativeHistoryPayload,
    providerPlanUsagePayload,
    acpRegistryPayload: createAcpRegistrationService(providersFilePath, providerSettingsPayload),
    antigravityPayload: antigravity.request,
    closeAntigravity: antigravity.close,
    nativeAgentSetupPayload: async (provider: string, payload: unknown, signal?: AbortSignal) => {
      const input = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      if (provider === "codex") {
        if (input.action === "check-update" || input.action === "update") {
          const binary = (await refreshCodexStatus?.(true) ?? getCodexStatus()).binaryPath;
          if (!binary) throw new Error("Install Codex before updating it.");
          if (input.action === "check-update") return checkNativeUpdate("codex", { binary, signal });
          const result = await updateNativeAgent("codex", { binary, signal, onlyIfAvailable: input.automatic === true });
          if (result.updated) await refreshCodexStatus?.(true);
          return { ...result, settings: await providerSettingsPayload({ refreshCatalog: false }) };
        }
        if (input.action === "login") {
          const binary = (await refreshCodexStatus?.() ?? getCodexStatus()).binaryPath;
          if (!binary) throw new Error("Install Codex before signing in.");
          return { displayCommand: "codex login", command: nativeTerminalCommand(binary, ["login"], { PATH: process.env.PATH ?? "", ...(process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}) }) };
        }
        signal?.throwIfAborted();
        const validation = await validateProviderCredentialPayload("codex", {}) as { nativeStatus: string; errors: string[]; providers: ProviderSettings };
        signal?.throwIfAborted();
        return { status: validation.nativeStatus, error: validation.errors.join("\n") || null, version: getCodexStatus().version, settings: validation.providers };
      }
      if (!isNativeAgentId(provider)) throw new Error("Unknown native agent.");
      const file = await loadProvidersFile();
      if (provider === "claude-code" && (input.action === "check-update" || input.action === "update")) {
        const launch = nativeAgentLaunch(provider, file.providers[provider]);
        if (input.action === "check-update") return checkNativeUpdate("claude-code", { binary: launch.command, env: launch.env, signal });
        const result = await updateNativeAgent("claude-code", { binary: launch.command, env: launch.env, signal, onlyIfAvailable: input.automatic === true });
        if (result.updated) await probeNativeAgent(provider, file.providers[provider], { signal, force: true }).catch(() => undefined);
        return { ...result, settings: await providerSettingsPayload({ refreshCatalog: false }) };
      }
      if (input.action === "login") {
        const launch = nativeAgentLaunch(provider, file.providers[provider]);
        if (isRegisteredAcpProvider(provider)) throw new Error("Choose an advertised ACP authentication method to sign in.");
        const definition = NATIVE_AGENTS[provider];
        return { displayCommand: definition.login.join(" "), command: nativeTerminalCommand(launch.command, definition.login.slice(1), {
          PATH: launch.env.PATH ?? "",
          [definition.homeVariable]: launch.env[definition.homeVariable] ?? "",
          ...(provider === "claude-code" ? {
            // Pin login to the same store as probes/turns, even if the terminal
            // startup files export another Claude profile.
            CLAUDE_SECURESTORAGE_CONFIG_DIR: launch.env.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? launch.env.CLAUDE_CONFIG_DIR ?? "",
          } : {}),
        }) };
      }
      if (isRegisteredAcpProvider(provider) && input.action === "authenticate") {
        const authMethodId = z.string().min(1).max(200).parse(input.authMethodId);
        const result = await probeNativeAgent(provider, file.providers[provider], { signal, force: true, authMethodId });
        if (result.status === "ready") await updateProvidersFile(providersFilePath, current => {
          const config = current.providers[provider];
          if (!config?.acp || nativeAgentLaunch(provider, config).instanceId !== result.instanceId) throw new Error("Provider changed during authentication.");
          return mergeProviderConfigPatch({ value: current, providerId: provider, patch: { acp: { ...config.acp, authMethodId } }, updatedAt: now() });
        });
        return { ...result, settings: await providerSettingsPayload({ refreshCatalog: false }) };
      }
      const result = await probeNativeAgent(provider, file.providers[provider], { signal, force: input.action !== "capabilities", authMethodId: typeof input.authMethodId === "string" ? input.authMethodId : undefined });
      const settings = await providerSettingsPayload({ refreshCatalog: false });
      if (nativeAgentLaunch(provider, settings.providers[provider]).instanceId !== result.instanceId) throw new Error("Provider configuration changed during the check. Refresh the connection.");
      signal?.throwIfAborted();
      const discoveredModels = settings.modelCaches[provider];
      if (result.status === "ready" && result.session?.models && discoveredModels) {
        await updateProvidersFile(providersFilePath, (latest) => {
          signal?.throwIfAborted();
          if (nativeAgentLaunch(provider, latest.providers[provider]).instanceId !== result.instanceId) throw new Error("Provider configuration changed during the check. Refresh the connection.");
          return { ...latest, modelCaches: { ...latest.modelCaches, [provider]: discoveredModels } };
        });
      }
      return { ...result, settings };
    },
    updateProviderSettingsPayload,
    listProviderModelsPayload,
    refreshProviderModelsPayload,
    writeProviderCredentialPayload,
    deleteProviderCredentialPayload,
    startOpenAiSubscriptionAuthPayload,
    validateProviderCredentialPayload,
    providerDiagnosticsPayload,
    recordClientDiagnosticPayload,
    updatePersonalizationPayload,
    bootstrapPayload,
    desktopHistoryPayload,
    extensionCatalogPayload,
    extensionPreviewPayload,
    extensionAddPayload,
    extensionUpdatePayload,
    extensionUpdateAllPayload,
    extensionRemovePayload,
    loadExtensionCatalog: extensionManager.list,
    readExtensionSkill: extensionManager.readSkill,
    skillSourceFilePayload,
    findOpenPondApp,
    subscribeCodexHistoryChanges,
    codexHistoryThreadPayload,
    activeCodexHistoryClient, patchCodexHistorySessionPayload,
    sendCodexHistoryTurnPayload,
    recordPreflightTurnFailure,
    interruptCodexHistoryTurnPayload,
    ...workspacePayloads,
    previewLocalProjectCloudSourcePayload,
    uploadLocalProjectCloudSourcePayload,
    localProjectActionCatalogPayload,
    patchSidebarAppPreference,
    listSidebarFileBookmarksPayload,
    patchSidebarFileBookmarkPayload,
    reorderSidebarApps,
    refreshOpenPondPayload,
    loadMoreOpenPondAppsPayload,
    switchOpenPondPayload,
    saveOpenPondAccountPayload,
    removeOpenPondAccountPayload,
    signOutOpenPondAccountPayload,
    updateOpenPondAccountConfigPayload,
    ...profilePayloads,
    waitForOpenPondRefresh,
  };
}
