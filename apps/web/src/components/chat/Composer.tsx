import { ChatResourceBinding } from "./ChatResourceBinding";
import { consumeComposerAddMenuKey, handleComposerMenuKey } from "./composer-menu-keyboard";
import { useComposerNextStep } from "./useComposerNextStep";
import { ComposerNextStep } from "./ComposerNextStep";
import { ErrorToast } from "../common/ErrorToast";
import { composerResourceMetadata, mergeComposerResourceContexts, composerSubmissionResourceContext } from "./composer-resource-context";
import { useComposerResourceDrafts } from "./useComposerResourceDrafts";
import { createComposerTaskSubmission } from "./composer-task-submission";
import { useChatResourceFocus } from "../../hooks/useChatResourceFocus";
import { ChatContextAccountScope, useChatContextSelection } from "../../hooks/useChatContextSelection";
import { useComposerResourceRequests } from "./useComposerResourceRequests";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  CHAT_ATTACHMENT_LIMITS,
  type RuntimeEvent,
  type ChatAttachment,
  type OpenPondApp,
  type TeamChatMember,
} from "@openpond/contracts";
import {
  chatProviderLabel,
  modelOptionsForProvider,
  normalizeChatModel,
  providerOptionsFromSettings,
  type DropdownOption,
} from "../../lib/app-models";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import {
  activeMentionQuery,
  mentionTextForChatApp,
  normalizeMentionToken,
  promptContainsChatAppMention,
} from "../../lib/chat-app-mentions";
import {
  connectedAppMentionText,
  type ConnectedAppMentionOption,
} from "../../lib/connected-app-mentions";
import { composerActionCatalogLabel } from "../../lib/composer-action-catalog";
import { shouldRetainOpenPondProfileActionAfterSubmit, supportsDirectAgentMention, unsupportedAgentMention } from "../../lib/openpond-action-run";
import { isCodexHistorySessionId } from "../../lib/sidebar-session-projects";
import {
  CODEX_GOAL_COMMAND,
  SUBMIT_ISSUE_COMMAND,
  composerSlashCommandsForExperience,
  parseComposerSlashCommandPrompt,
  type ComposerSlashCommand,
} from "../../lib/composer-slash-commands";
import {
  formatSubmitIssueFormInput,
  type SubmitIssueFormInput,
} from "../../lib/submit-issue-command";
import {
  activeProfileSkillInvocationContext,
  profileSkillInvocationMatchesForQuery,
  replaceActiveProfileSkillInvocation,
} from "../../lib/profile-skill-invocations";
import { insertVoiceTranscript } from "../../lib/voice-text";
import { deliverVoiceTranscript, voiceDraftReader } from "../../lib/voice-transcript-delivery";
import { requestVoiceInputSubmit } from "../../lib/voice-transcription-job";
import { useTaskInbox } from "../../hooks/useTaskInbox";
import { TaskInboxPanel } from "./TaskInboxPanel";
import {
  ComposerProjectTargetControl,
  ComposerProfileTargetControl,
} from "./ComposerControls";
import { ComposerGoalStrip } from "./ComposerGoalStrip";
import { useComposerGoalControls } from "./useComposerGoalControls";
import { ComposerSteerQueue } from "./ComposerSteerQueue";
import { ComposerTaskProgress } from "./ComposerTaskProgress";
import {
  composerSteerDraftsAfterSubmit,
  composerSteerDraftsForScope,
  createComposerSteerDraft,
  removeComposerSteerDraft,
  updateComposerSteerDraftScope,
  type ComposerSteerDraft,
  type ComposerSteerDraftScopeState,
} from "./composer-steer-queue";
import {
  ComposerInlineInput,
  type ComposerInlineInputHandle,
  type ComposerInlineToken,
} from "./ComposerInlineInput";
import { composerPlaceholder, composerTaskDraftShortcut, saveComposerTaskDraft } from "./composer-task-draft";
import {
  ComposerCommandMenu,
  filterComposerCommandMenuSections,
  type ComposerAddMenuGroup,
  type ComposerCommandMenuItem,
  buildComposerAddMenuSections,
} from "./ComposerCommandMenu";
import {
  ComposerMentionMenu,
  type ComposerMentionMenuItem,
} from "./ComposerMentionMenu";
import { ComposerPrimaryControls, ConfigureSavedBenchmark } from "./ComposerPrimaryControls";
import { useDesktopLogIssueAction } from "./DesktopLogIssueAction";
import { benchmarkAccountMessage, canSubmitBenchmarkSetup, carryResourcePromptEdits, snapshotResourceSetup } from "../../lib/resource-setup-prompt";
import {
  ComposerSkillMenu,
  type ComposerSkillMenuItem,
} from "./ComposerSkillMenu";
import { ComposerSlashMenu, type SlashMenuItem } from "./ComposerSlashMenu";
import {
  ComposerAttachmentPreview,
  createComposerPastedTextFile,
  readComposerAttachmentPayload,
} from "./ComposerAttachments";
import { useComposerAttachments } from "./useComposerAttachments";
import { NativeConversationUnavailable, useNativeConversationAvailability } from "./NativeConversationAvailability";
import {
  activeSlashCommandContext,
  completedTypedSlashCommand,
  hasComposerSubmittableInput,
  mentionMenuMatchesForQuery,
  selectedActionDisplayPrompt,
  slashActionMatchesForQuery,
  slashAppContextMatchesForQuery,
  slashCommandMatchesForQuery,
} from "./composer-input-helpers";
import type { ComposerProps } from "./composer-types";
import { DEVELOPMENT_ONLY_PROFILE_SKILLS } from "./composer-profile-skills";
import { useComposerMenuInteractions } from "./useComposerMenuInteractions";

export {
  hasComposerSubmittableInput,
  humanizeSelectedActionInput,
  promptWithSelectedInvocationText,
  selectedActionDisplayPrompt,
} from "./composer-input-helpers";

const ResourceSetupEditor = lazy(() =>
  import("./ResourceSetupEditor").then(module => ({ default: module.ResourceSetupEditor })),
);
const SubmitIssueDialog = lazy(() =>
  import("./SubmitIssueDialog").then(module => ({ default: module.SubmitIssueDialog })),
);
const ComposerCreateImproveStrip = lazy(() =>
  import("./ComposerCreateImproveStrip").then(module => ({ default: module.ComposerCreateImproveStrip })),
);

export type {
  ComposerProjectTargetOption,
  ComposerProjectTargetOptionKind,
  ComposerProjectTargetState,
} from "./ComposerControls";
export type {
  ComposerNotice,
  ComposerProps,
  ComposerSubmitOptions,
} from "./composer-types";

const EMPTY_STEER_DRAFTS: ComposerSteerDraft[] = [];
const EMPTY_TASK_EVENTS: readonly RuntimeEvent[] = [];

export function Composer({
  experience = "development",
  mode,
  surface = "chat",
  placeholder: customPlaceholder,
  teamUseModel = false,
  teamUseModelLocked = false,
  teamMentionMembers = [],
  onTeamUseModelChange,
  prompt,
  composeNotice = null,
  mentionApps = [],
  connectedAppMentions = [],
  profileSkills = [],
  selectedMentionAppId = null,
  contextWindowStatus,
  goalRuntime = null,
  subagentRuntime = null,
  createImproveRuntime = null,
  busy,
  readOnlyReason = null,
  readOnlySession = null,
  onOpenNativeParent,
  running = busy,
  taskSessionId = null,
  chatTitle,
  conversationId = taskSessionId ?? readOnlySession?.id ?? null,
  goalSessionId = taskSessionId,
  taskEvents = EMPTY_TASK_EVENTS,
  submissionScopeKey = "default", composerDraftStore,
  resourceSetup = null,
  draftResourceKind,
  draftResourceName,
  getCurrentSubmissionScopeKey,
  voiceInputChannelKey = submissionScopeKey,
  initialSteerDrafts = EMPTY_STEER_DRAFTS,
  showProjectFooter = true,
  hideModelControls = false,
  modelSelectionDisabled = false,
  allowedModelRefs,
  executionControl,
  enableResourceContext = true,
  autoFocus = false,
  focusRequestId = 0,
  attachmentRequest = null,
  connection,
  providerSettings = null,
  provider,
  model,
  projectTarget,
  profileTarget = null,
  actionCatalog = [],
  requestedAction = null,
  workspaceTarget,
  codexPermissionMode,
  codexReasoningEffort,
  openPondCommandAccessMode,
  onProviderChange,
  onProviderSetupOpen,
  onProjectTargetChange,
  onProfileTargetChange,
  onModelChange,
  onCodexPermissionModeChange,
  onCodexReasoningEffortChange,
  onOpenPondCommandAccessModeChange,
  onPromptChange: changePrompt,
  onMentionAppSelect,
  onSaveTaskDraft,
  showToast,
  onSubmit,
  onStop,
  onPauseGoal,
}: ComposerProps) {
  const nativeAvailability = useNativeConversationAvailability({
    connection, sessionId: taskSessionId ?? readOnlySession?.id ?? null, events: taskEvents, fallbackReason: readOnlyReason ?? null, fallbackSession: readOnlySession,
  });
  const nativeReadOnlyReason = nativeAvailability.reason;
  const composerRef = useRef<HTMLFormElement | null>(null);
  const inputShellRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<ComposerInlineInputHandle | null>(null);
  const resourceEditorRef = useRef<HTMLDivElement | null>(null);
  const [resourceEditorReady, setResourceEditorReady] = useState(false);
  const originDraftScopeKey = composerDraftStore?.getScopeKey();
  const voiceSubmitMode = useRef<{ channel: string; queue: boolean } | null>(null);
  const onVoiceInputActiveChange = useCallback((active: boolean) => {
    if (!active) voiceSubmitMode.current = null;
  }, []);
  const taskInbox = useTaskInbox(connection, taskSessionId, taskEvents);
  const issueAction = useDesktopLogIssueAction({ conversationId, inbox: taskInbox, running, onSubmit, showToast, enabled: surface === "chat" });
  const [configureSlot, setConfigureSlot] = useState<HTMLSpanElement | null>(null);
  const resourceContextEnabled = surface === "chat" && enableResourceContext &&
    (!projectTarget.projectScopeKey || Boolean(resourceSetup || draftResourceKind));
  const contextSelection = useChatContextSelection(resourceContextEnabled ? connection : null, taskSessionId ?? null);
  const chatResources = useChatResourceFocus(resourceContextEnabled &&
    (Boolean(resourceSetup) || !contextSelection.selection?.model && !contextSelection.selection?.training) ? connection : null,
    taskSessionId ?? null, resourceSetup?.kind === "benchmark", Boolean(resourceSetup));
  const { resourceDrafts, onPromptChange, currentResourceContexts } = useComposerResourceDrafts(submissionScopeKey, changePrompt, chatResources, composerDraftStore);
  useComposerResourceRequests({ surface, voiceInputChannelKey, taskSessionId, submissionScopeKey, prompt, onPromptChange, showToast, resourceDrafts, inputRef, composerDraftStore,
    composer: nativeReadOnlyReason ? null : composerRef });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const addMenuPanelRef = useRef<HTMLDivElement | null>(null);
  const addMenuQueryStartRef = useRef(0);
  const initialRequestedAction =
    requestedAction &&
    actionCatalog.some((action) => action.id === requestedAction.actionId)
      ? requestedAction
      : null;
  const autoFocusAppliedRef = useRef(false);
  const focusRequestAppliedRef = useRef(0);
  const requestedActionAppliedRef = useRef(
    initialRequestedAction?.requestId ?? 0
  );
  const submittingScopeKeysRef = useRef<Set<string>>(new Set());
  const taskInputSubmissionScopesRef = useRef<Set<string>>(new Set());
  const [cursorIndex, setCursorIndex] = useState(prompt.length);
  const cursorIndexRef = useRef(cursorIndex);
  cursorIndexRef.current = cursorIndex;
  const [mentionIndex, setMentionIndex] = useState(0);
  const [skillIndex, setSkillIndex] = useState(0);
  const [actionIndex, setActionIndex] = useState(0);
  const [addMenuIndex, setAddMenuIndex] = useState(0);
  const [addMenuQuery, setAddMenuQuery] = useState("");
  const [mentionMenuDismissedPrompt, setMentionMenuDismissedPrompt] = useState<
    string | null
  >(null);
  const [actionMenuDismissedPrompt, setActionMenuDismissedPrompt] = useState<
    string | null
  >(null);
  const [skillMenuDismissedPrompt, setSkillMenuDismissedPrompt] = useState<
    string | null
  >(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addMenuGroup, setAddMenuGroup] = useState<ComposerAddMenuGroup | null>(null);
  const [savingTaskDraft, setSavingTaskDraft] = useState(false);
  const [selectedActionId, setSelectedActionId] = useState<string | null>(
    initialRequestedAction?.actionId ?? null
  );
  const [selectedCommandId, setSelectedCommandId] = useState<
    ComposerSlashCommand["id"] | null
  >(null);
  const [selectedInvocationPosition, setSelectedInvocationPosition] = useState<
    number | null
  >(null);
  const [selectedActionMentionText, setSelectedActionMentionText] = useState<
    string | null
  >(null);
  const [serializingAttachmentScopeKey, setSerializingAttachmentScopeKey] =
    useState<string | null>(null);
  const [goalDetailsOpen, setGoalDetailsOpen] = useState(false);
  const [steerDraftsByScope, setSteerDraftsByScope] =
    useState<ComposerSteerDraftScopeState>(() => ({
      [submissionScopeKey]: initialSteerDrafts,
    }));
  const [sendingSteerDraft, setSendingSteerDraft] = useState<{
    draftId: string;
    scopeKey: string;
  } | null>(null);
  const [submitIssueDialogOpen, setSubmitIssueDialogOpen] = useState(false);
  const [submitIssueInitialDescription, setSubmitIssueInitialDescription] =
    useState("");
  const [submitIssueSubmitting, setSubmitIssueSubmitting] = useState(false);
  const attachmentAccountScope = useContext(ChatContextAccountScope);
  const {
    attachmentError,
    attachments,
    addFiles,
    removeAttachment,
    settleStagedAttachments,
    setAttachmentError,
    stageAttachmentsForSubmit,
    prepareAttachmentsForSubmit,
    restoreAttachmentPayloads,
  } = useComposerAttachments(composerDraftStore, JSON.stringify([attachmentAccountScope, submissionScopeKey]), attachmentRequest);
  const handlePasteTextAsAttachment = useCallback(
    (text: string) => {
      const file = createComposerPastedTextFile(text, attachments);
      if (!file) return false;
      if (
        attachments.length >= CHAT_ATTACHMENT_LIMITS.maxAttachments ||
        file.size > CHAT_ATTACHMENT_LIMITS.maxAttachmentBytes
      ) {
        return false;
      }
      addFiles([file]);
      return true;
    },
    [addFiles, attachments],
  );
  const placeholder = customPlaceholder ?? composerPlaceholder({ experience, mode, surface });
  const repositoryWork = experience === "development"
    || (experience === "work" && projectTarget.value !== "none");
  const modelValue = normalizeChatModel(provider, model, providerSettings);
  // Composer controls sit against the lower edge of the input surface. Opening
  // upward keeps provider/model/permission menus inside the viewport instead
  // of letting them run below the window on the start experience.
  const dropdownPlacement = "top" as const;
  const addMenuId = useId();
  const contextStatusTooltipId = useId();
  const goalDetailsId = useId();
  const contextStatusStyle = {
    "--context-fill": `${Math.round(
      ((contextWindowStatus.percent ?? 0) / 100) * 360
    )}deg`,
    "--context-bar-fill": `${contextWindowStatus.percent ?? 0}%`,
  } as CSSProperties;
  const hasResourceSetup = Boolean(resourceSetup);
  const selectedAction = useMemo(
    () =>
      hasResourceSetup ? null : actionCatalog.find((action) => action.id === selectedActionId) ?? null,
    [actionCatalog, hasResourceSetup, selectedActionId]
  );
  const availableSlashCommands = useMemo(() => {
    return composerSlashCommandsForExperience(provider, experience);
  }, [experience, provider]);
  const availableProfileSkills = useMemo(
    () =>
      repositoryWork
        ? profileSkills
        : profileSkills.filter(
            (skill) => !DEVELOPMENT_ONLY_PROFILE_SKILLS.has(skill.name)
          ),
    [experience, profileSkills]
  );
  const selectedCommand = useMemo(
    () =>
      hasResourceSetup ? null : availableSlashCommands.find(
        (command) => command.id === selectedCommandId
      ) ?? null,
    [availableSlashCommands, hasResourceSetup, selectedCommandId]
  );
  const selectedDisplayPrompt = selectedActionDisplayPrompt({
    action: selectedAction,
    prompt,
    selectedActionMentionText,
    selectedInvocationPosition,
  });
  const editingResourceSetup = !running && resourceSetup && originDraftScopeKey && composerDraftStore;
  const projectInFooter = showProjectFooter && Boolean(taskSessionId) && !projectTarget.projectScopeKey;
  const hasSetupBody = resourceSetup && (!resourceSetup.promptBody || resourceSetup.promptBody.some(part =>
    typeof part !== "string" || part.trim()));
  const hasComposerInput = Boolean(editingResourceSetup && hasSetupBody) || hasComposerSubmittableInput({
    attachmentCount: attachments.length,
    prompt,
    selectedAction,
    selectedCommand,
  });
  const selectedInvocationToken = useMemo<ComposerInlineToken | null>(() => {
    const position = Math.max(
      0,
      Math.min(selectedInvocationPosition ?? 0, prompt.length)
    );
    if (selectedCommand?.id === "goal") return null;
    if (selectedCommand) {
      return {
        icon:
          selectedCommand.id === "agent"
            ? "plus"
            : selectedCommand.id === "skill"
            ? "skill"
            : "workflow",
        key: `command:${selectedCommand.id}`,
        label:
          selectedCommand.id === "agent" ? "Author Agent" : selectedCommand.id,
        position,
        onRemove: () => {
          setSelectedCommandId(null);
          setSelectedInvocationPosition(null);
          setSelectedActionMentionText(null);
        },
      };
    }
    if (selectedAction) {
      return {
        icon:
          selectedAction.implementation?.type === "openpond-agent"
            ? "bot"
            : "workflow",
        key: `action:${selectedAction.id}`,
        label: composerActionCatalogLabel(selectedAction),
        position,
        onRemove: () => {
          setSelectedActionId(null);
          setSelectedInvocationPosition(null);
          setSelectedActionMentionText(null);
        },
      };
    }
    return null;
  }, [
    prompt.length,
    selectedAction,
    selectedCommand,
    selectedInvocationPosition,
  ]);
  const serializingAttachments =
    serializingAttachmentScopeKey === submissionScopeKey;
  const sendDisabled = serializingAttachments || !hasComposerInput;
  const sendTooltip = serializingAttachments
    ? "Preparing files"
    : running
      ? "Steer (Enter), Queue (Ctrl Enter)"
      : "Send";
  const inputDisabled = serializingAttachments;
  const controlsDisabled = serializingAttachments || contextSelection.selecting;
  const nextStep = useComposerNextStep({
    connection: surface === "chat" && enableResourceContext ? connection : null, sessionId: taskSessionId ?? null,
    events: taskEvents, prompt, selectionKey: JSON.stringify(contextSelection.selection?.target ?? null), inputRef,
    blocked: Boolean(resourceSetup) || busy || running || serializingAttachments || contextSelection.selecting || attachments.length > 0
      || Boolean(selectedAction || selectedCommand) || composerSteerDraftsForScope(steerDraftsByScope, submissionScopeKey, initialSteerDrafts).length > 0
      || Boolean(taskInbox.enabled && !taskInbox.snapshot) || Boolean(taskInbox.snapshot?.activeTurnId || taskInbox.snapshot?.inputs.some(item => item.state === "pending")),
  });

  function beginSubmissionForScope(scopeKey = submissionScopeKey): boolean {
    if (nativeReadOnlyReason) return false;
    const activeScopes = submittingScopeKeysRef.current;
    if (activeScopes.has(scopeKey)) return false;
    activeScopes.add(scopeKey);
    return true;
  }

  function finishSubmissionForScope(scopeKey: string) {
    submittingScopeKeysRef.current.delete(scopeKey);
  }

  function isSubmittingScope(scopeKey: string): boolean {
    return submittingScopeKeysRef.current.has(scopeKey);
  }

  function isSubmittingCurrentScope(): boolean {
    return isSubmittingScope(submissionScopeKey);
  }

  function clearSerializingAttachmentsForScope(scopeKey: string) {
    setSerializingAttachmentScopeKey((current) =>
      current === scopeKey ? null : current
    );
  }
  const providerOptions = useMemo(() => {
    const options = allowedModelRefs
      ? [...new Set(allowedModelRefs.map(ref => ref.providerId))].map(value => ({value, label:chatProviderLabel(value,providerSettings), description:undefined}))
      : providerOptionsFromSettings(providerSettings, {enabledOnly:true}).map(option => ({...option,description:undefined}));
    const scopedOptions = isCodexHistorySessionId(conversationId)
      ? options.filter((option) => option.value === "codex")
      : workspaceTarget.value === "cloud" && repositoryWork
        ? options.filter((option) => option.value === "openpond")
        : options;
    const withCurrent = provider === "openpond" || scopedOptions.some(
      (option) => option.value === provider
    )
      ? scopedOptions
      : [
          {
            value: provider,
            label: chatProviderLabel(provider, providerSettings),
            description: "Current",
          },
          ...scopedOptions,
        ];
    const setupProviderOption: DropdownOption = {
      value: "setup-provider",
      label: "New Model/Provider",
      icon: "plus",
      separatorBefore: true,
    };
    return [...withCurrent, setupProviderOption];
  }, [provider, providerSettings, repositoryWork, workspaceTarget.value, allowedModelRefs, conversationId]);
  const modelOptions = useMemo(
    () => modelOptionsForProvider(provider, providerSettings),
    [provider, providerSettings]
  );
  const mentionContext = useMemo(
    () => activeMentionQuery(prompt, Math.min(cursorIndex, prompt.length)),
    [cursorIndex, prompt]
  );
  const activeMentionKey = mentionContext
    ? `${prompt}:${mentionContext.start}:${Math.min(
        cursorIndex,
        prompt.length
      )}`
    : null;
  const mentionMatches = useMemo<ComposerMentionMenuItem[]>(() => {
    if (!mentionContext) return [];
    return mentionMenuMatchesForQuery({
      actionCatalog,
      connectedAppMentions,
      mentionApps,
      profileSkills: availableProfileSkills,
      query: mentionContext.query,
      surface,
      teamMentionMembers,
    });
  }, [
    actionCatalog,
    connectedAppMentions,
    mentionApps,
    mentionContext,
    availableProfileSkills,
    surface,
    teamMentionMembers,
  ]);
  const addMenuMentionItems = useMemo<ComposerMentionMenuItem[]>(() => {
    return surface === "team"
      ? []
      : mentionMenuMatchesForQuery({
          actionCatalog,
          connectedAppMentions,
          mentionApps,
          profileSkills: availableProfileSkills,
          query: "",
          surface,
          teamMentionMembers,
        }).filter((item) => item.kind !== "skill");
  }, [
    actionCatalog,
    connectedAppMentions,
    mentionApps,
    availableProfileSkills,
    surface,
    teamMentionMembers,
  ]);
  const showMentionMenu = Boolean(
    !addMenuOpen &&
      !inputDisabled &&
      mentionContext &&
      activeMentionKey &&
      mentionMenuDismissedPrompt !== activeMentionKey &&
      mentionMatches.length > 0
  );
  const activeSkillContext = useMemo(
    () =>
      activeProfileSkillInvocationContext(
        prompt,
        Math.min(cursorIndex, prompt.length)
      ),
    [cursorIndex, prompt]
  );
  const activeSkillKey = activeSkillContext
    ? `${prompt}:${activeSkillContext.start}:${activeSkillContext.end}`
    : null;
  const skillMatches = useMemo<ComposerSkillMenuItem[]>(() => {
    return activeSkillContext
      ? profileSkillInvocationMatchesForQuery(
          availableProfileSkills,
          activeSkillContext.query
        )
      : [];
  }, [activeSkillContext, availableProfileSkills]);
  const showSkillMenu = Boolean(
    !addMenuOpen &&
      !inputDisabled &&
      activeSkillContext &&
      activeSkillKey &&
      skillMenuDismissedPrompt !== activeSkillKey
  );
  const activeSlashContext = useMemo(
    () =>
      activeSlashCommandContext(prompt, Math.min(cursorIndex, prompt.length)),
    [cursorIndex, prompt]
  );
  const activeSlashKey = activeSlashContext
    ? `${prompt}:${activeSlashContext.start}:${activeSlashContext.end}`
    : null;
  const actionMatches = useMemo(() => {
    return activeSlashContext
      ? slashActionMatchesForQuery(actionCatalog, activeSlashContext.query)
      : [];
  }, [actionCatalog, activeSlashContext]);
  const appContextMatches = useMemo(() => {
    return activeSlashContext && surface !== "team"
      ? slashAppContextMatchesForQuery(mentionApps, activeSlashContext.query)
      : [];
  }, [activeSlashContext, mentionApps, surface]);
  const commandMatches = useMemo(() => {
    return activeSlashContext && surface !== "team"
      ? slashCommandMatchesForQuery(
          activeSlashContext.query,
          availableSlashCommands
        )
      : [];
  }, [activeSlashContext, availableSlashCommands, surface]);
  const slashSkillMatches = useMemo(() => {
    return activeSlashContext && surface !== "team"
      ? profileSkillInvocationMatchesForQuery(
          availableProfileSkills,
          activeSlashContext.query
        )
      : [];
  }, [activeSlashContext, availableProfileSkills, surface]);
  const slashMatches = useMemo<SlashMenuItem[]>(
    () => [
      ...actionMatches.map((action) => ({ kind: "action" as const, action })),
      ...slashSkillMatches.map((skill) => ({ kind: "skill" as const, skill })),
      ...commandMatches.map((command) => ({
        kind: "command" as const,
        command,
      })),
      ...appContextMatches.map((app) => ({
        kind: "app-context" as const,
        app,
      })),
    ],
    [actionMatches, appContextMatches, commandMatches, slashSkillMatches]
  );
  const showActionMenu = Boolean(
    !addMenuOpen &&
      !inputDisabled &&
      activeSlashContext &&
      activeSlashKey &&
      actionMenuDismissedPrompt !== activeSlashKey
  );
  const addMenuOpenPondItems = useMemo<SlashMenuItem[]>(
    () =>
      availableSlashCommands.map((command) => ({
        kind: "command" as const,
        command,
      })),
    [availableSlashCommands]
  );
  const addMenuSlashItems = useMemo<SlashMenuItem[]>(
    () => [
      ...slashActionMatchesForQuery(actionCatalog, "").map((action) => ({
        kind: "action" as const,
        action,
      })),
      ...slashAppContextMatchesForQuery(mentionApps, "").map((app) => ({
        kind: "app-context" as const,
        app,
      })),
    ],
    [actionCatalog, mentionApps]
  );
  const addMenuSkillItems = useMemo<SlashMenuItem[]>(
    () =>
      profileSkillInvocationMatchesForQuery(availableProfileSkills, "").map(
        (skill) => ({
          kind: "skill" as const,
          skill,
        })
      ),
    [availableProfileSkills]
  );
  const addMenuSections = useMemo(() => buildComposerAddMenuSections({
    actions: addMenuSlashItems,
    skills: addMenuSkillItems,
    openpond: addMenuOpenPondItems,
    mentions: addMenuMentionItems,
    group: addMenuGroup,
    searching: addMenuQuery.trim().length > 0,
  }), [addMenuGroup, addMenuMentionItems, addMenuOpenPondItems, addMenuQuery, addMenuSkillItems, addMenuSlashItems]);
  const filteredAddMenuSections = useMemo(
    () => filterComposerCommandMenuSections(addMenuSections, addMenuQuery),
    [addMenuQuery, addMenuSections]
  );
  const addMenuItems = useMemo(
    () => filteredAddMenuSections.flatMap((section) => section.items),
    [filteredAddMenuSections]
  );
  useEffect(() => {
    if (!addMenuOpen) setAddMenuGroup(null);
  }, [addMenuOpen]);
  useEffect(() => {
    if (!addMenuOpen) return;
    setAddMenuIndex((current) => (current < addMenuItems.length ? current : 0));
  }, [addMenuItems.length, addMenuOpen]);

  const showGoalRuntime = Boolean(goalRuntime);
  const { host: goalControlHost, setHost: setGoalControlHost, active: activeGoalRuntime, stopCurrentTurn } =
    useComposerGoalControls({ goal: goalRuntime, connection, sessionId: goalSessionId, pause: onPauseGoal, stop: onStop, showToast });
  const stopControlLabel = activeGoalRuntime ? "Pause goal" : "Stop response";
  const stopControlIcon = activeGoalRuntime ? "pause" : "stop";
  const steerDrafts = composerSteerDraftsForScope(
    steerDraftsByScope,
    submissionScopeKey,
    initialSteerDrafts
  );
  const sendingSteerDraftId =
    sendingSteerDraft?.scopeKey === submissionScopeKey
      ? sendingSteerDraft.draftId
      : null;

  function updateSteerDraftsForScope(
    scopeKey: string,
    updateDrafts: (drafts: ComposerSteerDraft[]) => ComposerSteerDraft[]
  ) {
    setSteerDraftsByScope((current) =>
      updateComposerSteerDraftScope(
        current,
        scopeKey,
        updateDrafts,
        scopeKey === submissionScopeKey ? initialSteerDrafts : []
      )
    );
  }

  useLayoutEffect(() => {
    inputRef.current?.resize();
  }, [
    attachments.length,
    attachmentError,
    createImproveRuntime,
    goalRuntime,
    prompt,
    selectedActionId,
    selectedCommandId,
    selectedInvocationPosition,
  ]);

  useEffect(() => {
    if (!autoFocus) {
      autoFocusAppliedRef.current = false;
      return;
    }
    if (autoFocusAppliedRef.current || inputDisabled || (editingResourceSetup && !resourceEditorReady)) return;
    const frame = window.requestAnimationFrame(() => {
      autoFocusAppliedRef.current = true;
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused !== document.documentElement) return;
      if (resourceEditorRef.current) resourceEditorRef.current.focus();
      else inputRef.current?.focusAtPromptIndex(prompt.length);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, inputDisabled, prompt.length, editingResourceSetup, resourceEditorReady]);

  useEffect(() => {
    if (
      !focusRequestId ||
      focusRequestAppliedRef.current === focusRequestId ||
      inputDisabled
    )
      return;
    const frame = window.requestAnimationFrame(() => {
      // Session changes request focus too. Leave keyboard navigation in the tab strip.
      if (document.activeElement?.matches(".chat-tabs [role=tab]:focus-visible")) {
        focusRequestAppliedRef.current = focusRequestId;
        return;
      }
      if (resourceEditorRef.current) resourceEditorRef.current.focus();
      else if (inputRef.current?.element?.isConnected) inputRef.current.focusAtPromptIndex(prompt.length);
      else return;
      focusRequestAppliedRef.current = focusRequestId;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusRequestId, inputDisabled, prompt.length, resourceEditorReady]);

  useEffect(() => {
    if (!goalRuntime) setGoalDetailsOpen(false);
  }, [goalRuntime]);

  useEffect(() => {
    if (
      selectedActionId &&
      !actionCatalog.some((action) => action.id === selectedActionId)
    ) {
      setSelectedActionId(null);
      setSelectedInvocationPosition(null);
    }
  }, [actionCatalog, selectedActionId]);

  useEffect(() => {
    if (
      !requestedAction ||
      requestedAction.requestId <= requestedActionAppliedRef.current
    )
      return;
    const action = actionCatalog.find(
      (candidate) => candidate.id === requestedAction.actionId
    );
    if (!action) return;
    requestedActionAppliedRef.current = requestedAction.requestId;
    setSelectedActionId(action.id);
    setSelectedCommandId(null);
    setSelectedInvocationPosition(0);
    setSelectedActionMentionText(null);
    onPromptChange("");
    setCursorIndex(0);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(0, { afterToken: true });
    });
  }, [actionCatalog, onPromptChange, requestedAction]);

  useEffect(() => {
    if (!selectedAction && !selectedCommand) return;
    setSelectedInvocationPosition((position) => {
      if (position === null) return 0;
      return Math.max(0, Math.min(position, prompt.length));
    });
  }, [prompt.length, selectedAction, selectedCommand]);

  useEffect(() => {
    if (!selectedMentionAppId || !onMentionAppSelect) return;
    const selected = mentionApps.find((app) => app.id === selectedMentionAppId);
    if (!selected || !promptContainsChatAppMention(prompt, selected)) {
      onMentionAppSelect(null);
    }
  }, [mentionApps, onMentionAppSelect, prompt, selectedMentionAppId]);

  const { actionMenuStyle, addMenuStyle, mentionMenuStyle, skillMenuStyle } =
    useComposerMenuInteractions({
      activeMentionKey,
      activeSkillKey,
      activeSlashKey,
      addMenuIndex,
      addMenuItems,
      addMenuOpen,
      addMenuPanelRef,
      addMenuRef,
      attachmentCount: attachments.length,
      composerRef,
      createImproveActive: Boolean(createImproveRuntime),
      goalRuntimeActive: Boolean(goalRuntime),
      inputRef,
      inputShellRef,
      mentionQuery: mentionContext?.query,
      prompt,
      selectedActionId,
      selectAddMenuItem,
      setActionIndex,
      setActionMenuDismissedPrompt,
      setAddMenuIndex,
      setAddMenuOpen,
      setAddMenuQuery,
      setMentionMenuDismissedPrompt,
      setMentionIndex,
      setSkillIndex,
      setSkillMenuDismissedPrompt,
      skillMatchCount: skillMatches.length,
      skillQuery: activeSkillContext?.query,
      slashMatchCount: slashMatches.length,
      slashQuery: activeSlashContext?.query,
      showActionMenu,
      showMentionMenu,
      showSkillMenu,
    });
  function clearSelectedInvocation() {
    setSelectedActionId(null);
    setSelectedCommandId(null);
    setSelectedInvocationPosition(null);
    setSelectedActionMentionText(null);
  }

  function clearComposerPrompt() {
    clearSelectedInvocation();
    onPromptChange("");
    setCursorIndex(0);
  }

  function openSubmitIssueDialog(initialDescription: string) {
    setSubmitIssueInitialDescription(initialDescription.trim());
    setSubmitIssueDialogOpen(true);
  }

  function closeSubmitIssueDialog() {
    if (submitIssueSubmitting) return;
    setSubmitIssueDialogOpen(false);
    clearSelectedInvocation();
  }

  function insertPlanningAppMention(
    app: OpenPondApp,
    range?: { end: number; start: number }
  ) {
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const start = range
      ? Math.max(0, Math.min(range.start, prompt.length))
      : cursor;
    const end = range
      ? Math.max(start, Math.min(range.end, prompt.length))
      : start;
    const before = prompt.slice(0, start);
    const after = prompt.slice(end);
    const prefix = before && !/\s$/.test(before) ? " " : "";
    const suffix = after && !/^\s/.test(after) ? " " : "";
    const nextMention = `${mentionTextForChatApp(app)} `;
    const inserted = `${prefix}${nextMention}${suffix}`;
    const nextPrompt = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    onPromptChange(nextPrompt);
    onMentionAppSelect?.(app.id);
    setCursorIndex(nextCursor);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(nextCursor);
    });
    return nextCursor;
  }

  function selectMentionApp(app: OpenPondApp) {
    if (!mentionContext) return;
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    insertPlanningAppMention(app, { start: mentionContext.start, end: cursor });
  }

  function insertSelectedAction(
    action: SandboxActionCatalogEntry,
    range?: { end: number; start: number },
    selectedMentionText: string | null = null
  ) {
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const start = range
      ? Math.max(0, Math.min(range.start, prompt.length))
      : cursor;
    const end = range
      ? Math.max(start, Math.min(range.end, prompt.length))
      : start;
    const nextPrompt = `${prompt.slice(0, start)}${prompt.slice(end)}`;
    setSelectedActionId(action.id);
    setSelectedCommandId(null);
    setSelectedInvocationPosition(start);
    setSelectedActionMentionText(
      selectedMentionText?.startsWith("@") ? selectedMentionText : null
    );
    setActionMenuDismissedPrompt(null);
    onPromptChange(nextPrompt);
    setCursorIndex(start);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(start, { afterToken: true });
    });
    return start;
  }

  function selectMentionAction(action: SandboxActionCatalogEntry) {
    if (!mentionContext) return;
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const start = Math.max(0, Math.min(mentionContext.start, prompt.length));
    const end = Math.max(start, Math.min(cursor, prompt.length));
    insertSelectedAction(
      action,
      { start, end },
      prompt.slice(start, end).trim()
    );
  }

  function insertConnectedAppMention(
    app: ConnectedAppMentionOption,
    range?: { end: number; start: number }
  ) {
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const start = range
      ? Math.max(0, Math.min(range.start, prompt.length))
      : cursor;
    const end = range
      ? Math.max(start, Math.min(range.end, prompt.length))
      : start;
    const before = prompt.slice(0, start);
    const after = prompt.slice(end);
    const prefix = before && !/\s$/.test(before) ? " " : "";
    const suffix = after && !/^\s/.test(after) ? " " : "";
    const nextMention = `${connectedAppMentionText(app)} `;
    const inserted = `${prefix}${nextMention}${suffix}`;
    const nextPrompt = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    onPromptChange(nextPrompt);
    setCursorIndex(nextCursor);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(nextCursor);
    });
    return nextCursor;
  }

  function selectConnectedAppMention(app: ConnectedAppMentionOption) {
    if (!mentionContext) return;
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    insertConnectedAppMention(app, {
      start: mentionContext.start,
      end: cursor,
    });
  }

  function insertTeamMemberMention(
    member: TeamChatMember,
    range?: { end: number; start: number }
  ) {
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const start = range
      ? Math.max(0, Math.min(range.start, prompt.length))
      : cursor;
    const end = range
      ? Math.max(start, Math.min(range.end, prompt.length))
      : start;
    const token = member.handle || normalizeMentionToken(member.name);
    const before = prompt.slice(0, start);
    const after = prompt.slice(end);
    const prefix = before && !/\s$/.test(before) ? " " : "";
    const suffix = after && !/^\s/.test(after) ? " " : "";
    const inserted = `${prefix}@${token} ${suffix}`;
    const nextPrompt = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    onPromptChange(nextPrompt);
    setCursorIndex(nextCursor);
    window.requestAnimationFrame(() =>
      inputRef.current?.focusAtPromptIndex(nextCursor)
    );
    return nextCursor;
  }

  function selectMentionItem(item: ComposerMentionMenuItem) {
    if (item.kind === "team-member") {
      if (!mentionContext) return;
      const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
      insertTeamMemberMention(item.member, {
        start: mentionContext.start,
        end: cursor,
      });
      return;
    }
    if (item.kind === "app") {
      selectMentionApp(item.app);
      return;
    }
    if (item.kind === "connected-app") {
      selectConnectedAppMention(item.app);
      return;
    }
    if (item.kind === "skill") {
      if (!mentionContext) return;
      const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
      insertProfileSkill(item.skill, {
        start: mentionContext.start,
        end: cursor,
      });
      return;
    }
    selectMentionAction(item.action);
  }

  function selectSlashPlanningApp(app: OpenPondApp) {
    if (!activeSlashContext) return;
    setActionMenuDismissedPrompt(null);
    insertPlanningAppMention(app, {
      start: activeSlashContext.start,
      end: activeSlashContext.end,
    });
  }

  function selectSlashAction(action: SandboxActionCatalogEntry) {
    if (!activeSlashContext) return;
    insertSelectedAction(action, activeSlashContext);
  }

  function insertSlashCommand(
    command: ComposerSlashCommand,
    range?: { end: number; start: number }
  ) {
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const start = range
      ? Math.max(0, Math.min(range.start, prompt.length))
      : cursor;
    const end = range
      ? Math.max(start, Math.min(range.end, prompt.length))
      : start;
    const nextPrompt = `${prompt.slice(0, start)}${prompt.slice(end)}`;
    setSelectedCommandId(command.id);
    setSelectedActionId(null);
    setSelectedInvocationPosition(start);
    setSelectedActionMentionText(null);
    setActionMenuDismissedPrompt(null);
    onPromptChange(nextPrompt);
    setCursorIndex(start);
    if (command.id === "submit-issue") {
      openSubmitIssueDialog(nextPrompt);
    }
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(start, { afterToken: true });
    });
    return start;
  }

  function selectSlashCommand(command: ComposerSlashCommand) {
    if (!activeSlashContext) return;
    insertSlashCommand(command, activeSlashContext);
  }

  function selectSlashMenuItem(item: SlashMenuItem) {
    if (item.kind === "command") {
      selectSlashCommand(item.command);
      return;
    }
    if (item.kind === "app-context") {
      selectSlashPlanningApp(item.app);
      return;
    }
    if (item.kind === "skill") {
      if (!activeSlashContext) return;
      insertProfileSkill(item.skill, activeSlashContext);
      return;
    }
    selectSlashAction(item.action);
  }

  function insertProfileSkill(
    item: ComposerSkillMenuItem,
    range: { end: number; start: number }
  ) {
    const replacement = replaceActiveProfileSkillInvocation(
      prompt,
      range,
      item
    );
    setSkillMenuDismissedPrompt(null);
    setMentionMenuDismissedPrompt(null);
    setActionMenuDismissedPrompt(null);
    onPromptChange(replacement.value);
    setCursorIndex(replacement.cursor);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(replacement.cursor);
    });
    return replacement.cursor;
  }

  function selectProfileSkill(item: ComposerSkillMenuItem) {
    if (!activeSkillContext) return;
    insertProfileSkill(item, activeSkillContext);
  }

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  function openFolderPicker() {
    folderInputRef.current?.click();
  }

  function resetAddMenuQuery(cursor: number) {
    addMenuQueryStartRef.current = cursor;
    setAddMenuQuery("");
    setAddMenuIndex(0);
  }

  function addMenuSelectionRange(): { end: number; start: number } {
    const cursor = Math.max(0, Math.min(cursorIndex, prompt.length));
    const queryStart = Math.max(
      0,
      Math.min(addMenuQueryStartRef.current, prompt.length)
    );
    return cursor >= queryStart
      ? { start: queryStart, end: cursor }
      : { start: cursor, end: cursor };
  }

  function selectAddMenuItem(item: ComposerCommandMenuItem) {
    if (item.kind === "group" || item.kind === "back") {
      setAddMenuGroup(item.kind === "group" ? item.group : null);
      setAddMenuIndex(0);
      return;
    }
    const range = addMenuSelectionRange();
    setAddMenuOpen(false);
    setAddMenuGroup(null);
    setAddMenuQuery("");
    if (item.kind === "log-issue" || item.kind === "retry-issue-settings") {
      if (item.kind === "log-issue") void issueAction?.logIssue();
      else void issueAction?.retry?.();
      return;
    }
    if (item.kind === "files" || item.kind === "folder") {
      if (range.start !== range.end) {
        const nextPrompt = `${prompt.slice(0, range.start)}${prompt.slice(
          range.end
        )}`;
        onPromptChange(nextPrompt);
        setCursorIndex(range.start);
      }
      resetAddMenuQuery(range.start);
      if (item.kind === "folder") openFolderPicker();
      else openFilePicker();
      return;
    }
    if (item.kind === "goal") { resetAddMenuQuery(insertSlashCommand(CODEX_GOAL_COMMAND, range)); return; }
    if (item.kind === "slash") {
      if (item.item.kind === "command") { resetAddMenuQuery(insertSlashCommand(item.item.command, range)); return; }
      if (item.item.kind === "app-context") {
        resetAddMenuQuery(insertPlanningAppMention(item.item.app, range));
        return;
      }
      if (item.item.kind === "skill") {
        resetAddMenuQuery(insertProfileSkill(item.item.skill, range));
        return;
      }
      resetAddMenuQuery(insertSelectedAction(item.item.action, range));
      return;
    }
    if (item.item.kind === "team-member") {
      resetAddMenuQuery(insertTeamMemberMention(item.item.member, range));
      return;
    }
    if (item.item.kind === "app") {
      resetAddMenuQuery(insertPlanningAppMention(item.item.app, range));
      return;
    }
    if (item.item.kind === "connected-app") {
      resetAddMenuQuery(insertConnectedAppMention(item.item.app, range));
      return;
    }
    if (item.item.kind === "skill") {
      resetAddMenuQuery(insertProfileSkill(item.item.skill, range));
      return;
    }
    resetAddMenuQuery(insertSelectedAction(item.item.action, range));
  }

  const { stageCurrentSteerDraft, submitImmediateSteer } = createComposerTaskSubmission({
    running, scope: submissionScopeKey, inbox: taskInbox,
    getPrompt: () => inputRef.current?.getPrompt() ?? prompt,
    getResourceContexts: currentResourceContexts,
    hasActions: Boolean(selectedAction || selectedCommand),
    attachmentCount: attachments.length,
    prepareAttachments: async () => {
      setSerializingAttachmentScopeKey(attachments.length ? submissionScopeKey : null);
      try { return await prepareAttachmentsForSubmit(); }
      finally { clearSerializingAttachmentsForScope(submissionScopeKey); }
    },
    provider, model, codexPermissionMode, codexReasoningEffort, openPondCommandAccessMode,
    getCurrentSubmissionScopeKey, onSubmit, showToast,
    begin: (scope) => {
      if (taskInputSubmissionScopesRef.current.has(scope)) return false;
      taskInputSubmissionScopesRef.current.add(scope);
      return true;
    },
    finish: (scope) => { taskInputSubmissionScopesRef.current.delete(scope); },
    clear: clearComposerPrompt, setError: setAttachmentError,
    stageLocal: (body, contexts, files) => {
      updateSteerDraftsForScope(submissionScopeKey, (current) => [...current, createComposerSteerDraft(body, { resourceContexts: contexts, attachments: files })]);
      window.requestAnimationFrame(() => inputRef.current?.focusAtPromptIndex(0));
    },
  });

  async function submitQueuedSteerDraft(draftId: string): Promise<boolean> {
    const submissionScope = submissionScopeKey;
    if (sendingSteerDraft?.scopeKey === submissionScope) return false;
    const draft = composerSteerDraftsForScope(
      steerDraftsByScope,
      submissionScope,
      initialSteerDrafts
    ).find((candidate) => candidate.id === draftId);
    if (!draft) return false;
    setSendingSteerDraft({ draftId, scopeKey: submissionScope });
    setAttachmentError(null);
    try {
      const steeringActiveTurn = running;
      const sent = await onSubmit(draft.attachments ?? [], null, null, {
        preservePrompt: true,
        promptOverride: draft.prompt,
        turnMetadata: {...composerResourceMetadata(draft.resourceContexts ?? []), ...steeringActiveTurn ? {interactionKind:"steer"} : {}},
      });
      updateSteerDraftsForScope(submissionScope, (current) =>
        composerSteerDraftsAfterSubmit(current, draftId, sent)
      );
      return sent;
    } catch (error) {
      setAttachmentError(
        error instanceof Error ? error.message : String(error)
      );
      return false;
    } finally {
      setSendingSteerDraft((current) =>
        current?.scopeKey === submissionScope && current.draftId === draftId
          ? null
          : current
      );
    }
  }

  function deleteQueuedSteerDraft(draftId: string) {
    if (sendingSteerDraftId === draftId) return;
    updateSteerDraftsForScope(submissionScopeKey, (current) =>
      removeComposerSteerDraft(current, draftId)
    );
  }

  function editQueuedSteerDraft(draft: ComposerSteerDraft) {
    if (sendingSteerDraftId === draft.id) return;
    if (selectedActionId || selectedCommandId) {
      showToast(
        "Finish the current composer before editing a queued message.",
        "info"
      );
      return;
    }
    if (attachments.length + (draft.attachments?.length ?? 0) > CHAT_ATTACHMENT_LIMITS.maxAttachments) {
      showToast(`Remove some attachments before editing this message (maximum ${CHAT_ATTACHMENT_LIMITS.maxAttachments}).`, "info");
      return;
    }
    let contexts: ReturnType<typeof currentResourceContexts>;
    try {
      contexts = mergeComposerResourceContexts(currentResourceContexts(), draft.resourceContexts ?? []);
    } catch {
      showToast("Send or clear the current resource actions before editing this queued message.", "info");
      return;
    }
    const currentPrompt = inputRef.current?.getPrompt() ?? prompt;
    const restoredPrompt = currentPrompt.trim() ? `${currentPrompt}\n\n${draft.prompt}` : draft.prompt;
    updateSteerDraftsForScope(submissionScopeKey, (current) => removeComposerSteerDraft(current, draft.id));
    resourceDrafts.current.set(submissionScopeKey, contexts);
    restoreAttachmentPayloads(draft.attachments ?? []);
    onPromptChange(restoredPrompt);
    setCursorIndex(restoredPrompt.length);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(restoredPrompt.length);
    });
  }

  async function submitComposerPayload(options: { preservePrompt?: boolean; promptOverride?: string } = {}): Promise<boolean> {
    if (contextSelection.selecting) return false;
    if (surface !== "team" && selectedAction && selectedActionMentionText && !supportsDirectAgentMention(selectedAction)) {
      showToast(unsupportedAgentMention, "error");
      return false;
    }
    const submissionScope = submissionScopeKey;
    if (resourceSetup && !selectedAction && !selectedCommand &&
      !canSubmitBenchmarkSetup(resourceSetup, contextSelection.workspace, contextSelection.selection, taskSessionId)) {
      showToast(benchmarkAccountMessage, "info");
      return false;
    }
    if (!beginSubmissionForScope(submissionScope)) return false;
    const setup = resourceSetup && !selectedAction && !selectedCommand ? snapshotResourceSetup(
      resourceSetup, contextSelection.selection, options.promptOverride ?? inputRef.current?.getPrompt() ?? prompt, contextSelection.workspace,
      taskSessionId,
    ) : null;
    setAddMenuOpen(false);
    setAttachmentError(null);
    const { contexts: submissionContexts, focus: submissionFocus } = composerSubmissionResourceContext(
      resourceDrafts.current.get(submissionScope), currentResourceContexts(), contextSelection.selection,
    );
    const stagedAttachments = stageAttachmentsForSubmit();
    try {
      setSerializingAttachmentScopeKey(
        stagedAttachments.length > 0 ? submissionScope : null,
      );
      let payloads: ChatAttachment[];
      try {
        payloads = await Promise.all(
          stagedAttachments.map(readComposerAttachmentPayload),
        );
      } finally {
        clearSerializingAttachmentsForScope(submissionScope);
      }
      const selectedActionPromptOverride =
        selectedAction && selectedDisplayPrompt && !prompt.trim()
          ? selectedDisplayPrompt
          : undefined;
      const promptOverride = setup?.prompt ?? options.promptOverride ?? selectedActionPromptOverride;
      const sent = await onSubmit(
        payloads,
        selectedAction,
        selectedCommand,
        selectedDisplayPrompt || promptOverride || options.preservePrompt || submissionContexts.length || contextSelection.selection
          ? {
              ...(selectedDisplayPrompt
                ? { displayPrompt: selectedDisplayPrompt }
                : {}),
              ...(promptOverride !== undefined ? { promptOverride } : {}),
              ...(options.preservePrompt ? { preservePrompt: true } : {}),
              turnMetadata: {
                ...composerResourceMetadata(submissionContexts),
                ...(selectedActionMentionText && selectedAction ? { actionMention: true } : {}),
                ...(submissionFocus ? { chatResourceFocus: submissionFocus } : {}),
                ...(setup ? { resourceSetup: setup.draft } : {}),
              },
              ...(contextSelection.selection ? { sessionMetadata: { chatContextSelection: contextSelection.selection.target } } : {}),
              onSessionCreated: session => contextSelection.moveToSession(session.id),
            }
          : undefined,
      );
      if (sent && setup && originDraftScopeKey) {
        composerDraftStore?.setResourceSetup(originDraftScopeKey, current =>
          current === resourceSetup && !current?.datasetInputsDirty && !current?.graderExamples && !current?.managedBenchmarkVersions && !current?.managedBenchmarkDataset &&
            (!current?.managedTrainingInputs || setup?.draft.managedTrainingInputs) ? null : current);
      }
      if (sent && resourceDrafts.current.get(submissionScope) === submissionContexts) resourceDrafts.current.delete(submissionScope);
      settleStagedAttachments(
        stagedAttachments,
        sent ? "dispose" : "restore",
      );
      if (
        sent &&
        !shouldRetainOpenPondProfileActionAfterSubmit(selectedAction)
      ) {
        clearSelectedInvocation();
      }
      return sent;
    } catch (error) {
      settleStagedAttachments(stagedAttachments, "restore");
      setAttachmentError(
        error instanceof Error ? error.message : String(error),
      );
      return false;
    } finally {
      finishSubmissionForScope(submissionScope);
      clearSerializingAttachmentsForScope(submissionScope);
    }
  }

  async function submitComposer(queue = false) {
    // Hand Send or Queue to voice while transcription is still in progress.
    // This also covers Enter/form submission while dictation is in progress.
    if (requestVoiceInputSubmit(voiceInputChannelKey)) {
      voiceSubmitMode.current ??= { channel: voiceInputChannelKey, queue };
      return;
    }
    voiceSubmitMode.current = null;
    // A turn can accept steering before the original Send request completes.
    if (running) {
      if (queue) await stageCurrentSteerDraft();
      else await submitImmediateSteer();
      return;
    }
    if (isSubmittingCurrentScope()) return;
    const parsedSubmitIssuePrompt =
      selectedAction || selectedCommand
        ? null
        : parseComposerSlashCommandPrompt(prompt);
    if (
      selectedCommand?.id === "submit-issue" ||
      parsedSubmitIssuePrompt?.command === "submit-issue"
    ) {
      openSubmitIssueDialog(
        parsedSubmitIssuePrompt?.command === "submit-issue"
          ? parsedSubmitIssuePrompt.args
          : prompt
      );
      return;
    }
    if (sendDisabled) return;
    await submitComposerPayload();
  }

  async function submitIssueForm(
    input: SubmitIssueFormInput
  ): Promise<boolean> {
    if (isSubmittingCurrentScope() || submitIssueSubmitting) return false;
    if (contextSelection.selecting) return false;
    const submissionScope = submissionScopeKey;
    if (!beginSubmissionForScope(submissionScope)) return false;
    setSubmitIssueSubmitting(true);
    setAddMenuOpen(false);
    setAttachmentError(null);
    try {
      const sent = await onSubmit([], null, SUBMIT_ISSUE_COMMAND, {
        displayPrompt: `/submit-issue ${input.title.trim()}`,
        promptOverride: formatSubmitIssueFormInput(input),
      });
      if (sent) {
        setSubmitIssueDialogOpen(false);
        clearSelectedInvocation();
      }
      return sent;
    } catch (error) {
      setAttachmentError(
        error instanceof Error ? error.message : String(error)
      );
      return false;
    } finally {
      finishSubmissionForScope(submissionScope);
      setSubmitIssueSubmitting(false);
    }
  }

  async function insertDictationTranscript(
    text: string,
    options: { submit: boolean },
  ) {
    const queue = voiceSubmitMode.current?.channel === voiceInputChannelKey && voiceSubmitMode.current.queue;
    voiceSubmitMode.current = null;
    const currentScopeKey = getCurrentSubmissionScopeKey?.() ?? submissionScopeKey;
    const readOriginDraft = voiceDraftReader(composerDraftStore, originDraftScopeKey, () => inputRef.current?.getPrompt() ?? prompt);
    const currentPrompt = readOriginDraft();
    const cursor = Math.max(0, Math.min(cursorIndexRef.current, currentPrompt.length));
    const next = insertVoiceTranscript(
      currentPrompt,
      text,
      options.submit ? currentPrompt.length : cursor,
    );
    const delivery = await deliverVoiceTranscript({
      appendToEnd: options.submit,
      currentScopeKey,
      cursorIndex: cursor,
      originScopeKey: submissionScopeKey,
      prompt: currentPrompt,
      updateOriginDraft: (update) => {
        const current = readOriginDraft();
        const value = update(current);
        if (value !== current) onPromptChange(value);
      },
      submit: options.submit,
      submitFromOrigin: (promptOverride) => running
        ? queue
          ? stageCurrentSteerDraft(promptOverride)
          : submitImmediateSteer(promptOverride)
        : submitComposerPayload({
          preservePrompt: true,
          promptOverride,
        }),
      transcript: text,
    });
    if (delivery === "retained") {
      // Submission owns its error toast; the transcript stays in the origin draft.
      return;
    }
    if (delivery === "submitted") {
      if (currentScopeKey !== submissionScopeKey) showToast(
        running && queue
          ? "Voice message queued in the chat where recording started."
          : "Voice message sent to the chat where recording started.",
        "success",
      );
      return;
    }
    setCursorIndex(next.cursorIndex);
    window.requestAnimationFrame(() => {
      inputRef.current?.focusAtPromptIndex(next.cursorIndex);
    });
  }

  if (nativeReadOnlyReason) return <NativeConversationUnavailable
    connection={connection} session={nativeAvailability.session} reason={nativeReadOnlyReason} onRechecked={nativeAvailability.acceptSession} onOpenParent={onOpenNativeParent}
  />;

  const setupKind = resourceSetup?.kind;
  const previewKind = contextSelection.selectionPending ? draftResourceKind
    : !conversationId && !taskSessionId && (setupKind === "model" || setupKind === "benchmark") ? setupKind : undefined;
  const contextPreview = previewKind ? {
    type: previewKind === "model" ? "model" as const : "experiment" as const,
    label: (setupKind === previewKind ? resourceSetup?.values.name?.trim() : null) || draftResourceName ||
      (previewKind === "model" ? "New model" : "New benchmark"),
  } : undefined;
  const projectContext = <ComposerProjectTargetControl busy={busy || projectTarget.busy} placement={dropdownPlacement}
    state={projectTarget} onChange={onProjectTargetChange} sessionId={taskSessionId} />;
  const resourceBinding = resourceContextEnabled && !projectTarget.projectScopeKey ? <ChatResourceBinding
    key={`${attachmentAccountScope}:${submissionScopeKey}`}
    context={contextSelection} preview={contextPreview} chatName={chatTitle?.trim() || (taskSessionId ? "this conversation" : "the new conversation")}
    disabled={busy || running} /> : null;
  const configureSavedBenchmark = resourceContextEnabled && !resourceSetup && draftResourceKind === "benchmark"
    ? <ConfigureSavedBenchmark context={contextSelection} sessionId={taskSessionId}
      disabled={busy || running} showToast={showToast} /> : null;

  return (
    <form
      ref={composerRef}
      className={`composer ${mode} ${
        createImproveRuntime ? "has-create-runtime" : ""
      } ${showGoalRuntime ? "has-goal-runtime" : ""} ${attachments.length > 0 ? "has-attachments" : ""} ${
        selectedAction || selectedCommand ? "has-selected-action" : ""
      } ${attachmentError ? "has-attachment-error" : ""} ${
        addMenuOpen ? "has-add-menu" : ""
      }`}
      onSubmit={(event) => {
        event.preventDefault();
        void submitComposer();
      }}
    >
      {nativeAvailability.session?.metadata?.nativeWorkspaceRecovered === true ? (
        <p className="composer-workspace-notice" role="status" title={nativeAvailability.session.cwd ?? undefined}>
          Using an app workspace because the original folder is unavailable.
        </p>
      ) : null}
      <input
        {...({ webkitdirectory: "" } as Record<string, string>)}
        ref={folderInputRef}
        className="composer-file-input"
        type="file"
        multiple
        tabIndex={-1}
        onChange={(event) => {
          addFiles(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />
      {showMentionMenu && (
        <ComposerMentionMenu
          items={mentionMatches}
          mentionIndex={mentionIndex}
          onSelect={selectMentionItem}
          onSelectIndex={setMentionIndex}
          style={mentionMenuStyle}
        />
      )}
      {showSkillMenu && (
        <ComposerSkillMenu
          items={skillMatches}
          onSelect={selectProfileSkill}
          onSelectIndex={setSkillIndex}
          skillIndex={skillIndex}
          style={skillMenuStyle}
        />
      )}
      {showActionMenu && (
        <ComposerSlashMenu
          actionCatalogCount={actionCatalog.length}
          actionIndex={actionIndex}
          items={slashMatches}
          onSelect={selectSlashMenuItem}
          onSelectIndex={setActionIndex}
          style={actionMenuStyle}
        />
      )}
      {submitIssueDialogOpen && <Suspense fallback={null}><SubmitIssueDialog
        busy={submitIssueSubmitting}
        initialDescription={submitIssueInitialDescription}
        onClose={closeSubmitIssueDialog}
        onSubmit={submitIssueForm}
      /></Suspense>}
      {(projectInFooter || (mode === "start" && surface === "chat")) && (
        <div className="composer-footer">
          {projectInFooter ? projectContext : null}
          {mode === "start" && profileTarget && onProfileTargetChange ? (
            <ComposerProfileTargetControl
              busy={busy}
              placement={dropdownPlacement}
              state={profileTarget}
              onChange={onProfileTargetChange}
            />
          ) : null}
        </div>
      )}
      {createImproveRuntime ? (
        <Suspense fallback={null}>
          <ComposerCreateImproveStrip runtime={createImproveRuntime} />
        </Suspense>
      ) : null}
      {taskInbox.enabled ? <TaskInboxPanel inbox={taskInbox} canRestore={(contexts, files) => {
        if (attachments.length + files.length > CHAT_ATTACHMENT_LIMITS.maxAttachments) {
          showToast(`Remove some attachments before editing this message (maximum ${CHAT_ATTACHMENT_LIMITS.maxAttachments}).`, "info");
          return false;
        }
        try { mergeComposerResourceContexts(resourceDrafts.current.get(submissionScopeKey) ?? [], contexts); return true; }
        catch { showToast("Send or clear the current resource actions before editing this queued message.", "info"); return false; }
      }} onRestore={(body, contexts, files) => {
        const currentScope = !getCurrentSubmissionScopeKey || getCurrentSubmissionScopeKey() === submissionScopeKey;
        const currentPrompt = currentScope ? inputRef.current?.getPrompt() ?? prompt : prompt;
        resourceDrafts.current.set(submissionScopeKey, mergeComposerResourceContexts(resourceDrafts.current.get(submissionScopeKey) ?? [], contexts));
        onPromptChange(currentPrompt.trim() ? `${currentPrompt}\n\n${body}` : body);
        restoreAttachmentPayloads(files);
        if (currentScope) inputRef.current?.focusAtPromptIndex(0);
      }} /> : <ComposerSteerQueue
        drafts={steerDrafts}
        sendingDraftId={sendingSteerDraftId}
        onDeleteDraft={deleteQueuedSteerDraft}
        onEditDraft={editQueuedSteerDraft}
        onSteerDraft={(draftId) => {
          void submitQueuedSteerDraft(draftId);
        }}
      />}
      {composeNotice?.tone === "warning" ? <ErrorToast error={composeNotice.message} />
        : composeNotice ? <div className="composer-notice info" role="status">{composeNotice.message}</div> : null}
      {(showGoalRuntime || (mode !== "start" && provider === "codex" && goalSessionId)) && (
        <ComposerGoalStrip
          key={goalSessionId ?? submissionScopeKey}
          connection={provider === "codex" ? connection : null}
          sessionId={goalSessionId ?? null}
          running={running}
          onPause={stopCurrentTurn}
          onResume={() => onSubmit([], null, null, {
            preservePrompt: true, promptOverride: "Continue pursuing the current goal.",
          })}
          detailsOpen={goalDetailsOpen}
          goalRuntime={goalRuntime}
          activeControlHost={goalControlHost}
          objectiveId={goalDetailsId}
          subagentRuntime={subagentRuntime}
          onToggleDetails={() => setGoalDetailsOpen((open) => !open)}
        />
      )}
      <ComposerTaskProgress />
      <div className="composer-input-shell" ref={inputShellRef}>
        {addMenuOpen && surface !== "team" && (
          <ComposerCommandMenu
            id={addMenuId}
            ariaLabel="Add to message"
            className="composer-add-command-menu"
            menuIndex={addMenuIndex}
            menuRef={addMenuPanelRef}
            sections={filteredAddMenuSections}
            style={addMenuStyle}
            variant="add"
            onSelect={selectAddMenuItem}
            onSelectIndex={setAddMenuIndex}
          />
        )}
        {attachments.length > 0 && (
          <div
            className="composer-attachments"
            aria-label="Selected attachments"
          >
            {attachments.map((attachment) => (
              <ComposerAttachmentPreview
                attachment={attachment}
                key={attachment.id}
                onRemove={() => removeAttachment(attachment.id)}
              />
            ))}
          </div>
        )}
        {attachmentError && (
          <ErrorToast error={attachmentError} />
        )}
        <div
          className="composer-textarea-frame"
          onCompositionStartCapture={nextStep.onCompositionStart}
          onCompositionEndCapture={nextStep.onCompositionEnd}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            if (resourceEditorRef.current) resourceEditorRef.current.focus();
            else inputRef.current?.focusAtPromptIndex(cursorIndex);
          }}
        >
          {editingResourceSetup ? <Suspense fallback={<div role="status">Loading setup…</div>}><ResourceSetupEditor
            key={originDraftScopeKey}
            draft={resourceSetup}
            configureTarget={configureSlot}
            editorRef={resourceEditorRef}
            onReadyChange={setResourceEditorReady}
            instructions={prompt}
            onEditBody={promptBody => composerDraftStore.setResourceSetup(originDraftScopeKey, current =>
              current === resourceSetup ? { ...current, promptBody, revision: current.revision + 1 } : current, prompt)}
            onSubmit={queue => { if (!serializingAttachments) void submitComposer(queue); }}
            onPasteFiles={addFiles}
            busy={busy || serializingAttachments}
            connection={connection}
            datasets={chatResources.datasets}
            evaluationModels={chatResources.models}
            sessionId={taskSessionId ?? null} context={contextSelection}
            onAttachDataset={reference => chatResources.select("dataset", reference.id, reference.revision)}
            onChange={(previous, next) => composerDraftStore.setResourceSetup(originDraftScopeKey, current =>
              current === previous ? carryResourcePromptEdits(previous, next) : current)}
          /></Suspense> : <>
          <ComposerNextStep next={nextStep} />
          <ComposerInlineInput
            ref={inputRef}
            connectedAppMentions={connectedAppMentions}
            ariaDescribedBy={nextStep.suggestion ? nextStep.descriptionId : undefined}
            disabled={inputDisabled}
            onCursorChange={setCursorIndex}
            onKeyDown={(event) => {
              if (nextStep.onKeyDown(event)) return;
              if (consumeComposerAddMenuKey(event, addMenuOpen)) return;
              if (handleComposerMenuKey(event, {
                open: showMentionMenu, matches: mentionMatches, index: mentionIndex,
                setIndex: setMentionIndex, select: selectMentionItem,
                dismiss: () => setMentionMenuDismissedPrompt(activeMentionKey),
              })) return;
              if (handleComposerMenuKey(event, {
                open: showSkillMenu, matches: skillMatches, index: skillIndex,
                setIndex: setSkillIndex, select: selectProfileSkill,
                dismiss: () => setSkillMenuDismissedPrompt(activeSkillKey ?? prompt),
              })) return;
              if (handleComposerMenuKey(event, {
                open: showActionMenu, matches: slashMatches, index: actionIndex,
                setIndex: setActionIndex, select: selectSlashMenuItem,
                dismiss: () => setActionMenuDismissedPrompt(activeSlashKey ?? prompt),
              })) return;
              if (
                (selectedAction || selectedCommand) &&
                event.key === "Backspace" &&
                cursorIndex === (selectedInvocationPosition ?? 0)
              ) {
                event.preventDefault();
                clearSelectedInvocation();
                return;
              }
              if (
                composerTaskDraftShortcut(
                  event.key,
                  event.ctrlKey,
                  event.metaKey,
                  event.shiftKey,
                  experience,
                  surface,
                  Boolean(onSaveTaskDraft) && !running
                )
              ) {
                event.preventDefault();
                saveComposerTaskDraft({
                  attachmentsCount: attachments.length,
                  hasSelectedInvocation: Boolean(selectedAction || selectedCommand),
                  onSave: (value) => onSaveTaskDraft!(value, contextSelection.selection?.target),
                  onSaved: clearSelectedInvocation,
                  prompt,
                  saving: savingTaskDraft,
                  setSaving: setSavingTaskDraft,
                  showInfo: (message) => showToast(message, "info"),
                });
                return;
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (!serializingAttachments) void submitComposer(event.ctrlKey || event.metaKey);
              }
            }}
            onPasteFiles={addFiles}
            onPasteTextAsAttachment={handlePasteTextAsAttachment}
            onPromptChange={(nextValue, nextPromptCursor) => {
              if (addMenuOpen) {
                const queryStart = Math.max(
                  0,
                  Math.min(addMenuQueryStartRef.current, nextValue.length)
                );
                if (nextPromptCursor < queryStart) {
                  addMenuQueryStartRef.current = nextPromptCursor;
                  setAddMenuQuery("");
                } else {
                  setAddMenuQuery(
                    nextValue.slice(queryStart, nextPromptCursor)
                  );
                }
              }
              const completedCommand =
                surface === "team"
                  ? null
                  : completedTypedSlashCommand(
                      nextValue,
                      nextPromptCursor,
                      availableSlashCommands
                    );
              if (completedCommand) {
                const nextPrompt = `${nextValue.slice(
                  0,
                  completedCommand.start
                )}${nextValue.slice(completedCommand.end)}`;
                const nextCursor = completedCommand.start;
                onPromptChange(nextValue);
                setCursorIndex(nextPromptCursor);
                window.requestAnimationFrame(() => {
                  setSelectedCommandId(completedCommand.command.id);
                  setSelectedActionId(null);
                  setSelectedInvocationPosition(nextCursor);
                  setActionMenuDismissedPrompt(null);
                  onPromptChange(nextPrompt);
                  setCursorIndex(nextCursor);
                  if (completedCommand.command.id === "submit-issue") {
                    openSubmitIssueDialog(nextPrompt);
                  }
                  window.requestAnimationFrame(() => {
                    inputRef.current?.focusAtPromptIndex(nextCursor, {
                      afterToken: true,
                    });
                  });
                });
                return;
              }
              onPromptChange(nextValue);
            }}
            onTokenPositionChange={(position) => {
              if (!selectedInvocationToken) return;
              if (position === null) {
                clearSelectedInvocation();
                return;
              }
              setSelectedInvocationPosition(position);
            }}
            placeholder={selectedCommand?.id === "goal" ? "Describe the goal" : nextStep.suggestion ? "" : placeholder}
            prompt={prompt}
            token={selectedInvocationToken}
          />
          </>}
        </div>
        <ComposerPrimaryControls
          goalControlRef={provider === "codex" ? setGoalControlHost : undefined}
          onRemoveGoalDraft={selectedCommand?.id === "goal" ? clearSelectedInvocation : undefined}
          configureSlotRef={editingResourceSetup ? setConfigureSlot : undefined}
          configureSavedBenchmark={configureSavedBenchmark}
          trainingControl={resourceBinding}
          surface={surface}
          teamUseModel={teamUseModel}
          teamUseModelLocked={teamUseModelLocked}
          onTeamUseModelChange={onTeamUseModelChange}
          addFiles={addFiles}
          addMenuId={addMenuId}
          addMenuOpen={addMenuOpen}
          addMenuRef={addMenuRef}
          busy={busy}
          codexPermissionMode={codexPermissionMode}
          codexReasoningEffort={codexReasoningEffort}
          connection={connection}
          contextStatusStyle={contextStatusStyle}
          contextStatusTooltipId={contextStatusTooltipId}
          contextWindowStatus={contextWindowStatus}
          disabled={controlsDisabled}
          dropdownPlacement={dropdownPlacement}
          fileInputRef={fileInputRef}
          modelValue={modelValue}
          modelOptions={modelOptions}
          hideModelControls={hideModelControls}
          modelSelectionDisabled={modelSelectionDisabled}
          allowedModelRefs={allowedModelRefs}
          executionControl={executionControl}
          openPondCommandAccessMode={openPondCommandAccessMode}
          profileTarget={showProjectFooter ? null : profileTarget}
          onCodexPermissionModeChange={onCodexPermissionModeChange}
          onCodexReasoningEffortChange={onCodexReasoningEffortChange}
          onOpenPondCommandAccessModeChange={onOpenPondCommandAccessModeChange}
          onProfileTargetChange={onProfileTargetChange}
          onModelChange={onModelChange}
          onOpenFilePicker={openFilePicker}
          onProviderChange={onProviderChange}
          onProviderSetupOpen={onProviderSetupOpen}
          onSend={() => void submitComposer()}
          onStop={stopCurrentTurn}
          onToggleAddMenu={() => {
            const nextCursor = Math.max(
              0,
              Math.min(cursorIndex, prompt.length)
            );
            if (!addMenuOpen) {
              addMenuQueryStartRef.current = nextCursor;
              setAddMenuQuery("");
              setAddMenuIndex(0);
              setAddMenuOpen(true);
            }
            window.requestAnimationFrame(() => {
              inputRef.current?.focusAtPromptIndex(nextCursor);
            });
          }}
          onTranscript={insertDictationTranscript}
          onVoiceInputActiveChange={onVoiceInputActiveChange}
          voiceInputChannelKey={voiceInputChannelKey}
          provider={provider}
          providerSettings={providerSettings}
          providerOptions={providerOptions}
          running={running}
          sendDisabled={sendDisabled}
          hasComposerInput={hasComposerInput}
          sendTooltip={sendTooltip}
          showToast={showToast}
          stopIcon={stopControlIcon}
          stopLabel={stopControlLabel}
        />
      </div>
    </form>
  );
}
