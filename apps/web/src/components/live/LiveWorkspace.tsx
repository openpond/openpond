import { createContext, useMemo, type ReactNode } from "react";
import type { LiveCommand, LiveEvent, LiveInspection, LiveQuery } from "openpond-sdk";
import type { AppPrimaryRuntime } from "../../app/useAppPrimaryRuntime";
import { apiFetch } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import type { TeamMessageTarget } from "../../lib/team-chat-notifications";

export type FeedQuery = Pick<LiveQuery, "mode" | "person" | "channel" | "task" | "agent">;
export type Workspace = {
  key: string;
  name: string;
  teamId: string;
  actorId: string;
  members: AppPrimaryRuntime["teamChat"]["members"];
  threads: AppPrimaryRuntime["teamChat"]["threads"];
  request<T>(signal: AbortSignal, input: { command: LiveCommand | LiveInspection } | { query: FeedQuery }): Promise<T>;
  open(event: LiveEvent): Promise<void>;
};

export const LiveContext = createContext<Workspace | null>(null);

export function LiveWorkspace({ children, primary, openThread }: {
  children: ReactNode;
  primary: Pick<AppPrimaryRuntime, "connection" | "accountScopeKey" | "teamChatTeamId" |
    "personalTaskWorkspaceId" | "teamChatOrganization" | "teamChat" | "account">;
  openThread(id: string, target?: TeamMessageTarget): Promise<void>;
}) {
  const { account, connection, accountScopeKey, teamChatTeamId, personalTaskWorkspaceId } = primary;
  const { members, threads } = primary.teamChat;
  const teamId = teamChatTeamId ?? personalTaskWorkspaceId;
  const name = primary.teamChatOrganization?.displayName ?? "Personal";
  const actorId = account?.state === "signed_in" && account.profile?.id;
  const audience = account?.apiBaseUrl;
  const handle = account?.activeProfile?.handle;
  const base = account?.baseUrl;
  const value = useMemo<Workspace | null>(() => {
    if (!teamId || !actorId || !connection || !audience || !handle) return null;
    const scope = { actorId, teamId, audience, handle };
    return {
      name, actorId, teamId, members, threads,
      key: JSON.stringify([connectionQueryScope(connection), accountScopeKey, scope]),
      request: (signal, input) => apiFetch(connection, "/v1/team-chat/live", {
        body: JSON.stringify({ ...scope, ...input }), method: "POST", signal, cache: "no-store",
      }),
      async open(event) {
        if (event.scope !== teamId) return;
        const payload = event.payload;
        if (event.source === "chat") {
          const sequence = payload?.sequence;
          return openThread(event.thread, sequence === undefined ? undefined
            : { messageId: event.causedBy ?? event.ref, sequence, attachmentId: payload?.file?.id });
        }
        const origin = base && URL.parse(base);
        const url = origin && payload?.url && URL.parse(payload.url, origin.origin);
        if (!url || !origin || origin.protocol !== "https:" || url.origin !== origin.origin ||
            url.username || url.password) throw new Error("This item cannot be opened.");
        if (window.openpond?.browser?.openExternal) {
          const result = await window.openpond.browser.openExternal({ conversationId: "live", url: url.href });
          if (!result.ok) throw new Error("Could not open this item.");
        } else window.open(url.href, "_blank", "noopener,noreferrer");
      },
    };
  }, [actorId, audience, base, accountScopeKey, connection, teamId, handle, name, openThread, members, threads]);
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
