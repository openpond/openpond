import {
  TeamChatEventSchema,
  type TeamChatEvent,
  type TeamChatRealtimeSession,
} from "@openpond/contracts";
import {
  openManagedEventSocket,
  type ManagedEventSocketOptions,
  type ManagedEventWebSocketFactory,
} from "./managed-event-websocket";

export type TeamChatRealtimeHandle = {
  close(): void;
};

export function openTeamChatRealtime(
  input: {
    session: TeamChatRealtimeSession;
    threadIds: string[];
    onEvent: (event: TeamChatEvent) => void;
    onReady?: () => void;
    onError?: (error: unknown) => void;
  },
  webSocketFactory?: ManagedEventWebSocketFactory,
  options?: ManagedEventSocketOptions,
): TeamChatRealtimeHandle {
  const channels = [
    `/team-chat/users/${input.session.userId}/${input.session.teamId}`,
    ...Array.from(new Set(input.threadIds)).map((threadId) => `/team-chat/threads/${threadId}`),
  ];
  return openManagedEventSocket(
    {
      realtimeUrl: input.session.realtimeUrl,
      httpUrl: input.session.httpUrl,
      authorizationToken: input.session.token,
      channels,
      onEvent: (value) => {
        if (
          value &&
          typeof value === "object" &&
          "type" in value &&
          value.type === "tasks.updated" &&
          "teamId" in value &&
          value.teamId === input.session.teamId
        ) {
          window.dispatchEvent(new CustomEvent("openpond:tasks-updated", { detail: input.session.teamId }));
          return;
        }
        const parsed = TeamChatEventSchema.safeParse(value);
        if (parsed.success) input.onEvent(parsed.data);
      },
      onReady: input.onReady,
      onError: input.onError,
    },
    webSocketFactory,
    options,
  );
}
