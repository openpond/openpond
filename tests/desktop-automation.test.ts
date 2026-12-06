import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Session, Turn } from "@openpond/contracts";
import { describe, expect, it } from "vitest";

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
      await rm(home, { recursive: true, force: true });
    }
  });
});
