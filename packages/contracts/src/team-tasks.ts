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
}));

const Settings = deferredObject(() => ({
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
  trigger: z.enum(["done", "ready", "blocked", "verified_output"]),
  outputTitle: z.string().optional(),
  definitionId: z.string().optional(),
  message: z.string().optional(),
  expiresAt: z.string(),
  status: z.enum(["waiting", "pending", "started", "failed", "cancelled"]),
}));
export type TeamTaskRule = z.infer<typeof Rule>;

export const TeamTaskBoardSchema = deferredObject(() => ({
  teamId: z.string(),
  userId: z.string(),
  tasks: z.array(Task),
  chief: Settings,
  briefing: z.object({ summary: z.string(), createdAt: z.string(), partial: z.boolean() }).nullable(),
  rules: z.array(Rule),
  reviewStatus: z.enum(["idle", "pending", "failed"]),
}));

export type TeamTaskBoard = z.infer<typeof TeamTaskBoardSchema>;
export type TeamTaskItem = z.infer<typeof Task>;
export type TeamTaskLink = z.infer<typeof Link>;
export type TeamChiefSettings = z.infer<typeof Settings>;
type Fields = Pick<
  TeamTaskItem,
  "title" | "notes" | "assigneeId" | "dueAt" | "timeZone" | "blocker" | "links" | "dependsOn" | "parentId"
>;
export type TeamTaskOperation =
  | ({
      action: "create";
      title: string;
      assigneeId: string;
      threadId?: string;
      messageId?: string;
      attachmentIds?: string[];
    } & Partial<Fields>)
  | ({
      action: "update";
      taskId: string;
      revision: number;
      status?: TeamTaskItem["status"];
    } & Partial<Fields>)
  | { action: "settings"; settings: Omit<TeamChiefSettings, "nextRunAt"> }
  | { action: "review" }
  | ({ action: "rule"; revision: number } & Omit<TeamTaskRule, "id" | "status">)
  | { action: "cancel_rule"; ruleId: string };
