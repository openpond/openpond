import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TeamTaskBoard } from "@openpond/contracts";
import { api } from "../../api";
import { connectionQueryScope } from "../../lib/query-scope";
import { useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope, useTeamTasks, type TaskActions } from "./TeamTasks";

type Loaded = TaskActions & { board: TeamTaskBoard };
type Selection = { sourceRunId?: string; definitionId?: string; expiry?: string };
export function useTaskInventory(a: Loaded, enabled = true) {
  const { connection } = useContext(TaskScope)!;
  const { teamId, userId } = a.board;
  const query = useQuery({
    queryKey: ["task-agents", connectionQueryScope(connection), teamId, userId],
    queryFn: ({ signal }) => api.hostedSavedWork(connection!, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
  useErrorToast(query.error?.message);
  const agents =
    query.data?.definitions.filter(
      (d) =>
        d.teamId === teamId &&
        (d.runTarget === "device"
          ? d.schedules.filter((s) => s.enabled).length === 1
          : d.runTarget === "cloud" && d.canRunNow !== false),
    ) ?? [];
  const runs = query.data?.runs.filter((r) => r.teamId === teamId && r.status === "completed") ?? [];
  const options = agents.map((d) => ({
    value: d.id,
    label: d.name,
    description: [d.runTarget === "device" ? "Desktop" : "OpenPond Cloud", d.modelId, "v" + d.version].join(
      " / ",
    ),
  }));
  return { agents, runs, options };
}

export function ApprovalRequest({
  actions: a,
  value,
  onChange,
}: {
  actions: Loaded;
  value: Selection;
  onChange: (v: Selection) => void;
}) {
  const { agents, runs, options } = useTaskInventory(a);
  const agent = agents.find((d) => d.id === value.definitionId);
  return (
    <fieldset>
      <DropdownSelect
        label="Completed Work run"
        value={value.sourceRunId ?? ""}
        floating
        topLayer
        searchable
        triggerContent={value.sourceRunId ? undefined : "Choose a run"}
        options={runs.map((r) => ({
          value: r.id,
          label: r.definitionName,
          description: new Date(r.createdAt).toLocaleString(),
        }))}
        onChange={(sourceRunId) => onChange({ ...value, sourceRunId })}
      />
      <small>The task identifies the agent. Only the fields you confirm will be sent.</small>
      <DropdownSelect
        label="After I approve the result"
        floating
        topLayer
        searchable
        value={value.definitionId ?? ""}
        options={[{ value: "", label: "No follow-up" }, ...options]}
        onChange={(definitionId) => onChange({ ...value, definitionId })}
      />
      {agent && (
        <>
          <p className="tt-notes">{agent.prompt}</p>
          <label>
            Wait until (local time)
            <input
              type="datetime-local"
              required
              value={value.expiry ?? ""}
              onChange={(e) => onChange({ ...value, expiry: e.target.value })}
            />
          </label>
          <small>
            Authorize one run with the approved file and the agent’s tools. Model and execution charges may
            apply.
          </small>
        </>
      )}
    </fieldset>
  );
}

export function WorkflowHistory() {
  const a = useTeamTasks();
  if (!a?.board || (!a.board.rules.length && !a.board.workflows?.length)) return null;
  return (
    <details className="tt-files">
      <summary>Task automations</summary>
      {a.board.workflows?.map((w) => (
        <article key={w.id} className="tt-review">
          <strong>
            {w.action === "prepare"
              ? "Drafts from " + a.name(w.senderId)
              : w.title + " / " + a.name(w.assigneeId)}
          </strong>
          <small>Expires {new Date(w.expiresAt).toLocaleString()}</small>
          <button
            disabled={a.saving}
            onClick={() => void a.save({ action: "cancel_workflow", workflowId: w.id })}
          >
            Cancel authorization
          </button>
        </article>
      ))}
      {a.board.rules.map((rule) => {
        const task = a.board?.tasks.find((t) => t.id === rule.taskId);
        return task ? (
          <button key={rule.id} type="button" onClick={() => a.open({ kind: "tasks", id: task.id })}>
            {task.title} / {rule.trigger.replaceAll("_", " ")} / {rule.status}
          </button>
        ) : null;
      })}
    </details>
  );
}
