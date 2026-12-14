import type { PythonDebugger } from "./python-debug.js";
import { resolveOpenPondHome } from "@openpond/persistence";
import {
  PythonVariableSummarySchema,
  PythonDebugRequestSchema,
  PythonEnvironmentRequestSchema,
  type PythonEnvironmentRequest,
  type PythonDebugRequest,
} from "@openpond/contracts";
import type { PythonAgentSessions } from "./python-agent.js";
import { Buffer } from "node:buffer";
import { statSync } from "node:fs";
import { createShellIntegrationDir, defaultShell, removeShellIntegrationDir } from "./terminal-shell.js";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import type { IncomingMessage } from "node:http";
import type { IPty, IDisposable } from "node-pty";
import { spawn as spawnPty } from "node-pty";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { TerminalPythonRequestSchema, TerminalScopeSchema, type PythonVariableSummary, type TerminalPythonRequest, type TerminalScope } from "@openpond/contracts";
import { hasAuth } from "../api/http.js";
import { executableSearchPath } from "./executable-search-path-bun-compat.js";


export const TERMINAL_WEBSOCKET_PROTOCOL = "openpond-terminal";
export const TERMINAL_WEBSOCKET_TOKEN_PROTOCOL_PREFIX = "openpond-token.";

type TerminalLogger = {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
};

type TerminalClientMessage =
  | PythonEnvironmentRequest
  | { type: "python_debug"; input: PythonDebugRequest }
  | { type: "python_share"; terminalId: string; enabled: boolean; sessionId: string }
  | { type: "python_decide"; terminalId: string; requestId: string; approve: boolean }
  | {
      type: "start" | "start_python";
      interpreter?: string;
      attachOnly?: boolean;
      terminalId: string;
      scope: TerminalScope;
      cwd?: string | null;
      appId?: string | null;
      cols?: number;
      rows?: number;
      setup?: { command: string; displayCommand: string };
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

type TerminalSession = {
  interpreter?: string;
  id: string;
  scope: TerminalScope;
  appId: string | null;
  pty: IPty;
  disposables: IDisposable[];
  socket: WebSocket | null;
  cleanupTimer: NodeJS.Timeout | null;
  integrationDir: string | null;
  integrationPending: string;
  cwd: string;
  shell: string;
  pid: number;
  cols: number;
  rows: number;
  outputBuffer: string;
  promptReady: boolean;
  pendingPromptInput: string[];
  pythonEcho?: { command: string; label: string; buffer: string };
  pythonRuntime?: { executable: string; version: string };
  pendingVariables?: { requestId: string; timeout: NodeJS.Timeout };
};

const DISCONNECTED_SESSION_TTL_MS = 8000;
const MAX_OUTPUT_BUFFER_CHARS = 80000;
const MIN_COLS = 20;
const MAX_COLS = 300;
const MIN_ROWS = 6;
const MAX_ROWS = 120;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 28;
const OPENPOND_TERMINAL_MARKER_START = "\x1b]1337;OpenPond;";
const OPENPOND_TERMINAL_MARKER_END = "\x07";
const MAX_INTEGRATION_PENDING_CHARS = 65_536;
const MAX_PYTHON_PAYLOAD_CHARS = 1_400_000;
const PYTHON_VARIABLE_TIMEOUT_MS = 4_000;

export type TerminalIntegrationEvent =
  | { type: "python_image"; png: string; sequence: number }
  | { type: "python_result"; requestId: string; ok: boolean; output: string; sequence: number }
  | { type: "command_start"; command: string | null; sequence: number }
  | { type: "command_end"; exitCode: number; sequence: number }
  | { type: "prompt_ready"; sequence: number }
  | { type: "python_ready"; executable: string; version: string; sequence: number }
  | { type: "python_variables"; requestId: string; rows: PythonVariableSummary[]; sequence: number };

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const numberValue = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numberValue)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(numberValue)));
}

// Interpreter paths and displayed commands must not carry terminal control bytes.
// oxlint-disable-next-line no-control-regex
const terminalControlCharacter = /[\x00-\x1f\x7f]/u;

export function parseClientMessage(raw: RawData, isBinary: boolean): TerminalClientMessage | null {
  if (isBinary) return null;
  try {
    const payload = JSON.parse(raw.toString("utf8")) as Partial<TerminalClientMessage>;
    if (!payload || typeof payload !== "object") return null;
    if (payload.type === "python_environment")
      return PythonEnvironmentRequestSchema.safeParse(payload).data ?? null;
    if (payload.type === "python_debug") {
      const input = PythonDebugRequestSchema.safeParse(payload.input);
      return input.success ? { type: "python_debug", input: input.data } : null;
    }
    if (
      payload.type === "python_share" &&
      typeof payload.terminalId === "string" &&
      typeof payload.enabled === "boolean" &&
      typeof payload.sessionId === "string"
    )
      return payload as TerminalClientMessage;
    if (
      payload.type === "python_decide" &&
      typeof payload.terminalId === "string" &&
      typeof payload.requestId === "string" &&
      typeof payload.approve === "boolean"
    )
      return payload as TerminalClientMessage;
    if (
      (payload.type === "start" || payload.type === "start_python") &&
      typeof payload.terminalId === "string"
    ) {
      const scope = TerminalScopeSchema.safeParse(payload.scope);
      if (!scope.success) return null;
      if (payload.cwd != null && typeof payload.cwd !== "string" ||
          payload.appId != null && typeof payload.appId !== "string") return null;
      if (payload.type === "start_python") {
        if (payload.setup !== undefined || typeof payload.interpreter !== "string" ||
            !payload.interpreter.trim() || payload.interpreter.length > 4096 ||
            terminalControlCharacter.test(payload.interpreter)) return null;
      } else if (payload.interpreter !== undefined) return null;
      if (payload.attachOnly !== undefined && typeof payload.attachOnly !== "boolean") return null;
      if (payload.setup !== undefined) {
        const setup = payload.setup;
        if (!setup || typeof setup.command !== "string" || !setup.command.trim() || setup.command.length > 64 * 1024 || setup.command.includes("\0") ||
          typeof setup.displayCommand !== "string" || !setup.displayCommand.trim() || setup.displayCommand.length > 200 || terminalControlCharacter.test(setup.displayCommand)) return null;
      }
      return { ...payload, scope: scope.data } as TerminalClientMessage;
    }
    if (payload.type === "input" && typeof payload.terminalId === "string" && typeof payload.data === "string") {
      return payload as TerminalClientMessage;
    }
    if (payload.type === "resize" && typeof payload.terminalId === "string") return payload as TerminalClientMessage;
    if (payload.type === "kill" && typeof payload.terminalId === "string") return payload as TerminalClientMessage;
    if (payload.type === "python_run" || payload.type === "python_variables") {
      return TerminalPythonRequestSchema.safeParse(payload).data ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function send(socket: WebSocket, payload: unknown): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(payload));
}

function terminalPath(): string {
  return executableSearchPath();
}

function safeCwd(input: unknown, fallback: string): string {
  if (typeof input !== "string" || !input.trim()) return fallback;
  const resolved = path.resolve(input);
  try {
    return statSync(resolved).isDirectory() ? resolved : fallback;
  } catch {
    return fallback;
  }
}

function terminalScopesEqual(left: TerminalScope, right: TerminalScope): boolean {
  return left.kind === right.kind && left.id === right.id;
}

export function terminalScopesCompatibleForAttach(existing: TerminalScope, requested: TerminalScope): boolean {
  return terminalScopesEqual(existing, requested) || (existing.kind === "draft" && requested.kind === "session");
}

function terminalScopeLogValue(scope: TerminalScope): string {
  return `${scope.kind}:${scope.id}`;
}

export function parseTerminalIntegrationOutput(input: string): {
  output: string;
  pending: string;
  events: TerminalIntegrationEvent[];
} {
  let output = "";
  let pending = "";
  let cursor = 0;
  const events: TerminalIntegrationEvent[] = [];

  while (cursor < input.length) {
    const markerStart = input.indexOf(OPENPOND_TERMINAL_MARKER_START, cursor);
    if (markerStart === -1) {
      const rest = input.slice(cursor);
      const boundary = Math.min(rest.length, OPENPOND_TERMINAL_MARKER_START.length - 1);
      for (let suffix = boundary; suffix > 0; suffix--) {
        if (rest.endsWith(OPENPOND_TERMINAL_MARKER_START.slice(0, suffix))) {
          pending = rest.slice(-suffix);
          break;
        }
      }
      output += rest.slice(0, rest.length - pending.length);
      break;
    }
    output += input.slice(cursor, markerStart);
    const payloadStart = markerStart + OPENPOND_TERMINAL_MARKER_START.length;
    const limit =
      input.startsWith("python_image;", payloadStart) || input.startsWith("python_variables;", payloadStart)
        ? MAX_PYTHON_PAYLOAD_CHARS
        : MAX_INTEGRATION_PENDING_CHARS;
    const markerEnd = input.indexOf(OPENPOND_TERMINAL_MARKER_END, payloadStart);
    if (markerEnd === -1) {
      pending = input.slice(markerStart);
      if (pending.length > limit) {
        output += pending;
        pending = "";
      }
      break;
    }
    const event =
      markerEnd - payloadStart <= limit
        ? parseTerminalIntegrationMarker(input.slice(payloadStart, markerEnd))
        : null;
    if (event) events.push(event);
    cursor = markerEnd + OPENPOND_TERMINAL_MARKER_END.length;
  }

  return { output, pending, events };
}

function parsePythonVariableRows(value: string) {
  try {
    const rows = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    const parsed = PythonVariableSummarySchema.array().max(64).safeParse(rows);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseTerminalIntegrationMarker(marker: string): TerminalIntegrationEvent | null {
  const [kind, ...fields] = marker.split(";");
  const values = new Map<string, string>();
  for (const field of fields) {
    const separator = field.indexOf("=");
    if (separator <= 0) continue;
    values.set(field.slice(0, separator), field.slice(separator + 1));
  }
  const sequence = Number(values.get("sequence"));
  if (!Number.isSafeInteger(sequence) || sequence < 0) return null;
  if (kind === "command_start") {
    const command = values.get("command");
    return { type: "command_start", sequence, command: command ? base64UrlToText(command) : null };
  }
  if (kind === "command_end") {
    const exitCode = Number(values.get("exitCode"));
    if (!Number.isSafeInteger(exitCode)) return null;
    return { type: "command_end", sequence, exitCode };
  }
  if (kind === "prompt_ready") return { type: "prompt_ready", sequence };
  if (kind === "python_image") {
    const png = values.get("png") ?? "";
    const bytes = Buffer.from(png, "base64");
    if (
      bytes.length < 24 ||
      bytes.length > 1_000_000 ||
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      bytes.readUInt32BE(16) > 2400 ||
      bytes.readUInt32BE(20) > 2400
    )
      return null;
    return { type: "python_image", png: bytes.toString("base64"), sequence };
  }
  if (kind === "python_result")
    return {
      type: "python_result",
      requestId: values.get("requestId") ?? "",
      ok: values.get("ok") === "1",
      output: base64UrlToText(values.get("data") ?? ""),
      sequence,
    };
  if (kind === "python_ready") {
    const runtime = values.get("runtime");
    const version = values.get("version");
    if (!runtime || !version || !/^\d+\.\d+\.\d+$/.test(version)) return null;
    const executable = base64UrlToText(runtime);
    if (!executable || executable.length > 4096 || terminalControlCharacter.test(executable)) return null;
    return { type: "python_ready", executable, version, sequence };
  }
  if (kind === "python_variables") {
    const requestId = values.get("requestId");
    const payload = values.get("rows");
    if (!requestId || !payload) return null;
    const rows = parsePythonVariableRows(payload);
    return rows ? { type: "python_variables", requestId, rows, sequence } : null;
  }
  return null;
}

export function createTerminalWebSocketHandler(deps: {
  home?: string;
  loadPythonSessions?: () => Promise<PythonAgentSessions>;
  host: string;
  getActualPort: () => number;
  token: string;
  logger: TerminalLogger;
  defaultCwdForApp: (appId?: string | null) => string;
}): {
  handleUpgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => boolean;
  close: () => void;
} {
  const server = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    handleProtocols: (protocols) =>
      protocols.has(TERMINAL_WEBSOCKET_PROTOCOL) ? TERMINAL_WEBSOCKET_PROTOCOL : false,
  });
  const home = deps.home ?? resolveOpenPondHome();
  let pythonSessions: PythonAgentSessions | undefined;
  let pythonTerminal: typeof import("./python-terminal.js") | undefined;
  let debugModule: typeof import("./python-debug.js") | undefined;
  const debug = new WeakMap<WebSocket, PythonDebugger>();
  const jobs = new WeakMap<WebSocket, AbortController>();
  const sockets = new Set<WebSocket>();
  const sessions = new Map<string, TerminalSession>();
  const socketTerminalIds = new Map<WebSocket, Set<string>>();

  function socketSessions(socket: WebSocket): Set<string> {
    const existing = socketTerminalIds.get(socket);
    if (existing) return existing;
    const next = new Set<string>();
    socketTerminalIds.set(socket, next);
    return next;
  }

  function appendOutputBuffer(session: TerminalSession, data: string): void {
    session.outputBuffer += data;
    if (session.outputBuffer.length > MAX_OUTPUT_BUFFER_CHARS) {
      session.outputBuffer = session.outputBuffer.slice(-MAX_OUTPUT_BUFFER_CHARS);
    }
  }

  function sendSessionOutput(session: TerminalSession, data: string): void {
    appendOutputBuffer(session, data);
    if (session.socket) send(session.socket, { type: "output", terminalId: session.id, data });
  }

  function sendIntegrationEvent(session: TerminalSession, event: TerminalIntegrationEvent): void {
    if (event.type === "python_result") {
      pythonSessions?.result(session.id, event.requestId, event.ok, event.output);
      return;
    }
    if (event.type === "python_image" && !session.interpreter) return;
    if (event.type === "python_ready") {
      if (!session.interpreter) return;
      session.pythonRuntime = { executable: event.executable, version: event.version };
      session.promptReady = true;
    }
    if (event.type === "python_variables") {
      if (!session.interpreter || session.pendingVariables?.requestId !== event.requestId) return;
      clearPythonVariableRequest(session);
    }
    if (event.type === "command_start") session.promptReady = false;
    if (event.type === "prompt_ready") {
      session.promptReady = true;
      const pending = session.pendingPromptInput.splice(0);
      if (pending.length) {
        session.promptReady = false;
        session.pty.write(pending.join(""));
      }
    }
    if (!session.socket) return;
    send(session.socket, { ...event, terminalId: session.id });
  }

  function clearPythonVariableRequest(session: TerminalSession): void {
    if (session.pendingVariables) clearTimeout(session.pendingVariables.timeout);
    session.pendingVariables = undefined;
  }

  function handleSessionData(session: TerminalSession, data: string): void {
    const parsed = parseTerminalIntegrationOutput(session.integrationPending + data);
    session.integrationPending = parsed.pending;
    let output = parsed.output;
    const echo = session.pythonEcho;
    if (echo && output) {
      // Replace only our exact PTY echo, even when it spans several reads.
      output = echo.buffer + output;
      if (output.startsWith(echo.command)) {
        output = echo.label + output.slice(echo.command.length);
        session.pythonEcho = undefined;
      } else if (echo.command.startsWith(output) && !parsed.events.length) {
        echo.buffer = output;
        output = "";
      } else session.pythonEcho = undefined;
    }
    if (output) sendSessionOutput(session, output);
    for (const event of parsed.events) sendIntegrationEvent(session, event);
  }

  function removeSocketTerminal(socket: WebSocket, terminalId: string): void {
    const ids = socketTerminalIds.get(socket);
    ids?.delete(terminalId);
    if (ids?.size === 0) socketTerminalIds.delete(socket);
  }

  function closeSession(terminalId: string, reason = "closed"): void {
    const session = sessions.get(terminalId);
    if (!session) return;
    pythonSessions?.share(terminalId);
    sessions.delete(terminalId);
    if (session.cleanupTimer) clearTimeout(session.cleanupTimer);
    clearPythonVariableRequest(session);
    if (session.socket) removeSocketTerminal(session.socket, terminalId);
    for (const disposable of session.disposables) disposable.dispose();
    session.disposables = [];
    removeShellIntegrationDir(session.integrationDir);
    try {
      session.pty.kill();
    } catch (error) {
      deps.logger.warn("terminal kill failed", { terminalId, reason, error });
    }
  }

  function scheduleSessionCleanup(session: TerminalSession): void {
    if (session.cleanupTimer) clearTimeout(session.cleanupTimer);
    session.cleanupTimer = setTimeout(() => {
      if (!session.socket) closeSession(session.id, "socket_closed");
    }, DISCONNECTED_SESSION_TTL_MS);
  }

  function detachSocketSessions(socket: WebSocket): void {
    const terminalIds = socketTerminalIds.get(socket);
    if (!terminalIds) return;
    socketTerminalIds.delete(socket);
    for (const terminalId of terminalIds) {
      const session = sessions.get(terminalId);
      if (!session || session.socket !== socket) continue;
      pythonSessions?.share(session.id);
      session.socket = null;
      clearPythonVariableRequest(session);
      scheduleSessionCleanup(session);
    }
  }

  function attachSession(socket: WebSocket, session: TerminalSession): void {
    if (session.cleanupTimer) {
      clearTimeout(session.cleanupTimer);
      session.cleanupTimer = null;
    }
    if (session.socket && session.socket !== socket) {
      pythonSessions?.share(session.id);
      removeSocketTerminal(session.socket, session.id);
    }
    session.socket = socket;
    socketSessions(socket).add(session.id);
    send(socket, {
      type: "ready",
      terminalId: session.id,
      scope: session.scope,
      pid: session.pid,
      cwd: session.cwd,
      shell: session.shell,
      cols: session.cols,
      rows: session.rows,
      python: session.pythonRuntime && { ...session.pythonRuntime, ready: session.promptReady },
    });
    send(socket, { type: "output", terminalId: session.id, data: session.outputBuffer, snapshot: true });
  }

  function startSession(socket: WebSocket, message: Extract<TerminalClientMessage, { type: "start" | "start_python" }>): void {
    const existing = sessions.get(message.terminalId);
    if (existing) {
      if (existing.interpreter !== message.interpreter) {
        send(socket, { type: "error", terminalId: message.terminalId, message: "The requested interpreter does not match this session." });
        return;
      }
      if (existing.interpreter && ((message.appId ?? null) !== existing.appId ||
          (message.cwd && path.resolve(message.cwd) !== existing.cwd))) {
        send(socket, { type: "error", terminalId: message.terminalId, message: "Python belongs to another working directory." });
        return;
      }
      if (!terminalScopesCompatibleForAttach(existing.scope, message.scope)) {
        send(socket, {
          type: "error",
          terminalId: message.terminalId,
          message: "Terminal belongs to a different conversation or project.",
        });
        deps.logger.warn("terminal scope mismatch", {
          terminalId: message.terminalId,
          existingScope: terminalScopeLogValue(existing.scope),
          requestedScope: terminalScopeLogValue(message.scope),
        });
        return;
      }
      if (!terminalScopesEqual(existing.scope, message.scope)) {
        if (existing.scope.kind === "draft" && message.scope.kind === "session") {
          existing.scope = message.scope;
        }
      }
      existing.cols = clampInteger(message.cols, MIN_COLS, MAX_COLS, existing.cols);
      existing.rows = clampInteger(message.rows, MIN_ROWS, MAX_ROWS, existing.rows);
      existing.pty.resize(existing.cols, existing.rows);
      attachSession(socket, existing);
      return;
    }

    if (message.attachOnly) {
      send(socket, { type: "error", terminalId: message.terminalId, message: "This terminal session ended. Start a new session to continue." });
      return;
    }
    const cols = clampInteger(message.cols, MIN_COLS, MAX_COLS, DEFAULT_COLS);
    const rows = clampInteger(message.rows, MIN_ROWS, MAX_ROWS, DEFAULT_ROWS);
    const fallbackCwd = message.setup ? os.homedir() : safeCwd(deps.defaultCwdForApp(message.appId ?? null), process.cwd());
    const cwd = safeCwd(message.cwd, fallbackCwd);
    if (message.interpreter && message.cwd && cwd !== path.resolve(message.cwd)) {
      send(socket, { type: "error", terminalId: message.terminalId, message: "The Python working directory is unavailable." });
      return;
    }
    // Setup commands already contain the discovered launch environment. Run
    // them as a PTY process, never as text typed into a user's interactive rc.
    // Spawn the selected executable directly. Paths can contain spaces and must
    // never be interpreted as shell syntax.
    let folder: string | null = null;
    try {
      if (message.interpreter) folder = createShellIntegrationDir();
    } catch {
      send(socket, {
        type: "error",
        terminalId: message.terminalId,
        message: "Cannot create the Python session directory.",
      });
      return;
    }
    const shell = message.interpreter
      ? {
          command: message.interpreter,
          args: pythonTerminal!.pythonTerminalArgs,
          label: message.interpreter,
          env: {
            ...pythonTerminal!.pythonProcessEnv(message.interpreter),
            PYTHON_BASIC_REPL: "1",
            MPLBACKEND: "Agg",
            OPENPOND_PYTHON_INPUT: folder!,
          },
          integrationDir: folder,
        }
      : message.setup
      ? { command: process.platform === "win32" ? "powershell.exe" : "/bin/sh",
          args: process.platform === "win32" ? ["-NoLogo", "-NoProfile", "-Command", message.setup.command] : ["-c", message.setup.command],
          label: message.setup.displayCommand, env: undefined, integrationDir: null }
      : defaultShell();

    try {
      // A user launching another Electron app here needs its normal GUI.
      const terminalEnv: NodeJS.ProcessEnv = {
        ...process.env,
        COLORTERM: "truecolor",
        OPENPOND_TERMINAL: "1",
        PATH: terminalPath(),
        SHELL: message.interpreter || process.platform === "win32" ? process.env.SHELL : shell.command,
        TERM: "xterm-256color",
        ...shell.env,
      };
      delete terminalEnv.ELECTRON_RUN_AS_NODE;
      const pty = spawnPty(shell.command, shell.args, {
        name: "xterm-256color",
        cols,
        rows,
        cwd,
        env: terminalEnv,
      });
      const session: TerminalSession = {
        interpreter: message.interpreter,
        id: message.terminalId,
        scope: message.scope,
        appId: message.appId ?? null,
        pty,
        disposables: [],
        socket,
        cleanupTimer: null,
        integrationDir: shell.integrationDir ?? null,
        integrationPending: "",
        cwd,
        shell: shell.label,
        pid: pty.pid,
        cols,
        rows,
        outputBuffer: "",
        promptReady: false,
        pendingPromptInput: [],
      };
      session.disposables.push(
        pty.onData((data) => message.setup ? sendSessionOutput(session, data) : handleSessionData(session, data)),
        pty.onExit((exit) => {
          if (message.setup && session.socket) send(session.socket, {
            type: "command_end", terminalId: session.id, exitCode: exit.exitCode, sequence: 2,
          });
          pythonSessions?.share(session.id);
          sessions.delete(message.terminalId);
          if (session.socket) removeSocketTerminal(session.socket, message.terminalId);
          if (session.cleanupTimer) clearTimeout(session.cleanupTimer);
          clearPythonVariableRequest(session);
          for (const disposable of session.disposables) disposable.dispose();
          session.disposables = [];
          removeShellIntegrationDir(session.integrationDir);
          if (session.socket) {
            send(session.socket, {
              type: "exit",
              terminalId: message.terminalId,
              code: exit.exitCode,
              signal: exit.signal ?? null,
            });
          }
          deps.logger.info("terminal exited", {
            terminalId: message.terminalId,
            scope: terminalScopeLogValue(session.scope),
            pid: pty.pid,
            code: exit.exitCode,
            signal: exit.signal ?? null,
          });
        })
      );
      sessions.set(message.terminalId, session);
      socketSessions(socket).add(message.terminalId);
      attachSession(socket, session);
      if (message.setup) {
        send(socket, { type: "command_start", terminalId: session.id, command: message.setup.displayCommand, sequence: 1 });
        sendSessionOutput(session, `${message.setup.displayCommand}\r\n`);
      }
      deps.logger.info("terminal started", {
        terminalId: message.terminalId,
        scope: terminalScopeLogValue(message.scope),
        pid: pty.pid,
        cwd,
        shell: shell.label,
      });
    } catch (error) {
      removeShellIntegrationDir(shell.integrationDir ?? null);
      const messageText = error instanceof Error ? error.message : String(error);
      deps.logger.error("terminal start failed", { terminalId: message.terminalId, cwd, shell: shell.label, error });
      send(socket, {
        type: "error",
        terminalId: message.terminalId,
        message: messageText,
      });
    }
  }

  function handlePythonRequest(
    socket: WebSocket,
    session: TerminalSession,
    request: TerminalPythonRequest,
    agent = false,
  ) {
    const reject = (message: string) =>
      send(socket, {
        type: "python_action_error",
        terminalId: session.id,
        requestId: request.requestId,
        message,
      });
    if (!session.interpreter || !session.pythonRuntime || !session.promptReady) {
      reject("Wait for a fresh Python prompt.");
      return;
    }
    let command: string | null;
    try {
      command = pythonTerminal!.pythonTerminalCommand(request, session.cwd, session.integrationDir!, agent);
    } catch {
      reject("Could not prepare the Python command.");
      return;
    }
    if (!command) {
      reject("The source file must be inside this Python session's working directory.");
      return;
    }
    session.promptReady = false;
    send(socket, { type: "python_busy", terminalId: session.id });
    if (request.type === "python_variables") {
      clearPythonVariableRequest(session);
      session.pendingVariables = {
        requestId: request.requestId,
        timeout: setTimeout(() => {
          clearPythonVariableRequest(session);
          reject("This Python session did not return a variables snapshot.");
        }, PYTHON_VARIABLE_TIMEOUT_MS),
      };
    }
    let label = "# Inspect variables";
    if (request.type === "python_run") {
      const origin = request.source;
      label = agent
        ? "# Approved agent request"
        : origin
          ? "# " + origin.path + (request.file ? "" : " (line " + origin.line + ")")
          : "# Run selection";
    }
    session.pythonEcho = { command: command.trimEnd(), label, buffer: "" };
    session.pty.write(command);
    return true;
  }

  function handleClientMessage(socket: WebSocket, message: TerminalClientMessage): void {
    if (message.type === "python_debug") {
      let adapter = debug.get(socket);
      if (!adapter) {
        adapter = new debugModule!.PythonDebugger(home, (event) => send(socket, { type: "python_debug", event }));
        debug.set(socket, adapter);
      }
      void adapter.handle(message.input);
      return;
    }
    if (message.type === "python_environment") {
      if (jobs.has(socket)) return;
      const job = new AbortController();
      jobs.set(socket, job);
      void import("./python-environment.js")
        .then(({pythonEnvironment}) => pythonEnvironment(message, home, job.signal))
        .then(
          (result) => send(socket, { type: "python_environment", result }),
          (error) => send(socket, { type: "error", message: error.message }),
        )
        .finally(() => jobs.delete(socket));
      return;
    }
    if (message.type === "start" || message.type === "start_python") {
      startSession(socket, message);
      return;
    }
    const session = sessions.get(message.terminalId);
    if (!session || session.socket !== socket) return;
    if (message.type === "python_share") {
      if (!session.interpreter || !pythonSessions) return;
      if (session.scope.kind === "draft" && message.enabled)
        session.scope = { kind: "session", id: message.sessionId };
      const enabled =
        message.enabled && session.scope.kind === "session" && session.scope.id === message.sessionId;
      pythonSessions.share(
        session.id,
        enabled
          ? {
              sessionId: message.sessionId,
              cwd: session.cwd,
              review: (request) => send(socket, { type: "python_review", terminalId: session.id, request }),
              run: (requestId, code) =>
                session.socket === socket &&
                !!handlePythonRequest(
                  socket,
                  session,
                  { type: "python_run", requestId, terminalId: session.id, code },
                  true,
                ),
            }
          : undefined,
      );
      send(socket, { type: "python_shared", terminalId: session.id, enabled });
      return;
    }
    if (message.type === "python_decide") {
      pythonSessions?.decide(session.id, message.requestId, message.approve);
      return;
    }
    if (message.type === "python_run" || message.type === "python_variables") {
      handlePythonRequest(socket, session, message);
      return;
    }
    if (message.type === "input") {
      if (message.waitForPrompt && ["bash", "zsh"].includes(session.shell) && !session.promptReady) {
        session.pendingPromptInput.push(message.data);
        // Startup can legitimately wait for an update answer or run an update.
        // Keep automated input queued until the shell's real prompt is ready;
        // elapsed time must never consume or discard the setup command.
        return;
      }
      if (session.interpreter && session.promptReady) {
        session.promptReady = false;
        send(socket, { type: "python_busy", terminalId: session.id });
      }
      session.pty.write(message.data);
      return;
    }
    if (message.type === "resize") {
      const cols = clampInteger(message.cols, MIN_COLS, MAX_COLS, DEFAULT_COLS);
      const rows = clampInteger(message.rows, MIN_ROWS, MAX_ROWS, DEFAULT_ROWS);
      session.cols = cols;
      session.rows = rows;
      session.pty.resize(cols, rows);
      return;
    }
    if (message.type === "kill") closeSession(message.terminalId, "client_kill");
  }

  server.on("connection", (socket) => {
    sockets.add(socket);
    send(socket, { type: "hello" });
    // Serialize only while an optional module loads. A kill, resize or watch
    // request must not race its start. Normal shell input stays synchronous.
    let loading = false;
    const backlog: TerminalClientMessage[] = [];
    function dispatch(message: TerminalClientMessage): void {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (loading) {
        backlog.push(message);
        return;
      }
      let task: Promise<void> | undefined;
      if (message.type === "start_python" && !pythonTerminal)
        task = import("./python-terminal.js").then(module => { pythonTerminal = module; });
      if (message.type === "python_debug" && !debugModule)
        task = import("./python-debug.js").then(module => { debugModule = module; });
      if (message.type === "python_share" && message.enabled && !pythonSessions && deps.loadPythonSessions)
        task = deps.loadPythonSessions().then(sessions => { pythonSessions = sessions; });
      if (!task) {
        handleClientMessage(socket, message);
        return;
      }
      loading = true;
      void task.then(() => {
        if (socket.readyState === WebSocket.OPEN) handleClientMessage(socket, message);
      }).catch(() => {
        send(socket, {
          type: "error", terminalId: "terminalId" in message ? message.terminalId : null,
          message: "Could not load Python support.",
        });
      }).finally(() => {
        loading = false;
        while (!loading && backlog.length) dispatch(backlog.shift()!);
      });
    }
    socket.on("message", (raw, isBinary) => {
      const message = parseClientMessage(raw, isBinary);
      if (!message) {
        send(socket, { type: "error", terminalId: null, message: "Invalid terminal message" });
        return;
      }
      dispatch(message);
    });
    socket.on("close", () => {
      jobs.get(socket)?.abort();
      debug.get(socket)?.close();
      sockets.delete(socket);
      detachSocketSessions(socket);
    });
    socket.on("error", (error) => {
      deps.logger.warn("terminal socket error", { error });
      detachSocketSessions(socket);
    });
  });

  return {
    handleUpgrade: (request, socket, head) => {
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? `${deps.host}:${deps.getActualPort()}`}`);
      if (requestUrl.pathname !== "/v1/terminal") return false;
      if (!hasTerminalWebSocketAuth(request, requestUrl, deps.token)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return true;
      }
      server.handleUpgrade(request, socket, head, (webSocket) => server.emit("connection", webSocket, request));
      return true;
    },
    close: () => {
      for (const socket of Array.from(sockets)) {
        detachSocketSessions(socket);
        socket.close();
      }
      for (const terminalId of Array.from(sessions.keys())) closeSession(terminalId, "server_closed");
      server.close();
    },
  };
}

export function hasTerminalWebSocketAuth(request: IncomingMessage, requestUrl: URL, token: string): boolean {
  return hasAuth(request, requestUrl, token) || terminalWebSocketProtocolToken(request) === token;
}

export function terminalWebSocketProtocolToken(request: IncomingMessage): string | null {
  const header = request.headers["sec-websocket-protocol"];
  const value = Array.isArray(header) ? header.join(",") : header;
  if (!value) return null;
  const encoded = value
    .split(",")
    .map((protocol) => protocol.trim())
    .find((protocol) => protocol.startsWith(TERMINAL_WEBSOCKET_TOKEN_PROTOCOL_PREFIX))
    ?.slice(TERMINAL_WEBSOCKET_TOKEN_PROTOCOL_PREFIX.length);
  return encoded ? base64UrlToText(encoded) : null;
}

function base64UrlToText(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Buffer.from(padded, "base64").toString("utf8");
}
