import type {
  ChatWorkflow, ChatWorkflowRun, DesktopHostedSavedWorkResponse, LocalAgentScheduleRun,
  PonderHostedAssignment, ModelUsageRecord,
} from "@openpond/contracts";
import type { AgentPanelItem } from "../ponder/PonderAgentsPanel";
import { calendarItemForRow, chatWorkflowKey, localScheduleKey, type CombinedScheduleRow } from "./scheduleRowLogic";

import type { ProfileRun } from "./useActivityHistory";

type HostedRun = DesktopHostedSavedWorkResponse["runs"][number];
type Entry =
  | { source: "profile"; run: ProfileRun }
  | { source: "model"; run: ModelUsageRecord; parentKey?: string }
  | { source: "timer"; item: CombinedScheduleRow }
  | { source: "chat"; run: ChatWorkflowRun; workflow: ChatWorkflow }
  | { source: "local"; run: LocalAgentScheduleRun }
  | { source: "hosted"; run: HostedRun }
  | { source: "worker"; agent: AgentPanelItem }
  | { source: "project"; agent: { id: string; createdAt: string; needsApproval: boolean } }
  | { source: "coordinator"; agent: PonderHostedAssignment };

export type ActivityRow = Entry & {
  key: string; name: string; target: string; status: string; when: string | null;
  zone?: string | null; scheduleKey?: string; enabled?: boolean; operations?: Operation[];
};
type Operation = { app: string; label: string; operation: string; connection?: string };
const apps: Record<string, string> = {
  gmail: "Gmail", hubspot: "HubSpot", github: "GitHub", google: "Google",
  microsoft_teams: "Microsoft Teams", slack: "Slack", x: "X", mcp: "MCP",
};

export function requiredOperations(item: CombinedScheduleRow): Operation[] {
  if (item.kind === "hosted" && item.row.schedule.delivery.kind === "slack") {
    return [{ app: "slack", label: "Slack", operation: "Send message" }];
  }
  if (item.kind !== "chat") return [];
  const plan = item.workflow.executionPlan;
  const result: Operation[] = [];
  for (const tool of [plan?.check, plan?.delivery]) {
    if (!tool || tool.kind === "file" || tool.kind === "report-file") continue;
    const id = tool.kind === "connected-app" ? tool.provider : tool.kind === "message" && tool.via === "slack" ? "slack" : tool.connection;
    const app = Object.hasOwn(apps, id) ? id : "mcp";
    const label = app === "mcp" ? tool.connection : apps[app]!;
    result.push({ app, label, connection: tool.connection, operation: tool.operation });
  }
  return result;
}

export function running(row: ActivityRow) {
  return row.status === "running" || row.status === "working" || row.status === "in_progress";
}
function priority(row: ActivityRow) {
  if (running(row)) return 0;
  if (["queued", "runtime_created", "waiting", "preparing", "submitting", "waiting_approval", "needs_attention"].includes(row.status)) return 1;
  if (row.source !== "timer") return 2;
  return row.enabled && row.when ? 3 : 4;
}
export function compareActivity(a: ActivityRow, b: ActivityRow) {
  const delta = priority(a) - priority(b);
  if (delta) return delta;
  const time = (Date.parse(a.when ?? "") || 0) - (Date.parse(b.when ?? "") || 0);
  return (a.source === "timer" ? time : -time) || a.key.localeCompare(b.key);
}

export function scheduleActivity(items: CombinedScheduleRow[], hosted: HostedRun[], chat: ChatWorkflowRun[],
  local: LocalAgentScheduleRun[], includeUnscheduled: boolean) {
  const attempts: ActivityRow[] = [];
  const scheduled: ActivityRow[] = [];
  const workflows = new Map<string, ChatWorkflow>();
  const targets = new Map<string, string>();
  const latest = new Map<string, HostedRun>();
  for (const run of hosted) {
    if (!run.scheduleId) continue;
    const key = JSON.stringify([run.teamId, run.scheduleId]);
    const previous = latest.get(key);
    if (!previous || Date.parse(previous.createdAt) < Date.parse(run.createdAt)) latest.set(key, run);
  }
  for (const item of items) {
    const { key, title: name, enabled, nextRunAt: when } = calendarItemForRow(item);
    let target = "This computer";
    let zone: string | null;
    let status: string;
    if (item.kind === "hosted") {
      const { definition, schedule } = item.row;
      target = definition.runTarget === "device" ? "Device" : definition.runTarget === "cloud" ? "Cloud" : "Unknown";
      targets.set(key, target);
      zone = schedule.timeZone;
      status = latest.get(JSON.stringify([definition.teamId, schedule.id]))?.status ?? (schedule.lastTriggeredAt ? "unknown" : "—");
    } else {
      if (item.kind === "chat") workflows.set(item.workflow.id, item.workflow);
      const record = item.kind === "chat" ? item.workflow : item.schedule;
      zone = item.kind === "chat" ? item.workflow.recurrence.timeZone : item.schedule.timezone;
      status = record.lastRunStatus ?? (record.lastRunAt ? "unknown" : "—");
    }
    scheduled.push({ source: "timer", item, name, key, target, status, when, zone, enabled, operations: requiredOperations(item) });
  }
  for (const run of hosted) {
    const scheduleKey = run.scheduleId ? "hosted:" + JSON.stringify([run.teamId, run.scheduleId]) : undefined;
    if (!includeUnscheduled && (!scheduleKey || !targets.has(scheduleKey))) continue;
    attempts.push({ source: "hosted", run, key: "hosted-run:" + JSON.stringify([run.teamId, run.id]),
      name: run.definitionName, target: scheduleKey && targets.get(scheduleKey) || "Unknown",
      scheduleKey: scheduleKey && targets.has(scheduleKey) ? scheduleKey : undefined, status: run.status || "unknown", when: run.createdAt });
  }
  for (const run of chat) {
    const workflow = workflows.get(run.workflowId);
    if (!workflow) continue;
    attempts.push({ source: "chat", run, workflow, key: "chat-run:" + run.id, name: run.definitionSnapshot?.name ?? workflow.name,
      target: "This computer", scheduleKey: chatWorkflowKey(run.workflowId), status: run.status, when: run.createdAt });
  }
  for (const run of local) {
    attempts.push({ source: "local", run, key: "local-run:" + run.id, name: run.scheduleName,
      target: "This computer", scheduleKey: localScheduleKey(run.scheduleId), status: run.status, when: run.createdAt });
  }
  const active = new Set(attempts.filter(running).map(row => row.scheduleKey));
  for (const row of scheduled) if (active.has(row.key)) row.status = "running";
  const timers = scheduled.map(row => ({ ...row, status: row.enabled ? row.when ? "scheduled" : "no next run" : "paused" }));
  return { scheduled: scheduled.sort(compareActivity), attempts, timers };
}
