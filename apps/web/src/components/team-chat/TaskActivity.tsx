import { useState, useEffect, useContext } from "react";
import { TaskScope, type TaskActions as Actions } from "./TeamTasks";
import type { TeamTaskItem as Task } from "@openpond/contracts";
import { apiFetch } from "../../api/api-client";
type Activity = {
  teamId: string;
  userId: string;
  taskId: string;
  revision: number;
  more: boolean;
  items: Array<{ id: string; actor: string; at: string; label: string; revision: number | null }>;
  jobs: Array<{
    id: string;
    at: string;
    name: string;
    version: number;
    model: string | null;
    status: string;
    attempts: number | null;
    retry: boolean;
    duration: number | null;
    tokens: number | null;
  }>;
};

export function TaskActivity({ ctx, task }: { ctx: Actions; task: Task }) {
  const [open, show] = useState(false);
  const [generation, reload] = useState(0);
  const [data, set] = useState<Activity | null>();
  const board = ctx.board!;
  const { teamId, userId } = board;
  const { id, revision } = task;
  const connection = useContext(TaskScope)?.connection;
  useEffect(() => {
    if (!open) return;
    let valid = true;
    async function read() {
      if (!connection) throw new Error();
      const result = await apiFetch<Activity>(
        connection,
        "/v1/team-chat/tasks?" + new URLSearchParams({ teamId, activity: id }),
      );
      if (
        result.teamId !== teamId ||
        result.userId !== userId ||
        result.taskId !== id ||
        result.revision !== revision
      )
        throw new Error();
      if (valid) set(result);
    }
    set(undefined);
    void read().catch(() => {
      if (valid) set(null);
    });
    const close = () => {
      if (document.hidden) {
        valid = false;
        show(false);
        set(undefined);
      }
    };
    document.addEventListener("visibilitychange", close);
    return () => {
      valid = false;
      document.removeEventListener("visibilitychange", close);
    };
  }, [open, generation, id, revision, teamId, userId, connection]);
  return (
    <details
      className="tt-privacy"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        show(next);
        if (!next) set(undefined);
      }}
    >
      <summary>Activity and run receipts</summary>
      {open && (
        <>
          <p>Task {id}</p>
          {data === undefined ? (
            <p role="status">Loading activity…</p>
          ) : !data ? (
            <p role="alert">Activity unavailable. Refresh Tasks to check access.</p>
          ) : (
            <>
              <ol>
                {data.items.map((item) => (
                  <li key={item.id}>
                    <time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time> —{" "}
                    {ctx.name(item.actor)} — {item.label}
                    {item.revision !== null ? " (v" + item.revision + ")" : ""}
                  </li>
                ))}
              </ol>
              {!data.items.length && <p>No task changes to show.</p>}
              {data.jobs.map((job) => (
                <details key={job.id}>
                  <summary>
                    {job.name} v{job.version} — {job.status.replaceAll("_", " ")}
                  </summary>
                  <p>
                    {job.retry ? "Retry" : "Run"} {job.id} — {new Date(job.at).toLocaleString()}
                  </p>
                  <p>
                    {job.model ?? "Model unavailable"} / {job.attempts ?? "Unknown"} attempts /{" "}
                    {job.duration === null
                      ? "Time pending"
                      : (job.duration / 1000).toFixed(1) + " s"}
                  </p>
                  <p>
                    {job.tokens === null ? "Usage unavailable" : job.tokens + " measured tokens"}.
                    For authorized company costs, inspect this task ID in Company agents and
                    knowledge.
                  </p>
                </details>
              ))}
              {!data.jobs.length && (
                <p>No visible hosted run receipts. External costs are unknown.</p>
              )}
              {data.more && <p>Showing up to 50 changes and 20 runs.</p>}
            </>
          )}
          <button type="button" disabled={data === undefined} onClick={() => reload((n) => n + 1)}>
            Refresh activity
          </button>
        </>
      )}
    </details>
  );
}
