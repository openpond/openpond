import { DropdownSelect } from "../DropdownSelect";
import "../../styles/settings/docked-settings.css";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { PonderSettingsSection } from "./PonderSettingsSection";
import { AppearanceSettingsSection } from "./AppearanceSettingsSection";
import { ConfigurationSettings } from "./ConfigurationSettings";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import "../../styles/settings/settings-layout.css";
import "../../styles/settings/settings-forms.css";
import "../../styles/settings/settings-lists.css";
import "../../styles/settings/remote-access.css";
import "../../styles/settings/compute-settings.css";
import "../../styles/settings/notifications-settings.css";
import "../../styles/settings/harness-history.css";
import type {
  BootstrapPayload,
  OpenPondExtension,
  ProviderSettings,
  RuntimeEvent,
  TeamChatThread,
} from "@openpond/contracts";
import { api, type ClientConnection, type PreferencesPayload } from "../../api";
import { EMPTY_PERSONALIZATION, normalizePreferences } from "../../lib/app-models";
import type { SettingsSection } from "../../lib/app-models";
import type { TeamChatNotificationMode } from "../../lib/team-chat-notifications";
import { AccountSettingsSection } from "./AccountSettingsSection";
import { DefaultsSettingsSection } from "./DefaultsSettingsSection";
import { CorrectionsSettingsSection } from "./CorrectionsSettingsSection";
import { DiagnosticsSettingsSection } from "./DiagnosticsSettingsSection";
import { EditorSettingsSection } from "./EditorSettingsSection";
import {
  ContextSettingsSection,
  SubagentsSettingsSection,
} from "./HarnessSettingsSections";
import { NotificationsSettingsSection } from "./NotificationsSettingsSection";
import { PersonalizationSettingsSection } from "./PersonalizationSettingsSection";
import { ProfileSettingsSection } from "./ProfileSettingsSection";
import { ProviderSettingsSection } from "./ProviderSettingsSection";
import { RemoteAccessSettingsSection } from "./RemoteAccessSettingsSection";
import { AccountRemoteAccessSettings } from "./AccountRemoteAccessSettings";
import { SettingsNavigation } from "./SettingsNavigation";
import { SkillsSettingsSection } from "./SkillsSettingsSection";
import { TrainingSettingsSection } from "./TrainingSettingsSection";
import { DatasetStorageSettingsSection } from "./DatasetStorageSettingsSection";
import { HarnessHistorySettingsSection } from "./HarnessHistorySettingsSection";
import {
  HarnessReleaseDiffSidebar,
  type HarnessReleaseDiffSelection,
} from "./HarnessReleaseDiffSidebar";
import { useAccountSettings } from "./useAccountSettings";
import { useDefaultsSettings } from "./useDefaultsSettings";
import { useDiagnosticsSettings } from "./useDiagnosticsSettings";
import { useEditorSettings } from "./useEditorSettings";
import { usePersonalizationSettings } from "./usePersonalizationSettings";
import { useProviderSettings } from "./useProviderSettings";
import { useRemoteAccessSettings } from "./useRemoteAccessSettings";
import { useDatasetStorageState } from "./useDatasetStorageState";
import { useDatasetStorageSettings } from "./useDatasetStorageSettings";
import { WindowControls, isDesktopShell, isMacPlatform } from "../navigation/WindowControls";
import { PanelRight } from "../icons";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import type { SkillSourceDocument } from "../app-shell/skill-source-document";

const HARNESS_PAGES = [
  { value: "harness", label: "Overview" },
  { value: "harness-refiner", label: "Refiner" },
  { value: "harness-continuous-review", label: "Continuous Review" },
  { value: "harness-contents", label: "Contents" },
  { value: "harness-releases", label: "Releases" },
] satisfies { value: SettingsSection; label: string }[];
const HARNESS_SECTIONS = new Set<SettingsSection>(HARNESS_PAGES.map(page => page.value));

function harnessPageForSection(section: SettingsSection) {
  if (section === "harness-refiner") return "refiner" as const;
  if (section === "harness-continuous-review") return "continuous-review" as const;
  if (section === "harness-contents") return "contents" as const;
  if (section === "harness-releases") return "releases" as const;
  return "overview" as const;
}

const ConversationImportsSettings = lazy(() => import("./ConversationImportsSettings").then(module => ({ default: module.ConversationImportsSettings })));

const UsageSettingsSection = lazy(() =>
  import("./UsageSettingsSection").then((module) => ({ default: module.UsageSettingsSection })),
);

export function SettingsView({
  payload,
  connection,
  diagnostics,
  onPayload,
  onError,
  onToast,
  onBack,
  onOpenSourceSession,
  onStartRefinerAuthoring,
  onAcceptEvaluationReview,
  onOpenSkill,
  onOpenExtension,
  teamChatCurrentUserId,
  teamChatEnabled,
  teamChatNotificationMode,
  teamChatThreads,
  onTeamChatNotificationModeChange,
  onTeamChatThreadMuteChange,
  diffPanelWidth,
  diffPanelResizing,
  diffPanelExpanded,
  onDiffPanelResizeStart,
  onDiffPanelExpandedChange,
  initialSection = "account",
  embedded = false,
  visible = true,
}: {
  payload: BootstrapPayload | null;
  connection: ClientConnection | null;
  diagnostics?: RuntimeEvent[];
  onPayload: (payload: BootstrapPayload) => void;
  onError: (message: string | null) => void;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
  onBack: () => void;
  onOpenSourceSession?: (sessionId: string) => void;
  onStartRefinerAuthoring?: (objective: string) => void;
  onAcceptEvaluationReview: (
    workspaceId: string,
    review: { id: string; contentHash: string },
  ) => Promise<boolean>;
  onOpenSkill: (skill: SkillSourceDocument) => void;
  onOpenExtension: (extension: OpenPondExtension) => void;
  teamChatCurrentUserId: string | null;
  teamChatEnabled: boolean;
  teamChatNotificationMode: TeamChatNotificationMode;
  teamChatThreads: TeamChatThread[];
  onTeamChatNotificationModeChange: (mode: TeamChatNotificationMode) => void;
  onTeamChatThreadMuteChange: (threadId: string, muted: boolean) => Promise<boolean>;
  diffPanelWidth: number;
  diffPanelResizing: boolean;
  diffPanelExpanded: boolean;
  onDiffPanelResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onDiffPanelExpandedChange: (expanded: boolean) => void;
  initialSection?: SettingsSection;
  embedded?: boolean;
  visible?: boolean;
}) {
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [harnessDiffSelection, setHarnessDiffSelection] = useState<HarnessReleaseDiffSelection | null>(null);
  const [harnessDiffOpen, setHarnessDiffOpen] = useState(false);
  const codex = payload?.codex ?? null;
  const preferences = useMemo(() => normalizePreferences(payload?.preferences), [payload?.preferences]);
  const personalization = payload?.personalization ?? EMPTY_PERSONALIZATION;
  const savedDiagnostics = diagnostics ?? payload?.diagnostics ?? [];
  const isMac = isDesktopShell() && isMacPlatform(connection?.platform);
  const applyProviderSettings = useCallback(
    (providers: ProviderSettings) => {
      if (!payload) return;
      onPayload({ ...payload, providers });
    },
    [onPayload, payload],
  );
  const applyPreferencesPayload = useCallback(
    (preferencesPayload: PreferencesPayload) => {
      if (!payload) return;
      onPayload({ ...payload, preferences: preferencesPayload.preferences });
    },
    [onPayload, payload],
  );
  const applyExtensionCatalog = useCallback(
    (extensionCatalog: BootstrapPayload["extensionCatalog"]) => {
      if (!payload) return;
      onPayload({ ...payload, extensionCatalog });
    },
    [onPayload, payload],
  );
  const accountSettings = useAccountSettings({ connection, onError, onPayload });
  const providerSettings = useProviderSettings({
    connection,
    onError,
    onPayload,
    onPreferences: applyPreferencesPayload,
    onProviders: applyProviderSettings,
    preferences,
    providers: payload?.providers ?? null,
  });
  const defaultsSettings = useDefaultsSettings({
    connection,
    onError,
    onPayload,
    onPreferences: applyPreferencesPayload,
    preferences,
    providers: payload?.providers ?? null,
  });
  const editorSettings = useEditorSettings({
    connection,
    enabled: section === "editor",
    onError,
    onPayload,
    onPreferences: applyPreferencesPayload,
    onToast,
    preferences,
  });
  const personalizationSettings = usePersonalizationSettings({ connection, onError, onPayload, personalization });
  const diagnosticsSettings = useDiagnosticsSettings({ onError, section });
  const remoteAccessSettings = useRemoteAccessSettings({ connection, enabled: section === "remote", onError, onToast });
  const datasetStorageEnabled = section === "dataset-storage";
  const datasetStorageState = useDatasetStorageState({
    connection,
    enabled: datasetStorageEnabled,
    onError,
  });
  const datasetStorageSettings = useDatasetStorageSettings({
    connection,
    enabled: datasetStorageEnabled,
    onError,
    profileId: payload?.profile.activeProfile ?? "default",
  });
  const saveDatasetStorage = datasetStorageState.save;
  const refreshDatasetStorage = useCallback(
    async () => {
      await Promise.all([
        datasetStorageState.refresh(),
        datasetStorageSettings.refresh(),
      ]);
    },
    [datasetStorageState.refresh, datasetStorageSettings.refresh],
  );
  const confirmSubagentsNavigation = useCallback(() => {
    if (section !== "subagents" || !defaultsSettings.subagentsDirty) return true;
    return window.confirm("You have unsaved changes. Leave Subagents without saving?");
  }, [defaultsSettings.subagentsDirty, section]);
  const changeSection = useCallback(
    (nextSection: SettingsSection) => {
      if (nextSection === section) return;
      if (!confirmSubagentsNavigation()) return;
      setHarnessDiffOpen(false);
      onDiffPanelExpandedChange(false);
      setSection(nextSection);
      if (!embedded) void navigateDesktopRoute({ kind: "settings", section: nextSection });
    },
    [confirmSubagentsNavigation, embedded, onDiffPanelExpandedChange, section],
  );
  const goBack = useCallback(() => {
    if (!confirmSubagentsNavigation()) return;
    setHarnessDiffOpen(false);
    onDiffPanelExpandedChange(false);
    onBack();
  }, [confirmSubagentsNavigation, onBack, onDiffPanelExpandedChange]);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (section !== "subagents" || !defaultsSettings.subagentsDirty) return undefined;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "You have unsaved changes.";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [defaultsSettings.subagentsDirty, section]);

  const settingsStyle = {
    "--diff-panel-width": `${diffPanelWidth}px`,
  } as CSSProperties;
  const harnessSectionActive = HARNESS_SECTIONS.has(section);
  const harnessSidebarVisible = harnessSectionActive && harnessDiffOpen && harnessDiffSelection;
  const remoteAccessScopeKey = JSON.stringify([
    payload?.profile.activeProfile,
    payload?.account.activeProfile,
    payload?.account.baseUrl,
    payload?.account.apiBaseUrl,
    payload?.account.profile?.id,
    payload?.account.state,
    payload?.preferences.defaultTeamId ?? null,
  ]);

  const harnessDiffToggle = harnessSectionActive ? (
    <button type="button" className={`topbar-diff-button ${harnessSidebarVisible ? "active" : ""}`}
      title={`${harnessSidebarVisible ? "Hide" : "Show"} ${embedded ? "release diff" : "sidebar"}`}
      aria-label={`${harnessSidebarVisible ? "Hide" : "Show"} ${embedded ? "release diff" : "sidebar"}`}
      aria-pressed={Boolean(harnessSidebarVisible)} disabled={!harnessDiffSelection}
      onClick={() => setHarnessDiffOpen(open => !open)}><PanelRight size={16} /></button>
  ) : null;

  return (
    <div
      className={`settings-shell ${embedded ? "settings-docked" : ""} ${isMac ? "platform-macos" : ""} ${harnessSidebarVisible ? "harness-diff-open" : ""} ${diffPanelExpanded ? "harness-diff-expanded" : ""} ${diffPanelResizing ? "diff-panel-resizing" : ""}`}
      style={settingsStyle}
    >
      {!embedded ? <div className="settings-drag-region" aria-hidden="true" /> : null}
      {!embedded ? <div className="settings-window-controls">
        {harnessDiffToggle}
        <WindowControls platform={connection?.platform} />
      </div> : null}
      {!embedded ? <SettingsNavigation section={section} onBack={goBack} onSectionChange={changeSection} /> : null}
      <WorkspaceFrame as="main" panel={harnessSectionActive ? "harness" : section === "usage" ? "activity" : section} className={`settings-content ${section === "profile" || harnessSectionActive ? "settings-content-wide" : ""}`}>
        {embedded && harnessSectionActive ? <div className="docked-settings-toolbar" role="group" aria-label="Harness controls">
          <DropdownSelect label="Harness page" compact floating topLayer value={section} options={HARNESS_PAGES}
            onChange={value => changeSection(value as SettingsSection)} />
          {harnessDiffToggle}
        </div> : null}
        {!embedded && section !== "configuration" ? <ConfigurationSettings connection={connection} bannerOnly onOpen={() => changeSection("configuration")} /> : null}
        {section === "appearance" ? <AppearanceSettingsSection /> : section === "account" ? (
          <AccountSettingsSection
            payload={payload}
            connection={connection}
            onPayload={onPayload}
            onPreferences={applyPreferencesPayload}
            onError={onError}
            onToast={onToast}
            {...accountSettings}
          />
        ) : section === "ponder" ? (
          <PonderSettingsSection key={JSON.stringify([payload?.account.activeProfile, payload?.account.baseUrl, payload?.account.profile?.id, payload?.account.state, payload?.preferences.defaultTeamId])} connection={connection} />
        ) : section === "notifications" ? (
          <NotificationsSettingsSection
            currentUserId={teamChatCurrentUserId}
            enabled={teamChatEnabled}
            mode={teamChatNotificationMode}
            threads={teamChatThreads}
            onModeChange={onTeamChatNotificationModeChange}
            onThreadMuteChange={onTeamChatThreadMuteChange}
          />
        ) : harnessSectionActive ? (
          <HarnessHistorySettingsSection
            embedded={embedded}
            connection={connection}
            scopeKey={remoteAccessScopeKey}
            enabled={visible}
            onAcceptEvaluationReview={onAcceptEvaluationReview}
            onError={onError}
            onDefaultReleaseDiff={setHarnessDiffSelection}
            onOpenSourceSession={onOpenSourceSession}
            onStartRefinerAuthoring={onStartRefinerAuthoring}
            onOpenReleaseDiff={(selection) => {
              setHarnessDiffSelection(selection);
              setHarnessDiffOpen(true);
            }}
            onToast={onToast}
            page={harnessPageForSection(section)}
          />
        ) : section === "profile" ? (
          <ProfileSettingsSection
            payload={payload}
            connection={connection}
            onPayload={onPayload}
            onError={onError}
            onToast={onToast}
            onOpenSession={onOpenSourceSession}
          />
        ) : section === "skills" ? (
          <SkillsSettingsSection
            personalSkills={payload?.codexPersonalSkills ?? []}
            builtInSkills={payload?.builtInSkills ?? []}
            extensionCatalog={payload?.extensionCatalog ?? {
              rootPath: "",
              registryPath: "",
              extensions: [],
              error: null,
            }}
            connection={connection}
            onExtensionCatalog={applyExtensionCatalog}
            onError={onError}
            onToast={onToast}
            onOpenSkill={onOpenSkill}
            onOpenExtension={onOpenExtension}
          />
        ) : section === "providers" ? (
          <ProviderSettingsSection
            embedded={embedded}
            visible={visible}
            onProvidersChanged={applyProviderSettings}
            connection={connection}
            account={payload?.account ?? null}
            codex={codex}
            providers={payload?.providers ?? null}
            {...providerSettings}
          />
        ) : section === "conversation-imports" ? (
          <Suspense fallback={<p role="status">Loading conversation imports…</p>}><ConversationImportsSettings connection={connection} /></Suspense>
        ) : section === "dataset-storage" ? (
          <DatasetStorageSettingsSection
            state={datasetStorageState.state}
            catalog={datasetStorageSettings.catalog}
            busy={datasetStorageState.busy}
            catalogLoading={datasetStorageSettings.loading}
            onRefresh={refreshDatasetStorage}
            onSave={saveDatasetStorage}
          />
        ) : section === "configuration" ? (
          <div className="settings-stacked-sections configuration-page">
            <ConfigurationSettings connection={connection} onSaved={async () => { if (connection) onPayload(await api.bootstrap(connection)); }} />
            <DefaultsSettingsSection preferences={preferences} {...defaultsSettings} />
            <CorrectionsSettingsSection connection={connection} />
            <ContextSettingsSection embedded preferences={preferences} {...defaultsSettings} />
          </div>
        ) : section === "context" ? (
          <ContextSettingsSection preferences={preferences} {...defaultsSettings} />
        ) : section === "training" ? (
          <TrainingSettingsSection
            connection={connection}
            onError={onError}
            onPreferences={applyPreferencesPayload}
            preferences={preferences}
            providers={payload?.providers ?? null}
          />
        ) : section === "subagents" ? (
          <SubagentsSettingsSection
            preferences={preferences}
            providers={payload?.providers ?? null}
            {...defaultsSettings}
          />
        ) : section === "editor" ? (
          <EditorSettingsSection preferences={preferences} {...editorSettings} />
        ) : section === "remote" ? (
          <><AccountRemoteAccessSettings key={remoteAccessScopeKey} connection={connection} onError={onError} />
            <details><summary>Direct Tailscale access</summary><RemoteAccessSettingsSection {...remoteAccessSettings} /></details></>
        ) : section === "usage" ? (
          <Suspense fallback={<div className="usage-load-state">Loading activity…</div>}>
            <UsageSettingsSection
              embedded={embedded}
              account={payload?.account ?? null}
              connection={connection}
              enabled={visible}
              onError={onError}
              onOpenSourceSession={onOpenSourceSession}
            />
          </Suspense>
        ) : section === "personalization" ? (
          <PersonalizationSettingsSection {...personalizationSettings} />
        ) : (
          <DiagnosticsSettingsSection embedded={embedded} diagnostics={savedDiagnostics} {...diagnosticsSettings} />
        )}
      </WorkspaceFrame>
      {harnessSectionActive && connection && harnessSidebarVisible ? (
        <HarnessReleaseDiffSidebar
          connection={connection}
          expanded={diffPanelExpanded}
          onResizeStart={onDiffPanelResizeStart}
          onToggleExpanded={() => onDiffPanelExpandedChange(!diffPanelExpanded)}
          selection={harnessSidebarVisible}
        />
      ) : null}
    </div>
  );
}
