import { rememberAssignments, dismissAssignment } from "./TaskRecovery";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  FileOutputRef,
  TeamChatMessage,
  TeamChatThread,
  TeamTaskBoard,
  TeamTaskItem,
  TeamTaskOperation,
} from "@openpond/contracts";
import { apiFetch } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { useAppToast } from "../../app/AppToastContext";
import { TeamPdfContext, TeamSidePanel } from "./TeamPdf";
import { CheckCircle2, Sparkles } from "../icons";
import "./team-tasks.css";

const TaskPanel = lazy(() => import("./TaskPanel"));
const route = "/v1/team-chat/tasks";

export type TaskPage =
  | { kind: "tasks"; id?: string; delegated?: boolean }
  | {
      kind: "new";
      requestApproval?: boolean;
      thread?: TeamChatThread;
      message?: TeamChatMessage;
      title?: string;
      onCreated?(): void;
      file?: FileOutputRef;
      link?: import("@openpond/contracts").TeamTaskLink;
    }
  | { kind: "edit"; task: TeamTaskItem }
  | {
      kind: "rule" | "run";
      task: TeamTaskItem;
      trigger?: import("@openpond/contracts").TeamTaskRule["trigger"];
      message?: boolean;
    }
  | { kind: "workflow" }
  | { kind: "chief" }
  | { kind: "propose"; text?: string }
  | { kind: "share"; id: string; revision: number; name: string }
  | { kind: "link"; link: import("@openpond/contracts").TeamTaskLink }
  | { kind: "attach"; file: FileOutputRef };

export type TaskActions = {
  board?: TeamTaskBoard;
  threads: readonly TeamChatThread[];
  current(): boolean;
  pending: boolean;
  saving: boolean;
  name(id: string): string;
  open(page: TaskPage): void;
  close(): void;
  refresh(): void;
  save(operation: TeamTaskOperation, requestId?: string): Promise<TeamTaskBoard | null>;
  openDm(id: string, task?: TeamTaskItem): Promise<unknown>;
  openChat(task: TeamTaskItem, chief: boolean, draft?: string): void;
  openSession(id: string): void;
  sessions: readonly { id: string; title: string; metadata?: Record<string, unknown> }[];
};

export const TaskScope = createContext<React.ContextType<typeof TeamPdfContext>>(null);
const TaskContext = createContext<TaskActions | null>(null);
export const useTeamTasks = () => useContext(TaskContext);

export function TeamTaskProvider({
  children,
  sessions,
  threads,
  openDm,
  openChat,
  openSession,
  accountScope,
  personalWorkspaceId,
}: {
  children: ReactNode;
  accountScope: string | null;
  personalWorkspaceId: string | null;
} & Pick<TaskActions, "threads" | "sessions" | "openDm" | "openChat" | "openSession">) {
  const shared = useContext(TeamPdfContext);
  const scope =
    shared && personalWorkspaceId
      ? { ...shared, teamId: personalWorkspaceId, teamName: "Personal workspace", members: [] }
      : shared;
  const connection = scope?.connection;
  const teamId = scope?.teamId;
  const actorId = scope?.actorId;
  const enabled = !!(connection && actorId && teamId);
  const cache = useQueryClient();
  const toast = useAppToast();
  const key = useMemo(
    () => ["team-tasks", connectionQueryScope(connection ?? null), accountScope, teamId, actorId],
    [connection, accountScope, teamId, actorId],
  );
  const owner = JSON.stringify(key);
  const active = useRef(owner);
  active.current = owner;
  const [state, setState] = useState<{ owner: string; page: TaskPage } | null>(null);
  const page = state?.owner === owner && enabled ? state.page : null;
  const [busy, setBusy] = useState<string | null>(null);
  const saving = useRef<string | null>(null);
  const retries = useRef<{ digest: string; id: string } | null>(null);
  useEffect(() => {
    setState(null);
    retries.current = null;
  }, [owner]);
  function validate(board: TeamTaskBoard) {
    if (board.userId !== actorId || board.teamId !== teamId || board.tasks.some((t) => t.teamId !== teamId)) {
      throw new Error("The workspace changed. Reopen My tasks.");
    }
    return board;
  }
  const query = useQuery({
    queryKey: key,
    enabled,
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      validate(
        await apiFetch<TeamTaskBoard>(connection!, route + "?teamId=" + encodeURIComponent(teamId!), {
          signal,
        }),
      ),
  });
  const board = enabled && !query.isError ? query.data : undefined;
  useEffect(() => {
    if (page && query.error) toast?.(query.error.message, "error");
  }, [page, query.error, toast]);
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    function invalidate(event: Event) {
      if ((event as CustomEvent).detail !== teamId || timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void cache.invalidateQueries({ queryKey: key });
        void cache.invalidateQueries({ queryKey: ["task-library"] });
      }, 100);
    }
    window.addEventListener("openpond:tasks-updated", invalidate);
    return () => {
      window.removeEventListener("openpond:tasks-updated", invalidate);
      window.clearTimeout(timer);
    };
  }, [teamId, key, cache, enabled]);

  function open(next: TaskPage) {
    if (active.current !== owner) return;
    setState({ owner, page: next });
    if (!page) void cache.invalidateQueries({ queryKey: key });
  }
  function close() {
    if (active.current === owner) setState(null);
  }
  async function save(operation: TeamTaskOperation, requestId?: string) {
    if (!connection || !teamId || !actorId || saving.current === owner || active.current !== owner)
      return null;
    const digest = JSON.stringify([owner, operation]);
    const clientRequestId =
      requestId ?? (retries.current?.digest === digest ? retries.current.id : crypto.randomUUID());
    retries.current = { digest, id: clientRequestId };
    saving.current = owner;
    setBusy(owner);
    try {
      if (operation.action === "create")
        rememberAssignments({ teamId, userId: actorId }, [{ id: clientRequestId, operation }]);
      const result = validate(
        await apiFetch<TeamTaskBoard>(connection, route, {
          method: "POST",
          body: JSON.stringify({ ...operation, teamId, clientRequestId }),
        }),
      );
      if (active.current !== owner) return null;
      if (operation.action === "create") dismissAssignment({ teamId, userId: actorId }, clientRequestId);
      retries.current = null;
      await cache.cancelQueries({ queryKey: key });
      if (active.current !== owner) return null;
      cache.setQueryData(key, result);
      void cache.invalidateQueries({ queryKey: key });
      return result;
    } catch (error) {
      if (active.current === owner) {
        toast?.(error instanceof Error ? error.message : "Could not save changes.", "error");
        void cache.invalidateQueries({ queryKey: key });
      }
      return null;
    } finally {
      if (saving.current === owner) {
        saving.current = null;
        setBusy(null);
      }
    }
  }
  const names = new Map(scope?.members.map((m) => [m.userId, m.name || m.handle]));
  const actions: TaskActions = {
    board,
    threads,
    current: () => active.current === owner,
    pending: query.isFetching,
    saving: busy === owner,
    open,
    close,
    save,
    name: (id) => (id === actorId ? "You" : names.get(id) || "Team member"),
    sessions,
    openSession,
    openDm,
    openChat,
    refresh: () => void query.refetch(),
  };
  return (
    <TaskScope.Provider value={scope}>
      <TaskContext.Provider value={enabled ? actions : null}>
        {children}
        {page && (
          <TeamSidePanel title={pageTitle[page.kind]} drawer locked={actions.saving} close={close}>
            <Suspense fallback={<p role="status">Loading tasks…</p>}>
              <TaskPanel key={owner} page={page} actions={actions} />
            </Suspense>
          </TeamSidePanel>
        )}
      </TaskContext.Provider>
    </TaskScope.Provider>
  );
}

const pageTitle: Record<TaskPage["kind"], string> = {
  tasks: "Tasks",
  new: "New task",
  edit: "Edit task",
  chief: "Chief schedule",
  workflow: "Task automation",
  rule: "Task automation",
  run: "Run with agent",
  attach: "Attach file to task",
  propose: "Propose assignments",
  share: "Share file",
  link: "Attach to task",
};
export const taskStatus = {
  assigned: "Assigned",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
  cancelled: "Cancelled",
};
export const openTask = (task: TeamTaskItem) => task.status !== "done" && task.status !== "cancelled";
export function TaskShortcut({
  expanded = true,
  dismiss,
  settings = false,
  className = "task-shortcut",
}: {
  expanded?: boolean;
  dismiss?: () => void;
  settings?: boolean;
  className?: string;
}) {
  const tasks = useTeamTasks();
  if (!tasks) return null;
  const board = tasks.board;
  const count = board?.tasks.filter((item) => item.assigneeId === board.userId && openTask(item)).length;
  const label = settings ? "Chief schedule" : "My tasks";
  const summary = board?.chief.enabled ? board.briefing : null;
  function show() {
    dismiss?.();
    tasks!.open({ kind: settings ? "chief" : "tasks" });
  }
  return (
    <>
      <button className={className} type="button" title={label} aria-label={label} onClick={show}>
        {settings ? <Sparkles size={15} /> : <CheckCircle2 size={15} />}
        {expanded && label}
        {!settings && !!count && <b aria-label={count + " open tasks"}>{expanded ? count : null}</b>}
      </button>
      {expanded && dismiss && summary && (
        <button className="task-brief" type="button" onClick={show}>
          <span>
            <strong>Chief{summary.partial ? " (partial)" : ""}</strong>
            {summary.summary}
          </span>
        </button>
      )}
    </>
  );
}

export function TaskMessage({ message }: { message: TeamChatMessage }) {
  const tasks = useTeamTasks();
  if (!tasks?.board || message.deletedAt) return null;
  const matches = tasks.board.tasks.filter(
    (t) => t.threadId === message.threadId && t.messageId === message.id,
  );
  return (
    <>
      {matches.map((task) => (
        <button
          className="team-pdf-summary task-receipt"
          type="button"
          key={task.id}
          onClick={() => tasks.open({ kind: "tasks", id: task.id })}
        >
          <CheckCircle2 size={18} />
          <span>
            <strong>{task.title}</strong>
            <small>
              {tasks.name(task.assigneeId)} / {taskStatus[task.status]}
              {task.dueAt
                ? " / " + (task.dueAt.length === 10 ? task.dueAt : new Date(task.dueAt).toLocaleString())
                : ""}
            </small>
          </span>
        </button>
      ))}
    </>
  );
}
