import { isRegisteredAcpProvider } from "@openpond/contracts/providers";
import { ComposerSubmissionControls } from "./ComposerSubmissionControls";
import { NativeAgentControls } from "./NativeAgentControls";
import { PermissionShield } from "./PermissionShield";
import { useCallback, useMemo, useState, type CSSProperties, type ReactNode, type RefCallback, type RefObject } from "react";
import { Plus, SlidersHorizontal, SquareTerminal, Target } from "../icons";
import type {
  ChatProvider,
  CodexPermissionMode,
  CodexReasoningEffort,
  OpenPondCommandAccessMode,
  ProviderSettings,
} from "@openpond/contracts";
import { DropdownSelect } from "../DropdownSelect";
import {
  CODEX_PERMISSION_MODE_OPTIONS,
  defaultReasoningEffortForModel,
  defaultModelForProvider,
  modelOptionsForProvider,
  OPENPOND_COMMAND_ACCESS_MODE_OPTIONS,
  providerModelSupportsReasoning,
  type DropdownOption,
} from "../../lib/app-models";
import type { ContextWindowStatus } from "../../lib/context-window";
import type { ClientConnection } from "../../api";
import { apiFetch } from "../../api/api-client";
import type { ShowAppToast } from "../../app/app-state";
import type { useChatContextSelection } from "../../hooks/useChatContextSelection";
import { VoiceInputButton } from "../voice/VoiceInputButton";
import { ComposerModelMenu } from "./ComposerControls";
import { composerModelGroups } from "./composer-model-options";
import { cachedNativeAgentCatalog, geminiEffortOption, nativeAgentCatalogKey, saveNativeAgentCatalog } from "./native-agent-catalog";
import { useCodexPickerCatalog } from "./useCodexPickerCatalog";
import { ComposerProfileTargetControl, type ComposerProfileTargetState } from "./ComposerControls";

const TEAM_CHAT_LOCAL_PROVIDER_IDS = new Set([
  "codex",
  "openai",
  "xai",
  "openrouter",
  "deepseek",
  "zai",
  "moonshot",
  "together",
  "groq",
  "custom-openai-compatible",
  "setup-provider",
]);

export function ConfigureSavedBenchmark({ context, sessionId, disabled, showToast }: {
  context: ReturnType<typeof useChatContextSelection>;
  sessionId: string | null | undefined;
  disabled: boolean;
  showToast: ShowAppToast;
}) {
  const selected = context.selection;
  if (!selected?.localDraft || selected.draft?.operationType !== "evaluate" || selected.target.sessionId !== sessionId) return null;
  return <button type="button" className="training-text-button resource-setup-configure" aria-label="Configure" title="Configure"
    disabled={disabled || context.selecting}
    onClick={() => void context.select(selected.target, { configureDraft: true })
      .catch(error => showToast(error instanceof Error ? error.message : String(error), "error"))}>
    <SlidersHorizontal size={15} aria-hidden="true" /><span>Configure</span>
  </button>;
}

export function ComposerPrimaryControls({
  surface = "chat",
  teamUseModel = false,
  teamUseModelLocked = false,
  onTeamUseModelChange,
  addFiles,
  addMenuId,
  addMenuOpen,
  addMenuRef,
  busy,
  codexPermissionMode,
  codexReasoningEffort,
  goalControlRef,
  onRemoveGoalDraft,
  connection,
  contextStatusStyle,
  contextStatusTooltipId,
  contextWindowStatus,
  disabled,
  dropdownPlacement,
  fileInputRef,
  modelValue,
  modelOptions = [],
  hideModelControls = false,
  trainingControl,
  configureSlotRef,
  configureSavedBenchmark,
  executionControl,
  allowedModelRefs,
  modelSelectionDisabled = false,
  openPondCommandAccessMode,
  profileTarget,
  onCodexPermissionModeChange,
  onCodexReasoningEffortChange,
  onOpenPondCommandAccessModeChange,
  onProfileTargetChange,
  onModelChange,
  onOpenFilePicker,
  onProviderChange,
  onProviderSetupOpen,
  onSend,
  onStop,
  onToggleAddMenu,
  onTranscript,
  onVoiceInputActiveChange,
  voiceInputChannelKey,
  provider,
  providerSettings: initialProviderSettings,
  providerOptions,
  running,
  sendDisabled,
  hasComposerInput,
  sendTooltip,
  showToast,
  stopIcon = "stop",
  stopLabel = "Stop response",
}: {
  surface?: "chat" | "team";
  teamUseModel?: boolean;
  teamUseModelLocked?: boolean;
  onTeamUseModelChange?: (value: boolean) => void;
  addFiles: (files: File[]) => void;
  addMenuId?: string;
  addMenuOpen: boolean;
  addMenuRef: RefObject<HTMLDivElement | null>;
  busy: boolean;
  codexPermissionMode: CodexPermissionMode;
  codexReasoningEffort: CodexReasoningEffort;
  goalControlRef?: RefCallback<HTMLSpanElement>;
  onRemoveGoalDraft?: () => void;
  connection: ClientConnection | null;
  contextStatusStyle: CSSProperties;
  contextStatusTooltipId: string;
  contextWindowStatus: ContextWindowStatus;
  disabled: boolean;
  dropdownPlacement: "top" | "bottom";
  fileInputRef: RefObject<HTMLInputElement | null>;
  modelValue: string;
  modelOptions?: DropdownOption[];
  hideModelControls?: boolean;
  trainingControl?: ReactNode;
  configureSlotRef?: RefCallback<HTMLSpanElement>;
  configureSavedBenchmark?: ReactNode;
  executionControl?: ReactNode;
  allowedModelRefs?: readonly {providerId: ChatProvider; modelId: string}[];
  modelSelectionDisabled?: boolean;
  openPondCommandAccessMode: OpenPondCommandAccessMode;
  profileTarget?: ComposerProfileTargetState | null;
  onCodexPermissionModeChange: (value: CodexPermissionMode) => void;
  onCodexReasoningEffortChange: (value: CodexReasoningEffort) => void;
  onOpenPondCommandAccessModeChange: (value: OpenPondCommandAccessMode) => void;
  onProfileTargetChange?: (value: string) => void;
  onModelChange: (value: string) => void;
  onOpenFilePicker: () => void;
  onProviderChange: (value: ChatProvider, model?: string) => void;
  onProviderSetupOpen?: () => void;
  onSend: () => void;
  onStop: (reason?: string) => Promise<boolean | void> | boolean | void;
  onToggleAddMenu: () => void;
  onTranscript: (text: string, options: { submit: boolean }) => Promise<void> | void;
  onVoiceInputActiveChange?: (active: boolean) => void;
  voiceInputChannelKey: string;
  provider: ChatProvider;
  providerSettings?: ProviderSettings | null;
  providerOptions: DropdownOption[];
  running: boolean;
  sendDisabled: boolean;
  hasComposerInput: boolean;
  sendTooltip: string;
  showToast: ShowAppToast;
  stopIcon?: "pause" | "stop";
  stopLabel?: string;
}) {
  const instance = nativeAgentCatalogKey(provider, initialProviderSettings?.providers[provider]);
  const [nativeSettings, setNativeSettings] = useState<{
    connection: ClientConnection;
    provider: string;
    instance: string;
    settings: ProviderSettings;
  } | null>(null);
  const cached = connection
    ? cachedNativeAgentCatalog(connection, provider, initialProviderSettings?.providers[provider])
    : null;
  const discoveredSettings =
    nativeSettings?.connection === connection &&
    nativeSettings.provider === provider &&
    nativeSettings.instance === instance
      ? nativeSettings.settings
      : (cached?.settings ?? null);
  // A normal status load can discover an updated CLI's catalog while this
  // composer stays mounted. Do not let its retained probe mask newer models.
  const refreshedSettings = discoveredSettings &&
    (discoveredSettings.modelCaches[provider]?.fetchedAt ?? "") >=
      (initialProviderSettings?.modelCaches[provider]?.fetchedAt ?? "")
      ? discoveredSettings : null;
  const nativeProviderSettings = useMemo(() => {
    if (!refreshedSettings) return initialProviderSettings;
    if (!initialProviderSettings) return refreshedSettings;
    return {
      ...initialProviderSettings,
      providers: {
        ...initialProviderSettings.providers,
        [provider]: refreshedSettings.providers[provider],
      },
      statuses: {
        ...initialProviderSettings.statuses,
        [provider]: refreshedSettings.statuses[provider],
      },
      modelCaches: {
        ...initialProviderSettings.modelCaches,
        [provider]: refreshedSettings.modelCaches[provider],
      },
    };
  }, [initialProviderSettings, refreshedSettings, provider]);
  const { pickerSettings: providerSettings, recheckCodexCatalog } = useCodexPickerCatalog(connection, nativeProviderSettings);
  const hasRefreshedCodexOptions = provider === "codex" && providerSettings !== nativeProviderSettings;
  const receiveNativeSettings = useCallback(
    (value: { provider: string; settings: ProviderSettings }) => {
      if (connection)
        setNativeSettings({
          connection,
          provider: value.provider,
          instance,
          settings: value.settings,
        });
    },
    [connection, instance],
  );
  const nativeProvider =
    isRegisteredAcpProvider(provider) ||
    ["claude-code", "opencode", "grok-build"].includes(provider);
  const displayedModel =
    provider === "openpond"
      ? modelValue
      : modelValue || defaultModelForProvider(provider, providerSettings);
  const [voiceInputActive, setVoiceInputActive] = useState(false);
  const updateVoiceInputActive = useCallback((active: boolean) => {
    setVoiceInputActive(active);
    onVoiceInputActiveChange?.(active);
  }, [onVoiceInputActiveChange]);
  const [savingNativeEffort, setSavingNativeEffort] = useState(false);
  const effortOption = geminiEffortOption(provider, cached);
  const nativeEffort = connection && cached && effortOption ? {
    value: providerSettings?.providers[provider]?.nativeOptions?.[effortOption.id] ?? effortOption.currentValue,
    options: (effortOption.options ?? []).flatMap(item => "options" in item ? item.options : [item]),
    disabled: savingNativeEffort,
    async onChange(value: string) {
      setSavingNativeEffort(true);
      try {
        const config = providerSettings?.providers[provider];
        const settings = await apiFetch<ProviderSettings>(connection, "/v1/providers", {
          method: "PATCH",
          body: JSON.stringify({ providers: { [provider]: { nativeOptions: { ...config?.nativeOptions, [effortOption.id]: value } } } }),
        });
        saveNativeAgentCatalog(connection, provider, { ...cached, settings }, config);
        receiveNativeSettings({ provider, settings });
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Could not update Gemini effort.", "error");
      } finally { setSavingNativeEffort(false); }
    },
  } : undefined;
  const showModelReasoningMenu = Boolean(nativeEffort?.options.length) || providerModelSupportsReasoning(
    provider,
    displayedModel,
    providerSettings,
  );
  const modelGroups = useMemo(
    () =>
      composerModelGroups({
        currentModelOptions: refreshedSettings || hasRefreshedCodexOptions
          ? modelOptionsForProvider(provider, providerSettings)
          : modelOptions,
        currentProvider: provider,
        providerOptions,
        providerSettings,
      }).flatMap(group => {
        if (!allowedModelRefs) return [group];
        const options = group.options.filter(option => allowedModelRefs.some(ref => ref.providerId === group.provider && ref.modelId === option.value));
        return options.length ? [{...group, options, defaultModel:options.some(option => option.value === group.defaultModel) ? group.defaultModel : options[0].value}] : [];
      }),
    [modelOptions, provider, providerOptions, providerSettings, refreshedSettings, hasRefreshedCodexOptions, allowedModelRefs],
  );
  const teamModelGroups = useMemo(
    () => modelGroups.filter((group) => TEAM_CHAT_LOCAL_PROVIDER_IDS.has(group.provider)),
    [modelGroups],
  );
  const changeModelSelection = (nextProvider: ChatProvider, nextModel: string) => {
    onCodexReasoningEffortChange(
      defaultReasoningEffortForModel(nextProvider, nextModel, providerSettings),
    );
    if (nextProvider === provider) {
      onModelChange(nextModel);
      return;
    }
    onProviderChange(nextProvider, nextModel);
  };
  if (surface === "team") {
    return (
      <div
        className={`composer-primary-controls team-chat-composer-controls ${
          running ? "has-running-turn" : ""
        }`.trim()}
      >
        <button
          type="button"
          className="composer-icon"
          aria-label="Add photos and files"
          disabled={disabled}
          onClick={onOpenFilePicker}
        >
          <Plus size={18} />
        </button>
        <input
          ref={fileInputRef}
          className="composer-file-input"
          type="file"
          multiple
          tabIndex={-1}
          onChange={(event) => {
            addFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }}
        />
        <label className="team-chat-model-toggle">
          <input
            type="checkbox"
            checked={teamUseModel}
            disabled={busy || teamUseModelLocked}
            onChange={(event) => onTeamUseModelChange?.(event.currentTarget.checked)}
          />
          <span>Use model</span>
        </label>
        <div className="composer-spacer" />
        {teamUseModel ? (
          <ComposerModelMenu
            disabled={busy}
            model={displayedModel}
            modelGroups={teamModelGroups}
            placement={dropdownPlacement}
            provider={provider}
            providerSettings={providerSettings}
            reasoningEffort={codexReasoningEffort}
            showReasoning={showModelReasoningMenu}
            onOpen={recheckCodexCatalog}
            onModelSelectionChange={changeModelSelection}
            onReasoningEffortChange={onCodexReasoningEffortChange}
          />
        ) : null}
        {executionControl}
        <VoiceInputButton
          provider={provider}
          buttonClassName="composer-icon"
          connection={connection}
          disabled={disabled}
          iconSize={16}
          wrapperClassName="composer-voice-input"
          onActiveChange={updateVoiceInputActive}
          showToast={showToast}
          onTranscript={onTranscript}
          transcriptionChannelKey={voiceInputChannelKey}
          submitLabel={sendTooltip}
        />
        <ComposerSubmissionControls
          running={running}
          sendDisabled={sendDisabled || (provider === "openpond" && !modelValue)}
          hasComposerInput={hasComposerInput}
          sendTooltip={sendTooltip}
          stopIcon={stopIcon}
          stopLabel={stopLabel}
          voiceInputActive={voiceInputActive}
          onSend={onSend}
          onStop={onStop}
        />
      </div>
    );
  }
  return (
    <div className={`composer-primary-controls ${provider === "codex" ? "uses-codex" : ""} ${running ? "has-running-turn" : ""}`.trim()}>
      <div className="composer-add-control open-up" ref={addMenuRef}>
        <button
          type="button"
          className={`composer-icon ${addMenuOpen ? "active" : ""}`}
          aria-label="Add to message"
          aria-haspopup="menu"
          aria-expanded={addMenuOpen}
          aria-controls={addMenuOpen ? addMenuId : undefined}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleAddMenu}
        >
          <Plus size={18} />
        </button>
        <input
          ref={fileInputRef}
          className="composer-file-input"
          type="file"
          multiple
          tabIndex={-1}
          onChange={(event) => {
            addFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }}
        />
      </div>
      {!hideModelControls && nativeProvider ? (
        <NativeAgentControls
          connection={connection}
          provider={provider}
          providerSettings={providerSettings}
          placement={dropdownPlacement}
          onSettings={receiveNativeSettings}
          onSetup={onProviderSetupOpen}
          disabled={busy || disabled}
        />
      ) : null}
      {provider === "codex" ? (
        <DropdownSelect
          compact
          className="permission-select"
          icon={<PermissionShield provider="codex" mode={codexPermissionMode} />}
          placement={dropdownPlacement}
          label="Codex permissions"
          tooltip={
            CODEX_PERMISSION_MODE_OPTIONS.find((option) => option.value === codexPermissionMode)
              ?.label
          }
          value={codexPermissionMode}
          options={CODEX_PERMISSION_MODE_OPTIONS.map(option => ({
            ...option, leadingIcon: <PermissionShield provider="codex" mode={option.value} />,
          }))}
          disabled={busy}
          onChange={(value) => onCodexPermissionModeChange(value as CodexPermissionMode)}
        />
      ) : !nativeProvider ? (
        <DropdownSelect
          compact
          className="permission-select"
          icon={<SquareTerminal size={14} />}
          placement={dropdownPlacement}
          label="Command access"
          tooltip={
            OPENPOND_COMMAND_ACCESS_MODE_OPTIONS.find(
              (option) =>
                option.value ===
                (openPondCommandAccessMode === "disabled" ? "ask" : openPondCommandAccessMode),
            )?.label
          }
          value={openPondCommandAccessMode === "disabled" ? "ask" : openPondCommandAccessMode}
          options={OPENPOND_COMMAND_ACCESS_MODE_OPTIONS}
          disabled={busy}
          onChange={(value) =>
            onOpenPondCommandAccessModeChange(value as OpenPondCommandAccessMode)
          }
        />
      ) : null}
      {goalControlRef ? <span className="composer-goal-control-slot" ref={goalControlRef}>
        {onRemoveGoalDraft ? <button type="button" className="composer-icon composer-goal-control composer-goal-draft-control"
          aria-label="Remove goal draft" data-tooltip="Remove goal draft" onClick={onRemoveGoalDraft}>
          <Target size={16} aria-hidden="true" />
        </button> : null}
      </span> : null}
      {profileTarget && onProfileTargetChange ? (
        <ComposerProfileTargetControl
          busy={busy}
          placement={dropdownPlacement}
          state={profileTarget}
          onChange={onProfileTargetChange}
        />
      ) : null}
      <div className="composer-spacer" />
      {configureSlotRef ? <span className="composer-configure-slot" ref={configureSlotRef} /> : configureSavedBenchmark}
      {!hideModelControls && provider !== "codex" && (
        <span
          className={`context-status-shell ${contextWindowStatus.tone}`}
          style={contextStatusStyle}
        >
          <span
            className={`composer-status ${contextWindowStatus.tone}`}
            role={contextWindowStatus.maxTokens === null ? "img" : "meter"}
            aria-label={contextWindowStatus.tooltip}
            aria-describedby={contextStatusTooltipId}
            aria-valuemin={contextWindowStatus.maxTokens === null ? undefined : 0}
            aria-valuemax={contextWindowStatus.maxTokens ?? undefined}
            aria-valuenow={
              contextWindowStatus.maxTokens === null ? undefined : contextWindowStatus.usedTokens
            }
            tabIndex={0}
          />
          <span className="context-status-tooltip" id={contextStatusTooltipId} role="tooltip">
            <span className="context-status-tooltip-title">Context window</span>
            <span className="context-status-tooltip-main">
              <span>{contextWindowStatus.summary}</span>
              <span>{contextWindowStatus.tokensLabel}</span>
            </span>
            {contextWindowStatus.maxTokens !== null && (
              <span className="context-status-tooltip-bar" aria-hidden="true">
                <span />
              </span>
            )}
            {contextWindowStatus.detail ? (
              <span className="context-status-tooltip-detail">{contextWindowStatus.detail}</span>
            ) : null}
          </span>
        </span>
      )}
      {trainingControl}
      {!hideModelControls && (
        <ComposerModelMenu
          disabled={busy || modelSelectionDisabled}
          model={displayedModel}
          modelGroups={modelGroups}
          placement={dropdownPlacement}
          provider={provider}
          providerSettings={providerSettings}
          reasoningEffort={codexReasoningEffort}
          showReasoning={showModelReasoningMenu}
          nativeEffort={nativeEffort}
          onOpen={recheckCodexCatalog}
          onModelSelectionChange={changeModelSelection}
          onReasoningEffortChange={onCodexReasoningEffortChange}
        />
      )}
      {executionControl}
      <VoiceInputButton
        provider={provider}
        buttonClassName="composer-icon"
        connection={connection}
        disabled={disabled}
        iconSize={16}
        wrapperClassName="composer-voice-input"
        onActiveChange={updateVoiceInputActive}
        showToast={showToast}
        onTranscript={onTranscript}
        transcriptionChannelKey={voiceInputChannelKey}
        submitLabel={sendTooltip}
      />
      <ComposerSubmissionControls
        running={running}
        sendDisabled={sendDisabled || (provider === "openpond" && !modelValue)}
        hasComposerInput={hasComposerInput}
        sendTooltip={sendTooltip}
        stopIcon={stopIcon}
        stopLabel={stopLabel}
        voiceInputActive={voiceInputActive}
        onSend={onSend}
        onStop={onStop}
      />
    </div>
  );
}
