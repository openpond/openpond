import { AssignmentRecovery } from "./TaskRecovery";
import { TaskWorkflow } from "./TaskWorkflow";
import { useContext, useState, useRef, useEffect } from "react";
import type { TeamTaskBoard, TeamTaskItem } from "@openpond/contracts";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope } from "./TeamTasks";
import { openTask, taskStatus, type TaskActions, type TaskPage } from "./TeamTasks";
import { TaskProposal } from "./TaskProposal";
import { HostedFileAction } from "./TaskFiles";
import { dateFields, TaskEditor } from "./TaskEditor";
import { TaskExecution } from "./TaskExecution";
import { AttachOutput, TaskFiles, TaskSessions } from "./TaskFiles";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Plus, Sparkles } from "../icons";

type Loaded = TaskActions & { board: TeamTaskBoard };

export default function TaskPanel({ page, actions }: { page: TaskPage; actions: TaskActions }) {
  const { board } = actions;
  if (!board)
    return (
      <div className="tt-panel">
        {actions.pending ? (
          <p role="status">Loading tasks…</p>
        ) : (
          <button onClick={actions.refresh}>Retry loading tasks</button>
        )}
      </div>
    );
  const current: Loaded = { ...actions, board };
  const stale =
    "task" in page && board.tasks.find((t) => t.id === page.task.id)?.revision !== page.task.revision;
  return (
    <div className="tt-panel">
      {page.kind !== "tasks" && (
        <button
          disabled={actions.saving}
          className="tt-link"
          onClick={() => actions.open({ kind: "tasks", id: "task" in page ? page.task.id : undefined })}
        >
          ‹ Back to tasks
        </button>
      )}
      {stale ? (
        <p role="status">
          The task changed or is no longer available. Reopen it from Tasks to see the latest version.
        </p>
      ) : page.kind === "tasks" ? (
        <TaskList page={page} actions={current} />
      ) : page.kind === "propose" ? (
        <TaskProposal actions={current} initial={page.text} />
      ) : page.kind === "share" || page.kind === "link" ? (
        <HostedFileAction actions={current} page={page} />
      ) : page.kind === "workflow" ? (
        <TaskWorkflow actions={current} />
      ) : page.kind === "chief" ? (
        <ChiefForm actions={current} />
      ) : page.kind === "attach" ? (
        <AttachOutput actions={current} file={page.file} />
      ) : page.kind === "new" || page.kind === "edit" ? (
        <TaskEditor page={page} actions={current} />
      ) : (
        <TaskExecution actions={current} page={page} />
      )}
    </div>
  );
}

const categories = ["Overdue", "Today", "Upcoming", "No due date", "Completed", "Cancelled"];
const dateOnly = /^\d{4}-\d\d-\d\d$/;
function group(t: TeamTaskItem) {
  if (t.status === "done") return 4;
  if (t.status === "cancelled") return 5;
  if (!t.dueAt) return 3;
  if (dateOnly.test(t.dueAt)) {
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: t.timeZone }).format(new Date());
    return t.dueAt < today ? 0 : t.dueAt === today ? 1 : 2;
  }
  const date = new Date(t.dueAt);
  return date.getTime() < Date.now() ? 0 : date.toDateString() === new Date().toDateString() ? 1 : 2;
}
function dueLabel(t: TeamTaskItem) {
  if (!t.dueAt) return "No due date";
  return dateOnly.test(t.dueAt)
    ? t.dueAt + " (" + t.timeZone + ")"
    : new Date(t.dueAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      });
}

function TaskList({ actions: a, page }: { actions: Loaded; page: Extract<TaskPage, { kind: "tasks" }> }) {
  const { tasks, userId, chief, reviewStatus } = a.board;
  const selected = tasks.find((t) => t.id === page.id);
  const delegated = selected
    ? selected.requesterId === userId && selected.assigneeId !== userId
    : !!page.delegated;
  const all = tasks.filter((t) =>
    delegated ? t.requesterId === userId && t.assigneeId !== userId : t.assigneeId === userId,
  );
  if (selected && !all.includes(selected)) all.unshift(selected);
  const list = all.sort((x, y) =>
    openTask(x) ? (x.dueAt ?? "").localeCompare(y.dueAt ?? "") : y.updatedAt.localeCompare(x.updatedAt),
  );
  return (
    <>
      <div className="tt-actions">
        <div className="tt-segment">
          {["My tasks", "Delegated"].map((label, j) => (
            <button
              key={j}
              aria-pressed={Number(delegated) === j}
              onClick={() => a.open({ kind: "tasks", delegated: !!j })}
            >
              {label}
            </button>
          ))}
        </div>
        <button onClick={() => a.open({ kind: "new" })}>
          <Plus size={15} />
          New task
        </button>
      </div>
      <button className="tt-link" onClick={() => a.open({ kind: "propose" })}>
        <Sparkles size={15} />
        Propose tasks from a request
      </button>
      <button className="tt-link" onClick={() => a.open({ kind: "workflow" })}>
        Task automations
      </button>
      <button className="tt-chief-row" onClick={() => a.open({ kind: "chief" })}>
        <Sparkles size={16} /> Chief{" "}
        <span>
          {!chief.enabled
            ? "Set up daily review"
            : reviewStatus === "pending"
              ? "Review pending"
              : reviewStatus === "failed"
                ? "Review failed"
                : chief.time + " " + chief.timeZone}
        </span>
        <ChevronRight size={15} />
      </button>
      <AssignmentRecovery actions={a} />
      {page.id && !selected && <p role="status">This task is no longer available.</p>}
      {!list.length && (
        <p>{delegated ? "Tasks you assign to teammates appear here." : "No tasks assigned to you."}</p>
      )}
      {categories.map((label, j) => {
        const entries = list.filter((t) => group(t) === j);
        if (!entries.length) return null;
        return (
          <section className="tt-group" key={label}>
            <h3>{label}</h3>
            {entries.map((t) => {
              const active = selected === t;
              return (
                <article className="tt-card" key={t.id}>
                  <button
                    type="button"
                    className="tt-main"
                    aria-expanded={active}
                    onClick={() => a.open({ kind: "tasks", id: active ? undefined : t.id, delegated })}
                  >
                    {t.status === "done" ? (
                      <CheckCircle2 size={16} />
                    ) : (
                      <span className="tt-dot" data-state={t.status} />
                    )}
                    <span>
                      <strong>{t.title}</strong>
                      <small>
                        {t.assigneeId === userId
                          ? t.requesterId === userId
                            ? "Created by you"
                            : "From " + a.name(t.requesterId)
                          : "Assigned to " + a.name(t.assigneeId)}{" "}
                        / {dueLabel(t)} / {taskStatus[t.status]}
                      </small>
                    </span>
                    {active ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </button>
                  {active && <TaskDetail key={t.revision} t={t} a={a} />}
                </article>
              );
            })}
          </section>
        );
      })}
    </>
  );
}

function TaskDetail({ t, a }: { t: TeamTaskItem; a: Loaded }) {
  const scope = useContext(TaskScope)!;
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    detail.current?.closest("article")?.scrollIntoView({ block: "nearest" });
  }, [t.id]);
  const [blocking, block] = useState(false),
    [reason, setReason] = useState("");
  const self = a.board.userId;
  const mine = t.assigneeId === self,
    owner = t.requesterId === self,
    person = mine ? t.requesterId : t.assigneeId;
  const waiting = t.dependsOn.some((id) => a.board.tasks.find((row) => row.id === id)?.status !== "done");
  async function change(status: TeamTaskItem["status"]) {
    await a.save({
      action: "update",
      taskId: t.id,
      revision: t.revision,
      status,
      blocker: status === "blocked" ? reason.trim() : "",
    });
  }
  return (
    <div className="tt-detail" ref={detail}>
      {t.sourceAgent && <small>Requested via {t.sourceAgent}</small>}
      {t.notes && <p className="tt-notes">{t.notes}</p>}
      {t.blocker && (
        <p>
          <strong>Blocked</strong> {t.blocker}
        </p>
      )}
      {[...(t.parentId ? [t.parentId] : []), ...t.dependsOn].map((id, index) => {
        const linked = a.board.tasks.find((row) => row.id === id);
        return linked ? (
          <button key={index} className="tt-link" onClick={() => a.open({ kind: "tasks", id })}>
            {t.parentId === id ? "Parent" : "Requires"} / {linked.title} ({taskStatus[linked.status]})
          </button>
        ) : null;
      })}
      {t.review && a.board.chief.enabled && (
        <div className="tt-review">
          <strong>Chief’s review</strong>
          <p>{t.review}</p>
        </div>
      )}
      <TaskFiles task={t} actions={a} />
      {t.approvedOutput && <small>Approved result / v{t.approvedOutput.version}</small>}
      {owner && t.status === "done" && !t.approvedOutput && (
        <fieldset disabled={a.saving}>
          {t.links
            .filter((l) => l.kind === "output" && l.version)
            .map((l) => (
              <button
                key={l.id}
                onClick={() =>
                  void a.save({
                    action: "approve",
                    taskId: t.id,
                    revision: t.revision,
                    outputId: l.id,
                    version: l.version!,
                  })
                }
              >
                Approve {l.title} / v{l.version}
              </button>
            ))}
          <small>Approval releases any authorized follow-up for this result.</small>
          <button onClick={() => a.open({ kind: "rule", task: t, trigger: "approved" })}>
            Add approval follow-up
          </button>
        </fieldset>
      )}
      <TaskSessions task={t} actions={a} />
      <div className="tt-actions">
        <button
          onClick={() => {
            a.close();
            a.openChat(t, true);
          }}
        >
          Ask Chief
        </button>
        {t.threadId && (
          <button
            onClick={() => {
              a.close();
              scope.openThread(t.threadId!);
            }}
          >
            Discussion
          </button>
        )}
        {person !== self && (
          <button
            onClick={() => {
              a.close();
              void a.openDm(person, t);
            }}
          >
            Message {a.name(person)}
          </button>
        )}
        {(owner || mine) && <button onClick={() => a.open({ kind: "edit", task: t })}>Edit task</button>}
      </div>
      {a.board.rules
        .filter((r) => r.taskId === t.id)
        .map((r) => (
          <div key={r.id} className="tt-actions">
            <small>
              When {r.trigger === "verified_output" ? "a file is verified" : r.trigger} /{" "}
              {r.trigger === "verified_output"
                ? "Complete with " + r.outputTitle
                : r.message
                  ? "Send message"
                  : r.trigger === "assigned"
                    ? "Prepare private draft"
                    : "Run agent"}{" "}
              / {r.status}
              {r.requiredSection && " / Requires section " + r.requiredSection}
              {r.receipt && " / Receipt " + r.receipt}
            </small>
            {r.draft && (
              <details>
                <summary>Private draft</summary>
                <p className="tt-notes">{r.draft}</p>
                <button
                  onClick={() => {
                    a.close();
                    a.openChat(t, false, r.draft);
                  }}
                >
                  Edit on Desktop
                </button>
              </details>
            )}
            {["waiting", "pending"].includes(r.status) && (
              <button
                disabled={a.saving}
                onClick={() => void a.save({ action: "cancel_rule", ruleId: r.id })}
              >
                Cancel rule
              </button>
            )}
          </div>
        ))}
      {(mine || owner) && (
        <fieldset disabled={a.saving}>
          {openTask(t) ? (
            <>
              {waiting && <small>Waiting on prerequisites</small>}
              <div className="tt-actions">
                {!waiting && (
                  <button
                    onClick={() => {
                      a.close();
                      a.openChat(t, false);
                    }}
                  >
                    Prepare on Desktop
                  </button>
                )}
                {!waiting && <button onClick={() => a.open({ kind: "run", task: t })}>Run with agent</button>}
                <button onClick={() => a.open({ kind: "rule", task: t })}>Automate</button>
                {mine && !owner && t.status === "assigned" && (
                  <button onClick={() => a.open({ kind: "rule", task: t, trigger: "assigned" })}>
                    Prepare private draft
                  </button>
                )}
              </div>
              {blocking && (
                <label>
                  What’s blocking this?
                  <textarea maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
              )}
              <div className="tt-actions">
                {t.status !== "in_progress" && (
                  <button onClick={() => void change("in_progress")}>
                    {t.status === "blocked" ? "Unblock" : "Start"}
                  </button>
                )}
                {t.status !== "blocked" && (
                  <button
                    disabled={blocking && !reason.trim()}
                    onClick={() => (blocking ? void change("blocked") : block(true))}
                  >
                    {blocking ? "Save blocker" : "Block"}
                  </button>
                )}
                {owner && <button onClick={() => void change("cancelled")}>Cancel task</button>}
                <button className="tt-primary" disabled={waiting} onClick={() => void change("done")}>
                  Mark complete
                </button>
              </div>
            </>
          ) : (
            <button onClick={() => void change("assigned")}>Reopen task</button>
          )}
        </fieldset>
      )}
    </div>
  );
}

const toggles = {
  assigned: "My tasks",
  delegated: "Delegated",
  completed: "Completed work",
  blockers: "Blockers and deadlines",
  agents: "Agent activity",
  fileContents: "Include excerpts from up to four authorized text files (100 KB each)",
} as const;
function ChiefForm({ actions: a }: { actions: Loaded }) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const { nextRunAt, ...settings } = a.board.chief;
  const [form, set] = useState(settings);
  const [confirm, ask] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(settings);
  const zones = [
    ...new Set([
      form.timeZone,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      "UTC",
      ...Intl.supportedValuesOf("timeZone"),
    ]),
  ];
  const checkbox = (k: keyof typeof toggles | "enabled" | "weekdaysOnly", label: string) => (
    <label className="tt-check" key={k}>
      <input type="checkbox" checked={form[k]} onChange={(e) => set({ ...form, [k]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (await a.save({ action: "settings", settings: form })) {
          toast?.("Chief schedule saved.", "success");
          a.open({ kind: "tasks" });
        }
      }}
    >
      <fieldset disabled={a.saving}>
        <h3>{scope.teamName || "Current workspace"}</h3>
        {checkbox("enabled", "Daily Chief review")}
        {a.board.reviewUsage && (
          <details>
            <summary>Last review usage / {a.board.reviewUsage.status}</summary>
            <small>{a.board.reviewUsage.occurrence}</small>
            <small>{a.board.reviewUsage.receipt}</small>
            {a.board.reviewUsage.usd !== null && <small>USD {a.board.reviewUsage.usd}</small>}
          </details>
        )}
        {a.board.reviewFailure && <small>Last review / {a.board.reviewFailure}</small>}
        <p>
          Each review uses workspace credits for one model call covering up to 24 tasks. Cost depends on the
          context and response, up to 4,500 output tokens. Reading a saved review costs nothing.
        </p>
        {form.enabled && (
          <>
            <label>
              Review time
              <input
                type="time"
                required
                value={form.time}
                onChange={(e) => set({ ...form, time: e.target.value })}
              />
            </label>
            <DropdownSelect
              label="Time zone"
              floating
              topLayer
              searchable
              options={zones.map((value) => ({ value, label: value }))}
              value={form.timeZone}
              onChange={(timeZone) => set({ ...form, timeZone })}
            />
            {checkbox("weekdaysOnly", "Weekdays only")}
            <div className="tt-actions">
              <label>
                Quiet hours from
                <input
                  type="time"
                  required={!!form.quietEnd}
                  value={form.quietStart ?? ""}
                  onChange={(e) => set({ ...form, quietStart: e.target.value || null })}
                />
              </label>
              <label>
                Until
                <input
                  type="time"
                  required={!!form.quietStart}
                  value={form.quietEnd ?? ""}
                  onChange={(e) => set({ ...form, quietEnd: e.target.value || null })}
                />
              </label>
            </div>
            <label>
              Snooze until (local time)
              <input
                type="datetime-local"
                value={form.snoozeUntil ? dateFields(form.snoozeUntil).join("T") : ""}
                onChange={(e) =>
                  set({
                    ...form,
                    snoozeUntil: e.target.value ? new Date(e.target.value).toISOString() : null,
                  })
                }
              />
            </label>
            <h3>What to review</h3>
            {(Object.keys(toggles) as (keyof typeof toggles)[]).map((k) => checkbox(k, toggles[k]))}
            <h3>Ongoing review</h3>
            <DropdownSelect
              label="Review changed tasks"
              floating
              topLayer
              value={String(form.ongoingMinutes ?? 0)}
              options={[0, 15, 30, 60].map((n) => ({
                value: String(n),
                label: n ? "Every " + n + " minutes" : "Off",
              }))}
              onChange={(v) => set({ ...form, ongoingMinutes: Number(v) || null })}
            />
            <small>Optional. Each additional review uses workspace credits.</small>
            <label>
              Instructions
              <textarea
                rows={3}
                maxLength={2000}
                value={form.instructions}
                onChange={(e) => set({ ...form, instructions: e.target.value })}
              />
            </label>
            {nextRunAt && !dirty && <small>Next review {new Date(nextRunAt).toLocaleString()}</small>}
          </>
        )}
        <div className="tt-actions">
          <button className="tt-primary" type="submit" disabled={!dirty}>
            Save schedule
          </button>
          {form.enabled && !dirty && (
            <button
              type="button"
              disabled={a.board.reviewStatus === "pending"}
              onClick={async () => {
                if (!confirm) {
                  ask(true);
                  return;
                }
                ask(false);
                if (await a.save({ action: "review" })) {
                  toast?.("Chief review requested.", "success");
                  a.open({ kind: "tasks" });
                }
              }}
            >
              {a.board.reviewStatus === "pending"
                ? "Review pending"
                : confirm
                  ? "Confirm using workspace credits"
                  : "Review now"}
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
