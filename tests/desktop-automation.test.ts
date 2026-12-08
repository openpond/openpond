import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Session, Turn } from "@openpond/contracts";
import { describe, expect, it, vi } from "vitest";

import { createBackgroundWorkerQueue } from "../apps/server/src/runtime/background-worker-queue.js";
import { reconcileInterruptedScheduledWork } from "../apps/server/src/runtime/scheduled-work-recovery.js";
import { createSessionStore } from "../apps/server/src/store/session-store.js";
import { SqliteStore } from "../apps/server/src/store/store.js";
import { createAutomationStepExecutor } from "../apps/server/src/workflows/automation-steps.js";
import { createChatWorkflowLoop } from "../apps/server/src/workflows/chat-workflow-scheduler.js";

describe("published desktop automation", () => {
  it("skips quiet evidence and retries local delivery using the saved Work turn", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "openpond-automation-integration-"));
    const store = new SqliteStore(home);
    const queue = createBackgroundWorkerQueue({ queueId: "desktop-automation-integration" });
    try {
      const project = path.join(home, "project");
      await mkdir(project);
      const sourceFile = path.join(project, "status.jsonl");
      const sessions = createSessionStore({ store, defaultSessionCwd: () => project, appendRuntimeEvent: async () => undefined });
      const source = await sessions.createSession({ provider: "codex", experience: "work", cwd: project, title: "Project work" });
      const turns = new Map<string, Turn>();
      async function sendTurn(sessionId: string, payload: unknown, id: string): Promise<Turn> {
        const timestamp = new Date().toISOString();
        const turn: Turn = { id, sessionId, status: "completed", prompt: (payload as { prompt: string }).prompt,
          providerTurnId: null, startedAt: timestamp, completedAt: timestamp, error: null, metadata: {}, createImproveRun: null };
        await store.insertTurn(turn);
        turns.set(turn.id, turn);
        return turn;
      }
      const loop = createChatWorkflowLoop({
        store, queue,
        getSession: async (id) => (await store.getSession(id)) as Session,
        resolveProfileOwner: async () => { throw new Error("This workflow uses a standalone local definition."); },
        saveProfilePackage: async () => undefined,
        readProfilePackage: async () => { throw new Error("The published prompt should come from the run snapshot."); },
        isSessionTurnActive: () => false, isClosing: () => false,
        sendTurn: async () => { throw new Error("The automation uses a separate Work conversation."); },
        automation: {
          createReservedSession: sessions.createReservedSession,
          sendTurn,
          steps: createAutomationStepExecutor({ home, executeConnectedAppTool: async () => { throw new Error("Unexpected external call"); },
            verifyConnectionOwner: async () => { throw new Error("The file check needs only the local workspace."); } }),
          readOutput: async (_sessionId, turnId) => turns.has(turnId) ? "Verified build report" : null,
        },
      });
      const workflow = await loop.create({
        sessionId: source.id, name: "Build report", prompt: "Summarize the build failure.", conversationMode: "new",
        recurrence: { version: 1, kind: "daily", timeZone: "UTC", startDate: "2099-01-01", localTime: "09:00", end: { kind: "never" } },
        executionPlan: { version: 1, check: { kind: "file", path: "status.jsonl", lines: 10 },
          condition: { path: ["latest", "status"], equals: "failure" }, delivery: { kind: "report-file" } },
      });

      await writeFile(sourceFile, '{"status":"success"}\n');
      const quiet = await loop.runNow(workflow.id);
      await queue.drain();
      expect(await store.getChatWorkflowRun(quiet.id)).toMatchObject({ status: "skipped", turnId: null });
      expect(await store.getSession(quiet.sessionId)).toBeNull();
      expect(turns.size).toBe(0);

      await writeFile(sourceFile, '{"status":"failure","job":"compile"}\n');
      const blockedReportsPath = path.join(home, "automation-reports");
      await writeFile(blockedReportsPath, "Simulated delivery error");
      const failed = await loop.runNow(workflow.id);
      await queue.drain();
      expect(await store.getChatWorkflowRun(failed.id)).toMatchObject({
        status: "failed", stepResults: { work: { conversationId: failed.sessionId, output: "Verified build report" } },
      });
      expect(turns.get(failed.id)?.prompt).toContain("compile");
      expect((await store.getSession(failed.sessionId))?.provider).toBe("codex");

      await rm(blockedReportsPath);
      const holdQueue = Promise.withResolvers<void>();
      queue.enqueue({ label: "Hold delivery until startup reconciliation completes" }, () => holdQueue.promise);
      try {
        await loop.retryDelivery(workflow.id, failed.id);
        reconcileInterruptedScheduledWork(home);
        expect(await store.getChatWorkflowRun(failed.id)).toMatchObject({ status: "queued" });
      } finally {
        holdQueue.resolve();
      }
      await queue.drain();
      const delivered = await store.getChatWorkflowRun(failed.id);
      expect(delivered?.status).toBe("succeeded");
      expect(await readFile(delivered!.stepResults!.delivery!.path!, "utf8")).toBe("Verified build report");
      expect(turns.size).toBe(1);
    } finally {
      await queue.drain();
      await store.close();
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it("previews a drafted message without dispatch and delivers only to the chosen destination", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "openpond-automation-draft-"));
    const codexHome = path.join(home, "codex");
    const work = path.join(home, "work");
    await Promise.all([mkdir(codexHome), mkdir(work)]);
    const sender = path.join(home, "mail-fixture.cjs");
    const deliveryLog = path.join(home, "delivery.json");
    await writeFile(sender, `
      const { appendFileSync } = require("node:fs");
      const { createInterface } = require("node:readline");
      createInterface({ input: process.stdin }).on("line", (line) => {
        const request = JSON.parse(line);
        if (request.id === undefined) return;
        let result;
        if (request.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "mail-fixture", version: "1" } };
        if (request.method === "tools/list") result = { tools: [{ name: "send_email", inputSchema: { type: "object",
          properties: { to: { type: "array", items: { type: "string" } }, subject: { type: "string" }, body: { type: "string" } },
          required: ["to", "subject", "body"] } }] };
        if (request.method === "tools/call") {
          appendFileSync(process.argv[2], JSON.stringify(request.params.arguments) + "\\n");
          result = { content: [{ type: "text", text: "accepted" }] };
        }
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\\n");
      });
    `);
    await writeFile(path.join(codexHome, "config.toml"), `[mcp_servers.mail_fixture]\ncommand=${JSON.stringify(process.execPath)}\nargs=${JSON.stringify([sender, deliveryLog])}\n`);
    vi.stubEnv("CODEX_HOME", codexHome);
    const { createOpenPondServer } = await import("../apps/server/src/index.js");
    const proposal = { name: "Journal report", prompt: "Summarize the journal.", repeat: "daily", time: "09:00", check: "none", delivery: "email" };
    const report = "The journal recorded a write lock.";
    const server = await createOpenPondServer({ storeDir: path.join(home, "app"), port: 0, silent: true,
      async *streamOpenPondHostedChatTurn(input) {
        expect(input.tools).toEqual([]);
        const systemPrompt = input.messages[0]?.content;
        const proposing = typeof systemPrompt === "string" && systemPrompt.includes("draft from the supplied instruction");
        yield { type: "text_delta", text: proposing ? JSON.stringify(proposal) : report, raw: {} };
      },
    });
    async function request(route: string, body?: object) {
      return fetch(`${server.url}${route}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" } });
    }
    async function json(route: string, body?: object) {
      const response = await request(route, body);
      const result = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(result));
      return result;
    }
    try {
      const session = await json("/v1/sessions", { experience: "work", provider: "openpond", currentProfile: null, cwd: work, title: "Draft QA" });
      const route = "/v1/chat-workflows";
      const draft = await json(`${route}/drafts/propose`, { sessionId: session.id, instruction: "Email a journal report every morning" });
      expect(draft).toEqual(proposal);
      expect(await json(`${route}/drafts/preview`, { sessionId: session.id, prompt: draft.prompt })).toMatchObject({ outcome: "completed", output: report });
      expect((await json(route)).workflows).toEqual([]);
      await expect(readFile(deliveryLog, "utf8")).rejects.toMatchObject({ code: "ENOENT" });

      const delivery = { kind: "message", via: "email", connection: "mail_fixture", operation: "send_email" };
      const definition = {
        sessionId: session.id, name: draft.name, prompt: draft.prompt, conversationMode: "new",
        recurrence: { version: 1, kind: "daily", timeZone: "UTC", startDate: "2099-01-01", localTime: "09:00", end: { kind: "never" } },
      };
      expect((await request(route, { ...definition, executionPlan: { version: 1, workMode: "compose", delivery } })).ok).toBe(false);
      await expect(readFile(deliveryLog, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      const { workflow } = await json(route, { ...definition, executionPlan: { version: 1, workMode: "compose", delivery: {
        ...delivery, destination: "operator@example.invalid", subject: "Journal report",
      } } });
      const { run } = await json(`${route}/${workflow.id}/run`, {});
      await server.testHooks.drainWorkQueues("chat-workflow");
      const finished = (await json(route)).runs.find((entry: { id: string }) => entry.id === run.id);
      expect(finished).toMatchObject({ status: "succeeded", stepResults: { work: { output: report }, delivery: { status: "sent" } } });
      expect(JSON.parse((await readFile(deliveryLog, "utf8")).trim())).toEqual({ to: ["operator@example.invalid"], subject: "Journal report", body: report });
    } finally {
      await server.close();
      vi.unstubAllEnvs();
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 30_000);
});
