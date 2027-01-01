import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { actionName, mcpStatus, type ActivityView } from "./activity-views";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { ChevronDown, ChevronRight, Cloud, HelpCircle, Monitor, type LucideIcon } from "../icons";
import { MemberAvatar } from "../navigation/MemberAvatar";
import { connectedAppIconUrl } from "../../lib/public-assets";
import { reachedScheduleLimit } from "./scheduleRowLogic";
import { formatScheduledRunAt, runStatusLabel } from "./scheduledWorkFormatting";
import { newestRunFirst, running, runGroup, statusTone, type ActivityRow } from "./activity-records";
import "./activity.css";

export function activityKind(row: ActivityRow) {
  if (row.source === "action") return "Action";
  if (row.source === "agentDefinition") return "Agent";
  if (actionName(row)) return "Action run";
  if (row.source === "inference") return "Model";
  if (row.source === "profile") return "Agent";
  if (row.source === "timer") return "Schedule";
  if (row.source === "worker" || row.source === "project" || row.source === "coordinator") return "Agent";
  return "Automation";
}

function targetIcon(target: string): LucideIcon {
  if (target === "Cloud") return Cloud;
  if (target === "This computer" || target === "Device") return Monitor;
  return HelpCircle;
}

dayjs.extend(relativeTime);
/** "in 3 hours" or "3 hours ago"; the full date is the hover title. */
function relative(value: string | null) {
  return value && dayjs(value).isValid() ? dayjs(value).fromNow() : "—";
}

export function ActivityTable({ rows, view, label, empty, selected, select }: {
  rows: ActivityRow[]; view: ActivityView; label: string; empty: ReactNode; selected: string | null; select(key: string): void;
}) {
  const actions = view === "actions";
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const children = new Map<string, ActivityRow[]>();
  const heads = new Map<string, ActivityRow>();
  const timers = new Set(rows.filter(row => row.source === "timer").map(row => row.key));
  const newestFirst = [...rows].sort(newestRunFirst);
  // An active action represents its history even if a newer invocation has
  // already finished. Keep unrelated running jobs individually visible.
  for (const row of newestFirst) {
    if (!running(row) || !actionName(row)) continue;
    const group = runGroup(row);
    if (group && !heads.has(group)) heads.set(group, row);
  }
  const grouped = newestFirst.filter(row => {
    const group = runGroup(row);
    const head = group ? heads.get(group) : undefined;
    if (head === row || (running(row) && !actionName(row))) return true;
    let parent: string | undefined;
    if (head) parent = head.key;
    else if (row.scheduleKey && row.source !== "timer" && timers.has(row.scheduleKey)) parent = row.scheduleKey;
    else if (group) heads.set(group, row);
    if (!parent) return true;
    const siblings = children.get(parent) ?? [];
    siblings.push(row);
    children.set(parent, siblings);
    return false;
  });
  // Running work first, then what runs next (soonest first), then recent activity (newest first), then definitions
  // that have not run, with paused schedules last.
  const tier = (row: ActivityRow) => running(row) ? 0 : row.source === "timer" ? (row.enabled && row.when ? 1 : 4) : row.when ? 2 : 3;
  const roots = grouped.map((row, order) => ({ row, order })).sort((a, b) => {
    const delta = tier(a.row) - tier(b.row);
    if (delta) return delta;
    if (tier(a.row) === 1) return (Date.parse(a.row.when ?? "") || 0) - (Date.parse(b.row.when ?? "") || 0);
    return a.order - b.order;
  }).map(item => item.row);
  const visible: ActivityRow[] = [];
  function appendVisible(row: ActivityRow) {
    visible.push(row);
    if (expanded.has(row.key)) children.get(row.key)?.forEach(appendVisible);
  }
  roots.forEach(appendVisible);
  const focused = useRef<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  useLayoutEffect(() => {
    if (document.activeElement === document.body && focused.current) buttons.current.get(focused.current)?.focus();
    focused.current = null;
  });
  if (!visible.length) return <div className="activity-empty">{empty}</div>;
  return <div className="activity-list" role="list" aria-label={label}>
    {visible.map((row, index) => {
      const name = actions ? actionName(row) || row.name : row.name;
      const runtime = row.source === "action" ? row.runtime : row.source === "profile" ? "Sandbox" : "Local agent";
      const childCount = children.get(row.key)?.length ?? 0;
      const nested = !roots.includes(row);
      const apps = [...new Map(row.operations?.map(op => [op.label, op])).values()];
      const lastRun = row.source === "timer" ? children.get(row.key)?.[0] : undefined;
      const dotStatus = lastRun && row.enabled !== false && !running(row) ? lastRun.status : row.status;
      const status = running(row) && row.source !== "inference" ? "Running" : runStatusLabel(dotStatus);
      const full = (value: string | null, zone?: string | null) => value ? formatScheduledRunAt(value, zone ?? null) : undefined;
      const finished = row.source === "timer" && row.item.kind === "hosted" && reachedScheduleLimit(row.item.row.schedule);
      const nextRun = row.source !== "timer" ? null : finished ? "Finished"
        : row.enabled ? row.when ? relative(row.when) : "No next run" : "Paused";
      const details = [activityKind(row), row.source === "inference" ? runStatusLabel(row.run.servingMode ?? "hosted") : null,
        row.source === "profile" && row.run.metadata?.source === "mcp" ? "MCP" : null,
        row.source === "profile" && row.run.metadata?.source === "automation" ? "Automation" : null,
        actions ? runtime : null,
        row.source === "action" && mcpStatus(row.action) === "Enabled" ? "MCP enabled" : null].filter(Boolean);
      const TargetIcon = targetIcon(row.target);
      const hostedModel = row.source === "inference";
      const showCallerDetails = hostedModel || row.source === "profile";
      const actor = hostedModel || row.source === "profile" ? row.actor : undefined;
      const statusDot = <span className="activity-dot" data-tone={statusTone(dotStatus)} role="img" aria-label={status} title={status} />;
      const targetAndHistory = <>
        <TargetIcon className="activity-target" size={14} role="img" aria-label={row.target} />
        {childCount > 0 && <button type="button" className="activity-children" aria-expanded={expanded.has(row.key)}
          aria-label={(expanded.has(row.key) ? "Hide " : "Show ") + childCount + (row.source === "inference" ? " model requests in " : " other runs of ") + row.name}
          title={childCount + (row.source === "inference" ? " model requests" : " other runs")}
          onClick={event => {
            event.stopPropagation();
            setExpanded(current => {
              const next = new Set(current);
              if (next.has(row.key)) next.delete(row.key);
              else next.add(row.key);
              return next;
            });
          }}>{expanded.has(row.key) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{childCount}</button>}
      </>;
      return <div key={row.key} role="listitem" className="activity-row" data-inference={hostedModel || undefined} data-profile-run={row.source === "profile" || undefined} data-selected={selected === row.key || undefined}
        data-nested={nested || undefined} onClick={() => select(row.key)}>
        {actor ? <span className="activity-caller">
          <span role="img" title={actor.label} aria-label={"Requested by " + actor.label}>
            <MemberAvatar member={actor} index={actor.index} />
          </span>
          {statusDot}
        </span> : statusDot}
        <div className="activity-main">
          <div className="activity-line">
            <button type="button" className="activity-select" aria-label={actor ? name + ", requested by " + actor.label : undefined} ref={node => {
              if (node) buttons.current.set(row.key, node);
              else {
                if (buttons.current.get(row.key) === document.activeElement) focused.current = row.key;
                buttons.current.delete(row.key);
              }
            }} onKeyDown={event => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              const next = visible[index + (event.key === "ArrowDown" ? 1 : -1)];
              if (next) buttons.current.get(next.key)?.focus();
            }} title={name}>{name}</button>
            {!showCallerDetails && targetAndHistory}
          </div>
          <div className="activity-sub">
            {details.map(detail => <span key={detail}>{detail}</span>)}
            {showCallerDetails && targetAndHistory}
            {apps.length > 0 && <button type="button" className="activity-apps" title={apps.map(app => app.label).join(", ")}
              aria-label={"Required operations for " + row.name + ", " + apps.map(app => app.label).join(", ")}
              onClick={event => { event.stopPropagation(); select("apps:" + row.key); }}>
              {apps.slice(0, 3).map(app => <img width={14} height={14} key={app.label} src={connectedAppIconUrl(app.app)} alt="" />)}
              {apps.length > 3 && <small>+{apps.length - 3}</small>}
            </button>}
          </div>
        </div>
        <span className="activity-when" title={row.source === "timer" ? [row.when && "Next: " + full(row.when, row.zone),
          lastRun?.when && "Last: " + full(lastRun.when, lastRun.zone)].filter(Boolean).join("\n") || undefined : full(row.when, row.zone)}>
          <span>{nextRun ?? (row.when ? relative(row.when) : "—")}</span>
          {lastRun?.when && <small>{relative(lastRun.when)}</small>}
        </span>
      </div>;
    })}
  </div>;
}
