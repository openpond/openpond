import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { resolveCodexBinary, type CodexBinaryCandidate } from "./binary.js";
import { defaultServerRequestResult } from "./default-result.js";
import type { CodexThreadGoal, CodexThreadGoalPatch } from "./goal.js";
import type {
  CodexClientOptions,
  CodexDynamicToolSpec,
  CodexNotification,
  CodexServerRequest,
  CodexServerRequestResult,
  JsonRpcId,
  PendingRequest,
  TurnWaiter,
} from "./types.js";

type CompactThreadResult = {
  method: "thread/compact/start" | "thread/compact";
  completion: "notification" | "response";
  response: unknown;
};

export class CodexAppServerClient {
  private readonly binary: string | CodexBinaryCandidate;
  private readonly clientName: string;
  private readonly clientTitle: string;
  private readonly clientVersion: string;
  private readonly experimentalApi: boolean;
  private readonly onNotification?: (notification: CodexNotification) => void;
  private readonly onServerRequest?: (request: CodexServerRequest) => Promise<CodexServerRequestResult>;
  private readonly stderr?: (chunk: string) => void;
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<JsonRpcId, PendingRequest>();
  private turnWaiters = new Map<string, TurnWaiter>();
  private finishedTurns = new Map<string, { value?: unknown; error?: Error }>();
  private initialized = false;
  private stopping: Promise<void> | null = null;

  constructor(options: CodexClientOptions & { resolvedBinary?: CodexBinaryCandidate } = {}) {
    this.binary = options.resolvedBinary ?? options.binaryPath ?? "codex";
    this.clientName = options.clientName ?? "openpond-app";
    this.clientTitle = options.clientTitle ?? "OpenPond App";
    this.clientVersion = options.clientVersion ?? "0.1.0";
    this.experimentalApi = options.experimentalApi ?? false;
    this.onNotification = options.onNotification;
    this.onServerRequest = options.onServerRequest;
    this.stderr = options.stderr;
  }

  async start(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.child) return;
    const resolved = typeof this.binary === "string" ? await resolveCodexBinary(this.binary, signal) : this.binary;
    signal?.throwIfAborted();
    const args = resolved.supportsListen ? ["app-server", "--listen", "stdio://"] : ["app-server"];
    const child = spawn(resolved.command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    this.child = child;
    let stderrBuffer = "";
    child.stdout.on("data", (chunk: Buffer) => this.handleStdout(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuffer = `${stderrBuffer}${chunk.toString("utf8")}`.slice(-4000);
      this.stderr?.(chunk.toString("utf8"));
    });
    child.on("exit", (code, signal) => {
      const details = stderrBuffer.trim();
      const message = `codex app-server exited${code === null ? "" : ` with code ${code}`}${signal ? ` (${signal})` : ""}${details ? `: ${details}` : ""}`;
      for (const request of this.pending.values()) request.reject(new Error(message));
      for (const waiter of this.turnWaiters.values()) waiter.reject(new Error(message));
      this.pending.clear();
      this.turnWaiters.clear();
      this.finishedTurns.clear();
      this.child = null;
      this.initialized = false;
    });
  }

  isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null;
  }

  async initialize(signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted();
    if (this.initialized) return null;
    await this.start(signal);
    const result = await this.request("initialize", {
      clientInfo: {
        name: this.clientName,
        title: this.clientTitle,
        version: this.clientVersion,
      },
      capabilities: this.experimentalApi ? { experimentalApi: true } : null,
    }, signal);
    this.notify("initialized");
    this.initialized = true;
    return result;
  }

  async readAccount(signal?: AbortSignal): Promise<unknown> {
    await this.initialize(signal);
    return this.request("account/read", {}, signal);
  }

  async getThreadGoal(threadId: string): Promise<{ goal: CodexThreadGoal | null }> {
    await this.initialize();
    return this.request("thread/goal/get", { threadId }) as Promise<{ goal: CodexThreadGoal | null }>;
  }

  async setThreadGoal(threadId: string, patch: CodexThreadGoalPatch): Promise<{ goal: CodexThreadGoal }> {
    await this.initialize();
    return this.request("thread/goal/set", { threadId, ...patch }) as Promise<{ goal: CodexThreadGoal }>;
  }

  async clearThreadGoal(threadId: string): Promise<{ cleared: boolean }> {
    await this.initialize();
    return this.request("thread/goal/clear", { threadId }) as Promise<{ cleared: boolean }>;
  }

  async readThreadStatus(threadId: string, signal?: AbortSignal): Promise<string> {
    const result = await this.request("thread/read", { threadId, includeTurns: false }, signal) as { thread?: { status?: { type?: string } } };
    if (!result.thread?.status?.type) throw new Error("Codex did not return the thread status.");
    return result.thread.status.type;
  }

  async readConfig(signal?: AbortSignal): Promise<unknown> {
    await this.initialize(signal);
    return this.request("config/read", { includeLayers: false }, signal);
  }

  async readRateLimits(): Promise<unknown> {
    await this.initialize();
    return this.request("account/rateLimits/read", {});
  }

  async listModels(params: { cursor?: string | null; limit?: number; includeHidden?: boolean } = {}): Promise<unknown> {
    await this.initialize();
    return this.request("model/list", params);
  }

  async startThread(params: {
    cwd?: string | null;
    model?: string | null;
    approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
    sandbox?: "read-only" | "workspace-write" | "danger-full-access";
    config?: Record<string, unknown> | null;
    developerInstructions?: string | null;
    baseInstructions?: string | null;
    dynamicTools?: CodexDynamicToolSpec[] | null;
    ephemeral?: boolean | null;
  }, signal?: AbortSignal): Promise<{ threadId: string; response: unknown }> {
    await this.initialize(signal);
    const response = (await this.request("thread/start", {
      cwd: params.cwd ?? process.cwd(),
      model: params.model ?? null,
      approvalPolicy: params.approvalPolicy ?? "on-request",
      sandbox: params.sandbox ?? "workspace-write",
      config: params.config ?? null,
      developerInstructions: params.developerInstructions ?? null,
      baseInstructions: params.baseInstructions ?? null,
      dynamicTools: params.dynamicTools ?? null,
      ephemeral: params.ephemeral ?? null,
      threadSource: "user",
    }, signal)) as { thread?: { id?: string } };
    const threadId = response.thread?.id;
    if (!threadId) throw new Error("codex thread/start response did not include a thread id");
    return { threadId, response };
  }

  async resumeThread(params: {
    threadId: string;
    cwd?: string | null;
    approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
    sandbox?: "read-only" | "workspace-write" | "danger-full-access";
    config?: Record<string, unknown> | null;
  }, signal?: AbortSignal): Promise<{ threadId: string; response: unknown }> {
    await this.initialize(signal);
    const response = await this.request("thread/resume", {
      threadId: params.threadId,
      cwd: params.cwd ?? null,
      approvalPolicy: params.approvalPolicy ?? "on-request",
      sandbox: params.sandbox ?? "workspace-write",
      config: params.config ?? null,
    }, signal);
    return { threadId: params.threadId, response };
  }

  async unarchiveThread(threadId: string): Promise<void> {
    await this.initialize();
    await this.request("thread/unarchive", { threadId });
  }

  async startTurn(params: {
    threadId: string;
    prompt: string;
    images?: string[];
    cwd?: string | null;
    model?: string | null;
    approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
    sandbox?: "read-only" | "workspace-write" | "danger-full-access";
    sandboxPolicy?: unknown;
    outputSchema?: Record<string,unknown>;
  }, signal?: AbortSignal): Promise<{ turnId: string; response: unknown }> {
    const response = (await this.request("turn/start", {
      threadId: params.threadId,
      input: [{ type: "text", text: params.prompt, text_elements: [] }, ...(params.images ?? []).map(url => ({ type: "image", url }))],
      cwd: params.cwd ?? null,
      model: params.model ?? null,
      approvalPolicy: params.approvalPolicy ?? "on-request",
      sandboxPolicy: params.sandboxPolicy ?? sandboxPolicyForMode(params.sandbox),
      ...(params.outputSchema ? {outputSchema:params.outputSchema} : {}),
    }, signal)) as { turn?: { id?: string } };
    const turnId = response.turn?.id;
    if (!turnId) throw new Error("codex turn/start response did not include a turn id");
    return { turnId, response };
  }

  async compactThread(params: { threadId: string }): Promise<CompactThreadResult> {
    await this.initialize();
    try {
      const response = await this.request("thread/compact/start", {
        threadId: params.threadId,
      });
      return { method: "thread/compact/start", completion: "notification", response };
    } catch (startError) {
      try {
        const response = await this.request("thread/compact", {
          threadId: params.threadId,
        });
        return { method: "thread/compact", completion: "response", response };
      } catch (compactError) {
        throw new Error(
          `Codex native manual compact is unavailable in this app-server version. thread/compact/start failed: ${errorMessage(
            startError
          )}; thread/compact failed: ${errorMessage(compactError)}`
        );
      }
    }
  }

  async steerTurn(params: { threadId: string; expectedTurnId: string; prompt: string; images?: string[] }): Promise<{ turnId: string }> {
    const response = await this.request("turn/steer", {
      threadId: params.threadId, expectedTurnId: params.expectedTurnId,
      input: [{ type: "text", text: params.prompt, text_elements: [] }, ...(params.images ?? []).map(url => ({ type: "image", url }))],
    }) as { turnId?: string };
    if (response.turnId !== params.expectedTurnId) throw new Error("Codex steering did not acknowledge the expected active turn.");
    return { turnId: response.turnId };
  }

  async interruptTurn(params: { threadId: string; turnId: string }): Promise<{ response: unknown }> {
    await this.initialize();
    const response = await this.request("turn/interrupt", {
      threadId: params.threadId,
      turnId: params.turnId,
    });
    return { response };
  }

  waitForTurn(turnId: string, timeoutMs = 10 * 60 * 1000): Promise<unknown> {
    const settled = this.finishedTurns.get(turnId);
    if (settled) {
      this.finishedTurns.delete(turnId);
      return settled.error ? Promise.reject(settled.error) : Promise.resolve(settled.value);
    }
    return new Promise((resolve, reject) => {
      // Zero explicitly disables the deadline for interactive work. Other owners
      // retain the bounded default or supply their own execution limit.
      const timer = timeoutMs === 0 ? null : setTimeout(() => {
        this.turnWaiters.delete(turnId);
        reject(new Error(`codex turn ${turnId} timed out`));
      }, timeoutMs);
      this.turnWaiters.set(turnId, {
        resolve: (value) => {
          if (timer !== null) clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          if (timer !== null) clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  async stop(): Promise<void> {
    await this.stopAndWait();
  }

  /** Evaluation cleanup must acknowledge process exit before sealing results. */
  stopAndWait(): Promise<void> {
    if(this.stopping)return this.stopping;
    const child=this.child;
    if(!child)return Promise.resolve();
    this.stopping=new Promise<void>((resolve,reject)=>{
      const finished=()=>{clearTimeout(force);clearTimeout(deadline);resolve();};
      // Process exit can precede its final stdout notification. Wait for closed
      // stdio too, so the owner can safely flush and seal all native evidence.
      child.once("close",finished);
      const force=setTimeout(()=>{child.kill("SIGKILL");},1500);
      const deadline=setTimeout(()=>{child.off("close",finished);reject(new Error("Codex evaluation process and stdio closure were not confirmed."));},3000);
      child.kill("SIGTERM");
    }).finally(()=>{this.stopping=null;});
    return this.stopping;
  }

  private request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted();
    const child = this.child;
    if (!child) return Promise.reject(new Error("codex app-server is not running"));
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        reject(signal?.reason);
      };
      const cleanup = () => signal?.removeEventListener("abort", onAbort);
      this.pending.set(id, {
        method,
        resolve: (value) => { cleanup(); resolve(value); },
        reject: (error) => { cleanup(); reject(error); },
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdin.write(`${payload}\n`);
    });
  }

  private notify(method: string, params?: unknown): void {
    const child = this.child;
    if (!child) return;
    const payload = params === undefined ? { method } : { method, params };
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private respond(id: JsonRpcId, result: CodexServerRequestResult): void {
    const child = this.child;
    if (!child) return;
    const payload = "result" in result ? { id, result: result.result } : { id, error: result.error };
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private handleStdout(chunk: string): void {
    this.buffer += chunk;
    let newlineIndex = this.buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = this.buffer.slice(0, newlineIndex).trim();
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line) this.handleLine(line);
      newlineIndex = this.buffer.indexOf("\n");
    }
  }

  private handleLine(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const id = message.id as JsonRpcId | undefined;
    const method = typeof message.method === "string" ? message.method : null;
    if (id !== undefined && method) {
      void this.handleServerRequest({ id, method, params: message.params });
      return;
    }

    if (id !== undefined) {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (message.error) {
        const error = message.error as { message?: unknown };
        pending.reject(new Error(String(error.message ?? `codex ${pending.method} failed`)));
        return;
      }
      pending.resolve(message.result);
      return;
    }

    if (method) {
      const notification = { method, params: message.params };
      this.handleNotification(notification);
    }
  }

  private handleNotification(notification: CodexNotification): void {
    this.onNotification?.(notification);
    if (notification.method !== "turn/completed") return;
    const params = notification.params as { turn?: { id?: string; status?: string; error?: unknown } } | undefined;
    const turnId = params?.turn?.id;
    if (!turnId) return;
    const waiter = this.turnWaiters.get(turnId);
    if (!waiter) {
      this.finishedTurns.set(turnId, params.turn?.status === "completed" ? { value: notification.params } : { error: new Error(errorMessage(params.turn?.error)) });
      if (this.finishedTurns.size > 32) this.finishedTurns.delete(this.finishedTurns.keys().next().value!);
      return;
    }
    this.turnWaiters.delete(turnId);
    if (params.turn?.status === "completed") {
      waiter.resolve(notification.params);
    } else {
      waiter.reject(new Error(errorMessage(params.turn?.error)));
    }
  }

  private async handleServerRequest(request: CodexServerRequest): Promise<void> {
    try {
      const result = this.onServerRequest ? await this.onServerRequest(request) : defaultServerRequestResult(request);
      this.respond(request.id, result);
    } catch (error) {
      this.respond(request.id, {
        error: {
          code: -32000,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}

function sandboxPolicyForMode(mode?: "read-only" | "workspace-write" | "danger-full-access"): unknown {
  if (mode === "danger-full-access") return { type: "dangerFullAccess" };
  if (mode === "read-only") return { type: "readOnly" };
  if (mode === "workspace-write") {
    return {
      type: "workspaceWrite",
      writableRoots: [],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    };
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Codex request failed without an error message.";
}
