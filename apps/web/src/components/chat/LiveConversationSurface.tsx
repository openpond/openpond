import { useMemo, type ComponentProps } from "react";
import { useRuntimeEventSession } from "../../hooks/useRuntimeEventSession";
import { IncrementalChatProjector } from "../../lib/incremental-chat-projector";
import { mergeRuntimeEventLists } from "../../lib/runtime-event-lists";
import { appendPendingUserChatMessage } from "../../lib/pending-chat-messages";
import { shouldShowThinkingIndicator } from "../../lib/chat-timeline-rows";
import type { MainPaneProps } from "../app-shell/main-pane-types";
import { ConversationSurface } from "./ConversationSurface";

export type ConversationStream = Pick<MainPaneProps, "runtimeEventStore" | "runtimeEvents" | "pendingUserMessage"> & {
  liveSessionId: string | null;
};

/** Subscribe below the shell and composer. The shell owns expanded history and
 * pending submissions, while the event store owns the current streaming tail. */
export function LiveConversationSurface({ stream, scroll, ...props }:
  ComponentProps<typeof ConversationSurface> & { stream: ConversationStream }) {
  const { runtimeEventStore, runtimeEvents, pendingUserMessage, liveSessionId } = stream;
  const sessionId = scroll.turnRunning && scroll.view === "chat" ? liveSessionId : null;
  const { events } = useRuntimeEventSession(runtimeEventStore, sessionId);
  const projector = useMemo(() => new IncrementalChatProjector(), [sessionId, runtimeEventStore]);
  const messages = useMemo(() => {
    if (!sessionId || !events.length) return scroll.chatMessages;
    // Normally the store contains the entire window. Only merge when the
    // user has loaded earlier pages or the live window rolled past them.
    const containsHistory = runtimeEvents.length <= events.length &&
      runtimeEvents.every((event, index) => event === events[index]);
    const timeline = containsHistory ? events : mergeRuntimeEventLists(runtimeEvents, events);
    return appendPendingUserChatMessage(projector.project(timeline), pendingUserMessage);
  }, [sessionId, events, runtimeEvents, pendingUserMessage, projector, scroll.chatMessages]);
  return <ConversationSurface {...props} scroll={{ ...scroll, chatMessages: messages,
    showThinkingIndicator: Boolean(sessionId && !scroll.pendingApproval)
      ? shouldShowThinkingIndicator(messages) : scroll.showThinkingIndicator }} />;
}
