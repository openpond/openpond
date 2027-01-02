import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { LiveEvent } from "openpond-sdk";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { ChevronDown, ChevronRight } from "../startup-icons";
import { LiveContext, type FeedQuery, type Workspace } from "./LiveWorkspace";
import { useLiveFeed } from "./useLiveFeed";
import { LiveActions, type Draft } from "./LiveActions";
import "./live.css";

const modes = [
  { value: "all", label: "All activity" },
  { value: "messages", label: "Messages" },
  { value: "agents", label: "Agents" },
  { value: "local", label: "Local" },
  { value: "tasks", label: "Tasks" },
] satisfies { value: "all" | NonNullable<FeedQuery["mode"]>; label: string }[];

function choices(items: LiveEvent[], workspace: Workspace, scope: string, ready: boolean) {
  const options = new Map<string, { label: string; shortLabel?: string }>();
  options.set("all", { label: "All sources" });
  if (ready) {
    for (const m of workspace.members) {
      if (m.userId !== workspace.actorId && !m.blocked) options.set("person:" + m.userId, { label: "Person / " + m.name });
    }
    for (const t of workspace.threads) {
      if (t.teamId === workspace.teamId && t.kind !== "dm")
        options.set("channel:" + t.id, { label: t.kind === "general" ? "#general" : "#" + (t.title || "Channel") });
    }
    for (const e of items) {
      const p = e.payload;
      if (!p) continue;
      if (e.channel && e.source === "chat") options.set("channel:" + e.channel, { label: p.destination });
      if (e.task) options.set("task:" + e.task, { label: "Task / " + p.destination, shortLabel: p.destination });
      if (e.agent && !options.has("agent:" + e.agent))
        options.set("agent:" + e.agent, { label: "Agent / " + p.author + " in " + p.destination, shortLabel: p.author });
    }
  }
  // A filter with no matching rows must not look like an unfiltered view.
  if (!options.has(scope)) options.set(scope, { label: "Selected " + scope.split(":")[0] });
  return Array.from(options, ([value, option]) => ({ value, ...option }));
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

function LocalQuestion({ event, workspace, busy }: { event: LiveEvent; workspace: Workspace; busy: boolean }) {
  const toast = useAppToast();
  const [available, setAvailable] = useState(false);
  const [opening, setOpening] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const request = new AbortController();
    void workspace.localSession(event, true, request.signal).catch(() => false).then(found => {
      if (!request.signal.aborted) setAvailable(found);
    });
    return () => request.abort();
  }, [workspace, event]);
  useEffect(() => () => pending.current?.abort(), []);

  async function open() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setOpening(true);
    try {
      const found = await workspace.localSession(event, false, request.signal);
      if (!request.signal.aborted && !found) {
        setAvailable(false);
        toast?.("The original question is no longer available here.", "error");
      }
    } catch {
      if (!request.signal.aborted) toast?.("Could not open the local thread.", "error");
    } finally {
      pending.current = null;
      setOpening(false);
    }
  }
  if (available) return <button type="button" disabled={busy || opening} onClick={() => void open()}>
    Open local thread
  </button>;
  return <p>On the computer that started this watch, open the thread in OpenPond
    or return to the original {event.actor === "codex" ? "Codex" : "Claude Code"} session.</p>;
}

function Feed({ workspace, visible }: { workspace: Workspace; visible: boolean }) {
  const toast = useAppToast();
  const [mode, setMode] = useState<FeedQuery["mode"]>();
  const [needs, setNeeds] = useState(false);
  const activeMode = mode ?? (needs ? "needs" : undefined);
  const [scope, setScope] = useState("all");
  const query = useMemo<FeedQuery>(() => {
    const [field, ...parts] = scope.split(":");
    return {
      ...(scope === "all" ? {} : { [field]: parts.join(":") }),
      mode: activeMode,
    };
  }, [scope, activeMode]);
  const feed = useLiveFeed(workspace, visible, query);
  const unfiltered = scope === "all" && !activeMode;
  const [expanded, setExpanded] = useState<{ id: string; ids: string[] }>();
  const drafts = useRef(new Map<string, Draft>());
  const [, updateDrafts] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const options = choices(feed.items, workspace, scope, feed.phase === "ready");
  const id = expanded?.id;
  // The server accepts one activity type. Needs me can further narrow that type.
  const matching = needs && mode ? feed.items.filter(e => e.needsMe) : feed.items;
  const latest = visibleRows(matching);
  const current = new Map(matching.map(e => [e.id, e]));
  const rows = expanded ? expanded.ids.map(key => current.get(key)).filter((e): e is LiveEvent => !!e) : latest;
  const visibleThreads = new Set(feed.items.map(item => item.thread));
  const eligibleIds = new Set(feed.items.map(item => item.id));
  const stale = feed.phase === "ready" ? [...drafts.current].filter(([key, draft]) =>
    (unfiltered || id === key) && !eligibleIds.has(key) && visibleThreads.has(draft.thread) && (draft.text || Object.keys(draft.answers).length)) : [];
  const added = expanded ? latest.filter(e => !expanded.ids.includes(e.id)).length : 0;

  useEffect(() => {
    // A filtered response omits unrelated drafts even when their targets are still valid.
    if (feed.phase === "ready" && unfiltered) {
      const visibleThreads = new Set(feed.items.map(item => item.thread));
      for (const [key, draft] of drafts.current) if (!visibleThreads.has(draft.thread)) drafts.current.delete(key);
    }
    if (feed.phase === "locked") {
      drafts.current.clear();
      setExpanded(undefined);
      setMode(undefined);
      setNeeds(false);
      setScope("all");
    }
  }, [feed.phase, feed.items, unfiltered]);
  function reset() {
    setExpanded(undefined);
    top.current?.scrollTo(0, 0);
  }
  return <section className="live-panel" aria-label="Live activity">
    <header>
      <DropdownSelect compact floating searchable label="Filter activity" options={options} value={scope}
        onChange={next => { reset(); setScope(next); }} disabled={feed.busy} />
      <DropdownSelect compact floating label="Activity type" options={modes} value={mode ?? "all"}
        disabled={feed.busy} onChange={next => {
          const type = modes.find(m => m.value === next)?.value;
          reset();
          setMode(type === "all" ? undefined : type);
        }} />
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
              <span dir="auto">{!event.channel && event.source === "chat" ? "Direct message" + (author === destination ? "" : " with " + destination) : destination}</span>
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
            {event.source === "local" && event.type === "agent.question" && event.actions.includes("open") &&
              <LocalQuestion key={event.ref} workspace={workspace} event={event} busy={feed.busy} />}
            {event.source !== "local" && (event.source === "chat" || p?.url) && event.actions.some(a => a === "open" || a === "review") &&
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
