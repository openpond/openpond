import { DeadlineProposal } from "./DeadlineProposal";
import { zoneLabel } from "../schedules/scheduledWorkFormatting";
import { LocalFilePicker, SharePins } from "./TaskTransfer";
import { ApprovalRequest } from "./TaskWorkflow";
import { useContext, useState, useRef } from "react";
import type {
  FileOutputRef,
  TeamTaskBoard,
  TeamTaskLink,
  TeamTaskItem,
  TeamChatThread,
  TeamChatMessage,
  ChatAttachment,
} from "@openpond/contracts";
import { api } from "../../api";
import { useAppToast } from "../../app/AppToastContext";
import { TaskScope } from "./TeamTasks";
import { teamChatThreadTitle } from "../../lib/team-chat-thread";
import { DropdownSelect } from "../DropdownSelect";
import { VoiceInputButton } from "../voice/VoiceInputButton";
import { useTaskLibrary } from "./TaskFiles";
import type { TaskActions } from "./TeamTasks";

type Source = {
  kind: "new";
  requestApproval?: boolean;
  onCreated?(): void;
  thread?: TeamChatThread;
  message?: TeamChatMessage;
  title?: string;
  file?: FileOutputRef;
  link?: TeamTaskLink;
};
type Edit = { kind: "edit"; task: TeamTaskItem };
type Actions = TaskActions & { board: TeamTaskBoard };

export function dateFields(value: string | null) {
  if (!value || value.length === 10) return [value || "", ""] as const;
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString();
  return [local.slice(0, 10), local.slice(11, 16)] as const;
}
function driveLink(raw: string): TeamTaskLink {
  const u = new URL(raw);
  const id = u.pathname.match(/\/(?:d|folders)\/([\w-]+)/)?.[1] ?? u.searchParams.get("id");
  if (
    !id ||
    !["docs.google.com", "drive.google.com"].includes(u.hostname) ||
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port
  )
    throw new Error("Enter a Google Drive file link.");
  return { kind: "drive", title: "Google Drive", id, url: u.href };
}

export function TaskEditor({ page, actions: a, onSaved, onBusyChange }: {
  page: Source | Edit;
  actions: Actions;
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const { teamId, userId, tasks } = a.board;
  const [draft] = useState(() => crypto.randomUUID());
  const task = page.kind === "edit" ? page.task : null;
  const source = page.kind === "new" ? page : undefined;
  const thread = source?.thread ?? a.threads.find((t) => t.id === task?.threadId);
  const message = source?.message;
  const owner = !task || task.requesterId === userId;
  const dm = thread?.kind === "dm";
  const [review, setReview] = useState<{ sourceRunId?: string; definitionId?: string; expiry?: string }>({});
  const [direct, setDirect] = useState(false);
  const audience = thread && !direct ? thread : undefined;
  const [person, select] = useState(
    task?.assigneeId ??
      thread?.participants.find((p) => dm && p.userId !== userId)?.userId ??
      (source?.file || source?.requestApproval || thread ? "" : userId),
  );
  const [title, setTitle] = useState((task?.title ?? message?.body ?? source?.title ?? "").slice(0, 300));
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [day, hour] = dateFields(task?.dueAt ?? null);
  const [date, setDate] = useState(day),
    [time, setTime] = useState(hour);
  const [links, setLinks] = useState<TeamTaskLink[]>(
    task?.links ??
      (source?.link
        ? [source.link]
        : (message?.attachments.map((f) => ({ kind: "attachment", id: f.id, title: f.name })) ?? [])),
  );
  const [picker, pick] = useState<"files" | "chats" | "drive" | null>(null);
  const [drive, changeDrive] = useState("");
  const [file, attach] = useState<FileOutputRef | File | null>(source?.file ?? null);
  const [fileKey, rekey] = useState(() => crypto.randomUUID());
  const [parentId, parent] = useState(task?.parentId ?? null);
  const [dependsOn, depend] = useState(task?.dependsOn ?? []);
  const [working, lock] = useState(false);
  const active = useRef(false);
  const files = useTaskLibrary("files", picker === "files");
  const chats = useTaskLibrary("chats", picker === "chats");
  const members = scope.members.filter(
    (m) =>
      !m.blocked &&
      m.userId !== userId &&
      (!audience || audience.participants.some((p) => p.userId === m.userId)),
  );
  const options = [
    ...(!source?.file && !source?.requestApproval && (!thread || !dm)
      ? [{ value: userId, label: "Myself" }]
      : []),
    ...members.map((m) => ({
      value: m.userId,
      label: m.name || m.handle || "Team member",
      description: m.handle ?? m.userId.slice(-6),
    })),
  ];
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const taskOptions = tasks
    .filter((row) => row.id !== task?.id)
    .map((row) => ({ value: row.id, label: row.title, description: a.name(row.assigneeId) }));
  function add(link: TeamTaskLink) {
    setLinks([...links.filter((l) => l.kind !== link.kind || l.id !== link.id), link]);
    pick(null);
    changeDrive("");
  }
  const canCopy = !task && !message && person && person !== userId && (!thread || dm || direct);
  async function submit() {
    if (active.current || !title.trim() || !person || !scope.connection) return;
    active.current = true;
    lock(true);
    onBusyChange?.(true);
    try {
      let threadId = audience?.id;
      let attachmentIds: string[] | undefined;
      const extra = picker === "drive" && drive.trim() ? [driveLink(drive.trim())] : [];
      if (file) {
        if (!canCopy) throw new Error("Choose a direct message recipient for this file.");
        const sizeBytes = file instanceof File ? file.size : file.sizeBytes;
        const mediaType = file instanceof File ? file.type : file.contentType;
        if (
          sizeBytes <= 0 ||
          sizeBytes > 12 * 1024 * 1024 ||
          !["image/png", "image/webp", "image/jpeg", "image/gif", "application/pdf"].includes(mediaType)
        )
          throw new Error("Choose a supported image or PDF up to 12 MiB.");
        let contentsBase64: string;
        if (file instanceof File) {
          contentsBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]!);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          });
        } else {
          const result = await api.workspaceTool(scope.connection, file.sourceTaskId, {
            action: "work_output_read",
            source: "ui_button",
            args: { outputId: file.id, revision: file.revision },
          });
          if (!result.ok) throw new Error(result.output);
          contentsBase64 = (result.data as { contentsBase64: string }).contentsBase64;
        }
        const attachment: ChatAttachment = {
          id: fileKey,
          name: file instanceof File ? file.name : file.title,
          mediaType,
          sizeBytes,
          kind: mediaType === "application/pdf" ? "file" : "image",
          contentsBase64,
        };
        if (!a.current()) return;
        if (!threadId) threadId = (await api.teamChatDm(scope.connection, teamId, person)).thread.id;
        if (!a.current()) return;
        const ready = await api.uploadTeamChatAttachment(scope.connection, threadId, { teamId, attachment });
        attachmentIds = [ready.id];
      }
      const changed = date !== day || time !== hour;
      const fields = {
        notes: notes.trim(),
        links: [...links, ...extra],
        ...(owner
          ? {
              title: title.trim(),
              assigneeId: person,
              parentId,
              dependsOn,
              ...(!task || changed
                ? {
                    timeZone: tz,
                    dueAt: date ? (time ? new Date(date + "T" + time).toISOString() : date) : null,
                  }
                : {}),
            }
          : {}),
      };
      const result = await a.save(
        task
          ? { action: "update", taskId: task.id, revision: task.revision, ...fields }
          : {
              ...fields,
              action: "create",
              title: title.trim(),
              assigneeId: person,
              threadId,
              messageId: direct ? undefined : message?.id,
              attachmentIds,
              sourceRunId: review.sourceRunId,
              followUp:
                review.definitionId && review.expiry
                  ? { definitionId: review.definitionId, expiresAt: new Date(review.expiry).toISOString() }
                  : undefined,
            },
      );
      if (result) {
        if (!direct && title.trim() === source?.title) source.onCreated?.();
        const created =
          task ??
          result.tasks.find(
            (t) =>
              !tasks.some((row) => row.id === t.id) &&
              t.requesterId === userId &&
              t.title === title.trim() &&
              t.assigneeId === person,
          );
        if (onSaved) onSaved();
        else a.open({ kind: "tasks", id: created?.id, delegated: person !== userId });
        toast?.(
          task ? "Task updated." : person === userId ? "Task saved." : "Assigned to " + a.name(person) + ".",
          "success",
        );
      }
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Unable to save the task.", "error");
    } finally {
      active.current = false;
      lock(false);
      onBusyChange?.(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={working || a.saving}>
        <div className="tt-actions">
          <strong>{scope.teamName || "Current workspace"}</strong>
          {toast && owner && !task && (
            <VoiceInputButton
              connection={scope.connection}
              key={person + String(direct)}
              transcriptionChannelKey={"assignment:" + draft + ":" + person + ":" + direct}
              buttonClassName="tt-voice"
              showToast={toast}
              submitLabel="Use transcript"
              onTranscript={(text) => setTitle((old) => (old ? old + " " : "") + text)}
            />
          )}
        </div>
        {source?.requestApproval && <ApprovalRequest actions={a} value={review} onChange={setReview} />}
        {!task && !message && !source?.file && !source?.requestApproval && (
          <button className="tt-link" type="button" onClick={() => a.open({ kind: "propose", text: title })}>
            Propose assignments from text or voice
          </button>
        )}
        <label>
          Task
          <input
            required
            maxLength={300}
            disabled={!owner}
            value={title}
            placeholder="What needs to be done?"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <DropdownSelect
          label="Assign to"
          floating
          topLayer
          searchable
          disabled={!owner || dm || (!!task && !thread)}
          value={person}
          options={options}
          triggerContent={person ? "Assigned to " + a.name(person) : "Choose a teammate"}
          onChange={(value) => {
            select(value);
            if (value === userId) attach(null);
          }}
        />
        {!task && thread && !dm && !message && (
          <label className="tt-check">
            <input
              type="checkbox"
              checked={direct}
              onChange={(e) => {
                setDirect(e.target.checked);
                setNotes("");
                setTitle("");
                setLinks([]);
                setDate("");
                setTime("");
                parent(null);
                depend([]);
                pick(null);
                changeDrive("");
                attach(null);
              }}
            />
            Send privately instead
          </label>
        )}
        <div className="tt-actions">
          <label>
            Due date
            <input type="date" value={date} disabled={!owner} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Time ({zoneLabel(tz, date && date + "T" + (time || "12:00"))})
            <input
              type="time"
              value={time}
              disabled={!owner || !date}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
        </div>
        {owner && (
          <DeadlineProposal
            key={person + String(direct)}
            actions={a}
            zone={tz}
            onChange={(date, time) => {
              setDate(date);
              setTime(time);
            }}
          />
        )}
        <label>
          Shared notes
          <textarea rows={3} maxLength={16000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="tt-actions">
          <button type="button" onClick={() => pick("files")}>
            Attach file
          </button>
          <button type="button" onClick={() => pick("chats")}>
            Link hosted chat
          </button>
          <button type="button" onClick={() => pick("drive")}>
            Link Drive
          </button>
        </div>
        {picker === "files" && (
          <>
            <DropdownSelect
              label="OpenPond files"
              triggerContent="Choose a file"
              value=""
              floating
              topLayer
              searchable
              options={files.items.map((f) => ({
                value: f.id,
                label: f.name,
                description: f.shared ? "Shared with me" : "My files",
              }))}
              onChange={(id) => {
                const f = files.items.find((x) => x.id === id)!;
                add({
                  id,
                  kind: "output",
                  title: f.name,
                  version: f.revision ? String(f.revision) : undefined,
                });
              }}
            />
            <LocalFilePicker actions={a} onPin={add} />
            {files.hasNextPage && (
              <button type="button" onClick={() => void files.fetchNextPage()}>
                Load more files
              </button>
            )}
          </>
        )}
        {picker === "chats" && (
          <>
            <DropdownSelect
              label="Hosted conversation"
              triggerContent="Choose a hosted conversation"
              value=""
              floating
              topLayer
              searchable
              options={chats.items.map((c) => ({ value: c.id, label: c.title }))}
              onChange={(id) =>
                add({ id, kind: "conversation", title: chats.items.find((x) => x.id === id)!.title })
              }
            />
            {chats.hasNextPage && (
              <button type="button" onClick={() => void chats.fetchNextPage()}>
                Load more chats
              </button>
            )}
          </>
        )}
        {picker === "drive" && (
          <label>
            Live Google Drive link
            <input type="url" value={drive} onChange={(e) => changeDrive(e.target.value)} />
          </label>
        )}
        {links.map((l) => (
          <button
            key={l.kind + l.id}
            type="button"
            onClick={() => setLinks(links.filter((item) => item !== l))}
          >
            {l.title} {l.version ? "v" + l.version : ""} ×
          </button>
        ))}
        <SharePins
          key={person}
          actions={a}
          recipient={person === userId && task ? task.requesterId : person}
          links={links.filter((l) => !task?.links.some((prior) => prior.id === l.id))}
        />
        {canCopy && !file && (
          <label>
            Send a copy in the DM
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => {
                attach(e.target.files?.[0] ?? null);
                rekey(crypto.randomUUID());
              }}
            />
          </label>
        )}
        {file && (
          <button type="button" onClick={() => attach(null)}>
            Send a copy of {file instanceof File ? file.name : file.title} ×
          </button>
        )}
        {owner && taskOptions.length > 0 && (
          <details>
            <summary>Parent and prerequisites</summary>
            <DropdownSelect
              label="Parent"
              value={parentId ?? ""}
              options={[{ value: "", label: "No parent" }, ...taskOptions]}
              floating
              topLayer
              searchable
              onChange={(id) => parent(id || null)}
            />
            <DropdownSelect
              label="Waiting on"
              triggerContent="Choose a prerequisite"
              value=""
              options={taskOptions.filter((o) => !dependsOn.includes(o.value))}
              floating
              topLayer
              searchable
              onChange={(id) => depend([...dependsOn, id])}
            />
            {dependsOn.map((id) => (
              <button key={id} type="button" onClick={() => depend(dependsOn.filter((x) => x !== id))}>
                {tasks.find((x) => x.id === id)?.title} ×
              </button>
            ))}
          </details>
        )}
        <p className="tt-review">
          {task
            ? task.threadId
              ? "Visible in the original conversation"
              : "Private to you"
            : audience
              ? "Visible in " + teamChatThreadTitle(audience, userId)
              : person === userId
                ? "Private to you"
                : person
                  ? "Direct message to " + a.name(person)
                  : "Select a recipient"}
          . Linked items retain their original permissions.
        </p>
        <button
          type="submit"
          className="tt-primary"
          disabled={
            !person ||
            !title.trim() ||
            title.length > 300 ||
            (source?.requestApproval && (!review.sourceRunId || person === userId))
          }
        >
          {working
            ? "Saving…"
            : task
              ? "Save changes"
              : message
                ? "Create task"
                : person === userId && !audience
                  ? "Save task"
                  : "Send task"}
        </button>
      </fieldset>
    </form>
  );
}
