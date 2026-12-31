import { useEffect, useRef, useState } from "react";
import { useErrorToast } from "../../app/AppToastContext";
import { teamChatThreadTitle } from "../../lib/team-chat-thread";
import type { MainPaneProps } from "../app-shell/main-pane-types";
import { DropdownSelect } from "../DropdownSelect";
import { MessageSquare } from "../icons";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { MemberAvatar, orderTeamMembers } from "../navigation/MemberAvatar";
import type { TeamChatViewProps } from "../team-chat/TeamChatView";

type OverviewProps = Pick<TeamChatViewProps,
  "teamId" | "currentUserId" | "members" | "threads" | "busy" | "loading" | "error" |
  "onOpenDm" | "onSelectThread" | "onRetryLoad"
>;

function TeamWorkspacePicker({ organizations, selectedTeamId, onSelectTeam }: MainPaneProps["teamWorkspace"]) {
  const [switching, setSwitching] = useState(false);
  const selected = selectedTeamId ?? "";
  return (
    <DropdownSelect
      label="Workspace"
      value={selected}
      disabled={switching}
      floating
      topLayer
      options={[
        { value: "", label: "Personal" },
        ...(selected && !organizations.some(team => team.teamId === selected)
          ? [{ value: selected, label: "Selected workspace unavailable", disabled: true }] : []),
        ...organizations.map(team => ({ value: team.teamId, label: team.displayName })),
      ]}
      onChange={async id => {
        if (id === selected) return;
        setSwitching(true);
        try {
          await onSelectTeam(id || null);
        } catch {
          // The app reports failed workspace changes and keeps the previous selection.
        } finally {
          setSwitching(false);
        }
      }}
    />
  );
}

export default function TeamOverview({ workspace, ...props }: OverviewProps & { workspace: MainPaneProps["teamWorkspace"] }) {
  return (
    <div className="team-overview">
      <TeamWorkspacePicker {...workspace} />
      {props.teamId ? <TeamActivity {...props} /> : <p>Choose a shared workspace to see people, messages and tasks.</p>}
    </div>
  );
}

function TeamActivity({
  teamId, currentUserId, members, threads, busy, loading, error, onOpenDm, onSelectThread, onRetryLoad,
}: OverviewProps) {
  useErrorToast(error);
  const [expanded, setExpanded] = useState(false);
  const selection = useRef(0);
  useEffect(() => () => { selection.current++; }, [teamId, currentUserId]);
  const people = orderTeamMembers(members.filter(member => !member.blocked), currentUserId);
  const byId = new Map(people.map(person => [person.userId, person]));
  const recent = threads
    .filter(thread => thread.teamId === teamId && !thread.archivedAt && thread.lastMessage && !thread.lastMessage.deletedAt)
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .slice(0, 5);

  // Wait for the intended conversation before making Messages visible.
  // Opening a new DM must not acknowledge the previously selected thread.
  async function openMessages(select: () => Promise<unknown>) {
    const request = ++selection.current;
    if (await select() === null) return;
    await navigateDesktopRoute({ kind: "view", view: "team" }, "push", () => request === selection.current);
  }

  return (
    <>
      {error && <button type="button" onClick={() => void onRetryLoad()}>Retry loading team</button>}
      <section aria-label="People">
        <header>
          <h3>People</h3>
          {people.length > 5 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show fewer" : `View all (${people.length})`}
          </button>}
        </header>
        {people.length === 0 && !error && <p>{loading ? "Loading people…" : "No people to show"}</p>}
        {(expanded ? people : people.slice(0, 5)).map((member, index) => {
          const name = member.name || member.handle || "Team member";
          const profile = <>
            <MemberAvatar member={member} index={index} />
            <span className="team-overview-text">{name}</span>
          </>;
          return member.userId === currentUserId
            ? <div className="team-overview-row" key={member.userId}>{profile}<small>You</small></div>
            : <button key={member.userId} type="button" className="team-overview-row" aria-label={`Message ${name}`}
                disabled={busy} onClick={() => void openMessages(() => onOpenDm(member.userId))}>
                {profile}<MessageSquare size={14} aria-hidden />
              </button>;
        })}
      </section>
      <section aria-label="Recent activity">
        <h3>Recent activity</h3>
        {recent.length === 0 && !error && <p>{loading ? "Loading activity…" : "No recent messages"}</p>}
        {recent.map((thread, index) => {
          const message = thread.lastMessage!;
          const author = message.authorUserId && byId.get(message.authorUserId);
          const title = teamChatThreadTitle(thread, currentUserId);
          return (
            <button key={thread.id} type="button" className="team-overview-row" disabled={busy}
              onClick={() => void openMessages(() => onSelectThread(thread.id))}>
              {author ? <MemberAvatar member={author} index={index} /> : <MessageSquare size={16} aria-hidden />}
              <span className="team-overview-text">
                {title}
                <small>{message.body.trim().slice(0, 160) || (message.attachments.length ? "Attachment" : "Message")}</small>
              </span>
              {thread.unreadCount > 0 && <strong aria-label={`${thread.unreadCount} unread`}>{thread.unreadCount}</strong>}
            </button>
          );
        })}
      </section>
    </>
  );
}
