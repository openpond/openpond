import { TaskActivity } from "./TaskActivity";
import { TaskPrivacy, SessionTask } from "./TaskPrivacy";
import { ConfirmDialog, useConfirmDialog } from "../common/ConfirmDialog";
import { runStatusLabel, zoneLabel } from "../schedules/scheduledWorkFormatting";
import { categories, dueLabel, taskGroups } from "./task-dates";
import { AssignmentRecovery } from "./TaskRecovery";
import { useContext, useState, useRef, useEffect } from "react";
import type { TeamTaskBoard, TeamTaskItem, TeamTaskRule } from "@openpond/contracts";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope } from "./TeamTasks";
import { activeFollowUpRun, openTask, pageTitle, taskStatus, type TaskActions, type TaskPage } from "./TeamTasks";
import { TaskProposal } from "./TaskProposal";
import { HostedFileAction } from "./TaskFiles";
import { dateFields, TaskEditor } from "./TaskEditor";
import { TaskExecution } from "./TaskExecution";
import { AttachOutput, TaskFiles, TaskSessions } from "./TaskFiles";
import {
  ArrowRight, Ban, Bot, BriefcaseBusiness, CheckCircle2, Circle, UserCircle, ChevronDown, ChevronRight, ListChecks,
  MessageCircle, MessagesSquare, Monitor, MoreHorizontal, Pause, Pencil, Plus, Workflow, X,
} from "../icons";
import { WorkspaceActionButton, WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";
import { openTaskAutomationDraft } from "../../lib/automation-draft-intent";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";

type Loaded = TaskActions & { board: TeamTaskBoard };
type TaskUsage = NonNullable<TeamTaskBoard["usage"]>[number];
const tokenFormat = new Intl.NumberFormat();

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
        <>
          <button
            disabled={actions.saving}
            className="tt-link tt-back"
            onClick={() => actions.open({ kind: "tasks", id: "task" in page ? page.task.id : undefined })}
          >
            ‹ Back to tasks
          </button>
          <h2>{pageTitle[page.kind]}</h2>
        </>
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
      ) : page.kind === "chief" ? (
        <ChiefForm actions={current} />
      ) : page.kind === "session" ? (
        <SessionTask ctx={current} sessionId={page.sessionId}/>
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

function ChiefBanner({ board, onSetup }: { board: TeamTaskBoard; onSetup(): void }) {
  const { chief, briefing, reviewStatus } = board;
  const dismissalKey = JSON.stringify(["chief.setup.dismissed", board.teamId, board.userId]);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(dismissalKey) === "1";
    } catch {
      return false;
    }
  });
  if (briefing || (!chief.enabled && dismissed)) return null;
  const formatTime = (value: string) => new Date(value).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  const nextReview = chief.nextRunAt ? "Next review " + formatTime(chief.nextRunAt) : "No briefing yet";
  return (
    <div className="tt-chief-banner">
      <span className="tt-chief-icon" aria-hidden><BriefcaseBusiness size={18} /></span>
      {chief.enabled ? (
        <div>
          <div className="tt-actions">
            <strong>Chief of Staff</strong>
            {reviewStatus === "pending" && <small role="status">Review in progress</small>}
            {reviewStatus === "failed" && <small>Last review failed</small>}
          </div>
          {reviewStatus !== "pending" && <p>{nextReview}</p>}
        </div>
      ) : (
        <>
          <button type="button" className="tt-link" onClick={onSetup}>Set up Chief of Staff</button>
          <button type="button" className="tt-dismiss" aria-label="Dismiss Chief setup" onClick={() => {
            setDismissed(true);
            try {
              localStorage.setItem(dismissalKey, "1");
            } catch {
              // The prompt stays dismissed for this visit if storage is unavailable.
            }
          }}><X size={15} /></button>
        </>
      )}
    </div>
  );
}

function TaskList({ actions: a, page }: { actions: Loaded; page: Extract<TaskPage, { kind: "tasks" }> }) {
  const { tasks, userId } = a.board;
  const { projectKey } = useProjectMemberships();
  const toast = useAppToast();
  const newOptions: ToolbarAction[] = [
    { id: "propose", label: "Propose tasks", icon: <ListChecks />, action: () => a.open({ kind: "propose" }) },
  ];
  if (!projectKey) newOptions.push({
    id: "automation",
    label: "Task automations",
    icon: <Workflow />,
    action: () => {
      void openTaskAutomationDraft().catch(() => toast?.("Could not open the automation editor.", "error"));
    },
  });
  const openChief = () => a.open({ kind: "chief" });
  newOptions.push({ id: "chief", label: "Briefing settings", icon: <BriefcaseBusiness />, action: openChief });
  const selected = tasks.find((t) => t.id === page.id);
  const delegated = selected
    ? selected.requesterId === userId && selected.assigneeId !== userId
    : !!page.delegated;
  const all = tasks.filter((t) =>
    delegated ? t.requesterId === userId && t.assigneeId !== userId : t.assigneeId === userId,
  );
  if (selected && !all.includes(selected)) all.unshift(selected);
  const groups = taskGroups(all);
  // Board totals have their own access rules. Visible run receipts can cover a different set.
  const usageByTask = new Map(a.board.usage?.map(usage => [usage.taskId, usage]));
  return (
    <>
      <ChiefBanner key={JSON.stringify([a.board.teamId, userId])} board={a.board} onSetup={openChief} />
      {a.board.sharing?.summaries.map(item=><article className="tt-summary" key={item.id}>
        <span><strong>{item.title}</strong><small>Summary from {a.name(item.ownerId)}</small></span>
        <span className="tt-status" data-status={item.status}>{taskStatus[item.status]}</span>
      </article>)}
      <div className="tt-actions tt-toolbar">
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
        <div className="tt-actions tt-create">
          <WorkspaceCommandMenu label="Task options" icon={<MoreHorizontal />} actions={newOptions} />
          <button className="tt-primary" onClick={() => a.open({ kind: "new" })}>
            <Plus size={15} /> New task
          </button>
        </div>
      </div>
      <AssignmentRecovery actions={a} />
      {page.id && !selected && <p role="status">This task is no longer available.</p>}
      {!all.length && (
        <p>{delegated ? "Tasks you assign to teammates appear here." : "No tasks assigned to you."}</p>
      )}
      {groups.map((entries, j) => {
        const label = categories[j];
        if (!entries.length) return null;
        return (
          <section className="tt-group" key={label}>
            <h3>{label}</h3>
            {entries.map((t) => {
              const active = selected === t;
              const usage = usageByTask.get(t.id);
              const mine = t.assigneeId === userId;
              const waiting = t.dependsOn.some((id) => tasks.find((row) => row.id === id)?.status !== "done");
              const complete = () => a.save({ action: "update", taskId: t.id, revision: t.revision, status: "done" });
              return (
                <article className="tt-card" key={t.id}>
                  <div className="tt-row">
                    {mine && openTask(t) ? (
                      <button type="button" className="tt-complete"
                        disabled={a.saving || waiting}
                        title={waiting ? "Complete the required tasks first" : "Mark complete"}
                        aria-label={"Complete " + t.title} onClick={() => void complete()}>
                        <Circle size={17} />
                      </button>
                    ) : (
                      <span className="tt-complete">
                        {t.status === "done" ? <CheckCircle2 size={17} /> : <UserCircle size={17} />}
                      </span>
                    )}
                  <button
                    type="button"
                    className="tt-main"
                    aria-expanded={active}
                    onClick={() => a.open({ kind: "tasks", id: active ? undefined : t.id, delegated })}
                  >
                    <span>
                      <strong>{t.title}</strong>
                      <small>
                        {t.assigneeId === userId
                          ? t.requesterId === userId
                            ? "Created by you"
                            : "From " + a.name(t.requesterId)
                          : "Assigned to " + a.name(t.assigneeId)}{" "}
                        {" / "}{dueLabel(t)}
                      </small>
                      {usage && (
                        <small>
                          {usage.teamScope ? "Team usage" : "Your usage"} / {tokenFormat.format(usage.total)}{" "}
                          {usage.total === 1 ? "token" : "tokens"}
                        </small>
                      )}
                    </span>
                    <span className="tt-status" data-status={t.status}>{taskStatus[t.status]}</span>
                    {active ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </button>
                  </div>
                  {active && <TaskDetail key={t.revision} t={t} a={a} usage={usage} />}
                </article>
              );
            })}
          </section>
        );
      })}
    </>
  );
}

function followUpStatus(rule: TeamTaskRule) {
  // A started rule can have a receipt before the computer picks up the run.
  if (!rule.runStatus) {
    return rule.status === "started" && rule.definitionId ? "Run requested" : runStatusLabel(rule.status);
  }
  const label = rule.runStatus === "waiting_device" ? "Waiting for computer"
    : rule.runStatus === "waiting_input" ? "Waiting for input"
    : rule.runStatus === "waiting_approval" ? "Waiting for approval"
    : runStatusLabel(rule.runStatus);
  return rule.status === "cancelled" ? "Rule cancelled / Run " + label.toLowerCase() : label;
}

function canCancelRule(rule: TeamTaskRule) {
  if (rule.runStatus && !activeFollowUpRun(rule.runStatus)) return false;
  return rule.status === "waiting" || rule.status === "pending" || (rule.status === "started" && !!rule.definitionId);
}

function TaskDetail({ t, a, usage }: { t: TeamTaskItem; a: Loaded; usage?: TaskUsage }) {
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
  const canEdit = mine || owner;
  const open = openTask(t);
  const { confirmAction, confirmDialog, resolveConfirmDialog } = useConfirmDialog();
  const more: ToolbarAction[] = [];
  const followUp = canEdit && (open || (owner && t.status === "done" && !t.approvedOutput));
  const openRule = () => a.open({ kind: "rule", task: t, trigger: open ? "done" : "approved" });
  if (canEdit && !open) {
    more.push({ id: "reopen", label: "Reopen task", action: async () => {
      if (await confirmAction({ title: "Reopen task?", body: t.title, confirmLabel: "Reopen" })) await change("assigned");
    } });
  }
  if (owner && open && !mine) {
    more.push({ id: "done", label: "Mark complete", icon: <CheckCircle2 />, disabled: waiting, action: async () => {
      if (await confirmAction({ title: "Complete task for " + a.name(t.assigneeId) + "?", body: t.title, confirmLabel: "Mark complete" })) await change("done");
    } });
  }
  if (canEdit && open && t.status !== "in_progress") {
    more.push({ id: "start", label: t.status === "blocked" ? "Unblock" : "Start work", action: () => void change("in_progress") });
  }
  if (canEdit && open && t.status !== "blocked") {
    more.push({ id: "block", label: "Block task", icon: <Pause />, action: () => block(true) });
  }
  if (owner && open) {
    more.push({ id: "cancel", label: "Cancel task", icon: <Ban />, action: async () => {
      if (await confirmAction({ title: "Cancel task?", body: t.title, confirmLabel: "Cancel task", cancelLabel: "Keep task", tone: "danger" })) await change("cancelled");
    } });
  }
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
      <ConfirmDialog state={confirmDialog} onResolve={resolveConfirmDialog} />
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
      {usage && (
        <div className="tt-usage">
          <small>{tokenFormat.format(usage.count)} measured hosted {usage.count === 1 ? "run" : "runs"}</small>
          {usage.input != null && usage.output != null && (
            <dl>
              <div><dt>Input tokens</dt><dd>{tokenFormat.format(usage.input)}</dd></div>
              <div><dt>Output tokens</dt><dd>{tokenFormat.format(usage.output)}</dd></div>
            </dl>
          )}
        </div>
      )}
      <TaskActivity key={"history:"+t.id+":"+t.revision} ctx={a} task={t}/>
      <TaskPrivacy key={t.id+":"+t.revision} task={t} ctx={a}/>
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
        </fieldset>
      )}
      <TaskSessions task={t} actions={a} />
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
              / {followUpStatus(r)}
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
            {canCancelRule(r) && (
              <button
                disabled={a.saving}
                onClick={async () => {
                  if (await confirmAction({
                    title: "Cancel rule?",
                    body: "Cancelling the rule for “" + t.title + "” cannot undo work already sent or completed.",
                    confirmLabel: "Cancel rule", cancelLabel: "Keep rule", tone: "danger",
                  })) {
                    void a.save({ action: "cancel_rule", ruleId: r.id });
                  }
                }}
              >
                Cancel rule
              </button>
            )}
          </div>
        ))}
      <fieldset className="tt-task-controls" disabled={a.saving} aria-label="Task actions">
        {canEdit && open && waiting && <small>Waiting on prerequisites</small>}
        <div className="tt-actions tt-task-bar">
          <div className="tt-actions tt-shortcuts">
            {t.threadId && (
              <WorkspaceActionButton label="Open discussion" icon={<MessagesSquare />} action={() => {
                a.close();
                scope.openThread(t.threadId!);
              }} />
            )}
            {person !== self && (
              <WorkspaceActionButton label={"Message " + a.name(person)} icon={<MessageCircle />} action={() => {
                a.close();
                void a.openDm(person, t);
              }} />
            )}
            {canEdit && (
              <WorkspaceActionButton label="Edit task" icon={<Pencil />} action={() => a.open({ kind: "edit", task: t })} />
            )}
            {canEdit && open && !waiting && (
              <>
                <WorkspaceActionButton label="Prepare on Desktop" icon={<Monitor />} action={() => {
                  a.close();
                  a.openChat(t, false);
                }} />
                <WorkspaceActionButton label="Run with agent" icon={<Bot />} action={() => a.open({ kind: "run", task: t })} />
              </>
            )}
            {followUp && (
              <WorkspaceActionButton label="Follow up once" icon={<Workflow />} action={openRule} />
            )}
            {!!more.length && (
              <WorkspaceCommandMenu label="More task actions" icon={<MoreHorizontal />} actions={more} />
            )}
          </div>
        </div>
        {blocking && (
          <>
            <label>
              What’s blocking this?
              <textarea autoFocus maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="tt-actions">
              <button onClick={() => { block(false); setReason(""); }}>Back</button>
              <button className="tt-primary" disabled={!reason.trim()} onClick={() => void change("blocked")}>
                Save blocker
              </button>
            </div>
          </>
        )}
      </fieldset>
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
  if (a.board.chiefConfigured === false) settings.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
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
        {a.board.briefing && (
          <section>
            <h4>Latest briefing</h4>
            <small>
              {new Date(a.board.briefing.createdAt).toLocaleString()}
              {a.board.briefing.partial && " / Partial review"}
            </small>
            <p>{a.board.briefing.summary}</p>
            {a.board.reviewStatus === "pending" && <small role="status">Review in progress</small>}
            {a.board.reviewStatus === "failed" && <small>Last review failed</small>}
          </section>
        )}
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
              options={zones.map((value) => ({ value, label: zoneLabel(value, nextRunAt) }))}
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
          {!dirty && (
            <button
              type="button"
              disabled={a.board.reviewStatus === "pending"}
              onClick={async () => {
                if (!confirm) {
                  ask(true);
                  return;
                }
                ask(false);
                if (await a.save({ action: "review", once: !form.enabled, timeZone: form.timeZone })) {
                  toast?.("Chief review requested.", "success");
                  a.open({ kind: "tasks" });
                }
              }}
            >
              {a.board.reviewStatus === "pending"
                ? "Review pending"
                : confirm
                  ? "Confirm using workspace credits"
                  : form.enabled ? "Review now" : "Review once"}
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
