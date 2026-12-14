import type {
  PythonVariableSummary,
  TerminalCommandStatus,
  TerminalPythonRequest,
  TerminalScope,
} from "@openpond/contracts";

export type TerminalStatus = "connecting" | "running" | "exited" | "error";

export type TerminalTab = {
  interpreter?: string;
  python?: { executable: string; version: string; ready: boolean };
  pythonVariables?: TerminalVariableInspection;
  images?: string[];
  shared?: boolean;
  review?: { requestId: string; code: string };
  attached?: boolean;
  id: string;
  scope: TerminalScope;
  title: string;
  cwd: string | null;
  appId: string | null;
  status: TerminalStatus;
  commandStatus: TerminalCommandStatus;
  lastExitCode: number | null;
  lastCommand: string | null;
  shell: string | null;
  detail: string | null;
  updatedAt: number;
};

export type TerminalVariableInspection = {
  selected: boolean;
  requestId?: string;
  rows?: PythonVariableSummary[];
  capturedAt?: number;
  stale: boolean;
};

export type TerminalSetupCommand = { command: string; displayCommand: string };

export type TerminalQueuedCommand = {
  id: number;
  scope: TerminalScope;
  command: string;
};

export type TerminalClientMessage =
  | { type: "python_share"; terminalId: string; sessionId: string; enabled: boolean }
  | { type: "python_decide"; terminalId: string; requestId: string; approve: boolean }
  | {
      type: "start" | "start_python";
      interpreter?: string;
      attachOnly?: boolean;
      terminalId: string;
      scope: TerminalScope;
      cwd: string | null;
      appId: string | null;
      cols: number;
      rows: number;
      setup?: TerminalSetupCommand;
    }
  | {
      type: "input";
      terminalId: string;
      data: string;
      waitForPrompt?: boolean;
    }
  | {
      type: "resize";
      terminalId: string;
      cols: number;
      rows: number;
    }
  | {
      type: "kill";
      terminalId: string;
    }
  | TerminalPythonRequest;

export type TerminalServerMessage =
  | { type: "python_review"; terminalId: string; request?: TerminalTab["review"] }
  | { type: "python_shared"; terminalId: string; enabled: boolean }
  | { type: "python_image"; terminalId: string; png: string }
  | {
      type: "hello";
      home?: string;
    }
  | {
      type: "ready";
      terminalId: string;
      pid: number;
      cwd: string;
      shell: string;
      cols: number;
      rows: number;
      python?: { executable: string; version: string; ready: boolean };
    }
  | {
      type: "output";
      terminalId: string;
      data: string;
      snapshot?: boolean;
    }
  | {
      type: "exit";
      terminalId: string;
      code: number;
      signal: number | null;
    }
  | {
      type: "command_start";
      terminalId: string;
      command: string | null;
      sequence: number;
    }
  | {
      type: "command_end";
      terminalId: string;
      exitCode: number;
      sequence: number;
    }
  | {
      type: "prompt_ready";
      terminalId: string;
      sequence: number;
    }
  | { type: "python_ready"; terminalId: string; executable: string; version: string }
  | { type: "python_busy"; terminalId: string }
  | {
      type: "python_variables";
      terminalId: string;
      requestId: string;
      rows: PythonVariableSummary[];
    }
  | { type: "python_action_error"; terminalId: string; requestId: string; message: string }
  | {
      type: "error";
      terminalId: string | null;
      message: string;
    };

export type TerminalHandle = {
  write: (data: string) => void;
  replace: (data: string) => void;
  focus: () => void;
  fit: () => void;
  prepareForStart: () => { cols: number; rows: number };
};

export const DEFAULT_TERMINAL_COLS = 120;
export const DEFAULT_TERMINAL_ROWS = 28;
export const MOVE_CURSOR_TO_LAST_ROW = "\x1b[999;1H";

export function createTerminalId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `terminal-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function labelForCwd(cwd: string | null): string {
  if (!cwd) return "App workspace";
  const normalized = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.split("/").filter(Boolean).at(-1) ?? cwd;
}

export function parseServerMessage(data: string): TerminalServerMessage | null {
  try {
    const payload = JSON.parse(data) as Partial<TerminalServerMessage>;
    if (!payload || typeof payload !== "object" || typeof payload.type !== "string") return null;
    return payload as TerminalServerMessage;
  } catch {
    return null;
  }
}

export function exitDetail(code: number, signal: number | null): string {
  if (signal === 1) return "Closed";
  if (signal) return `Closed by signal ${signal}`;
  return code === 0 ? "Closed" : `Exited ${code}`;
}
