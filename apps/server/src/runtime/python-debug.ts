import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PythonDebugEvent, PythonDebugRequest, PythonDebugState } from "@openpond/contracts";
import { projectFile, pythonProcessEnv, selectedPython } from "./python-environment.js";

type Launch = Extract<PythonDebugRequest, { command: "launch" }>;
type DapBody = {
  threads?: { id: number }[];
  stackFrames?: { id: number; name: string; line: number; source?: { path?: string } }[];
  scopes?: { name: string; presentationHint?: string; variablesReference: number }[];
  variables?: { name: string; value: string }[];
  breakpoints?: { verified: boolean; message?: string }[];
  result?: string;
  output?: string;
  category?: string;
  reason?: string;
  description?: string;
  text?: string;
  threadId?: number;
  exitCode?: number;
};
type Packet = {
  type: string;
  event?: string;
  request_seq?: number;
  success?: boolean;
  message?: string;
  body?: DapBody;
};
type Reply = { resolve: (body: DapBody) => void; reject: (error: Error) => void };
function initial(status: PythonDebugState["status"]): PythonDebugState {
  return { status, frames: [], locals: [], watches: [] };
}

// One adapter per authenticated connection. Only the typed desktop commands can reach DAP.
export class PythonDebugger {
  private child?: ChildProcessWithoutNullStreams;
  private buffer = Buffer.alloc(0);
  private seq = 0;
  private pending = new Map<number, Reply>();
  private launch?: Launch;
  private state = initial("starting");
  private thread = 1;
  private revision = 0;
  private watches: string[] = [];
  private files = new Set<string>();
  private closed = false;
  private stderr = "";
  constructor(
    private home: string,
    private send: (event: PythonDebugEvent) => void,
  ) {}
  private publish() {
    if (!this.closed) this.send({ type: "state", state: this.state });
  }
  private error = (error: unknown) => {
    if (!this.closed)
      this.send({ type: "error", text: error instanceof Error ? error.message : String(error) });
  };
  private fail = (error: unknown) => {
    this.error(error);
    this.close();
  };
  close() {
    if (this.closed) return;
    this.closed = true;
    this.revision++;
    for (const reply of this.pending.values()) reply.reject(new Error("Debugger closed."));
    this.pending.clear();
    const child = this.child;
    if (child && child.exitCode === null && !child.signalCode) {
      if (child.stdin.writable)
        child.stdin.end(this.packet("disconnect", { terminateDebuggee: true }));
      setTimeout(() => {
        if (child.exitCode === null && !child.signalCode) child.kill();
      }, 3000).unref();
    }
    this.send({ type: "state", state: initial("ended") });
  }
  private packet(command: string, args: object) {
    const data = JSON.stringify({ seq: ++this.seq, type: "request", command, arguments: args });
    return "Content-Length: " + Buffer.byteLength(data) + "\r\n\r\n" + data;
  }
  private request(command: string, args: object = {}): Promise<DapBody> {
    const input = this.child?.stdin;
    if (this.closed || !input?.writable)
      return Promise.reject(new Error("Debugger is unavailable."));
    const data = this.packet(command, args),
      id = this.seq;
    return new Promise<DapBody>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Debugger timed out during " + command));
      }, 30000);
      this.pending.set(id, {
        resolve: (body) => {
          clearTimeout(timer);
          resolve(body);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      input.write(data);
    });
  }
  private read(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (!this.closed) {
      const split = this.buffer.indexOf("\r\n\r\n");
      if (split < 0) {
        if (this.buffer.length > 8192) throw new Error("Invalid debugger header.");
        return;
      }
      const length = Number(
        /Content-Length: *(\d+)/i.exec(this.buffer.toString("ascii", 0, split))?.[1],
      );
      if (!Number.isSafeInteger(length) || length < 1 || length > 16_777_216)
        throw new Error("Invalid debugger response size.");
      const end = split + 4 + length;
      if (this.buffer.length < end) return;
      const packet: Packet = JSON.parse(this.buffer.toString("utf8", split + 4, end));
      this.buffer = this.buffer.subarray(end);
      if (packet.type === "response" && packet.request_seq) {
        const reply = this.pending.get(packet.request_seq);
        this.pending.delete(packet.request_seq);
        if (packet.success) reply?.resolve(packet.body ?? {});
        else reply?.reject(new Error(packet.message ?? "Debugger request failed."));
      } else if (packet.type === "event")
        void this.event(packet.event, packet.body ?? {}).catch(this.fail);
    }
  }
  private async start(spec: Launch) {
    if (!path.isAbsolute(spec.cwd)) throw new Error("Choose a local project first.");
    if (this.launch || this.closed) throw new Error("Start a new debug connection.");
    this.launch = { ...spec, code: "" };
    this.publish();
    const { cwd, file, code } = spec;
    const interpreter = await selectedPython(cwd, this.home);
    if (!interpreter) throw new Error("Select a project interpreter in Terminal → Python first.");
    if (!file.endsWith(".py")) throw new Error("Choose a Python file.");
    const program = await projectFile(cwd, file);
    const saved = await readFile(program, "utf8");
    if (saved.replace(/\r\n/g, "\n") !== code.replace(/\r\n/g, "\n"))
      throw new Error("Save the file before debugging.");
    if (this.closed) return;
    const child = (this.child = spawn(interpreter, ["-I", "-m", "debugpy.adapter"], {
      cwd,
      windowsHide: true,
      env: { ...process.env, ...pythonProcessEnv(interpreter) },
    }));
    child.on("error", this.fail);
    child.stdin.on("error", this.fail);
    child.stdout.on("data", (data: Buffer) => {
      try {
        this.read(data);
      } catch (error) {
        this.fail(error);
      }
    });
    child.stderr.on("data", (data) => {
      this.stderr = (this.stderr + data).slice(-1500);
    });
    child.on("close", () => {
      if (!this.closed)
        this.fail(
          new Error(
            this.stderr.includes("No module named")
              ? "Install debugpy in the project environment under Terminal → Python."
              : this.stderr || "The Python debug adapter exited.",
          ),
        );
    });
    await this.request("initialize", {
      adapterID: "debugpy",
      clientID: "openpond",
      pathFormat: "path",
      linesStartAt1: true,
      columnsStartAt1: true,
      supportsVariableType: true,
    });
    await this.request("launch", {
      name: file,
      type: "python",
      request: "launch",
      program,
      cwd,
      python: [interpreter],
      console: "internalConsole",
      redirectOutput: true,
      justMyCode: true,
      subProcess: false,
    });
    if (this.state.status === "starting") {
      this.state = initial("running");
      this.publish();
    }
  }
  private async breakpoints(points: Launch["breakpoints"]) {
    const cwd = this.launch!.cwd;
    const all = new Map(points.map((item) => [item.path, item.lines]));
    for (const old of this.files) if (!all.has(old)) all.set(old, []);
    this.files = new Set(points.map((item) => item.path));
    for (const [file, lines] of all) {
      const source = lines.length ? await projectFile(cwd, file) : path.join(cwd, file);
      const reply = await this.request("setBreakpoints", {
        source: { path: source },
        breakpoints: lines.map((line) => ({ line })),
      });
      for (const bp of reply.breakpoints ?? [])
        if (!bp.verified) this.error(bp.message ?? "Unverified breakpoint in " + file);
    }
  }
  private exceptions(raised: boolean) {
    return this.request("setExceptionBreakpoints", {
      filters: raised ? ["raised", "uncaught"] : ["uncaught"],
    });
  }
  private async event(event: string | undefined, body: DapBody) {
    if (event === "initialized") {
      await this.breakpoints(this.launch!.breakpoints);
      await this.exceptions(this.launch!.raised);
      await this.request("configurationDone");
    } else if (event === "output" && body.category !== "telemetry" && body.output) {
      this.send({ type: "output", text: body.output.slice(-64000) });
    } else if (event === "stopped") {
      const revision = ++this.revision;
      this.thread = body.threadId ?? this.thread;
      const stack = await this.request("stackTrace", { threadId: this.thread, levels: 80 });
      if (revision !== this.revision) return;
      const frames = (stack.stackFrames ?? []).map(({ id, name, line, source }) => {
        const relative = source?.path && path.relative(this.launch!.cwd, source.path);
        return {
          id,
          name,
          line,
          path:
            relative && !relative.startsWith("..") && !path.isAbsolute(relative)
              ? relative.split(path.sep).join("/")
              : undefined,
        };
      });
      this.state = {
        ...initial("paused"),
        frames,
        reason: [body.reason, body.text, body.description].filter(Boolean).join(" — "),
      };
      if (frames.length) await this.inspect(frames[0].id);
      else this.publish();
    } else if (event === "continued") {
      this.revision++;
      this.state = initial("running");
      this.publish();
    } else if (event === "exited")
      this.send({ type: "output", text: "\nExited with code " + body.exitCode + "\n" });
    else if (event === "terminated") this.close();
  }
  private async inspect(frameId: number) {
    if (!this.state.frames.some((f) => f.id === frameId)) return;
    const revision = ++this.revision;
    this.state = { ...this.state, frame: frameId, locals: [], watches: [] };
    this.publish();
    try {
      const scopes = await this.request("scopes", { frameId });
      if (revision !== this.revision) return;
      const local = scopes.scopes?.find(
        (scope) => scope.presentationHint === "locals" || scope.name === "Locals",
      );
      const variables = local
        ? (
            await this.request("variables", {
              variablesReference: local.variablesReference,
              start: 0,
              count: 100,
            })
          ).variables
        : [];
      const watches = [];
      for (const name of this.watches) {
        if (revision !== this.revision) return;
        const result = await this.request("evaluate", {
          frameId,
          expression: name,
          context: "watch",
        }).then(
          (r) => r.result ?? "",
          (e) => String(e),
        );
        watches.push({ name, value: result.slice(0, 1000) });
      }
      if (revision !== this.revision) return;
      this.state = {
        ...this.state,
        locals: (variables ?? [])
          .slice(0, 100)
          .map((v) => ({ name: v.name, value: v.value.slice(0, 1000) })),
        watches,
      };
      this.publish();
    } catch (error) {
      // Resuming invalidates all frame and variable references immediately.
      if (revision === this.revision) this.error(error);
    }
  }
  async handle(input: PythonDebugRequest) {
    try {
      if (input.command === "stop") return this.close();
      if (input.command === "launch") return await this.start(input);
      if (input.command === "watches") {
        this.watches = input.expressions;
        if (this.state.frame != null) await this.inspect(this.state.frame);
        return;
      }
      if (!this.launch || this.closed) return;
      if (this.state.status === "starting" && input.command === "breakpoints") {
        this.launch.breakpoints = input.breakpoints;
        return;
      }
      if (input.command === "breakpoints") await this.breakpoints(input.breakpoints);
      else if (input.command === "exceptions") await this.exceptions(input.raised);
      else if (input.command === "pause") {
        const threads = await this.request("threads");
        await this.request("pause", { threadId: threads.threads?.[0]?.id ?? this.thread });
      } else if (this.state.status === "paused") {
        if (input.command === "frame") await this.inspect(input.id);
        else if (input.command === "evaluate") {
          const frameId = this.state.frame;
          const result = await this.request("evaluate", {
            expression: input.expression,
            frameId,
            context: "repl",
          });
          this.send({ type: "output", text: (result.result ?? "").slice(-16000) + "\n" });
          if (frameId != null) await this.inspect(frameId);
        } else await this.request(input.command, { threadId: this.thread });
      }
    } catch (error) {
      if (input.command === "launch") this.fail(error);
      else this.error(error);
    }
  }
}
