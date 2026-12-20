import { useMemo } from "react";
import { Inbox, ListChecks, Plus } from "../startup-icons";
import { dueLabel, taskGroups } from "../team-chat/task-dates";
import { openTask, taskStatus, useTeamTasks } from "../team-chat/TeamTasks";
import { workspaceTools } from "../workspace/dock/workspace-tools";
import { WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";

export function DesktopTaskMenu() {
  const tasks = useTeamTasks();
  const commands = useWorkspaceCommands();
  const board = tasks?.board;
  const mine = useMemo(() => board
    ? taskGroups(board.tasks.filter(t => t.assigneeId === board.userId && openTask(t))).flat()
    : [], [board]);
  if (!tasks) return null;
  const preview: ToolbarAction[] = mine.slice(0, 5).map(task => ({
    id: task.id,
    label: task.title,
    hint: task.title,
    section: "My tasks",
    description: [taskStatus[task.status], dueLabel(task)].join(" / "),
    action: () => tasks.open({ kind: "tasks", id: task.id }),
  }));
  if (!preview.length) {
    preview.push({
      id: "empty",
      section: "My tasks",
      label: board ? "No open tasks" : tasks.pending ? "Loading tasks…" : "Retry loading tasks",
      disabled: !!board || tasks.pending,
      action: tasks.refresh,
    });
  }
  return (
    <WorkspaceCommandMenu
      key={JSON.stringify([board?.teamId, board?.userId])}
      label="Tasks"
      triggerClassName="desktop-task-trigger"
      icon={<ListChecks />}
      displayLabel={mine.length ? `Tasks (${mine.length})` : "Tasks"}
      actions={[
        ...preview,
        { id: "all", label: "View all tasks", icon: <ListChecks />, action: () => tasks.open({ kind: "tasks" }) },
        { id: "new", label: "New task", icon: <Plus />, action: () => tasks.open({ kind: "new" }) },
        { id: "reviews", label: "Human reviews", icon: <Inbox />,
          action: () => void commands?.open({ kind: "route", route: workspaceTools.inbox.route }) },
      ]}
    />
  );
}
