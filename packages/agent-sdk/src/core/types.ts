import type { AgentTraceArtifact, AgentTraceEvent } from "../index";

export type CliOptions = {
  command: string;
  cwd: string;
  outDir: string;
  json: boolean;
  actionName?: string;
  chatChannel?: boolean;
  templateName?: string;
  force?: boolean;
  input?: Record<string, unknown>;
};

export type ValidationResult = {
  schemaVersion: number;
  schema: string;
  status: "passed" | "failed";
  summary: {
    errors: number;
    warnings: number;
  };
  issues: ValidationIssue[];
  errors: string[];
  warnings: string[];
};

export type ValidationIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
  summary: string;
  path?: string;
  source?: {
    file?: string;
    line?: number;
    column?: number;
  };
  setupRequirement?: {
    kind:
      | "channel"
      | "connection"
      | "integration"
      | "env"
      | "volume"
      | "schedule"
      | "package"
      | "python"
      | "native_tool";
    name: string;
    required: boolean;
  };
  details?: Record<string, unknown>;
};

export type RunState = {
  artifacts: AgentTraceArtifact[];
  assertions: Array<{ name: string; status: "passed" | "failed"; message?: string }>;
  commands: Array<{ command: string; options?: Record<string, unknown> }>;
  events: AgentTraceEvent[];
};

export type ExecuteActionOptions = {
  /** IDs the current caller may invoke, including the entry action. */
  allowedActionIds?: readonly string[];
  managedChat?: import("../index").ManagedChatHandler;
  timeoutMs?: number;
  signal?: AbortSignal;
  automation?: import("../automation").AutomationRuntimeBindings;
};
