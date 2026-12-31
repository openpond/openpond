import { useLayoutEffect, useRef, useState } from "react";
import type { TeamChatThread } from "@openpond/contracts";
import { teamChatThreadTitle } from "../../lib/team-chat-thread";
import { ListChecks, MessageSquare, PanelLeft } from "../icons";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { openTask, useTeamTasks } from "./TeamTasks";
import type { TeamChatViewProps } from "./TeamChatView";

type DirectoryProps = Pick<TeamChatViewProps,
  "threads" | "selectedThreadId" | "members" | "currentUserId" | "onSelectThread" | "onOpenDm" | "busy"
>;

function DirectoryAvatar({ name, image }: { name: string; image?: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (image && image !== failed) {
    return <img src={image} alt="" referrerPolicy="no-referrer" onError={() => setFailed(image)} />;
  }
  return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
}

export function TeamDirectory(props: DirectoryProps & { tasksActive: boolean }) {
  const tasks = useTeamTasks();
  const board = tasks?.board;
  const count = board?.tasks.filter(task => task.assigneeId === board.userId && openTask(task)).length ?? 0;
  const sidebar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [narrow, setNarrow] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const expanded = narrow ? drawer : !collapsed;
  const label = expanded ? "Collapse team sidebar" : "Expand team sidebar";

  useLayoutEffect(() => {
    const panel = sidebar.current?.parentElement;
    if (!panel) return;
    const resize = new ResizeObserver(([entry]) => {
      const narrow = entry.contentRect.width <= 600;
      setNarrow(narrow);
      if (!narrow) setDrawer(false);
    });
    resize.observe(panel);
    return () => resize.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!drawer) return;
    const dismiss = (event: PointerEvent | FocusEvent) => {
      if (!sidebar.current?.contains(event.target as Node)) setDrawer(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [drawer]);

  const threads = props.threads.filter(thread => !thread.archivedAt);
  const images = new Map(props.members.map(member => [member.userId, member.image]));
  const direct = threads.filter(thread => thread.kind === "dm");
  const contacts = new Set(direct.flatMap(thread => thread.participants.map(person => person.userId)));
  const people = props.members.filter(member => member.userId !== props.currentUserId && !contacts.has(member.userId));

  async function openConversation(select: () => void) {
    setDrawer(false);
    if (props.tasksActive && !await navigateDesktopRoute({ kind: "view", view: "team" }, "push", tasks?.current)) return;
    select();
  }

  function threadButton(thread: TeamChatThread) {
    const title = teamChatThreadTitle(thread, props.currentUserId);
    const channel = thread.kind === "channel" || thread.kind === "general";
    return (
      <button type="button" key={thread.id} title={title} aria-label={title}
        aria-description={thread.unreadCount ? thread.unreadCount + " unread" : undefined}
        aria-current={(!props.tasksActive && thread.id === props.selectedThreadId) || undefined} disabled={props.busy}
        onClick={() => void openConversation(() => {
          if (thread.id !== props.selectedThreadId) void props.onSelectThread(thread.id);
        })}>
        <span className="team-directory-mark" aria-hidden>
          {channel ? "#" : thread.kind === "dm" ? <DirectoryAvatar name={title}
            image={images.get(thread.participants.find(p => p.userId !== props.currentUserId)?.userId ?? "")} /> : <MessageSquare size={14} />}
        </span>
        {expanded && <span className="team-directory-name">{channel ? title.replace(/^#\s*/, "") : title}</span>}
        {thread.unreadCount > 0 && <b aria-hidden>{expanded ? thread.unreadCount : null}</b>}
      </button>
    );
  }

  return (
    <nav ref={sidebar} className="team-directory" data-expanded={expanded} data-narrow={narrow}
      aria-label="Team navigation" onKeyDown={event => {
        if (event.key === "Escape" && drawer) {
          event.stopPropagation();
          setDrawer(false);
          toggle.current?.focus();
        }
      }}>
      <div className="team-directory-content">
        <header>
          <button ref={toggle} type="button" aria-label={label} title={label} aria-expanded={expanded}
            onClick={() => narrow ? setDrawer(!drawer) : setCollapsed(!collapsed)}>
            <PanelLeft size={16} aria-hidden />
          </button>
          {expanded && <h3>Team</h3>}
        </header>
        <div className="team-directory-list">
          {tasks && (
            <button type="button" title="My tasks" aria-label="My tasks"
              aria-description={count ? count + " open tasks" : undefined}
              aria-current={props.tasksActive || undefined}
              onClick={() => {
                setDrawer(false);
                tasks.open({ kind: "tasks" });
              }}>
              <span className="team-directory-mark" aria-hidden><ListChecks size={16} /></span>
              {expanded && <span className="team-directory-name">My tasks</span>}
              {count > 0 && <b aria-hidden>{expanded ? count : null}</b>}
            </button>
          )}
          {threads.filter(thread => thread.kind !== "dm").map(threadButton)}
          {expanded ? <h3>Direct messages</h3> : <hr />}
          {direct.map(threadButton)}
          {people.map(member => {
            const name = member.name || member.handle || "Team member";
            return (
              <button type="button" key={member.userId} disabled={props.busy} title={name} aria-label={name}
                onClick={() => void openConversation(() => props.onOpenDm(member.userId))}>
                <span className="team-directory-mark" aria-hidden><DirectoryAvatar name={name} image={member.image} /></span>
                {expanded && <span className="team-directory-name">{name}</span>}
              </button>
            );
          })}
          {expanded && !people.length && !direct.length && <small>No other members</small>}
        </div>
      </div>
    </nav>
  );
}
