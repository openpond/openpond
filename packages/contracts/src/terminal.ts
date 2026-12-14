import { z } from "zod";

export const TerminalScopeSchema = z.object({
  kind: z.enum(["session", "project", "draft"]),
  id: z.string().trim().min(1).max(300),
});

export type TerminalScope = z.infer<typeof TerminalScopeSchema>;

export const TerminalCommandStatusSchema = z.enum([
  "unknown",
  "idle",
  "running",
  "success",
  "failed",
]);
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

// Shared entry points also run for shell-only clients. Construct Python validators on first use.
export const TerminalPythonRequestSchema = z.lazy(() =>
  z.discriminatedUnion("type", [
    z
      .object({
        type: z.literal("python_run"),
        terminalId: z.string(),
        requestId: z.string().uuid(),
        code: z.string().min(1).max(2_000_000),
        file: z.boolean().optional(),
        source: z
          .object({
            path: z.string().min(1).max(4_096),
            line: z.number().int().min(1).max(500_000),
          })
          .strict()
          .optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("python_variables"),
        terminalId: z.string(),
        requestId: z.string().uuid(),
      })
      .strict(),
  ]),
);
export type TerminalPythonRequest = z.infer<typeof TerminalPythonRequestSchema>;

export const PythonVariableSummarySchema = z.lazy(() =>
  z
    .object({
      name: z.string().min(1).max(100),
      type: z.string().min(1).max(20),
      value: z.string().max(120),
      preview: z.string().max(1000).optional(),
    })
    .strict(),
);
export type PythonVariableSummary = z.infer<typeof PythonVariableSummarySchema>;

const pythonPath = z.lazy(() =>
  z
    .string()
    .min(1)
    .max(4096)
    .refine(
      (value) => !Array.from(value).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127),
    ),
);
const pythonPackage = z.lazy(() =>
  z
    .string()
    .max(160)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:(?:==|>=|~=|<=|>|<)[a-zA-Z0-9.+_-]+)?$/),
);
export const PythonEnvironmentRequestSchema = z.lazy(() =>
  z
    .object({
      type: z.literal("python_environment"),
      cwd: pythonPath,
      action: z.enum([
        "discover",
        "select",
        "create",
        "list",
        "install",
        "uninstall",
        "requirements",
      ]),
      interpreter: pythonPath.optional(),
      packages: z.array(pythonPackage).min(1).max(32).optional(),
    })
    .strict(),
);
export type PythonEnvironmentRequest = z.infer<typeof PythonEnvironmentRequestSchema>;
export type PythonEnvironment = {
  selected?: string;
  choices: string[];
  packages?: { name: string; version: string }[];
  message?: string;
};

const pythonBreakpoints = z.lazy(() =>
  z
    .array(
      z.object({
        path: pythonPath,
        lines: z.array(z.number().int().positive().max(500000)).max(256),
      }),
    )
    .max(100),
);
export const PythonDebugRequestSchema = z.lazy(() =>
  z.discriminatedUnion("command", [
    z.object({
      command: z.literal("launch"),
      cwd: pythonPath,
      file: pythonPath,
      code: z.string().max(2_000_000),
      breakpoints: pythonBreakpoints,
      raised: z.boolean(),
    }),
    z.object({ command: z.literal("breakpoints"), breakpoints: pythonBreakpoints }),
    z.object({ command: z.literal("exceptions"), raised: z.boolean() }),
    z.object({ command: z.enum(["continue", "next", "stepIn", "stepOut", "pause", "stop"]) }),
    z.object({ command: z.literal("frame"), id: z.number().int() }),
    z.object({ command: z.literal("evaluate"), expression: z.string().min(1).max(4096) }),
    z.object({
      command: z.literal("watches"),
      expressions: z.array(z.string().min(1).max(512)).max(20),
    }),
  ]),
);
export type PythonDebugRequest = z.infer<typeof PythonDebugRequestSchema>;
export type PythonDebugFrame = { id: number; name: string; path?: string; line: number };
export type PythonDebugState = {
  status: "starting" | "running" | "paused" | "ended";
  reason?: string;
  frames: PythonDebugFrame[];
  frame?: number;
  locals: { name: string; value: string }[];
  watches: { name: string; value: string }[];
};
export type PythonDebugEvent =
  | { type: "state"; state: PythonDebugState }
  | { type: "output" | "error"; text: string };
