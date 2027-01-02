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
import { ApiRequestError, apiFetch } from "../../api/api-client";
import { ConnectionRequestError } from "../../api/connection-status";
import { connectionQueryScope } from "../../lib/query-scope";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { TeamInboxAlerts, useTeamInboxNotifications } from "../../hooks/useTeamInboxNotifications";
import { TeamPdfContext } from "./TeamPdf";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { BriefcaseBusiness, CheckCircle2 } from "../icons";
import "./team-tasks.css";

const TaskPanel = lazy(() => import("./TaskPanel"));
const route = "/v1/team-chat/tasks";

export function activeFollowUpRun(status: string) {
  return ["waiting_device", "queued", "running", "waiting_approval", "waiting_input", "retry_scheduled"].includes(status);
}

export type TaskPage =
  | { kind: "tasks"; id?: string; delegated?: boolean }
  | {
      kind: "new";
      thread?: TeamChatThread;
      message?: TeamChatMessage;
      title?: string;
      onCreated?(): void;
      file?: FileOutputRef;
      link?: import("@openpond/contracts").TeamTaskLink;
    }
  | { kind: "edit"; task: TeamTaskItem }
  | { kind: "run"; task: TeamTaskItem }
  | { kind: "rule"; task: TeamTaskItem; trigger?: "done" | "approved" }
  | { kind: "chief" }
  | { kind: "propose"; text?: string }
  | { kind: "share"; id: string; revision: number; name: string }
  | { kind: "link"; link: import("@openpond/contracts").TeamTaskLink }
  | {kind:"session";sessionId:string}
  | { kind: "attach"; file: FileOutputRef };

export type TaskActions = {
  board?: TeamTaskBoard;
  page: TaskPage | null;
  editorKey: number;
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

function interruptedBoardRead(error: unknown) {
  return error instanceof ConnectionRequestError ||
    (error instanceof ApiRequestError && error.retryable !== false &&
      [408, 429, 502, 503, 504].includes(error.status));
}

export function TeamTaskProvider({
  children,
  sessions,
  threads,
  openDm,
  openChat,
  openSession,
  accountScope,
  personalWorkspaceId,
  webBase,
  inboxMuted,
}: {
  children: ReactNode;
  accountScope: string | null;
  personalWorkspaceId: string | null;
  webBase?: string | null;
  inboxMuted: boolean;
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
  const [state, setState] = useState<{ owner: string; page: TaskPage; editorKey: number } | null>(null);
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
  const query = useQuery<TeamTaskBoard>({
    queryKey: key,
    enabled,
    staleTime: 30_000,
    // Dispatch progress can change without a task edit or a task update event.
    refetchInterval: ({ state }) =>
      page?.kind === "tasks" && page.id && state.status === "success" &&
      state.data?.rules.some(rule => rule.taskId === page.id && rule.definitionId &&
        (rule.status === "pending" || (rule.runStatus && activeFollowUpRun(rule.runStatus))))
        ? 10_000 : false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    gcTime: 0,
    retry: (failures, error) => failures < 2 && interruptedBoardRead(error),
    queryFn: async ({ signal }) =>
      validate(
        await apiFetch<TeamTaskBoard>(connection!, route + "?usage=1&teamId=" + encodeURIComponent(teamId!), {
          signal,
        }),
      ),
  });
  const board = enabled && !query.isError ? query.data : undefined;
  const inboxAlerts = useTeamInboxNotifications({
    owner, accountScope, webBase, teamId, actorId, board, muted: inboxMuted,
    deferSync: query.isFetching || interruptedBoardRead(query.error), refetch: query.refetch,
  });
  useErrorToast(query.error, { enabled: enabled && !!(page || webBase) });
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

  async function open(next: TaskPage) {
    const current = () => active.current === owner;
    if (!await navigateDesktopRoute({ kind: "view", view: "team", section: "tasks" }, "push", current) || !current()) return;
    setState(last => ({
      owner,
      page: next,
      // Reopening a tab retains its draft. A fresh request gets a fresh editor, even of the same kind.
      editorKey: last?.page === next || (last?.page.kind === "tasks" && next.kind === "tasks")
        ? last.editorKey : (last?.editorKey ?? 0) + 1,
    }));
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
    page,
    editorKey: state?.editorKey ?? 0,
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
        <TeamInboxAlerts.Provider value={inboxAlerts}>{children}</TeamInboxAlerts.Provider>
      </TaskContext.Provider>
    </TaskScope.Provider>
  );
}

export const pageTitle: Record<TaskPage["kind"], string> = {
  tasks: "Tasks",
  new: "New task",
  edit: "Edit task",
  chief: "Chief schedule",
  run: "Run with agent",
  rule: "Follow up once",
  session:"Private session task",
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
export function TeamTaskWorkspace() {
  const actions = useTeamTasks();
  if (!actions) return null;
  const page = actions.page ?? { kind: "tasks" };
  return (
    <section key={actions.editorKey} className="team-task-workspace" aria-label={pageTitle[page.kind]}>
      <Suspense fallback={<p role="status">Loading tasks…</p>}>
        <TaskPanel page={page} actions={actions} />
      </Suspense>
    </section>
  );
}

export function ChiefScheduleShortcut() {
  const tasks = useTeamTasks();
  if (!tasks) return null;
  return (
    <button className="task-shortcut" type="button" onClick={() => tasks.open({ kind: "chief" })}>
      <BriefcaseBusiness size={15} /> Chief schedule
    </button>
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
