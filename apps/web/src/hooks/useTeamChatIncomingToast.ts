import { navigateDesktopRoute } from "../components/labs/lab-primary-tab-state";
import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { ShowAppToast } from "../app/app-state";
import type { AppView } from "../lib/app-models";
import { teamThreadLogId, type TeamChatIncomingNotification, type TeamFileTarget } from "../lib/team-chat-notifications";

export function useTeamChatIncomingToast(input: {
  scope: string;
  notification: TeamChatIncomingNotification | null;
  dismiss: (eventId: number) => void;
  selectThread: (threadId: string, file?: TeamFileTarget) => Promise<void>;
  setView: Dispatch<SetStateAction<AppView>>;
  showToast: ShowAppToast;
}) {
  const seenFiles = useRef(new Set<string>());
  const scopeRef = useRef(input.scope);
  scopeRef.current = input.scope;
  useEffect(() => {
    if (!input.notification) return;
    const { eventId, threadId, title, body, file } = input.notification;
    const scope = input.scope;
    const isCurrent = () => scopeRef.current === scope;
    const key = file ? `team-file:${scope}:${file.messageId}` : `team:${scope}:${eventId}`;
    if (file) {
      const seen = seenFiles.current;
      const reading = document.hasFocus() && document.visibilityState === "visible" &&
        document.getElementById(teamThreadLogId(threadId))?.checkVisibility();
      const duplicate = seen.has(key);
      seen.add(key);
      if (seen.size > 500) seen.delete(seen.values().next().value!);
      if (reading || duplicate) {
        input.dismiss(eventId);
        return;
      }
    }
    input.showToast(title, "info", {
      title: "New message", detail: body, kind: "team",
      dedupeKey: key, actionLabel: file ? "View" : "Open thread",
      onAction: async () => {
        if (!await navigateDesktopRoute({ kind: "view", view: "team" }, "push", isCurrent)) return false;
        if (!isCurrent()) return false;
        await input.selectThread(threadId, file);
        if (!isCurrent()) return false;
        input.setView("team");
        return true;
      },
    });
    input.dismiss(eventId);
  }, [
    input.scope,
    input.dismiss,
    input.notification,
    input.selectThread,
    input.setView,
    input.showToast,
  ]);
}
