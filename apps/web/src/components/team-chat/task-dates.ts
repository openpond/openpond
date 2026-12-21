import type { TeamTaskItem } from "@openpond/contracts";

export const categories = ["Overdue", "Today", "Upcoming", "No due date", "Completed", "Cancelled"];
const dateOnly = /^\d{4}-\d\d-\d\d$/;
function group(t: TeamTaskItem, now: Date, days: Map<string, string>) {
  if (t.status === "done") return 4;
  if (t.status === "cancelled") return 5;
  if (!t.dueAt) return 3;
  if (dateOnly.test(t.dueAt)) {
    let today = days.get(t.timeZone);
    if (!today) {
      today = new Intl.DateTimeFormat("sv-SE", { timeZone: t.timeZone }).format(now);
      days.set(t.timeZone, today);
    }
    return t.dueAt < today ? 0 : t.dueAt === today ? 1 : 2;
  }
  const date = new Date(t.dueAt);
  return date < now ? 0 : date.toDateString() === now.toDateString() ? 1 : 2;
}
export function dueLabel(t: TeamTaskItem) {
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

export function taskGroups(tasks: TeamTaskItem[]) {
  const now = new Date();
  const days = new Map<string, string>();
  const groups = categories.map((): TeamTaskItem[] => []);
  for (const task of tasks) groups[group(task, now, days)]!.push(task);
  return groups.map((items, index) => items.sort((a, b) =>
    (index < 4 ? (a.dueAt ?? "").localeCompare(b.dueAt ?? "") : 0) ||
    b.updatedAt.localeCompare(a.updatedAt)
  ));
}
