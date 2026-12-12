import { captureSubmittedDraftClear } from "../../lib/composer-draft-store";
import { useCallback } from "react";
import type { ChatAttachment } from "@openpond/contracts";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import type { ComposerSubmitOptions } from "../chat/Composer";
import {
  composerSlashCommandAllowedInExperience,
  parseComposerSlashCommandPrompt,
  type ComposerSlashCommand,
} from "../../lib/composer-slash-commands";
import { buildSubmitIssueSlashPrompt, hasGitHubIssueSubmitConnection } from "../../lib/submit-issue-command";
import { skillPromptForComposer } from "../../lib/profile-skill-composer";
import {
  promptForAppSlashCommand,
  shouldSubmitComposerSlashCommandToChat,
  usageAttributionForComposerSlashCommand,
} from "./main-pane-helpers";
import type { MainPaneProps } from "./main-pane-types";

type SubmitProps = Pick<
  MainPaneProps,
  | "activeModel"
  | "activeProvider"
  | "bootstrap"
  | "connectedAppMentions"
  | "composerDraftStore"
  | "experience"
  | "onOpenChatTrainingSetup"
  | "resourceDraftPreviewStatus"
  | "sendPrompt"
  | "selectedSessionId"
  | "setMentionedAppId"
  | "showToast"
> & { setChatSubmissionVersion: React.Dispatch<React.SetStateAction<number>> };

export function useMainComposerSubmit({
  activeModel,
  activeProvider,
  bootstrap,
  connectedAppMentions,
  composerDraftStore,
  experience,
  onOpenChatTrainingSetup,
  resourceDraftPreviewStatus,
  sendPrompt,
  selectedSessionId,
  setMentionedAppId,
  showToast,
  setChatSubmissionVersion,
}: SubmitProps) {
  const submitComposerPrompt = useCallback(
    async (
      attachments: ChatAttachment[] = [],
      action: SandboxActionCatalogEntry | null = null,
      selectedCommand: ComposerSlashCommand | null = null,
      options: ComposerSubmitOptions = {},
    ) => {
      if (!selectedSessionId && resourceDraftPreviewStatus) {
        showToast(
          resourceDraftPreviewStatus === "saving"
            ? "The draft is still saving. Try sending again in a moment."
            : "Choose the same resource from New to retry saving this draft.",
          "info",
        );
        return false;
      }
      const promptForSubmit = options.promptOverride ?? composerDraftStore.getSnapshot();
      const clearSubmittedDraft = captureSubmittedDraftClear(composerDraftStore);
      const clearMainPrompt = () => {
        if (options.preservePrompt) return;
        if (clearSubmittedDraft()) setMentionedAppId(null);
      };
      const selection = { provider: activeProvider, model: activeModel };
      if (!action) {
        const command = selectedCommand
          ? { command: selectedCommand.id, args: promptForSubmit.trim() }
          : parseComposerSlashCommandPrompt(promptForSubmit);
        if (command) {
          const commandAllowed = composerSlashCommandAllowedInExperience({ id: command.command }, experience);
          if (!commandAllowed) {
            showToast(`/${command.command} isn't available in ${experience}.`, "info");
            return false;
          }
          if (command.command === "train") {
            if (attachments.length > 0) {
              showToast("/train uses the selected chat without attachments.", "error");
              return false;
            }
            const opened = await onOpenChatTrainingSetup(command.args.trim() || null, selectedSessionId);
            if (opened) clearMainPrompt();
            return opened;
          }
          if (
            !command.args &&
            command.command !== "skill" &&
            command.command !== "workflow" &&
            command.command !== "sync-cloud"
          ) {
            showToast(`Add instructions after /${command.command}.`, "info");
            return false;
          }
          if (attachments.length > 0) {
            showToast(
              `/${command.command} tasks do not accept attachments yet. Add file context in the task thread.`,
              "error",
            );
            return false;
          }
          if (command.command === "submit-issue") {
            if (!hasGitHubIssueSubmitConnection(connectedAppMentions)) {
              showToast("Connect the GitHub app before using /submit-issue.", "error");
              return false;
            }
            setChatSubmissionVersion((version) => version + 1);
            return sendPrompt([], null, buildSubmitIssueSlashPrompt(command.args), {
              ...selection,
              clearPrompt: clearMainPrompt,
              usageAttribution: usageAttributionForComposerSlashCommand(
                command,
                selectedCommand ? "composer_selection" : "prompt_parse",
              ),
            });
          }
          if (shouldSubmitComposerSlashCommandToChat(command)) {
            const skillPrompt =
              command.command === "skill"
                ? skillPromptForComposer(command.args, activeProvider, bootstrap?.profile.sourcePath ?? null)
                : promptForAppSlashCommand(command);
            setChatSubmissionVersion((version) => version + 1);
            return sendPrompt([], null, skillPrompt, {
              ...selection,
              clearPrompt: clearMainPrompt,
              usageAttribution: usageAttributionForComposerSlashCommand(
                command,
                selectedCommand ? "composer_selection" : "prompt_parse",
              ),
            });
          }
          setChatSubmissionVersion((version) => version + 1);
          return sendPrompt([], null, promptForAppSlashCommand(command), {
            ...selection,
            clearPrompt: clearMainPrompt,
            usageAttribution: usageAttributionForComposerSlashCommand(
              command,
              selectedCommand ? "composer_selection" : "prompt_parse",
            ),
          });
        }
      }
      setChatSubmissionVersion((version) => version + 1);
      return sendPrompt(attachments, action, options.promptOverride, {
        ...selection,
        clearPrompt: clearMainPrompt,
        displayPrompt: options.displayPrompt,
        turnMetadata: options.turnMetadata,
        sessionMetadata: options.sessionMetadata,
        onSessionCreated: options.onSessionCreated,
      });
    },
    [
      activeModel,
      activeProvider,
      bootstrap?.profile,
      connectedAppMentions,
      composerDraftStore,
      experience,
      onOpenChatTrainingSetup,
      resourceDraftPreviewStatus,
      sendPrompt,
      selectedSessionId,
      setChatSubmissionVersion,
      setMentionedAppId,
      showToast,
    ],
  );
  return submitComposerPrompt;
}
