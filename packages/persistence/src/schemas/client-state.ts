import { z } from "zod";
import { ChatProviderSchema } from "./settings.js";

export const CHAT_SESSION_SELECTION_LIMIT = 100;
const chatModelSelectionSchema = z.strictObject({
  provider: ChatProviderSchema,
  // Native providers may use an empty selection for their runtime default.
  model: z.string().max(500),
});

export const VoiceModelSchema = z.enum(["small.en-q5_1", "large-v3-turbo-q5_0"]);
export type VoiceModel = z.infer<typeof VoiceModelSchema>;
const voicePreferences = z.strictObject({
  default: VoiceModelSchema.optional(),
  codex: VoiceModelSchema.optional(),
  antigravity: VoiceModelSchema.optional(),
  "claude-code": VoiceModelSchema.optional(),
});
export type VoicePreferences = z.infer<typeof voicePreferences>;

export const ClientChoicesSchema = z.strictObject({
  chatSelection: chatModelSelectionSchema.extend({
    modelsByProvider: z.record(ChatProviderSchema, z.string().max(500)).optional(),
    bySession: z.record(z.string().min(1).max(200), chatModelSelectionSchema)
      .refine(value => Object.keys(value).length <= CHAT_SESSION_SELECTION_LIMIT).optional(),
  }).optional(),
  chatMode: z.enum(["chat", "work"]).optional(),
  defaultChatProject: z.string().max(200).regex(/^(local|cloud):.+$/).nullable().optional(),
  sidebarWorkflowCollapsedIds: z.array(z.string().min(1).max(200)).max(200).optional(),
  sidebarPresentation: z.enum(["grouped", "inbox"]).optional(),
  notificationMode: z.enum(["all", "direct_mentions", "none"]).optional(),
  learningNoticeDismissed: z.boolean().optional(),
  gettingStartedDismissed: z.boolean().optional(),
  sidebarVisibility: z.strictObject({ showCodexChats: z.boolean(), onlyRunningTasks: z.boolean() }).optional(),
  removedActivityRows: z.array(z.string().min(1).max(2048)).max(1000).optional(),
  scheduledWorkView: z.enum(["calendar", "list"]).optional(),
  editorControlsVisible: z.boolean().optional(),
  voicePreferences: voicePreferences.optional(),
  voiceNoticeAcknowledged: z.boolean().optional(),
  lessonProgress: z.record(z.string().min(1).max(200), z.strictObject({ completed: z.boolean(), currentTime: z.number().finite().nonnegative(), duration: z.number().finite().positive(), updatedAt: z.number().finite().nonnegative() })).refine((value) => Object.keys(value).length <= 200, "Too many lessons").optional(),
});
export type ClientChoices = z.infer<typeof ClientChoicesSchema>;
export const CLIENT_CHOICE_KEYS = {
  "openpond:last-chat-selection": "chatSelection",
  "openpond:last-chat-task-mode": "chatMode",
  "openpond:default-chat-project": "defaultChatProject",
  "openpond.sidebar.workflow-collapse.v1": "sidebarWorkflowCollapsedIds",
  "openpond.sidebar.presentation.v1": "sidebarPresentation",
  "openpond.team-chat.notification-mode": "notificationMode",
  "openpond.sidebar.continuous-learning.dismissed.v1": "learningNoticeDismissed",
  "openpond:desktop-get-started:v1": "gettingStartedDismissed",
  "openpond.sidebar-task-visibility.v1": "sidebarVisibility",
  "openpond.activity.removed.v1": "removedActivityRows",
  "openpond.scheduled-work.view.v1": "scheduledWorkView",
  "openpond.workspace.editorControlsVisible": "editorControlsVisible",
  "openpond.voice.preferences": "voicePreferences",
  "openpond.voice.setupNoticeAcknowledged": "voiceNoticeAcknowledged",
  "openpond.post-training-progress.v1": "lessonProgress",
} as const satisfies Record<string, keyof ClientChoices>;
