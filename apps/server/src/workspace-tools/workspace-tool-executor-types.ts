import type {
  AccountState,
  LocalProject,
  OpenPondApp,
  OutputValidationEvidence,
  RuntimeEvent,
  Session,
  WorkspaceDiffSummary,
  WorkspaceState,
  WorkspaceToolRequest,
  WorkspaceToolResult,
} from "@openpond/contracts";
import type { loadOpenPondAccountContext } from "@openpond/runtime";
import type { CheckResult } from "./workspace-tool-common.js";
import type { SandboxRequestAction } from "../openpond/sandboxes.js";

export type WorkspaceToolLogger = {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
};

export type WorkspaceCheckResult = CheckResult;
export type WorkspaceToolSource = WorkspaceToolRequest["source"];

export type EditWorkflowInput = {
  session: Session;
  app: OpenPondApp;
  state: WorkspaceState;
  turnId?: string;
  source: WorkspaceToolSource;
  args: Record<string, unknown>;
  runChecks: boolean;
};

export type ConfigWorkflowInput = Omit<EditWorkflowInput, "args">;

export type WorkflowResult = {
  ok: boolean;
  checks: WorkspaceCheckResult[];
  managed: Record<string, unknown> | null;
};

export type WorkspaceToolExecutorDeps = {
  loadPythonSessions?: () => Promise<import("../runtime/python-agent.js").PythonAgentSessions>;
  /** This trusted router reads durable turn admission. Candidate commands never reach live handlers. */
  executeCandidateWorkspaceTool?: (input: { session: Session; turnId?: string; request: WorkspaceToolRequest }) => Promise<WorkspaceToolResult | null>;
  logger: WorkspaceToolLogger;
  truncateLogValue: (value: unknown) => unknown;
  appendRuntimeEvent: (runtimeEvent: RuntimeEvent) => Promise<void>;
  appendWorkspaceDiffEvent: (
    session: Session,
    turnId: string,
    options?: { baseline?: WorkspaceDiffSummary | null }
  ) => Promise<void>;
  getSession: (sessionId: string) => Promise<Session>;
  updateSession: (
    sessionId: string,
    patch: Partial<Session>
  ) => Promise<Session>;
  findLocalWorkspace: (projectId: string) => Promise<LocalProject | null>;
  refreshLocalProjectWorkspace: (projectId: string) => Promise<LocalProject>;
  linkLocalProjectOpenPondApp: (
    projectId: string,
    app: OpenPondApp,
    options?: { repoPath?: string | null }
  ) => Promise<LocalProject>;
  activeWorkspace: (
    session: Session
  ) => Promise<{ app: OpenPondApp; state: WorkspaceState }>;
  withWorkspaceLock: <T>(appId: string, fn: () => Promise<T>) => Promise<T>;
  runPostEditChecks: (
    session: Session,
    turnId: string | undefined,
    source: WorkspaceToolSource,
    repoPath: string
  ) => Promise<WorkspaceCheckResult[]>;
  runPostEditWorkflow: (input: EditWorkflowInput) => Promise<WorkflowResult>;
  openPondCacheScope: (accountState: AccountState) => string;
  upsertScaffoldApp: (scope: string, app: OpenPondApp) => Promise<void>;
  gitBaseUrlFromContext: (
    context: Awaited<ReturnType<typeof loadOpenPondAccountContext>>
  ) => string | null;
  sandboxRequest: (payload: SandboxRequestAction) => Promise<unknown>;
  saveWorkOutput: (input: {
    session: Session;
    sourceTurnId: string;
    sandboxPath: string;
    suggestedName?: string | null;
    validation?: OutputValidationEvidence[];
  }) => Promise<unknown>;
  prepareWorkAgent?: (input: {
    session: Session;
    directory: string;
    template:
      | "blank-agent"
      | "customer-reply-agent"
      | "integration-heavy-agent";
  }) => Promise<unknown>;
  saveWorkAgentPackage?: (input: {
    session: Session;
    sourceTurnId: string;
    directory: string;
    agentId?: string | null;
    title?: string | null;
  }) => Promise<unknown>;
  deleteWorkOutput?: (input: {
    session: Session;
    outputId: string;
    revision?: number | null;
  }) => Promise<unknown>;
  readWorkOutput?: (input: {
    session: Session;
    outputId: string;
    revision?: number | null;
  }) => Promise<unknown>;
  promoteWorkAgentPackage?: (input: {
    session: Session;
    outputId: string;
    revision?: number | null;
    overwrite?: boolean;
  }) => Promise<unknown>;
};
