import { useMemo, type ReactNode } from "react";
import type { Session } from "@openpond/contracts";
import { sidebarInboxDateGroups } from "../../lib/sidebar-inbox";
import { SIDEBAR_TASK_INITIAL_LIMIT } from "../../lib/app-models";
import {
  nextSidebarChatVisibleCount,
  previousSidebarChatVisibleCount,
} from "../../lib/sidebar-pagination";
import { SidebarShowMoreButton } from "./SidebarRows";

export function SidebarInbox({
  rows,
  count,
  setCount,
  activityTimes,
  runningSessionIds,
  selectedSessionId,
  emptyLabel,
  renderSession,
}: {
  rows: Session[];
  count: number;
  setCount: (next: number) => void;
  activityTimes: Readonly<Record<string, string>>;
  runningSessionIds: ReadonlySet<string>;
  selectedSessionId: string | null;
  emptyLabel: string | null;
  renderSession: (session: Session) => ReactNode;
}) {
  // Keep a selected conversation reachable even when it is outside this page.
  const visible = useMemo(
    () =>
      rows.filter(
        (session, index) =>
          index < Math.max(SIDEBAR_TASK_INITIAL_LIMIT, count) ||
          session.id === selectedSessionId,
      ),
    [rows, count, selectedSessionId],
  );
  const groups = useMemo(() => sidebarInboxDateGroups(visible, activityTimes, runningSessionIds),
    [visible, activityTimes, runningSessionIds]);
  return (
    <section className="sidebar-thread-inbox" aria-label="Thread inbox">
      {groups.map((group) => (
        <div key={group.key}>
          {group.label ? <h3 className="sidebar-inbox-date">{group.label}</h3> : null}
          {group.sessions.map((session) => (
            <div key={session.id}>{renderSession(session)}</div>
          ))}
        </div>
      ))}
      {rows.length === 0 && emptyLabel ? <div className="empty-row">{emptyLabel}</div> : null}
      {rows.length > SIDEBAR_TASK_INITIAL_LIMIT ? (
        <div
          className="sidebar-pagination-controls"
          aria-label={`Showing ${visible.length} of ${rows.length} threads`}
        >
          {count < rows.length ? (
            <SidebarShowMoreButton
              onClick={() => setCount(nextSidebarChatVisibleCount(count, rows.length))}
            >
              Show more
            </SidebarShowMoreButton>
          ) : null}
          {count > SIDEBAR_TASK_INITIAL_LIMIT ? (
            <SidebarShowMoreButton
              onClick={() => setCount(previousSidebarChatVisibleCount(count, rows.length))}
            >
              Show less
            </SidebarShowMoreButton>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
