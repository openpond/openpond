import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { LiveEvent } from "openpond-sdk";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { ChevronDown, ChevronRight } from "../startup-icons";
import { LiveContext, type Workspace } from "./LiveWorkspace";
import { useLiveFeed } from "./useLiveFeed";
import { LiveActions, type Draft } from "./LiveActions";
import "./live.css";

const modes = [
  { value: "all", label: "All activity" },
  { value: "messages", label: "Messages" },
  { value: "agents", label: "Agents" },
  { value: "local", label: "Local" },
  { value: "tasks", label: "Tasks" },
];

function filter(items: LiveEvent[], mode: string, needs: boolean, actorId: string) {
  return items.filter(e => (!needs || e.needsMe) && (
    mode === "all" || (mode === "messages" && ["chat", "inbox"].includes(e.source)) ||
    (mode === "agents" && (e.agent || e.source === "cloud" || e.source === "local")) ||
    (mode === "tasks" && e.source === "task") || (mode === "local" && e.source === "local") ||
    (e.channel && mode === "channel:" + e.channel) || (e.agent && mode === "agent:" + e.agent) ||
    (e.task && mode === "task:" + e.task) || (e.source === "chat" && !e.channel && !e.agent &&
      mode === "person:" + (e.actor === actorId ? e.addressed?.[0] : e.actor))
  ));
}

function choices(items: LiveEvent[], actorId: string) {
  const options = new Map<string, string>();
  for (const e of items) {
    const p = e.payload;
    if (!p) continue;
    if (e.channel) options.set("channel:" + e.channel, p.destination);
    if (e.task) options.set("task:" + e.task, "Task / " + p.destination);
    if (e.agent) options.set("agent:" + e.agent, "Agent / " + p.author + " in " + p.destination);
    const peer = e.actor === actorId ? e.addressed?.[0] : e.actor;
    if (peer && e.source === "chat" && !e.agent && !e.channel) options.set("person:" + peer, "DM / " + p.destination);
  }
  return [...modes, ...Array.from(options, ([value, label]) => ({ value, label }))];
}

// Coalesce only progress for the same publisher. Questions and messages retain
// their own targets and can always be answered independently.
function visibleRows(items: LiveEvent[]) {
  const seen = new Set<string>();
  return items.filter(e => {
    if (e.type !== "agent.progress") return true;
    if (seen.has(e.thread)) return false;
    seen.add(e.thread);
    return true;
  });
}

function Feed({ workspace, visible }: { workspace: Workspace; visible: boolean }) {
  const feed = useLiveFeed(workspace, visible);
  const toast = useAppToast();
  const [mode, setMode] = useState("all");
  const [needs, setNeeds] = useState(false);
  const [expanded, setExpanded] = useState<{ id: string; ids: string[] }>();
  const drafts = useRef(new Map<string, Draft>());
  const [, updateDrafts] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const options = useMemo(() => choices(feed.items, workspace.actorId), [feed.items, workspace.actorId]);
  const id = expanded?.id;
  const matching = filter(feed.items, mode, needs, workspace.actorId);
  const latest = visibleRows(matching);
  const current = new Map(matching.map(e => [e.id, e]));
  const rows = expanded ? expanded.ids.map(key => current.get(key)).filter((e): e is LiveEvent => !!e) : latest;
  const visibleThreads = new Set(feed.items.map(item => item.thread));
  const eligibleIds = new Set(feed.items.map(item => item.id));
  const stale = feed.phase === "ready" ? [...drafts.current].filter(([key, draft]) =>
    !eligibleIds.has(key) && visibleThreads.has(draft.thread) && (draft.text || Object.keys(draft.answers).length)) : [];
  const added = expanded ? latest.filter(e => !expanded.ids.includes(e.id)).length : 0;

  useEffect(() => {
    if (feed.phase === "ready") {
      const visibleThreads = new Set(feed.items.map(item => item.thread));
      for (const [key, draft] of drafts.current) if (!visibleThreads.has(draft.thread)) drafts.current.delete(key);
    }
    if (feed.phase === "locked") {
      drafts.current.clear();
      setExpanded(undefined);
      setMode("all");
    }
  }, [feed.phase, feed.items]);
  function reset() {
    setExpanded(undefined);
    top.current?.scrollTo(0, 0);
  }
  return <section className="live-panel" aria-label="Live activity">
    <header>
      <DropdownSelect compact floating searchable label="Filter activity" options={options} value={mode}
        onChange={next => { reset(); setMode(next); }} disabled={feed.busy} />
      <button type="button" aria-pressed={needs} disabled={feed.busy}
        onClick={() => { reset(); setNeeds(!needs); }}>Needs me</button>
    </header>
    <div className="live-scope">
      <span>{workspace.name}</span>
      {feed.phase === "ready" && expanded && (added > 0 || !current.has(expanded.id)) &&
        <button className="live-changes" disabled={feed.busy} onClick={reset}>
          {current.has(expanded.id) ? "New updates (" + added + ")" : "Item changed. Show latest"}
        </button>}
      <span role="status">{feed.phase === "ready" ? "Connected" : feed.phase === "offline" ? "Offline" :
        feed.phase === "locked" ? "Access required" : "Connecting"}</span>
      {(feed.phase === "offline" || feed.phase === "locked") && <button onClick={feed.retry}>Reconnect</button>}
    </div>
    <div className="live-list" ref={top}>
      {stale.map(([key, draft]) => <article key={key} className="live-expanded">
        <p>Target changed. Your draft can only be copied.</p>
        <textarea aria-label="Unsent draft" readOnly
          value={[draft.text, ...Object.values(draft.answers).flat()].filter(Boolean).join("\n")} />
        <button onClick={() => { drafts.current.delete(key); if (id === key) setExpanded(undefined); updateDrafts(n => n + 1); }}>Discard</button>
      </article>)}
      {!rows.length && feed.phase === "ready" && !expanded &&
        <p>{needs ? "Nothing needs your attention." : "No activity matches this view."}</p>}
      {rows.map(event => {
        const p = event.payload;
        const open = event.id === id;
        const author = p?.author || event.actor;
        const destination = p?.destination || event.thread;
        const time = new Date(event.at);
        const Chevron = open ? ChevronDown : ChevronRight;
        const history = open ? rows.filter(e => e.id !== id && e.thread === event.thread &&
          e.source === event.source && e.type !== "conversation.created").slice(0, 3).reverse() : [];
        return <article key={event.id} className={open ? "is-open" : undefined}>
          <button className="live-summary" aria-expanded={open} disabled={feed.busy}
            onClick={() => setExpanded(open ? undefined : { id: event.id, ids: rows.map(e => e.id) })}>
            <Chevron size={14} />
            <span><strong dir="auto">{author}</strong>
              <span dir="auto">{!event.channel && event.source === "chat" ? "Direct message" + (author === destination ? "" : " to " + destination) : destination}</span>
              <span dir="auto" className="live-preview">{p?.summary || event.type}</span>
            </span>
            <small><time dateTime={event.at} title={time.toLocaleString()}>
              {time.toDateString() === new Date().toDateString()
                ? time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                : time.toLocaleDateString([], { month: "short", day: "numeric" })}
            </time>{event.needsMe && <b>Needs me</b>}</small>
          </button>
          {open && <div className="live-expanded">
            {p?.body && <p dir="auto">{p.body}</p>}
            {p?.file && <p>File / {p.file.name}</p>}
            {p?.participants?.length ? <p>With {p.participants.join(", ")}</p> : null}
            {p?.status && <p>Status / {p.status}</p>}
            <LiveActions key={feed.generation} event={event} drafts={drafts.current} act={feed.act} busy={feed.busy} />
            {(event.source === "chat" || p?.url) && event.actions.some(a => a === "open" || a === "review") &&
              <button disabled={feed.busy} onClick={() => void workspace.open(event).catch(() =>
                toast?.("Could not open the linked item.", "error"))}>
                {event.source === "chat" ? "Open thread" : event.actions.includes("review") ? "Open review" : "Open in browser"}
              </button>}
            {history.length > 0 && <details><summary>Recent activity</summary>
              {history.map(e => <p key={e.id}><strong>{e.payload?.author}</strong> {e.payload?.summary}</p>)}
            </details>}
          </div>}
        </article>;
      })}
    </div>
  </section>;
}

export default function LivePanel({ visible }: { visible: boolean }) {
  const workspace = useContext(LiveContext);
  return workspace ? <Feed key={workspace.key} workspace={workspace} visible={visible} />
    : <p className="live-signin">Choose a signed-in workspace in Settings to see Live activity.</p>;
}
