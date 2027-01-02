import { deferredObject } from "./deferred-object.js";
import { z } from "zod";

const Link = deferredObject(() => ({
  kind: z.enum(["output", "attachment", "conversation", "run", "drive"]),
  id: z.string(),
  title: z.string(),
  version: z.string().optional(),
  url: z.string().optional(),
}));

const Task = deferredObject(() => ({
  id: z.string(),
  teamId: z.string(),
  requesterId: z.string(),
  assigneeId: z.string(),
  title: z.string(),
  notes: z.string(),
  dueAt: z.string().nullable(),
  timeZone: z.string(),
  status: z.enum(["assigned", "in_progress", "blocked", "done", "cancelled"]),
  blocker: z.string(),
  revision: z.number().int(),
  threadId: z.string().nullable(),
  messageId: z.string().nullable(),
  links: z.array(Link),
  dependsOn: z.array(z.string()),
  parentId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
  review: z.string().nullable(),
  approvedOutput: z.object({ id: z.string(), version: z.string() }).optional(),
  sourceAgent: z.string().optional(),
}));

const Settings = deferredObject(() => ({
  quietStart: z.string().nullish(),
  quietEnd: z.string().nullish(),
  snoozeUntil: z.string().nullish(),
  ongoingMinutes: z.number().nullable().optional(),
  enabled: z.boolean(),
  time: z.string(),
  timeZone: z.string(),
  weekdaysOnly: z.boolean(),
  assigned: z.boolean(),
  delegated: z.boolean(),
  completed: z.boolean(),
  blockers: z.boolean(),
  agents: z.boolean(),
  fileContents: z.boolean(),
  instructions: z.string(),
  nextRunAt: z.string().nullable(),
}));

const Rule = deferredObject(() => ({
  id: z.string(),
  taskId: z.string(),
  trigger: z.enum(["done", "ready", "blocked", "verified_output", "approved", "assigned"]),
  requiredSection: z.string().optional(),
  receipt: z.string().optional(),
  draft: z.string().optional(),
  outputTitle: z.string().optional(),
  definitionId: z.string().optional(),
  message: z.string().optional(),
  expiresAt: z.string(),
  status: z.enum(["waiting", "pending", "started", "failed", "cancelled"]),
  runStatus: z.string().optional(),
}));
export type TeamTaskRule = z.infer<typeof Rule>;

const Workflow = z.discriminatedUnion("action", [
  z.object({
    id: z.string(),
    action: z.literal("prepare"),
    senderId: z.string(),
    definitionId: z.string(),
    expiresAt: z.string(),
  }),
  z.object({
    id: z.string(),
    action: z.literal("schedule_task"),
    scheduleId: z.string(),
    pinnedOutput: z.object({ id: z.string(), version: z.string() }).optional(),
    definitionId: z.string(),
    assigneeId: z.string(),
    title: z.string(),
    notes: z.string().optional(),
    expiresAt: z.string(),
    followUp: z.object({ definitionId: z.string(), expiresAt: z.string() }).optional(),
  }),
]);

export const TeamTaskBoardSchema = deferredObject(() => ({
  teamId: z.string(),
  userId: z.string(),
  tasks: z.array(Task),
  usage: z.array(z.object({
    taskId: z.string(),
    teamScope: z.boolean(),
    count: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    input: z.number().int().nonnegative().nullable(),
    output: z.number().int().nonnegative().nullable(),
  })).optional(),
  home: z
    .object({
      shared: z.boolean(),
      canInvite: z.boolean(),
      connected: z.boolean(),
      decisions: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          reason: z.string(),
          action: z.string(),
          revision: z.string(),
          muted: z.boolean().optional(),
          destination: z.object({ kind: z.enum(["mail", "task", "conversation"]), id: z.string() }),
        }),
      ),
    })
    .optional(),
  sharing: z
    .object({
      recipients: z.array(z.object({ userId: z.string(), memberId: z.string() })),
      summaries: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          ownerId: z.string(),
          status: z.enum(["assigned", "in_progress", "blocked", "done", "cancelled"]),
          expiresAt: z.string(),
        }),
      ),
      owned: z.array(z.object({ taskId: z.string(), title: z.string(), expiresAt: z.string() })),
      originals: z.array(z.object({ taskId: z.string(), title: z.string(), notes: z.string() })),
      sources: z.array(z.object({ taskId: z.string(), source: z.string() })),
    })
    .optional(),
  chief: Settings,
  chiefConfigured: z.boolean().optional(),
  briefing: z
    .object({ summary: z.string(), createdAt: z.string(), partial: z.boolean() })
    .nullable(),
  rules: z.array(Rule),
  workflows: z.array(Workflow).optional(),
  reviewUsage: z
    .object({
      occurrence: z.string(),
      receipt: z.string().nullable(),
      status: z.enum(["settled", "pending", "duplicate"]),
      usd: z.string().nullable(),
    })
    .nullish(),
  reviewFailure: z.string().nullish(),
  reviewStatus: z.enum(["idle", "pending", "failed"]),
}));

export type TeamTaskBoard = z.infer<typeof TeamTaskBoardSchema>;
export type TeamTaskItem = z.infer<typeof Task>;
export type TeamTaskLink = z.infer<typeof Link>;
export type TeamChiefSettings = z.infer<typeof Settings>;
type Fields = Pick<
  TeamTaskItem,
  | "title"
  | "notes"
  | "assigneeId"
  | "dueAt"
  | "timeZone"
  | "blocker"
  | "links"
  | "dependsOn"
  | "parentId"
>;
export type TeamTaskOperation =
  | { action: "summarize"; taskId: string; revision: number; title: string; peerIds: string[] }
  | { action: "withdraw_summary"; taskId: string; revision: number }
  | {
      action: "handoff";
      taskId: string;
      revision: number;
      title: string;
      notes: string;
      assigneeId: string;
      memberId: string;
    }
  | { action: "source"; taskId: string; revision: number; source: string; attach: boolean }
  | {
      action: "merge";
      taskId: string;
      revision: number;
      duplicate: string;
      duplicateRevision: number;
    }
  | ({
      action: "create";
      title: string;
      assigneeId: string;
      threadId?: string;
      messageId?: string;
      attachmentIds?: string[];
      sourceRunId?: string;
      trackedSource?: string;
      followUp?: { definitionId: string; expiresAt: string };
    } & Partial<Fields>)
  | ({
      action: "update";
      taskId: string;
      revision: number;
      status?: TeamTaskItem["status"];
    } & Partial<Fields>)
  | { action: "settings"; settings: Omit<TeamChiefSettings, "nextRunAt"> }
  | { action: "review"; once?: boolean; timeZone?: string }
  | { action: "approve"; taskId: string; revision: number; outputId: string; version: string }
  | ({ action: "rule"; revision: number; readDigest?: string } & Omit<
      TeamTaskRule,
      "id" | "status" | "runStatus" | "draft" | "receipt"
    >)
  | Omit<Extract<z.infer<typeof Workflow>, { action: "prepare" }>, "id">
  | Omit<Extract<z.infer<typeof Workflow>, { action: "schedule_task" }>, "id">
  | { action: "cancel_workflow"; workflowId: string }
  | { action: "cancel_rule"; ruleId: string };
