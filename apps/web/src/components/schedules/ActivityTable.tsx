import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "../icons";
import { connectedAppIconUrl } from "../../lib/public-assets";
import { formatScheduledRunAt, runStatusLabel } from "./scheduledWorkFormatting";
import { running, type ActivityRow } from "./activity-records";
import "./activity.css";

export function activityKind(row: ActivityRow) {
  if (row.source === "model") return "Model";
  if (row.source === "profile") return "Agent";
  if (row.source === "timer") return "Schedule";
  if (row.source === "worker" || row.source === "project" || row.source === "coordinator") return "Agent";
  return "Automation";
}

function time(row: ActivityRow) {
  if (row.source === "timer" && !row.enabled) return "Paused";
  if (!row.when || !Number.isFinite(Date.parse(row.when))) return "—";
  try {
    return new Date(row.when).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      timeZone: row.zone ?? undefined });
  } catch { return formatScheduledRunAt(row.when, null); }
}

export function ActivityTable({ rows, scheduled, selected, select }: {
  rows: ActivityRow[]; scheduled: boolean; selected: string | null; select(key: string): void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const keys = new Set(rows.map(row => row.key));
  const children = new Map<string, ActivityRow[]>();
  const roots = rows.filter(row => {
    if (row.source !== "model" || !row.parentKey || !keys.has(row.parentKey)) return true;
    const siblings = children.get(row.parentKey) ?? [];
    siblings.push(row);
    children.set(row.parentKey, siblings);
    return false;
  });
  const visible = roots.flatMap(row => expanded.has(row.key) ? [row, ...children.get(row.key) ?? []] : [row]);
  const focused = useRef<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  useLayoutEffect(() => {
    if (document.activeElement === document.body && focused.current) buttons.current.get(focused.current)?.focus();
    focused.current = null;
  });
  return <div className="evaluation-table-scroll evaluation-table-frame dock-collection-frame activity-frame">
    <table className="training-data-table evaluation-workspace-table activity-table" aria-label={scheduled ? "Scheduled" : "All activity"}>
      <thead><tr>
        <th scope="col">Name</th>
        {!scheduled && <th scope="col">Kind</th>}
        <th scope="col">{scheduled ? "Runs on" : "Target"}</th>
        <th scope="col">{scheduled ? "Last run" : "Status"}</th>
        <th scope="col">{scheduled ? "Next run" : "When"}</th>
      </tr></thead>
      <tbody>{visible.map((row, index) => {
        const childCount = children.get(row.key)?.length ?? 0;
        const nested = row.source === "model" && row.parentKey && keys.has(row.parentKey);
        const apps = [...new Map(row.operations?.map(op => [op.label, op])).values()];
        const status = running(row) ? "Running" : runStatusLabel(row.status);
        const date = time(row);
        return <tr key={row.key} data-selected={selected === row.key || undefined} onClick={() => select(row.key)}>
          <td><div className="activity-name" data-nested={nested || undefined}>
            {childCount > 0 && <button type="button" className="activity-children" aria-expanded={expanded.has(row.key)}
              aria-label={childCount + " model requests in " + row.name} onClick={event => {
                event.stopPropagation();
                setExpanded(current => {
                  const next = new Set(current);
                  if (next.has(row.key)) next.delete(row.key);
                  else next.add(row.key);
                  return next;
                });
              }}>{expanded.has(row.key) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{childCount}</button>}
            {scheduled || apps.length ? <span className="activity-apps">
              {apps.length > 0 && <button type="button" title={apps.map(app => app.label).join(", ")}
                aria-label={"Required operations for " + row.name + ", " + apps.map(app => app.label).join(", ")}
                onClick={event => { event.stopPropagation(); select("apps:" + row.key); }}>
                {apps.slice(0, 3).map(app => <img width={16} height={16} key={app.label} src={connectedAppIconUrl(app.app)} alt="" />)}
                {apps.length > 3 && <small>+{apps.length - 3}</small>}
              </button>}
            </span> : null}
            <button type="button" className="activity-select" ref={node => {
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
            }} title={row.name}>{row.name}</button>
          </div></td>
          {!scheduled && <td>{activityKind(row)}</td>}
          <td>{row.target}</td>
          <td><span data-state={row.status}>{status}</span></td>
          <td title={date === "Paused" ? date : formatScheduledRunAt(row.when, row.zone ?? null)}>{date}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
