import { TaskShortcut } from "./TeamTasks";
import { useLayoutEffect, useRef, useState } from "react";
import type { TeamChatThread } from "@openpond/contracts";
import { teamChatThreadTitle } from "../../lib/team-chat-thread";
import { MessageSquare, PanelLeft } from "../icons";
import type { TeamChatViewProps } from "./TeamChatView";

type DirectoryProps = Pick<TeamChatViewProps,
  "threads" | "selectedThreadId" | "members" | "currentUserId" | "onSelectThread" | "onOpenDm" | "busy"
>;

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
}

export function TeamDirectory(props: DirectoryProps) {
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
  const direct = threads.filter(thread => thread.kind === "dm");
  const contacts = new Set(direct.flatMap(thread => thread.participants.map(person => person.userId)));
  const people = props.members.filter(member => member.userId !== props.currentUserId && !contacts.has(member.userId));

  function threadButton(thread: TeamChatThread) {
    const title = teamChatThreadTitle(thread, props.currentUserId);
    const channel = thread.kind === "channel" || thread.kind === "general";
    return (
      <button type="button" key={thread.id} title={title} aria-label={title}
        aria-description={thread.unreadCount ? thread.unreadCount + " unread" : undefined}
        aria-current={thread.id === props.selectedThreadId || undefined} disabled={props.busy}
        onClick={() => {
          setDrawer(false);
          if (thread.id !== props.selectedThreadId) void props.onSelectThread(thread.id);
        }}>
        <span className="team-directory-mark" aria-hidden>
          {channel ? "#" : thread.kind === "dm" ? initials(title) : <MessageSquare size={14} />}
        </span>
        {expanded && <span className="team-directory-name">{channel ? title.replace(/^#\s*/, "") : title}</span>}
        {thread.unreadCount > 0 && <b aria-hidden>{expanded ? thread.unreadCount : null}</b>}
      </button>
    );
  }

  return (
    <nav ref={sidebar} className="team-directory" data-expanded={expanded} data-narrow={narrow}
      aria-label="Team conversations" onKeyDown={event => {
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
          {expanded && <h3>Threads</h3>}
        </header>
        <div className="team-directory-list">
          <TaskShortcut expanded={expanded} dismiss={()=>setDrawer(false)} />
          {threads.filter(thread => thread.kind !== "dm").map(threadButton)}
          {expanded ? <h3>Direct messages</h3> : <hr />}
          {direct.map(threadButton)}
          {people.map(member => {
            const name = member.name || member.handle || "Team member";
            return (
              <button type="button" key={member.userId} disabled={props.busy} title={name} aria-label={name}
                onClick={() => { setDrawer(false); void props.onOpenDm(member.userId); }}>
                <span className="team-directory-mark" aria-hidden>{initials(name)}</span>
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
