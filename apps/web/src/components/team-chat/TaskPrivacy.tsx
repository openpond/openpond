import { useContext, useState } from "react";
import type { TeamTaskItem as Task } from "@openpond/contracts";
import { TaskScope, type TaskActions } from "./TeamTasks";
import { useAppToast } from "../../app/AppToastContext";
import { apiFetch } from "../../api/api-client";
import { DropdownSelect } from "../DropdownSelect";

type Props = { task: Task; ctx: TaskActions };
function TrackedSessions({ task, ctx }: Props) {
  const scope = useContext(TaskScope);
  const toast = useAppToast();
  const [choices, set] = useState<{ id: string; title: string; source: string }[]>();
  const board = ctx.board!;
  const attached = board.sharing?.sources.filter((s) => s.taskId === task.id) ?? [];
  async function load() {
    if (!scope?.connection) return;
    try {
      const result = await apiFetch<{ sessions: NonNullable<typeof choices> }>(
        scope.connection,
        "/v1/account-remote-access/tracking",
        {
          method: "POST",
          body: JSON.stringify({ teamId: board.teamId, userId: board.userId }),
        },
      );
      if (ctx.current()) set(result.sessions);
    } catch {
      toast?.("Select this workspace on the computer and try again.", "error");
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
        else set(undefined);
      }}
    >
      <summary>Private sessions</summary>
      <p>Choose sessions under Remote access → Track my work. Linking shares no transcript.</p>
      {choices?.map((item) => (
        <div className="tt-actions" key={item.id}>
          <button type="button" onClick={() => ctx.openSession(item.id)}>
            {item.title}
          </button>
          {!attached.some((s) => s.source === item.source) && (
            <button
              type="button"
              disabled={ctx.saving}
              onClick={() =>
                void ctx.save({
                  action: "source",
                  attach: true,
                  taskId: task.id,
                  revision: task.revision,
                  source: item.source,
                })
              }
            >
              Attach to task
            </button>
          )}
        </div>
      ))}
      {attached.map(({ source }) => (
        <button
          type="button"
          key={source}
          disabled={ctx.saving}
          onClick={() =>
            void ctx.save({
              action: "source",
              attach: false,
              taskId: task.id,
              revision: task.revision,
              source,
            })
          }
        >
          Unlink {choices?.find((c) => c.source === source)?.title ?? "private session"}
        </button>
      ))}
    </details>
  );
}

export function TaskPrivacy({ task, ctx }: Props) {
  const [mode, choose] = useState("summary");
  const [peerId, pick] = useState("");
  const [extra, setExtra] = useState<string[]>([]);
  const [reviewedRevision, setRevision] = useState<number>();
  const [title, rename] = useState("");
  const [notes, write] = useState("");
  const [review, confirm] = useState(false);
  const sharing = ctx.board?.sharing;
  if (!sharing || task.requesterId !== ctx.board?.userId) return null;
  const original = sharing.originals.find((r) => r.taskId === task.id);
  if (task.threadId)
    return original ? (
      <details>
        <summary>Private original</summary>
        <strong>{original.title}</strong>
        <p>{original.notes}</p>
      </details>
    ) : null;
  const current = sharing.owned.find((s) => s.taskId === task.id);
  const other = ctx.board.tasks.filter(
    (t) => t.id !== task.id && !t.threadId && t.status !== "done" && t.status !== "cancelled",
  );
  const peer = sharing.recipients.find((r) => r.memberId === peerId);
  const duplicate = other.find((t) => t.id === peerId);
  const choices =
    mode === "merge"
      ? other.map((t) => ({ id: t.id, label: t.title }))
      : sharing.recipients.map((r) => ({ id: r.memberId, label: ctx.name(r.userId) }));
  const fields = { taskId: task.id, revision: task.revision };
  const recipients = [peerId, ...extra.filter((id) => id !== peerId)];
  const audience = recipients.map((id) => sharing.recipients.find((r) => r.memberId === id));
  const stale = review && mode === "merge" && duplicate?.revision !== reviewedRevision;
  const unavailable =
    mode === "merge"
      ? !duplicate || stale
      : !peer || !title.trim() || (mode === "summary" && audience.some((r) => !r));
  async function submit() {
    if (unavailable) return;
    if (!review) {
      setRevision(duplicate?.revision);
      confirm(true);
      return;
    }
    const saved =
      mode === "merge" && duplicate
        ? await ctx.save({
            ...fields,
            action: "merge",
            duplicate: duplicate.id,
            duplicateRevision: duplicate.revision,
          })
        : peer && title.trim()
          ? await ctx.save(
              mode === "summary"
                ? { ...fields, action: "summarize", peerIds: recipients, title }
                : {
                    ...fields,
                    action: "handoff",
                    memberId: peer.memberId,
                    assigneeId: peer.userId,
                    title,
                    notes,
                  },
            )
          : null;
    if (saved) {
      confirm(false);
      setExtra([]);
      pick("");
      rename("");
      write("");
    }
  }
  return (
    <div className="tt-privacy">
      <TrackedSessions task={task} ctx={ctx} />
      {current && (
        <div>
          <p>
            Summary shared until {new Date(current.expiresAt).toLocaleDateString()} —{" "}
            {current.title}
          </p>
          <button
            type="button"
            disabled={ctx.saving}
            onClick={() => void ctx.save({ ...fields, action: "withdraw_summary" })}
          >
            Withdraw summary
          </button>
        </div>
      )}
      {(choices.length > 0 || sharing.recipients.length > 0 || other.length > 0) && (
        <details>
          <summary>Share task or merge a duplicate</summary>
          <fieldset className="tt-privacy" disabled={ctx.saving}>
            <DropdownSelect
              floating
              searchable
              label="Action"
              disabled={review}
              value={mode}
              options={[
                { value: "", label: "Action" },
                ...[
                  { id: "summary", label: "Team-visible summary" },
                  { id: "handoff", label: "Shared assignment" },
                  { id: "merge", label: "Merge private tasks" },
                ].map((o) => ({ value: o.id, label: o.label })),
              ]}
              onChange={(value) => {
                if (value) choose(value);
                setExtra([]);
                pick("");
              }}
            />
            <DropdownSelect
              floating
              searchable
              label="Recipient or duplicate"
              disabled={review}
              value={peerId}
              options={[
                { value: "", label: "Recipient or duplicate" },
                ...choices.map((o) => ({ value: o.id, label: o.label })),
              ]}
              onChange={(id) => {
                setExtra([]);
                pick(id);
              }}
            />
            {mode === "summary" && peer && (
              <div>
                {!review && (
                  <details>
                    <summary>Additional recipients</summary>
                    {choices
                      .filter((o) => o.id !== peerId)
                      .map((o) => (
                        <label key={o.id} style={{ display: "block" }}>
                          <input
                            type="checkbox"
                            checked={extra.includes(o.id)}
                            disabled={recipients.length >= 32 && !extra.includes(o.id)}
                            onChange={(e) =>
                              setExtra(
                                e.target.checked
                                  ? [...extra, o.id]
                                  : extra.filter((id) => id !== o.id),
                              )
                            }
                          />{" "}
                          {o.label}
                        </label>
                      ))}
                  </details>
                )}
                <p>
                  Visible to{" "}
                  {audience.map((r) => (r ? ctx.name(r.userId) : "Unavailable member")).join(", ")}
                </p>
              </div>
            )}
            {stale && <p role="alert">The duplicate changed. Go back and review it again.</p>}
            {mode !== "merge" && (
              <>
                <textarea
                  aria-label="Reviewed title"
                  placeholder="Title to share"
                  maxLength={300}
                  value={title}
                  disabled={review}
                  onChange={(e) => rename(e.target.value)}
                />
                {mode === "handoff" && (
                  <textarea
                    aria-label="Assignment instructions"
                    placeholder="Instructions to share"
                    maxLength={16000}
                    value={notes}
                    disabled={review}
                    onChange={(e) => write(e.target.value)}
                  />
                )}
              </>
            )}
            <p>
              {mode === "summary"
                ? "Share only this title, your name and task status for 30 days. This replaces any previous summary. No message is sent."
                : mode === "handoff"
                  ? "Assign in a direct message and withdraw any summary. Only the reviewed title and instructions go with the task. Delivered messages stay in the thread."
                  : "Keep this task, link private sessions and cancel the duplicate. Its earlier receipts stay on the closed task."}
            </p>
            {review && (
              <button type="button" onClick={() => confirm(false)}>
                Back
              </button>
            )}
            <button type="button" disabled={unavailable} onClick={() => void submit()}>
              {!review
                ? "Review"
                : mode === "merge"
                  ? "Merge tasks"
                  : mode === "summary"
                    ? "Share summary"
                    : "Assign in DM"}
            </button>
          </fieldset>
        </details>
      )}
    </div>
  );
}

export function SessionTask({ ctx, sessionId }: { ctx: TaskActions; sessionId: string }) {
  const scope = useContext(TaskScope);
  const toast = useAppToast();
  const [target, select] = useState("");
  const [title, rename] = useState("");
  const [busy, setBusy] = useState(false);
  const board = ctx.board;
  if (!board?.sharing || !scope?.connection) return null;
  const tasks = board.tasks.filter(
    (t) =>
      t.assigneeId === board.userId &&
      t.requesterId === board.userId &&
      !t.threadId &&
      t.status !== "done" &&
      t.status !== "cancelled",
  );
  const chosen = tasks.find((t) => t.id === target);
  const connection = scope.connection;
  async function save() {
    if (!board || busy || ctx.saving || !ctx.current()) return;
    setBusy(true);
    try {
      const { sessions } = await apiFetch<{ sessions: Array<{ id: string; source: string }> }>(
        connection,
        "/v1/account-remote-access/tracking",
        {
          method: "POST",
          body: JSON.stringify({ teamId: board.teamId, userId: board.userId }),
        },
      );
      if (!ctx.current()) return;
      const source = sessions.find((s) => s.id === sessionId)?.source;
      if (!source) {
        toast?.("Choose this session under Remote access → Track my work first.", "error");
        return;
      }
      const saved = chosen
        ? await ctx.save({
            action: "source",
            attach: true,
            taskId: chosen.id,
            revision: chosen.revision,
            source,
          })
        : !target && title.trim()
          ? await ctx.save({
              action: "create",
              title: title.trim(),
              assigneeId: board.userId,
              trackedSource: source,
            })
          : null;
      if (saved && ctx.current()) {
        const id =
          chosen?.id ??
          saved.sharing?.sources.find(
            (s) =>
              s.source === source &&
              saved.tasks.some((t) => t.id === s.taskId && t.status === "assigned"),
          )?.taskId;
        ctx.open({ kind: "tasks", id });
      }
    } catch {
      if (ctx.current()) toast?.("Check this computer’s account and workspace.", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="tt-privacy" disabled={busy || ctx.saving}>
      <p>
        Use a session selected under Remote access → Track my work. The link stays private and sends
        no transcript.
      </p>
      <DropdownSelect
        floating
        searchable
        label="Task"
        value={target}
        options={[
          { value: "", label: "Create private task" },
          ...tasks.map((t) => ({ value: t.id, label: t.title })),
        ]}
        onChange={select}
      />
      {!target && (
        <textarea
          aria-label="Private task title"
          placeholder="What needs to be done?"
          maxLength={300}
          value={title}
          onChange={(e) => rename(e.target.value)}
        />
      )}
      <button type="button" disabled={target ? !chosen : !title.trim()} onClick={() => void save()}>
        {target ? "Attach to task" : "Create private task"}
      </button>
      <button type="button" onClick={() => ctx.openSession(sessionId)}>
        Return to conversation
      </button>
    </fieldset>
  );
}
