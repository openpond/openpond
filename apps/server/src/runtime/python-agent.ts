import { randomUUID } from "node:crypto";
import path from "node:path";
import type { WorkspaceToolResult } from "@openpond/contracts";

type Target = {
  sessionId: string;
  cwd: string;
  review: (request?: { requestId: string; code: string }) => void;
  run: (requestId: string, code: string) => boolean;
};
type Pending = {
  requestId: string;
  code: string;
  running: boolean;
  finish: (ok: boolean, output: string) => void;
};

// Per-server, opt-in, and bound to an individual terminal. The model cannot
// choose another session, supply an interpreter, or approve its own request.
export class PythonAgentSessions {
  private targets = new Map<string, Target>();
  private pending = new Map<string, Pending>();
  share(id: string, target?: Target) {
    this.pending.get(id)?.finish(false, "Python sharing ended.");
    this.targets.delete(id);
    if (target) this.targets.set(id, target);
  }
  async execute(
    sessionId: string,
    cwd: string,
    code: unknown,
    signal?: AbortSignal,
  ): Promise<WorkspaceToolResult> {
    if (typeof code !== "string" || !code.trim() || code.length > 24000)
      throw new Error("Supply up to 24,000 characters of Python.");
    const matches = [...this.targets].filter(
      ([, t]) => t.sessionId === sessionId && path.resolve(cwd) === t.cwd,
    );
    if (matches.length !== 1)
      throw new Error(
        "Share one Python tab in this project's current chat before using python_session.",
      );
    const [id, target] = matches[0];
    if (this.pending.has(id) || signal?.aborted) throw new Error("Python request unavailable.");
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const finish = (ok: boolean, output: string) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        this.pending.delete(id);
        target.review();
        resolve({ action: "python_session", ok, output });
      };
      const cancel = () =>
        finish(false, "Python request cancelled. An approved command may still be running.");
      const timer = setTimeout(cancel, 120000);
      signal?.addEventListener("abort", cancel, { once: true });
      this.pending.set(id, { requestId, code, running: false, finish });
      target.review({ requestId, code });
    });
  }
  decide(id: string, requestId: string, approve: boolean) {
    const pending = this.pending.get(id);
    if (!pending || pending.requestId !== requestId || pending.running) return;
    const target = this.targets.get(id);
    if (!target || !approve) return pending.finish(false, "Python request declined.");
    pending.running = true;
    target.review();
    if (!target.run(requestId, pending.code))
      pending.finish(false, "Python session is busy or disconnected.");
  }
  result(id: string, requestId: string, ok: boolean, output: string) {
    const pending = this.pending.get(id);
    if (pending?.running && pending.requestId === requestId)
      pending.finish(ok, output.slice(0, 8000));
  }
}
