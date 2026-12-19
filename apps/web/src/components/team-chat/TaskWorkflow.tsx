import { useTaskLibrary } from "./TaskFiles";
import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TeamTaskBoard } from "@openpond/contracts";
import { api } from "../../api";
import { connectionQueryScope } from "../../lib/query-scope";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { openTask, TaskScope, useTeamTasks, type TaskActions } from "./TeamTasks";

type Loaded = TaskActions & { board: TeamTaskBoard };
type Selection = { sourceRunId?: string; definitionId?: string; expiry?: string };
const choices = [
  { value: "create", label: "Create task" },
  { value: "scheduled", label: "Create task after a scheduled run" },
  { value: "wait", label: "Wait for task" },
  { value: "run", label: "Run agent" },
  { value: "approve", label: "Request approval" },
  { value: "message", label: "Send Team Chat message" },
  { value: "prepare", label: "Prepare private drafts from a sender" },
];

function useInventory(a: Loaded) {
  const { connection } = useContext(TaskScope)!;
  const { teamId, userId } = a.board;
  const query = useQuery({
    queryKey: ["task-agents", connectionQueryScope(connection), teamId, userId],
    queryFn: ({ signal }) => api.hostedSavedWork(connection!, signal),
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
  const { agents, runs, options } = useInventory(a);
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

export function TaskWorkflow({ actions: a }: { actions: Loaded }) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const [kind, select] = useState("create");
  const [id, pick] = useState("");
  const [person, choose] = useState("");
  const [title, rename] = useState("");
  const [notes, write] = useState("");
  const [expiry, expire] = useState("");
  const [fileId, chooseFile] = useState("");
  const [follow, after] = useState("");
  const { agents, options } = useInventory(a);
  const incoming = kind === "prepare",
    scheduled = kind === "scheduled",
    recurring = incoming || scheduled;
  const { items, hasNextPage, fetchNextPage } = useTaskLibrary("files", scheduled);
  const output = items.find((f) => f.id === fileId);
  const create = kind === "create" || kind === "approve";
  const schedules = agents
    .filter((agent) => agent.runTarget === "cloud")
    .flatMap((agent) =>
      agent.schedules
        .filter((s) => s.enabled && (!s.delivery.kind || s.delivery.kind === "none"))
        .map((s) => ({ agent, s })),
    );
  const source = schedules.find(({ s }) => s.id === id);
  const members = scope.members
    .filter((m) => m.userId !== a.board.userId && !m.blocked)
    .map((m) => ({ value: m.userId, label: m.name || m.handle || "Team member" }));
  const tasks = a.board.tasks.filter(
    (t) =>
      openTask(t) &&
      [t.assigneeId, t.requesterId].includes(a.board.userId) &&
      (kind !== "message" || t.threadId),
  );
  const task = tasks.find((t) => t.id === id);
  const agent = agents.find((d) => d.id === (scheduled ? follow : id));
  async function next() {
    if (create) return a.open({ kind: "new", requestApproval: kind === "approve" });
    if (!recurring) {
      if (task) a.open({ kind: kind === "run" ? "run" : "rule", task, message: kind === "message" });
      return;
    }
    if (!person || !expiry) return;
    const expiresAt = new Date(expiry).toISOString();
    const result = await a.save(
      incoming
        ? { action: "prepare", senderId: person, definitionId: id, expiresAt }
        : {
            action: "schedule_task",
            scheduleId: id,
            definitionId: source!.agent.id,
            title: title.trim(),
            notes: notes.trim(),
            assigneeId: person,
            expiresAt,
            pinnedOutput: output?.revision ? { id: output.id, version: String(output.revision) } : undefined,
            followUp: follow ? { definitionId: follow, expiresAt } : undefined,
          },
    );
    if (result) {
      toast?.("Task automation saved.", "success");
      a.open({ kind: "tasks" });
    }
  }
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void next();
        }}
      >
        <fieldset disabled={a.saving}>
          <DropdownSelect
            label="Step"
            topLayer
            floating
            options={choices}
            value={kind}
            onChange={(v) => {
              select(v);
              pick("");
              choose("");
              after("");
              chooseFile("");
            }}
          />
          {!create && !recurring && (
            <DropdownSelect
              label="Task"
              topLayer
              floating
              searchable
              value={id}
              triggerContent={task ? undefined : "Choose an open task"}
              options={tasks.map((t) => ({ value: t.id, label: t.title, description: a.name(t.assigneeId) }))}
              onChange={pick}
            />
          )}
          {recurring && (
            <>
              <DropdownSelect
                label={incoming ? "Sender" : "Recipient"}
                topLayer
                floating
                searchable
                triggerContent={person ? undefined : "Choose a teammate"}
                options={members}
                value={person}
                onChange={choose}
              />
              {scheduled && (
                <>
                  <DropdownSelect
                    label="Enabled schedule"
                    topLayer
                    floating
                    searchable
                    value={id}
                    triggerContent={source ? undefined : "Choose a private schedule"}
                    options={schedules.map(({ s, agent }) => ({
                      value: s.id,
                      label: agent.name,
                      description: s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : s.timeZone,
                    }))}
                    onChange={pick}
                  />
                  <label>
                    Task title
                    <input required maxLength={300} value={title} onChange={(e) => rename(e.target.value)} />
                  </label>
                  <label>
                    Shared instructions
                    <textarea maxLength={16000} value={notes} onChange={(e) => write(e.target.value)} />
                  </label>
                  <DropdownSelect
                    label="Pinned file"
                    floating
                    topLayer
                    searchable
                    value={fileId}
                    options={[
                      { value: "", label: "No file" },
                      ...items
                        .filter((f) => !!f.revision)
                        .map((f) => ({ value: f.id, label: f.name, description: "Pinned v" + f.revision })),
                    ]}
                    onChange={chooseFile}
                  />
                  {hasNextPage && (
                    <button type="button" onClick={() => void fetchNextPage()}>
                      Load more files
                    </button>
                  )}
                  {output && (
                    <p>
                      Attach {output.name} / v{output.revision}. The recipient must already have access. Later
                      revisions are excluded.
                    </p>
                  )}
                  <p>Send these fields once by DM after the next successful run. The report stays private.</p>
                </>
              )}
              <DropdownSelect
                label={incoming ? "Use this saved prompt" : "After I approve the result"}
                topLayer
                floating
                searchable
                value={incoming ? id : follow}
                triggerContent={incoming && !id ? "Choose a prompt" : undefined}
                options={incoming ? options : [{ value: "", label: "No follow-up" }, ...options]}
                onChange={incoming ? pick : after}
              />
              {agent && <p className="tt-review tt-notes">{agent.prompt}</p>}
              <label>
                Expires at (local time)
                <input
                  type="datetime-local"
                  required
                  value={expiry}
                  onChange={(e) => expire(e.target.value)}
                />
              </label>
              <small>
                {incoming
                  ? "Create private text drafts for incoming tasks from this sender. No tools, messages or model calls."
                  : follow
                    ? "Authorize one follow-up with the approved version and saved agent permissions. Model and execution charges may apply."
                    : "This does not enable automatic completion."}
              </small>
            </>
          )}
          <button
            className="tt-primary"
            disabled={
              !create &&
              (recurring
                ? !person || (incoming ? !agent : !source || !title.trim() || (!!fileId && !output?.revision))
                : !task)
            }
          >
            {recurring ? "Authorize automation" : "Continue"}
          </button>
        </fieldset>
      </form>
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
    </>
  );
}

export function WorkflowHistory() {
  const a = useTeamTasks();
  if (!a?.board?.rules.length) return null;
  return (
    <details className="tt-files">
      <summary>Task automations</summary>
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
