import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatProvider, CodexReasoningEffort, ProviderSettings } from "@openpond/contracts";
import {
  ArrowLeft,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Folder,
  Plus,
  Target,
  UploadCloud,
} from "../icons";
import {
  effectiveReasoningEffortForModel,
  reasoningEffortOptionsForModel,
} from "../../lib/app-models";
import { modelDisplayLabel } from "../../lib/model-display";
import { modelSelectionForGroup, type ComposerModelGroup } from "./composer-model-options";
import { ChatContextPicker, selectedResourceContextType, type ResourceContextType } from "./ChatContextPicker";
import type { useChatContextSelection } from "../../hooks/useChatContextSelection";
import { ErrorToast } from "../common/ErrorToast";
import type {
  WorkspaceTargetOptionState,
  WorkspaceTargetState,
  WorkspaceTargetValue,
} from "../../lib/workspace-location";

export type ComposerProjectTargetOptionKind = "local" | "cloud" | "none" | "action";

export type ComposerProjectTargetOption = {
  value: string;
  label: string;
  detail: string;
  kind: ComposerProjectTargetOptionKind;
  disabled?: boolean;
  disabledReason?: string | null;
};

export type ComposerProjectTargetState = {
  value: string;
  label: string;
  detail: string;
  options: ComposerProjectTargetOption[];
  busy: boolean;
  resourceFolder?: { sessionId: string; path: string } | null;
};

export type ComposerProfileTargetState = {
  value: string;
  label: string;
  options: Array<{ value: string; label: string; detail: string }>;
};

const contextTypes = [
  { value: "projects", label: "Projects", singular: "Project" },
  { value: "model", label: "Models", singular: "Model" },
  { value: "experiment", label: "Benchmarks", singular: "Benchmark" },
] as const;

export function ComposerProfileTargetControl({
  busy,
  placement,
  state,
  onChange,
}: {
  busy: boolean;
  placement: "bottom" | "top";
  state: ComposerProfileTargetState;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const menuRef = useRef<HTMLDivElement | null>(null);
  const visibleOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return state.options;
    return state.options.filter((option) =>
      `${option.label} ${option.detail}`.toLowerCase().includes(needle),
    );
  }, [query, state.options]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (state.options.length <= 1) return null;
  return (
    <div
      className={`composer-profile-target ${placement === "top" ? "open-up" : ""}`}
      ref={menuRef}
    >
      <button
        type="button"
        className={`composer-profile-trigger ${open ? "active" : ""}`}
        disabled={busy}
        aria-label="Profile"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{state.label}</span>
        <ChevronDown size={14} />
      </button>
      {open ? (
        <div className="composer-project-menu" role="menu" aria-label="Profile">
          <div className="composer-menu-search">
            <input
              autoFocus
              value={query}
              placeholder="Search profiles"
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
          <div className="composer-menu-items">
            {visibleOptions.map((option) => {
              const selected = option.value === state.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`composer-project-option ${selected ? "selected" : ""}`}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                >
                  <span>
                    <strong>{option.label}</strong>
                    <small>{option.detail}</small>
                  </span>
                  {selected ? <Check size={14} /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ComposerProjectTargetControl({
  busy,
  placement,
  state,
  onChange,
  resourceContext,
  sessionId,
  preview,
}: {
  busy: boolean;
  placement: "bottom" | "top";
  state: ComposerProjectTargetState;
  onChange: (value: string) => void;
  resourceContext?: ReturnType<typeof useChatContextSelection>;
  sessionId?: string | null;
  preview?: { type: ResourceContextType; label: string };
}) {
  const [open, setOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [contextType, setContextType] = useState<"projects" | ResourceContextType>("projects");
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const noProjectSelected = state.value === "none";
  const controlLabel = resourceContext ? "Context" : "Project";
  const selectedResource = resourceContext?.selection;
  const selectedResourceType = selectedResourceContextType(selectedResource);
  const selectedType = selectedResourceType ?? preview?.type ?? "projects";
  const selectedTypeLabel = contextTypes.find(({ value }) => value === selectedType)?.singular;
  const searchLabel = `Search ${contextTypes.find(({ value }) => value === contextType)?.label.toLowerCase() ?? "projects"}`;
  const workingFolder = sessionId && state.resourceFolder?.sessionId === sessionId ? state.resourceFolder.path : null;
  const currentLabel = selectedResourceType ? selectedResource?.label : preview?.label ?? (noProjectSelected ? null : state.label);
  const triggerLabel = currentLabel ?? controlLabel;
  const selectedIconKind =
    state.options.find((option) => option.value === state.value)?.kind ?? "local";
  const visibleOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return state.options;
    return state.options.filter((option) =>
      [option.label, option.detail]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(needle)),
    );
  }, [query, state.options]);
  const visibleProjectOptions = visibleOptions.filter(
    (option) => option.kind === "local" || option.kind === "cloud",
  );
  const visibleCreationOptions = visibleOptions.filter((option) => option.kind === "action");
  const visibleNoProjectOptions = visibleOptions.filter((option) => option.kind === "none");

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectionError(null);
      setNewMenuOpen(false);
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (newMenuOpen) setNewMenuOpen(false);
      else { setOpen(false); triggerRef.current?.focus(); }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [newMenuOpen, open]);

  function browse(value: typeof contextType) {
    setContextType(value);
    setQuery("");
    setSelectionError(null);
    setNewMenuOpen(false);
    if (value !== "projects") void resourceContext?.refreshLocalCatalog().catch(() => undefined);
  }

  async function selectProject(option: ComposerProjectTargetOption) {
    setSelectionError(null);
    try {
      if (option.kind !== "action" && resourceContext && (resourceContext.selection || (sessionId && preview)) &&
        !await resourceContext.select(null)) return;
      onChange(option.value);
      setNewMenuOpen(false);
      setOpen(false);
    } catch (cause) {
      setSelectionError(cause instanceof Error ? cause.message : "Could not select the Project.");
    }
  }

  function renderOption(option: ComposerProjectTargetOption) {
    const selected = option.value === state.value;
    const disabled = busy || resourceContext?.selecting || option.disabled;
    const action = option.kind === "action";
    return (
      <button
        key={option.value}
        type="button"
        role={action ? "menuitem" : "menuitemradio"}
        aria-checked={action ? undefined : selected}
        className={`composer-project-option ${selected ? "selected" : ""} ${option.kind}`}
        disabled={disabled}
        onClick={() => void selectProject(option)}
      >
        <ProjectTargetIcon kind={option.kind} size={14} />
        <span>
          <strong>{option.label}</strong>
          <small>{option.detail}</small>
        </span>
        {selected && <Check size={14} />}
      </button>
    );
  }

  return (
    <div
      className={`composer-project-target ${placement === "top" ? "open-up" : ""}`}
      ref={menuRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`composer-project-trigger ${open ? "active" : ""} ${selectedType === "projects" ? selectedIconKind : selectedType}`}
        disabled={busy}
        aria-label={currentLabel ? `${resourceContext ? `Context, ${selectedTypeLabel}` : controlLabel} ${currentLabel}` : controlLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={currentLabel ?? undefined}
        onClick={() => {
          if (!open) browse(selectedType);
          setOpen((current) => !current);
          setNewMenuOpen(false);
        }}
      >
        {selectedType === "model" ? <Boxes size={14} /> : selectedType === "experiment" ? <Target size={14} />
          : <ProjectTargetIcon kind={selectedIconKind} size={14} />}
        <span>{triggerLabel}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="composer-project-menu" role="menu" aria-label={controlLabel}>
          {resourceContext ? <div className="composer-context-types" role="group" aria-label="Context type">
            {contextTypes.map(({ value, label }) => <button key={value} type="button" role="menuitemradio"
              aria-checked={contextType === value} onClick={() => browse(value)}>{label}</button>)}
          </div> : null}
          <div className="composer-menu-search">
            <input
              autoFocus
              aria-label={searchLabel}
              value={query}
              placeholder={searchLabel}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {resourceContext && contextType !== "projects" ? <ChatContextPicker context={resourceContext}
            key={contextType} type={contextType} query={query} disabled={busy}
            onClose={() => { setOpen(false); triggerRef.current?.focus(); }} /> : <>
          <div className="composer-menu-items">
            {visibleProjectOptions.length === 0 ? (
              <div className="composer-menu-empty">No projects found</div>
            ) : (
              visibleProjectOptions.map(renderOption)
            )}
          </div>
          {visibleCreationOptions.length > 0 || visibleNoProjectOptions.length > 0 || workingFolder ? (
            <div className="composer-project-actions">
              {workingFolder && window.openpond?.files ? <button type="button" role="menuitem" className="composer-project-option action"
                onClick={() => { onChange("action:open-resource-folder"); setOpen(false); triggerRef.current?.focus(); }}>
                <Folder size={14} /><span><strong>Open working folder</strong><small>{workingFolder}</small></span>
              </button> : null}
              {visibleCreationOptions.length > 0 ? (
                <button
                  type="button"
                  role="menuitem"
                  className={`composer-project-option action composer-project-new-trigger ${
                    newMenuOpen ? "selected" : ""
                  }`}
                  aria-haspopup="menu"
                  aria-expanded={newMenuOpen}
                  onClick={() => setNewMenuOpen((current) => !current)}
                >
                  <Plus size={14} />
                  <span>
                    <strong>New</strong>
                    <small>Create or add a project</small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              ) : null}
              {visibleNoProjectOptions.map(renderOption)}
            </div>
          ) : null}
          </>}
          {selectionError ? <ErrorToast error={selectionError} /> : null}
        </div>
      )}
      {open && newMenuOpen ? (
        <div className="composer-project-new-menu" role="menu" aria-label="New project">
          <button
            type="button"
            role="menuitem"
            className="composer-project-new-menu-back"
            onClick={() => setNewMenuOpen(false)}
          >
            <ArrowLeft size={14} />
            <span>New project</span>
          </button>
          {visibleCreationOptions.map(renderOption)}
        </div>
      ) : null}
    </div>
  );
}

function ProjectTargetIcon({
  kind,
  size,
}: {
  kind: ComposerProjectTargetOptionKind;
  size: number;
}) {
  if (kind === "cloud") return <Cloud size={size} />;
  if (kind === "action") return <Plus size={size} />;
  return <Folder size={size} />;
}

export function WorkspaceActionControl({
  busy,
  placement,
  state,
  onChange,
}: {
  busy: boolean;
  placement: "bottom" | "top";
  state: WorkspaceTargetState;
  onChange: (value: WorkspaceTargetValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const selectedIconKind =
    state.value === "cloud" ? "cloud" : state.value === "hybrid" ? "hybrid" : "local";
  const tooltip = `${state.label}: ${state.detail}`;
  const uploadAction = state.uploadAction ?? null;
  const uploadStatusText = uploadAction ? workspaceTargetOptionStatusText(uploadAction) : null;
  const uploadTooltip = uploadAction
    ? uploadAction.disabled && uploadAction.disabledReason
      ? uploadAction.disabledReason
      : `${uploadAction.label}: ${uploadStatusText ?? uploadAction.detail}`
    : null;
  const uploadDisabled = Boolean(uploadAction && (busy || state.busy || uploadAction.disabled));

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div
      className={`workspace-action-control ${placement === "top" ? "open-up" : ""}`}
      ref={menuRef}
    >
      <button
        type="button"
        className={`workspace-action-trigger ${selectedIconKind} ${open ? "active" : ""}`}
        disabled={busy}
        data-tooltip={tooltip}
        aria-label="Working in"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <WorkspaceTargetIcon value={state.value} size={14} />
        <span className="workspace-target-trigger-label">{state.label}</span>
        <ChevronDown size={14} />
      </button>
      {uploadAction ? (
        <button
          type="button"
          className={`workspace-upload-trigger ${uploadAction.value}`}
          disabled={uploadDisabled}
          data-tooltip={uploadTooltip ?? undefined}
          aria-label={uploadAction.label}
          onClick={() => {
            onChange(uploadAction.value);
            setOpen(false);
          }}
        >
          <WorkspaceTargetIcon value={uploadAction.value} size={14} />
        </button>
      ) : null}
      {open && (
        <div className="workspace-target-menu" role="menu" aria-label="Working in">
          {state.options.map((option) => {
            const selected = option.value === state.value;
            const disabled = busy || state.busy || option.disabled;
            const statusText = workspaceTargetOptionStatusText(option);
            const secondaryText = statusText ?? option.detail;
            const title =
              option.disabled && option.disabledReason
                ? option.disabledReason
                : `${option.label}: ${secondaryText}`;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`workspace-target-option ${selected ? "selected" : ""} ${option.value}`}
                disabled={disabled}
                data-tooltip={title}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              >
                <WorkspaceTargetIcon value={option.value} size={14} />
                <span>
                  <strong>{option.label}</strong>
                  <small>{secondaryText}</small>
                </span>
                {selected && <Check size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function workspaceTargetOptionStatusText(
  option: Pick<WorkspaceTargetOptionState, "disabled" | "disabledReason" | "stateNote">,
): string | null {
  if (option.disabled && option.disabledReason) return option.disabledReason;
  return option.stateNote ?? null;
}

function WorkspaceTargetIcon({ value, size }: { value: WorkspaceTargetValue; size: number }) {
  if (value === "cloud") return <Cloud size={size} />;
  if (value === "hybrid") {
    return (
      <span className="workspace-target-hybrid-icon" aria-hidden="true">
        <Folder className="hybrid-folder" size={size} />
        <Cloud className="hybrid-cloud" size={Math.max(7, Math.round(size * 0.62))} />
      </span>
    );
  }
  if (value === "upload_cloud") return <UploadCloud size={size} />;
  return <Folder size={size} />;
}

export function ComposerModelMenu({
  disabled,
  model,
  modelGroups,
  placement,
  provider,
  providerSettings,
  reasoningEffort,
  showReasoning,
  onOpen,
  onModelSelectionChange,
  onReasoningEffortChange,
}: {
  disabled: boolean;
  model: string;
  modelGroups: ComposerModelGroup[];
  placement: "bottom" | "top";
  provider: ChatProvider;
  providerSettings?: ProviderSettings | null;
  reasoningEffort: CodexReasoningEffort;
  showReasoning: boolean;
  onOpen?: () => void;
  onModelSelectionChange: (provider: ChatProvider, model: string) => void;
  onReasoningEffortChange: (value: CodexReasoningEffort) => void;
}) {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<"root" | "provider" | "model" | "effort">("root");
  const menuRef = useRef<HTMLDivElement | null>(null);
  const selectedGroup =
    (provider === "openpond" && (!model || model.startsWith("managed:"))
      ? modelGroups.find((group) => group.managed)
      : undefined) ??
    modelGroups.find(
      (group) =>
        group.provider === provider && group.options.some((option) => option.value === model),
    ) ??
    modelGroups.find((group) => group.provider === provider);
  const selectedModel = selectedGroup?.options.find((option) => option.value === model);
  const reasoningOptions = reasoningEffortOptionsForModel(provider, model, providerSettings);
  const effectiveReasoningEffort = effectiveReasoningEffortForModel(
    provider,
    model,
    reasoningEffort,
    providerSettings,
  );
  const selectedReasoning =
    reasoningOptions.find((option) => option.value === effectiveReasoningEffort) ??
    reasoningOptions[0]!;
  const modelLabel =
    compactModelLabel(selectedModel?.label ?? model) || selectedGroup?.label || provider;
  const triggerLabel = showReasoning
    ? `${modelLabel} ${selectedReasoning.shortLabel ?? selectedReasoning.label}`
    : modelLabel;
  const controlLabel = showReasoning ? "Model and reasoning" : "Model";

  useEffect(() => {
    if (!open) {
      setPanel("root");
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!showReasoning && panel === "effort") setPanel("root");
  }, [panel, showReasoning]);

  return (
    <div
      className={`codex-model-reasoning ${placement === "top" ? "open-up" : ""}`}
      data-tooltip={controlLabel}
      ref={menuRef}
    >
      <button
        type="button"
        className={`codex-model-trigger ${open ? "active" : ""}`}
        disabled={disabled}
        aria-label={controlLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        <span>{triggerLabel}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="codex-model-menu" role="menu" aria-label={controlLabel}>
          {panel === "root" ? (
            <div className="codex-model-menu-root">
              <button
                type="button"
                className="codex-model-menu-row"
                role="menuitem"
                onClick={() => setPanel("provider")}
              >
                <span>Provider</span>
                <span className="codex-model-menu-value">{selectedGroup?.label ?? provider}</span>
                <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="codex-model-menu-row"
                role="menuitem"
                onClick={() => setPanel("model")}
              >
                <span>Model</span>
                <span className="codex-model-menu-value">
                  {modelDisplayLabel(selectedModel?.label ?? model) ||
                    (selectedGroup?.managed ? "Choose model" : "Agent default")}
                </span>
                <ChevronRight size={14} />
              </button>
              {showReasoning ? (
                <button
                  type="button"
                  className="codex-model-menu-row"
                  role="menuitem"
                  onClick={() => setPanel("effort")}
                >
                  <span>Effort</span>
                  <span className="codex-model-menu-value">
                    {selectedReasoning.shortLabel ?? selectedReasoning.label}
                  </span>
                  <ChevronRight size={14} />
                </button>
              ) : null}
            </div>
          ) : panel === "provider" ? (
            <>
              <button
                type="button"
                className="codex-model-submenu-heading"
                aria-label="Back to model settings — Provider"
                onClick={() => setPanel("root")}
              >
                <ArrowLeft size={14} />
                <span>Provider</span>
              </button>
              <div className="codex-model-menu-divider" />
              <div className="codex-model-menu-options">
                {modelGroups
                  .filter((group) => !group.managed)
                  .map((group) => {
                    const selected = group.key === selectedGroup?.key;
                    return (
                      <button
                        key={group.key}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className={selected ? "selected" : ""}
                        onClick={() => {
                          const selection = modelSelectionForGroup(group);
                          if (!selection) return;
                          onModelSelectionChange(selection.provider, selection.model);
                          setPanel("root");
                        }}
                      >
                        <span>{group.label}</span>
                        {selected ? <Check size={14} /> : null}
                      </button>
                    );
                  })}
              </div>
              {modelGroups
                .filter((group) => group.managed)
                .map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={group.key === selectedGroup?.key}
                    className="codex-model-managed-provider"
                    onClick={() => {
                      const selection = modelSelectionForGroup(group);
                      if (selection) {
                        onModelSelectionChange(selection.provider, selection.model);
                        setPanel("root");
                      }
                    }}
                  >
                    <span>{group.label}</span>
                    {group.key === selectedGroup?.key ? <Check size={14} /> : null}
                  </button>
                ))}
            </>
          ) : panel === "model" ? (
            <>
              <button
                type="button"
                className="codex-model-submenu-heading"
                aria-label="Back to model settings — Model"
                onClick={() => setPanel("root")}
              >
                <ArrowLeft size={14} />
                <span>Model</span>
              </button>
              <div className="codex-model-menu-divider" />
              <div className="codex-model-menu-options">
                {(selectedGroup?.options ?? []).map((option) => {
                  const selected = option.value === model;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={selected ? "selected" : ""}
                      onClick={() => {
                        onModelSelectionChange(provider, option.value);
                        setPanel("root");
                      }}
                    >
                      <span>{modelDisplayLabel(option.label)}</span>
                      {selected ? <Check size={14} /> : null}
                    </button>
                  );
                })}
                {!selectedGroup?.options.length ? (
                  <div className="codex-model-menu-empty" role="status">
                    {selectedGroup?.managed
                      ? "No trained models in this workspace."
                      : "No models available. Connect or check this provider in Settings."}
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="codex-model-menu-effort">
              <button
                type="button"
                className="codex-model-submenu-heading"
                aria-label="Back to model settings — Effort"
                onClick={() => setPanel("root")}
              >
                <ArrowLeft size={14} />
                <span>Effort</span>
              </button>
              <div className="codex-model-menu-divider" />
              {reasoningOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === effectiveReasoningEffort}
                  className={option.value === effectiveReasoningEffort ? "selected" : ""}
                  onClick={() => {
                    onReasoningEffortChange(option.value);
                    setPanel("root");
                  }}
                >
                  <span>{option.label}</span>
                  {option.value === effectiveReasoningEffort ? <Check size={14} /> : null}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function compactModelLabel(label: string): string {
  return modelDisplayLabel(label)
    .replace(/^GPT-/, "")
    .replace(/\s+Codex Spark$/, " Spark")
    .replace(/\s+Codex$/, " Codex");
}
