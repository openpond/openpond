import { createPortal } from "react-dom";
import { AgentSetupDialogFrame } from "../chat/AgentSetupDialogs";
import { useAgentDirectory } from "../schedules/work-agent-directory";
import { WorkAgentBuilder, type FilePin } from "../schedules/WorkAgentBuilder";
import { ConfirmTransfer, SharePins } from "./TaskTransfer";
import { useContext, useState, useMemo, useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { TeamTaskItem, TeamTaskBoard, TeamTaskLink, FileOutputRef } from "@openpond/contracts";
import { api } from "../../api";
import { apiFetch } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { TaskScope } from "./TeamTasks";
import { useTeamTasks, type TaskActions } from "./TeamTasks";
import { DropdownSelect } from "../DropdownSelect";

type LibraryFile = {
  id: string;
  name: string;
  byteCount: number;
  shared: boolean;
  revision?: number;
  conversationID: string | null;
  createdAt: string;
};
type Chat = { id: string; title: string };
type Actions = TaskActions & { board: TeamTaskBoard };
export function useTaskLibrary<K extends "files" | "chats">(kind: K, enabled: boolean) {
  const scope = useContext(TaskScope);
  const connection = scope?.connection ?? null;
  const query = useInfiniteQuery({
    queryKey: ["task-library", kind, connectionQueryScope(connection), scope?.teamId, scope?.actorId],
    enabled: enabled && !!connection && !!scope?.teamId && !!scope.actorId,
    retry: false,
    initialPageParam: "",
    queryFn: ({ signal, pageParam }) =>
      apiFetch<{ items: (K extends "files" ? LibraryFile : Chat)[]; nextCursor: string | null }>(
        connection!,
        "/v1/team-chat/task-library?" +
          new URLSearchParams({ teamId: scope!.teamId!, kind, cursor: pageParam }),
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    gcTime: 0,
  });
  useErrorToast(enabled ? query.error?.message : null);
  return { ...query, items: query.isError ? [] : (query.data?.pages.flatMap((p) => p.items) ?? []) };
}

async function external(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("This file link cannot be opened safely.");
  if (window.openpond?.browser?.openExternal) {
    const result = await window.openpond.browser.openExternal({
      conversationId: "team-tasks",
      url: url.href,
    });
    if (!result.ok) throw new Error("Could not open the linked item.");
  } else window.open(url.href, "_blank", "noopener,noreferrer");
}

export function LinkButton({ link, label }: { link: TeamTaskLink; label?: string }) {
  const { teamId, connection } = useContext(TaskScope)!;
  const toast = useAppToast();
  const [busy, setBusy] = useState(false);
  async function open() {
    if (!connection || !teamId) return;
    setBusy(true);
    try {
      if (link.kind === "drive" && link.url) {
        if (!["drive.google.com", "docs.google.com"].includes(new URL(link.url).hostname))
          throw new Error("Invalid Drive link.");
        return await external(link.url);
      }
      if (link.kind === "output") {
        const file = await apiFetch<{ id: string; downloadURL: string; revision?: number }>(
          connection,
          "/v1/team-chat/task-library?" + new URLSearchParams({ teamId, fileId: link.id }),
        );
        if (file.id !== link.id || (link.version && String(file.revision) !== link.version))
          throw new Error("The linked file changed. Open Files to review the current version.");
        return await external(file.downloadURL);
      }
      if (link.kind === "attachment")
        return await external((await api.teamChatAttachmentDownload(connection, teamId, link.id)).url);
      const inventory = await api.hostedSavedWork(connection);
      const id =
        link.kind === "conversation"
          ? link.id
          : inventory.runs.find((r) => r.teamId === teamId && r.id === link.id)?.conversationId;
      if (!id || !inventory.webBaseUrl) throw new Error("The conversation is unavailable.");
      return await external(new URL("/sandboxes/work/" + encodeURIComponent(id), inventory.webBaseUrl).href);
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Unable to open this item.", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="tt-link" onClick={() => void open()} disabled={busy}>
      {label ?? link.title}
      {link.version ? " / Pinned v" + link.version : ""}
      {link.kind === "drive" ? " / Live" : link.kind === "attachment" ? " / Sent copy" : ""}
    </button>
  );
}

export function TaskFiles({ task }: { task: TeamTaskItem; actions: Actions }) {
  if (!task.links.length) return null;
  return (
    <section className="tt-links">
      <small>Files and links</small>
      {task.links.map((l) => (
        <LinkButton key={l.kind + l.id} link={l} />
      ))}
    </section>
  );
}

// Private desktop session and file references stay on this device and never enter the task request.
type PrivateLink = { kind: "chat" | "file"; sessionId: string; id: string; title: string; revision?: number };
function localKey(board: TeamTaskBoard, taskId: string) {
  return JSON.stringify(["openpond:team-task-links", board.teamId, board.userId, taskId]);
}
function readLocal(board: TeamTaskBoard, id: string): PrivateLink[] {
  try {
    const links = JSON.parse(localStorage.getItem(localKey(board, id)) ?? "[]");
    return Array.isArray(links)
      ? links.filter(
          (x) =>
            x && typeof x.id === "string" && typeof x.sessionId === "string" && typeof x.title === "string",
        )
      : [];
  } catch {
    return [];
  }
}
function saveLocal(board: TeamTaskBoard, id: string, items: PrivateLink[]) {
  localStorage.setItem(localKey(board, id), JSON.stringify(items));
  window.dispatchEvent(new Event("openpond:private-task-links"));
}

// Build the reverse index once for Files, including links added while the view stays open.
function subscribePrivateLinks(changed: () => void) {
  window.addEventListener("openpond:private-task-links", changed);
  return () => window.removeEventListener("openpond:private-task-links", changed);
}
export function useTaskFileIndex(board: TeamTaskBoard | undefined) {
  const [generation, refresh] = useState(0);
  useEffect(() => subscribePrivateLinks(() => refresh((previous) => previous + 1)), []);
  return useMemo(() => {
    const result = new Map<string, TeamTaskItem[]>();
    const link = (key: string, t: TeamTaskItem) => result.set(key, [...(result.get(key) ?? []), t]);
    if (board)
      for (const t of board.tasks) {
        for (const local of readLocal(board, t.id))
          if (local.kind === "file") link(JSON.stringify([local.sessionId, local.id, local.revision]), t);
        for (const l of t.links) if (l.kind === "output") link(l.id, t);
      }
    return (file: FileOutputRef) =>
      result.get(
        file.location.kind === "managed"
          ? file.location.fileId
          : JSON.stringify([file.sourceTaskId, file.id, file.revision]),
      );
  }, [board, generation]);
}

export function TaskSessions({ task, actions: a }: { task: TeamTaskItem; actions: Actions }) {
  const toast = useAppToast();
  const [items, set] = useState(() => readLocal(a.board, task.id));
  const [editing, edit] = useState(false);
  const created = a.sessions.filter((s) => {
    const meta = s.metadata?.teamTask as { teamId: string; id: string; userId: string } | undefined;
    return meta?.teamId === task.teamId && meta.id === task.id && meta.userId === a.board.userId;
  });
  const existing = items.filter((l) => a.sessions.some((s) => s.id === l.sessionId));
  const options = a.sessions
    .filter((s) => !existing.some((l) => l.id === s.id) && !created.some((c) => c.id === s.id))
    .map((s) => ({ value: s.id, label: s.title }));
  function change(next: PrivateLink[]) {
    try {
      saveLocal(a.board, task.id, next);
      set(next);
      edit(false);
    } catch {
      toast?.("Could not save the private link on this device.", "error");
    }
  }
  function open(id: string) {
    a.close();
    a.openSession(id);
  }
  return (
    <section className="tt-links">
      {(existing.length > 0 || created.length > 0) && <small>Private on this Desktop</small>}
      {created.map((s) => (
        <button className="tt-link" key={s.id} onClick={() => open(s.id)}>
          {s.title}
        </button>
      ))}
      {existing.map((l) => (
        <div key={l.id} className="tt-actions">
          <button className="tt-link" onClick={() => open(l.sessionId)}>
            {l.title}
            {l.revision ? " / v" + l.revision : ""}
          </button>
          <button onClick={() => change(items.filter((i) => i !== l))}>Unlink</button>
        </div>
      ))}
      {editing ? (
        <>
          <small>Only you can see this link on this Desktop. The chat stays private.</small>
          <DropdownSelect
            label="Private conversation on Desktop"
            triggerContent="Choose a private conversation"
            searchable
            floating
            topLayer
            value=""
            options={options}
            onChange={(value) =>
              change([
                ...items,
                {
                  kind: "chat",
                  id: value,
                  sessionId: value,
                  title: options.find((o) => o.value === value)!.label,
                },
              ])
            }
          />
          <button type="button" className="tt-link" onClick={() => edit(false)}>Cancel</button>
        </>
      ) : (
        options.length > 0 && (
          <button className="tt-link" title="Save a shortcut on this Desktop without sharing the chat" onClick={() => edit(true)}>
            Link private chat
          </button>
        )
      )}
    </section>
  );
}

export function AttachOutput({ file, actions: a }: { file: FileOutputRef; actions: Actions }) {
  const toast = useAppToast();
  const [id, select] = useState("");
  const target = a.board.tasks.find((t) => t.id === id);
  const local = file.location.kind === "local";
  const options = a.board.tasks.filter(
    (t) => t.requesterId === a.board.userId || t.assigneeId === a.board.userId,
  );
  async function attach() {
    if (!target) return;
    if (local) {
      try {
        const items = readLocal(a.board, id).filter((l) => l.id !== file.id);
        saveLocal(a.board, id, [
          ...items,
          {
            kind: "file",
            sessionId: file.sourceTaskId,
            title: file.title,
            id: file.id,
            revision: file.revision,
          },
        ]);
      } catch {
        toast?.("Cannot save a file reference on this computer.", "error");
        return;
      }
    } else if (file.location.kind === "managed") {
      if (
        !(await a.save({
          action: "update",
          taskId: id,
          revision: target.revision,
          links: [
            ...target.links,
            { kind: "output", id: file.location.fileId, title: file.title, version: String(file.revision) },
          ],
        }))
      )
        return;
    } else return;
    a.open({ kind: "tasks", id });
  }
  return (
    <>
      <h3>
        {file.title} / v{file.revision}
      </h3>
      <p>
        {local
          ? "Attach a private reference on Desktop, or transfer the selected version to OpenPond."
          : "The link keeps the file’s existing permissions."}
      </p>
      <DropdownSelect
        floating
        topLayer
        searchable
        label="Task"
        triggerContent={target ? undefined : "Choose a task"}
        options={options.map((t) => ({ value: t.id, label: t.title, description: a.name(t.assigneeId) }))}
        value={id}
        onChange={select}
      />
      <div className="tt-actions">
        <button disabled={!target || a.saving} className="tt-primary" onClick={() => void attach()}>
          Attach to task
        </button>
        {local && (
          <ConfirmTransfer file={file} actions={a} onPin={(link) => a.open({ kind: "link", link })} />
        )}
        {local && /^(application\/pdf|image\/(png|jpeg|webp|gif))$/.test(file.contentType) && (
          <button onClick={() => a.open({ kind: "new", file })}>Assign with a copy</button>
        )}
      </div>
    </>
  );
}

export function HostedFileAction({
  actions: a,
  page,
}: {
  actions: Actions;
  page: { kind: "share"; name: string; id: string; revision: number } | { kind: "link"; link: TeamTaskLink };
}) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const [selection, select] = useState("");
  const [busy, lock] = useState(false);
  const mine = a.board.tasks.filter(
    (t) => t.requesterId === a.board.userId || t.assigneeId === a.board.userId,
  );
  const target = mine.find((t) => t.id === selection);
  async function submit() {
    if (!selection || !scope.connection) return;
    if (page.kind === "link") {
      if (!target) return;
      const links = [
        ...target.links.filter((l) => l.kind !== page.link.kind || l.id !== page.link.id),
        page.link,
      ];
      if (await a.save({ action: "update", taskId: target.id, revision: target.revision, links }))
        a.open({ kind: "tasks", id: selection });
      return;
    }
    lock(true);
    try {
      const response = await apiFetch<{ shared: boolean }>(
        scope.connection,
        "/v1/team-chat/tasks/share-file",
        {
          method: "POST",
          body: JSON.stringify({
            teamId: a.board.teamId,
            fileId: page.id,
            revision: page.revision,
            recipientId: selection,
          }),
        },
      );
      if (!response.shared) throw new Error("The file was not shared.");
      a.refresh();
      a.close();
      toast?.("Shared with " + a.name(selection) + ".", "success");
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not share this file.", "error");
    } finally {
      lock(false);
    }
  }
  return (
    <fieldset disabled={busy || a.saving}>
      {page.kind === "share" ? (
        <>
          <strong>
            {page.name} / v{page.revision}
          </strong>
          <DropdownSelect
            label="Recipient"
            triggerContent={selection ? a.name(selection) : "Choose a teammate"}
            floating
            topLayer
            searchable
            value={selection}
            onChange={select}
            options={scope.members
              .filter((m) => m.userId !== a.board.userId && !m.blocked)
              .map((m) => ({ value: m.userId, label: m.name, description: m.handle ?? m.userId.slice(-6) }))}
          />
          <p>This gives the selected teammate access to this file. The source conversation stays private.</p>
        </>
      ) : (
        <>
          <strong>{page.link.title}</strong>
          <DropdownSelect
            label="Task"
            triggerContent={target ? undefined : "Choose a task"}
            floating
            topLayer
            searchable
            value={selection}
            onChange={select}
            options={mine.map((t) => ({ value: t.id, label: t.title, description: a.name(t.assigneeId) }))}
          />
          {target && (
            <SharePins
              key={target.id}
              actions={a}
              recipient={target.assigneeId === a.board.userId ? target.requesterId : target.assigneeId}
              links={[page.link]}
            />
          )}
          <p>Only people who already have file access can open this link.</p>
          <button onClick={() => a.open({ kind: "new", title: page.link.title, link: page.link })}>
            New task with this file
          </button>
        </>
      )}
      <button
        className="tt-primary"
        disabled={page.kind === "share" ? !selection : !target}
        onClick={() => void submit()}
      >
        {page.kind === "share"
          ? "Share with " + (selection ? a.name(selection) : "teammate")
          : "Attach to task"}
      </button>
    </fieldset>
  );
}

export function HostedFiles({ shared, active }: { shared: boolean; active: boolean }) {
  const a = useTeamTasks();
  const scope = useContext(TaskScope);
  const files = useTaskLibrary("files", active && !!a);
  const [pin, setFile] = useState<FilePin & { owner: string; team: string }>();
  const [selected, choose] = useState("");
  const context = a?.board && scope?.connection && pin?.team === a.board.teamId && pin.owner === a.board.userId
    ? { connection: scope.connection, owner: { teamId: pin.team, actorId: pin.owner } } : null;
  const directory = useAgentDirectory(context, active && !!context);
  const agents = directory.data?.tasks.filter(d => (d.access === "creator" || d.access === "agent") && d.canRunNow) ?? [];
  const executor = agents.find(d => d.definitionId === selected);
  const toast = useAppToast();
  if (!a) return null;
  const entries = files.items.filter((f) => f.shared === shared);
  const attachments = shared
    ? (a.board?.tasks.flatMap((t) =>
        t.links
          .filter((l) => l.kind === "attachment" && t.requesterId !== a.board!.userId)
          .map((l) => ({ task: t, link: l })),
      ) ?? [])
    : [];
  return (
    <div className="tt-files">
      {active && context && pin && directory.data && createPortal(
        <AgentSetupDialogFrame title={pin.name} busy={false} error={null} onClose={() => setFile(undefined)}>
          <DropdownSelect label="Use with agent" floating topLayer searchable value={selected}
            options={[{ value: "", label: "New agent" }, ...agents.map(agent => ({ value: agent.definitionId, label: agent.name }))]}
            onChange={choose} />
          {(!selected || executor) && <WorkAgentBuilder key={selected} context={context} directory={directory.data}
            initialFiles={[{ id: pin.id, name: pin.name, version: pin.version }]} agent={executor}
            done={async (_id, conversationId) => {
              setFile(undefined);
              a.refresh();
              toast?.(conversationId ? "Run requested. Follow it in Activity." : "Agent saved in Activity.", "success");
            }} />}
        </AgentSetupDialogFrame>, document.body)}
      {files.isLoading && <p>Loading files…</p>}
      {shared && !entries.length && !attachments.length && !files.isLoading && (
        <p>No shared files on this page.</p>
      )}
      {entries.map((f) => {
        const link: TeamTaskLink = {
          id: f.id,
          title: f.name,
          kind: "output",
          version: f.revision ? String(f.revision) : undefined,
        };
        const linked = a.board?.tasks.filter((t) =>
          t.links.some((l) => l.kind === "output" && l.id === f.id),
        );
        return (
          <article key={f.id} className="tt-card">
            <LinkButton link={link} />
            <small>OpenPond / {new Date(f.createdAt).toLocaleDateString()}</small>
            <div className="tt-actions">
              {f.revision && a.board && <button type="button" onClick={() => {
                choose("");
                setFile({ id: f.id, name: f.name, version: String(f.revision), owner: a.board!.userId, team: a.board!.teamId });
              }}>Use with agent</button>}
              {f.conversationID && (
                <LinkButton link={{ kind: "conversation", id: f.conversationID, title: "View chat" }} />
              )}
              {linked?.map((t) => (
                <button type="button" key={t.id} onClick={() => a.open({ kind: "tasks", id: t.id })}>
                  {t.title}
                </button>
              ))}
              <button type="button" onClick={() => a.open({ kind: "link", link })}>
                Attach to task
              </button>
              {!shared &&
                !!f.revision &&
                scope?.members.some((m) => !m.blocked && m.userId !== scope.actorId) && (
                  <button
                    type="button"
                    onClick={() => a.open({ kind: "share", name: f.name, id: f.id, revision: f.revision! })}
                  >
                    Share
                  </button>
                )}
            </div>
          </article>
        );
      })}
      {attachments.map(({ task, link }) => (
        <article className="tt-card" key={task.id + link.id}>
          <LinkButton link={link} />
          <button className="tt-link" onClick={() => a.open({ kind: "tasks", id: task.id })}>
            {task.title}
          </button>
        </article>
      ))}
      {files.hasNextPage && (
        <button type="button" className="tt-link" onClick={() => void files.fetchNextPage()}>
          Load more
        </button>
      )}
    </div>
  );
}
