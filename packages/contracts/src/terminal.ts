import { z } from "zod";

export const TerminalScopeSchema = z.object({
  kind: z.enum(["session", "project", "draft"]),
  id: z.string().trim().min(1).max(300),
});

export type TerminalScope = z.infer<typeof TerminalScopeSchema>;

export const TerminalCommandStatusSchema = z.enum(["unknown", "idle", "running", "success", "failed"]);
export type TerminalCommandStatus = z.infer<typeof TerminalCommandStatusSchema>;

export const TerminalScopeSummaryStatusSchema = z.enum([
  "none",
  "idle",
  "running",
  "success",
  "failed",
  "unknown",
]);
export type TerminalScopeSummaryStatus = z.infer<typeof TerminalScopeSummaryStatusSchema>;

export const TerminalPythonRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("python_run"),
    terminalId: z.string(),
    requestId: z.string().uuid(),
    code: z.string().min(1).max(24_000),
    source: z.object({
      path: z.string().min(1).max(4_096),
      line: z.number().int().min(1).max(500_000),
    }).strict().optional(),
  }).strict(),
  z.object({
    type: z.literal("python_variables"),
    terminalId: z.string(),
    requestId: z.string().uuid(),
  }).strict(),
]);
export type TerminalPythonRequest = z.infer<typeof TerminalPythonRequestSchema>;

export const PythonVariableSummarySchema = z.object({
  name: z.string().min(1).max(100),
  type: z.string().min(1).max(20),
  value: z.string().max(120),
}).strict();
export type PythonVariableSummary = z.infer<typeof PythonVariableSummarySchema>;
