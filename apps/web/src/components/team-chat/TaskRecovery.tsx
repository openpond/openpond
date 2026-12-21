import { useContext, useState } from "react";
import { formatScheduledRunAt } from "../schedules/scheduledWorkFormatting";
import type { TeamTaskBoard, TeamTaskOperation } from "@openpond/contracts";
import { TaskScope, type TaskActions } from "./TeamTasks";

type Owner = Pick<TeamTaskBoard, "teamId" | "userId">;
type Entry = { operation: Extract<TeamTaskOperation, { action: "create" }>; id: string; at: number };
const key = (owner: Owner) => JSON.stringify(["openpond:pending-assignments", owner.teamId, owner.userId]);

// Persist only confirmed fields, never the private instruction, recording or attachment contents.
function pending(owner: Owner): Entry[] {
  const items: Entry[] = JSON.parse(localStorage.getItem(key(owner)) ?? "[]");
  return items.filter((e) => e.operation.action === "create" && e.at > Date.now() - 7 * 86400000);
}
export function rememberAssignments(owner: Owner, entries: Omit<Entry, "at">[]) {
  const rows = pending(owner);
  for (const entry of entries) {
    const previous = rows.find((e) => e.id === entry.id);
    if (previous && JSON.stringify(previous.operation) !== JSON.stringify(entry.operation))
      throw new Error("Review this changed assignment again.");
    if (!previous) rows.push({ ...entry, at: Date.now() });
  }
  localStorage.setItem(key(owner), JSON.stringify(rows));
}
export function dismissAssignment(owner: Owner, id: string) {
  const rows = pending(owner).filter((e) => e.id !== id);
  if (rows.length) localStorage.setItem(key(owner), JSON.stringify(rows));
  else localStorage.removeItem(key(owner));
}

export function AssignmentRecovery({ actions: a }: { actions: TaskActions & { board: TeamTaskBoard } }) {
  const scope = useContext(TaskScope)!;
  const [, refresh] = useState(0);
  let rows: Entry[] = [];
  try {
    rows = pending(a.board);
  } catch {
    return null;
  }
  return (
    <>
      {rows.map(({ operation: o, id }) => {
        const thread = o.threadId ? a.threads.find((t) => t.id === o.threadId) : null;
        const eligible =
          (!o.threadId || thread) &&
          (o.assigneeId === a.board.userId ||
            scope.members.some((m) => m.userId === o.assigneeId && !m.blocked));
        return (
          <details key={id} className="tt-review">
            <summary>Check assignment receipt / {a.name(o.assigneeId)}</summary>
            {eligible && (
              <>
                <strong>{o.title}</strong>
                <p className="tt-notes">{o.notes}</p>
                <small>
                  {o.dueAt?.includes("T") ? formatScheduledRunAt(o.dueAt, o.timeZone ?? null) : o.dueAt ?? "No deadline"}
                </small>
                {o.links?.map((l) => (
                  <small key={l.kind + l.id}>
                    {l.title} / {l.version}
                  </small>
                ))}
                {o.attachmentIds?.length ? <small>{o.attachmentIds.length} sent copies</small> : null}
                {o.followUp && (
                  <small>
                    Includes the approved follow-up until {new Date(o.followUp.expiresAt).toLocaleString()}
                  </small>
                )}
                <p>
                  Retry in the original{" "}
                  {thread?.kind === "channel"
                    ? "channel"
                    : o.assigneeId === a.board.userId
                      ? "private list"
                      : "DM"}
                  . A confirmed send returns the same receipt.
                </p>
                <button disabled={a.saving} onClick={() => void a.save(o, id)}>
                  Retry original assignment
                </button>
              </>
            )}
            <button
              disabled={a.saving}
              onClick={() => {
                dismissAssignment(a.board, id);
                refresh((n) => n + 1);
              }}
            >
              Dismiss pending request
            </button>
          </details>
        );
      })}
    </>
  );
}
