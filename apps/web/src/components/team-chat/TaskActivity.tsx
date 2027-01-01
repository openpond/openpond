import { useState, useEffect, useContext } from "react";
import { TaskScope, type TaskActions as Actions } from "./TeamTasks";
import type { TeamTaskItem as Task } from "@openpond/contracts";
import { apiFetch } from "../../api/api-client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { connectionQueryScope } from "../../lib/query-scope";
import { useErrorToast } from "../../app/AppToastContext";

type Activity = {
  next?: string | null;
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

type Props = { ctx: Actions; task: Task };

export function TaskActivity(props: Props) {
  const [open, show] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => {
      if (document.hidden) show(false);
    };
    document.addEventListener("visibilitychange", close);
    return () => document.removeEventListener("visibilitychange", close);
  }, [open]);
  return (
    <details className="tt-privacy" open={open} onToggle={(e) => show(e.currentTarget.open)}>
      <summary>Activity and run receipts</summary>
      {open && <ActivityHistory {...props} />}
    </details>
  );
}

function ActivityHistory({ ctx, task }: Props) {
  const { teamId, userId } = ctx.board!;
  const { id, revision } = task;
  const connection = useContext(TaskScope)?.connection ?? null;
  const history = useInfiniteQuery({
    queryKey: ["task-activity", connectionQueryScope(connection), teamId, userId, id, revision],
    gcTime: 0,
    retry: false,
    initialPageParam: "",
    queryFn: async ({ signal, pageParam }) => {
      if (!connection) throw new Error();
      const params = new URLSearchParams({ teamId, activity: id });
      if (pageParam) params.set("cursor", pageParam);
      const result = await apiFetch<Activity>(connection, "/v1/team-chat/tasks?" + params, {
        signal,
      });
      if (
        result.teamId !== teamId ||
        result.userId !== userId ||
        result.taskId !== id ||
        result.revision !== revision
      )
        throw new Error();
      return result;
    },
    getNextPageParam: (page) => page.next ?? undefined,
  });
  useErrorToast(history.isError ? "Activity unavailable. Refresh Tasks to check access." : null);
  const pages = history.isError ? undefined : history.data?.pages;
  const jobs = pages?.flatMap((page) => page.jobs) ?? [];
  const items = pages?.flatMap((page) => page.items) ?? [];
  return (
    <>
      <p>Task {id}</p>
      {history.isPending && <p role="status">Loading activity…</p>}
      {pages && (
        <>
          {jobs.map((job) => (
            <details key={job.id}>
              <summary>
                {job.name} v{job.version} — {job.status.replaceAll("_", " ")}
              </summary>
              <p>
                {job.retry ? "Retry" : "Run"} {job.id} — {new Date(job.at).toLocaleString()}
              </p>
              <p>
                {job.model ? "Configured model: " + job.model : "Model unavailable"} /{" "}
                {job.attempts ?? "Unknown"} {job.attempts === 1 ? "attempt" : "attempts"} /{" "}
                {job.duration === null ? "Time pending" : (job.duration / 1000).toFixed(1) + " s"}
              </p>
              <p>
                {job.tokens === null ? "Usage unavailable" : job.tokens + " measured tokens"}.
                External costs are unknown.
              </p>
            </details>
          ))}
          {!jobs.length && <p>No visible hosted run receipts. External costs are unknown.</p>}

          <ol>
            {items.map((item) => (
              <li key={item.id}>
                <time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time> —{" "}
                {ctx.name(item.actor)} — {item.label}
                {item.revision !== null ? " (v" + item.revision + ")" : ""}
              </li>
            ))}
          </ol>
          {!items.length && <p>No task changes to show.</p>}
          {history.hasNextPage ? (
            <button
              type="button"
              disabled={history.isFetching}
              onClick={() => void history.fetchNextPage()}
            >
              Load older activity
            </button>
          ) : pages.at(-1)?.more ? (
            <p>Showing the latest 50 changes and 20 runs.</p>
          ) : null}
        </>
      )}
      <button type="button" disabled={history.isFetching} onClick={() => void history.refetch()}>
        Refresh activity
      </button>
    </>
  );
}
