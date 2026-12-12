import { useCallback, useContext, useEffect, type RefObject } from "react";
import type { TaskResourceContext } from "@openpond/contracts";
import type { ComposerProps } from "./composer-types";
import type { ComposerInlineInputHandle } from "./ComposerInlineInput";
import { mergeComposerResourceContexts } from "./composer-resource-context";
import { COMPOSER_RESOURCE_REQUEST, type ComposerResourceRequest } from "./composer-resource-request";
import { ChatContextAccountScope } from "../../hooks/useChatContextSelection";
import { useWorkspaceFileLinkDrop } from "./useWorkspaceFileLinkDrop";

type RequestOptions = Pick<ComposerProps, "surface" | "voiceInputChannelKey" | "taskSessionId" | "submissionScopeKey" | "prompt" | "showToast" | "composerDraftStore"> & {
  onPromptChange: (value: string) => void;
  resourceDrafts: { current: Pick<Map<string, TaskResourceContext[]>, "get" | "set" | "delete"> };
  inputRef: RefObject<ComposerInlineInputHandle | null>;
  composer: RefObject<HTMLFormElement | null> | null;
};

export function useComposerResourceRequests({ surface, voiceInputChannelKey = "", taskSessionId, submissionScopeKey = "default",
  prompt, onPromptChange, showToast, resourceDrafts, inputRef, composerDraftStore, composer }: RequestOptions) {
  const owner = useContext(ChatContextAccountScope);
  const insert = useCallback((text: string, inline = true) => {
    const existing = inputRef.current?.getPrompt() ?? prompt;
    const next = inline ? `${existing}${existing && !/\s$/.test(existing) ? " " : ""}${text} `
      : [existing, text].filter(value => value.trim()).join("\n\n");
    onPromptChange(next);
    requestAnimationFrame(() => inputRef.current?.focusAtPromptIndex(next.length));
  }, [inputRef, onPromptChange, prompt]);
  useWorkspaceFileLinkDrop(surface === "chat" ? composer : null, owner, insert);
  useEffect(() => {
    if (surface !== "chat" || !voiceInputChannelKey.startsWith("main-composer:")) return;
    const receive = (event: Event) => {
      const request = (event as CustomEvent<ComposerResourceRequest>).detail;
      if (request?.sessionId !== (taskSessionId ?? null) || (!request.text.trim() && !request.resourceSetup)) return;
      try {
        resourceDrafts.current.set(submissionScopeKey, mergeComposerResourceContexts(resourceDrafts.current.get(submissionScopeKey) ?? [], request.contexts));
      } catch {
        showToast("Send or clear the current resource actions before adding more.", "info");
        return;
      }
      if (request.resourceSetup && composerDraftStore) {
        const setup = request.resourceSetup;
        composerDraftStore.setResourceSetup(composerDraftStore.getScopeKey(), current => ({
          ...setup,
          revision: (current?.revision ?? 0) + 1,
        }));
      }
      insert(request.text, Boolean(request.inline));
    };
    window.addEventListener(COMPOSER_RESOURCE_REQUEST, receive);
    return () => window.removeEventListener(COMPOSER_RESOURCE_REQUEST, receive);
  }, [surface, voiceInputChannelKey, taskSessionId, submissionScopeKey, insert, resourceDrafts, showToast, composerDraftStore]);
}
