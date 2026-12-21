import { rememberAssignments } from "./TaskRecovery";
import { zoneLabel } from "../schedules/scheduledWorkFormatting";
import { useContext, useRef, useState } from "react";
import type { TeamTaskBoard } from "@openpond/contracts";
import { useAppToast } from "../../app/AppToastContext";
import { apiFetch } from "../../api/api-client";
import { DropdownSelect } from "../DropdownSelect";
import { VoiceInputButton } from "../voice/VoiceInputButton";
import { TaskScope } from "./TeamTasks";
import { dateFields } from "./TaskEditor";
import type { TaskActions } from "./TeamTasks";

type Proposal = { title: string; notes: string; assigneeId: string | null; dueAt: string | null };
type Draft = Omit<Proposal, "dueAt"> & {
  id: string;
  date: string;
  time: string;
  sent?: boolean;
  uncertain?: boolean;
};
export function TaskProposal({
  actions: a,
  initial,
}: {
  actions: TaskActions & { board: TeamTaskBoard };
  initial?: string;
}) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const [instruction, change] = useState(initial ?? "");
  const [busy, lock] = useState(false);
  const [drafts, set] = useState<Draft[]>([]);
  const active = useRef(false);
  const [id, rekey] = useState(() => crypto.randomUUID());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const options = [
    { value: a.board.userId, label: "Myself" },
    ...scope.members
      .filter((m) => !m.blocked && m.userId !== a.board.userId)
      .map((m) => ({
        value: m.userId,
        label: m.name || m.handle || "Team member",
        description: m.handle ?? m.userId.slice(-6),
      })),
  ];
  function edit(row: Draft, patch: Partial<Draft>) {
    set((list) => list.map((item) => (item === row ? { ...item, ...patch, id: crypto.randomUUID() } : item)));
  }
  async function propose() {
    if (!scope.connection || !instruction.trim() || active.current) return;
    active.current = true;
    lock(true);
    try {
      const { proposals } = await apiFetch<{ proposals: Proposal[] }>(
        scope.connection,
        "/v1/team-chat/tasks/propose",
        {
          method: "POST",
          body: JSON.stringify({ teamId: a.board.teamId, instruction, timeZone: zone, clientRequestId: id }),
        },
      );
      if (!proposals.length) toast?.("No assignments found. Edit your request and try again.", "info");
      set(
        proposals.map((row) => {
          const [date, time] = dateFields(row.dueAt);
          return {
            title: row.title,
            notes: row.notes,
            assigneeId: row.assigneeId,
            date,
            time,
            id: crypto.randomUUID(),
          };
        }),
      );
    } catch (e) {
      toast?.(e instanceof Error ? e.message : "Could not propose tasks.", "error");
    } finally {
      active.current = false;
      lock(false);
    }
  }
  async function commit() {
    if (active.current) return;
    active.current = true;
    lock(true);
    try {
      const entries = drafts.flatMap((row) =>
        row.sent || !row.assigneeId
          ? []
          : [
              {
                id: row.id,
                operation: {
                  action: "create" as const,
                  title: row.title.trim(),
                  notes: row.notes,
                  assigneeId: row.assigneeId,
                  dueAt: row.date
                    ? row.time
                      ? new Date(row.date + "T" + row.time).toISOString()
                      : row.date
                    : null,
                  timeZone: zone,
                },
              },
            ],
      );
      rememberAssignments(a.board, entries);
      for (const row of entries) {
        if (!a.current()) break;
        const result = await a.save(row.operation, row.id);
        set((list) =>
          list.map((item) => (item.id === row.id ? { ...item, sent: !!result, uncertain: !result } : item)),
        );
      }
    } catch (error) {
      toast?.(
        error instanceof Error ? error.message : "Could not retain your approved assignments.",
        "error",
      );
    } finally {
      active.current = false;
      lock(false);
    }
  }
  const pending = drafts.filter((d) => !d.sent);
  return (
    <fieldset disabled={busy || a.saving}>
      {!drafts.length ? (
        <>
          <label>
            Private request
            <textarea
              maxLength={6000}
              rows={5}
              value={instruction}
              onChange={(e) => {
                rekey(crypto.randomUUID());
                change(e.target.value);
              }}
              placeholder="Describe what needs doing, who should do it, and when it’s due."
            />
          </label>
          {toast && (
            <VoiceInputButton
              connection={scope.connection}
              showToast={toast}
              buttonClassName="tt-voice"
              transcriptionChannelKey={"proposal:" + id}
              onTranscript={(text) => {
                change((old) => [old, text].filter(Boolean).join(" "));
                rekey(crypto.randomUUID());
              }}
              submitLabel="Use transcript"
            />
          )}
          <p>
            Uses {scope.teamName || "workspace"} credits to prepare a preview. Nothing is sent until you
            confirm.
          </p>
          <button disabled={!instruction.trim()} className="tt-primary" onClick={() => void propose()}>
            Generate preview
          </button>
        </>
      ) : (
        <>
          <p>
            {scope.teamName}. Each teammate receives a separate DM. Tasks for yourself remain
            private.
          </p>
          {drafts.map((d) => (
            <fieldset className="tt-review" key={drafts.indexOf(d)} disabled={d.sent || d.uncertain}>
              {d.sent ? (
                <strong>Saved / {d.title}</strong>
              ) : (
                <>
                  <label>
                    Title
                    <input
                      value={d.title}
                      maxLength={300}
                      onChange={(e) => edit(d, { title: e.target.value })}
                    />
                  </label>
                  <DropdownSelect
                    label="Assignee"
                    triggerContent={d.assigneeId ? undefined : "Choose an assignee"}
                    searchable
                    topLayer
                    floating
                    value={d.assigneeId ?? ""}
                    options={options}
                    onChange={(assigneeId) => edit(d, { assigneeId })}
                  />
                  <label>
                    Notes
                    <textarea
                      value={d.notes}
                      maxLength={16000}
                      onChange={(e) => edit(d, { notes: e.target.value })}
                    />
                  </label>
                  <div className="tt-actions">
                    <label>
                      Date
                      <input type="date" value={d.date} onChange={(e) => edit(d, { date: e.target.value })} />
                    </label>
                    <label>
                      Time ({zoneLabel(zone, d.date && d.date + "T" + (d.time || "12:00"))})
                      <input
                        disabled={!d.date}
                        type="time"
                        value={d.time}
                        onChange={(e) => edit(d, { time: e.target.value })}
                      />
                    </label>
                    <button onClick={() => set((list) => list.filter((row) => row !== d))}>Remove</button>
                  </div>
                </>
              )}
            </fieldset>
          ))}
          {pending.length ? (
            <button
              className="tt-primary"
              disabled={pending.some(
                (d) => !d.title.trim() || !options.some((o) => o.value === d.assigneeId),
              )}
              onClick={() => void commit()}
            >
              Confirm {pending.length} remaining
            </button>
          ) : (
            <button onClick={() => a.open({ kind: "tasks", delegated: true })}>View delegated tasks</button>
          )}
        </>
      )}
    </fieldset>
  );
}
