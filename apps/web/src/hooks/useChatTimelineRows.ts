import { useLayoutEffect, useMemo, useRef } from "react";
import type { ChatMessage } from "../lib/app-models";
import { buildChatTimelineRows, type ChatTimelineRow } from "../lib/chat-timeline-rows";

type Timeline = { messages: ChatMessage[]; rows: ChatTimelineRow[] };

export function useChatTimelineRows(messages: ChatMessage[], showThinkingIndicator: boolean) {
  const committed = useRef<Timeline | null>(null);
  const rows = useMemo(() => {
    const previous = committed.current;
    const last = messages.at(-1);
    const row = previous?.rows.at(-1);
    // Only an ungrouped, unfinished assistant row can grow in place. New
    // questions, final answers, history loads and reordered outputs regroup.
    if (previous && !showThinkingIndicator && row?.type === "message" &&
        last?.role === "assistant" && !last.finalAnswer && !last.userQuestion &&
        row.message === previous.messages.at(-1) && row.message.role === "assistant" &&
        !row.message.finalAnswer && !row.message.userQuestion &&
        row.message.id === last.id && row.message.turnId === last.turnId &&
        previous.messages.length === messages.length &&
        messages.every((message, i) => i === messages.length - 1 || message === previous.messages[i])) {
      if (last === row.message) return previous.rows;
      const updated = previous.rows.slice();
      updated[updated.length - 1] = { ...row, message: last };
      return updated;
    }
    return buildChatTimelineRows(messages, { showThinkingIndicator });
  }, [messages, showThinkingIndicator]);
  useLayoutEffect(() => {
    committed.current = { messages, rows };
  }, [messages, rows]);
  return rows;
}
