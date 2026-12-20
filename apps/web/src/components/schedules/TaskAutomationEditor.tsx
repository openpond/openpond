import { useContext, useState } from "react";
import type { TeamTaskBoard, TeamTaskItem } from "@openpond/contracts";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskEditor } from "../team-chat/TaskEditor";
import { TaskExecution } from "../team-chat/TaskExecution";
import { useTaskLibrary } from "../team-chat/TaskFiles";
import { useTaskInventory } from "../team-chat/TaskWorkflow";
import { openTask, TaskScope, type TaskActions } from "../team-chat/TeamTasks";

type Loaded = TaskActions & { board: TeamTaskBoard };
type EditorProps = {
  actions: Loaded;
  onSaved: () => void;
  onBusyChange: (busy: boolean) => void;
};

const choices = [
  {
    value: "wait", label: "Wait for task",
    help: "Choose a task, then set up a one-time action for when it’s completed, blocked or approved.",
  },
  {
    value: "scheduled", label: "Assign after a scheduled run",
    help: "Send one assignment by direct message after the next successful scheduled run.",
  },
  {
    value: "run", label: "Run agent",
    help: "Choose a task and review its inputs before starting a saved agent in OpenPond Cloud.",
  },
  {
    value: "approve", label: "Request approval",
    help: "Ask a teammate to review a completed agent run. You can start a follow-up when you approve the returned file.",
  },
  {
    value: "message", label: "Send Team Chat message",
    help: "Write a message to send once to the task’s original conversation when the event you choose occurs.",
  },
  {
    value: "prepare", label: "Prepare private drafts from a sender",
    help: "Use a saved prompt to prepare editable text when this teammate assigns you work. Nothing runs or sends automatically.",
  },
];

export function TaskAutomationEditor({
  actions: a, onSaved, onBusyChange, locked, confirmDiscard, onDirtyChange,
}: EditorProps & {
  locked: boolean;
  confirmDiscard: () => boolean;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [kind, select] = useState("wait");
  const [selection, pick] = useState<Pick<TeamTaskItem, "id" | "revision">>();
  const { tasks, userId } = a.board;
  const needsTask = kind === "wait" || kind === "run" || kind === "message";
  const eligible = !needsTask ? [] : tasks.filter((t) => {
    if (t.assigneeId !== userId && t.requesterId !== userId) return false;
    if (kind === "message" && !t.threadId) return false;
    if (kind === "run") {
      return openTask(t) && t.dependsOn.every((id) => tasks.some((row) => row.id === id && row.status === "done"));
    }
    return openTask(t) || (t.status === "done" && t.requesterId === userId && !t.approvedOutput);
  });
  const task = eligible.find((t) => t.id === selection?.id && t.revision === selection.revision);
  function canChange() {
    if (locked || !confirmDiscard()) return false;
    onDirtyChange(false);
    return true;
  }
  const editor = { actions: a, onSaved, onBusyChange };
  return (
    <div className="tt-panel">
      <DropdownSelect
        label="Task action"
        topLayer
        floating
        disabled={locked}
        options={choices}
        value={kind}
        onChange={(value) => {
          if (kind === value || !canChange()) return;
          select(value);
          pick(undefined);
        }}
      />
      <p>{choices.find((choice) => choice.value === kind)?.help}</p>
      {needsTask && (
        <DropdownSelect
          label="Task"
          topLayer
          floating
          searchable
          disabled={locked || !eligible.length}
          value={task?.id ?? ""}
          triggerContent={task ? undefined : eligible.length ? "Choose a task" : "No eligible tasks"}
          options={eligible.map((t) => ({
            value: t.id,
            label: t.title,
            description: a.name(t.assigneeId) + (t.status === "done" ? " / Awaiting approval" : ""),
          }))}
          onChange={(id) => {
            if (id === task?.id || !canChange()) return;
            const next = eligible.find((t) => t.id === id);
            if (next) pick({ id, revision: next.revision });
          }}
        />
      )}
      {selection && !task && <p role="status">Task updated or unavailable. Select a task again to continue.</p>}
      <div
        key={JSON.stringify([kind, selection])}
        hidden={needsTask && !task}
        onChangeCapture={(event) => {
          if (!(event.target as Element).closest('[role="menu"]')) onDirtyChange(true);
        }}
        onClickCapture={(event) => {
          if ((event.target as Element).closest('[role="menuitemradio"]')) onDirtyChange(true);
        }}
      >
        {kind === "approve" ? (
          <TaskEditor {...editor} page={{ kind: "new", requestApproval: true }} />
        ) : kind === "prepare" || kind === "scheduled" ? (
          <TaskDelivery actions={a} incoming={kind === "prepare"} onSaved={onSaved} />
        ) : task ? (
          <TaskExecution
            {...editor}
            page={{
              kind: kind === "run" ? "run" : "rule",
              task,
              message: kind === "message",
              trigger: task.status === "done" ? "approved" : undefined,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function TaskDelivery({ actions: a, incoming, onSaved }: {
  actions: Loaded;
  incoming: boolean;
  onSaved: () => void;
}) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const [id, pick] = useState("");
  const [person, choose] = useState("");
  const [title, rename] = useState("");
  const [notes, write] = useState("");
  const [expiry, expire] = useState("");
  const [fileId, chooseFile] = useState("");
  const [follow, after] = useState("");
  const scheduled = !incoming;
  const { agents, options } = useTaskInventory(a);
  const { items, hasNextPage, fetchNextPage } = useTaskLibrary("files", scheduled);
  const output = items.find((f) => f.id === fileId);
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
  const agent = agents.find((d) => d.id === (scheduled ? follow : id));
  async function authorize() {
    if (!person || !expiry || !a.current()) return;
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
      onSaved();
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void authorize();
      }}
    >
      <fieldset disabled={a.saving}>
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
        <button
          className="tt-primary"
          disabled={!person || (incoming ? !agent : !source || !title.trim() || (!!fileId && !output?.revision))}
        >
          Authorize automation
        </button>
      </fieldset>
    </form>
  );
}
