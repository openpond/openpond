import { clarificationTool } from "./codex-clarification.js";
import { assertNativeWorkerDirectInput } from "./native-worker-capabilities.js";
import { codexStartupError, CodexTurnSettlementError } from "./await-codex-turn.js";
import { CodexOwnershipError } from "./codex-ownership.js";
import { createTaskCoordinationMcp } from "./task-inbox/codex-mcp.js";
import type { CodexTurnInput } from "./turns/ports.js";
import type {
  CodexPermissionMode,
  CodexReasoningEffort,
  CodexStatus,
  Session,
} from "@openpond/contracts";
import {
  CodexAppServerClient,
  type CodexNotification,
  type CodexServerRequest,
  type CodexServerRequestResult,
} from "@openpond/codex-provider";
import { VERSION } from "../constants.js";
import { loadPersonalizationSettings } from "../openpond/personalization.js";
import type { SqliteStore } from "../store/store.js";
import type { RuntimeCodexSession } from "../types.js";
import type { BackgroundWorkReceipt } from "./background-worker-queue.js";
import { event } from "../utils.js";
import { findLocalProject } from "../workspace/local-projects.js";

type CodexRuntimeInput = {
  canAskCodex?: (sessionId: string) => boolean;
  appendRuntimeEvent: (runtimeEvent: ReturnType<typeof event>) => Promise<void>;
  codexSessions: Map<string, RuntimeCodexSession>;
  getCodexStatus: () => CodexStatus;
  handleCodexServerRequest: (sessionId: string, request: CodexServerRequest, connected?: () => boolean) => Promise<CodexServerRequestResult>;
  mapCodexNotification: (sessionId: string, notification: CodexNotification) => BackgroundWorkReceipt;
  optionsVersion?: string;
  setCodexStatus: (status: CodexStatus) => void;
  store: SqliteStore;
  storeDir: string;
  updateSession: (sessionId: string, patch: Partial<Session>) => Promise<Session>;
};

const CODEX_BASE_SESSION_CONFIG = {
  "tools.web_search": true,
  "tools.view_image": true,
  "features.web_search_request": true,
};

function codexSessionConfig(
  permissionMode: CodexPermissionMode,
  reasoningEffort?: CodexReasoningEffort | null,
): Record<string, unknown> {
  return {
    ...CODEX_BASE_SESSION_CONFIG,
    approvals_reviewer: permissionMode === "auto-review" ? "auto_review" : "user",
    ...(reasoningEffort ? {
      model_reasoning_effort: reasoningEffort === "off"
        ? "low"
        : reasoningEffort === "max"
          ? "xhigh"
          : reasoningEffort,
    } : {}),
  };
}

export function createCodexRuntimeManager({
  canAskCodex,
  appendRuntimeEvent,
  codexSessions,
  getCodexStatus,
  handleCodexServerRequest,
  mapCodexNotification,
  optionsVersion,
  setCodexStatus,
  store,
  storeDir,
  updateSession,
}: CodexRuntimeInput) {
  const coordinationSignatures = new Map<string, string>();
  const coordinationServers = new Map<string, Awaited<ReturnType<typeof createTaskCoordinationMcp>>>();
  const ingestionBySession = new Map<string, BackgroundWorkReceipt[]>();
  async function flushCodexRuntimeEvents(sessionId: string) {
    const receipts = ingestionBySession.get(sessionId)?.splice(0) ?? [];
    const settled = await Promise.all(receipts.map(receipt => receipt.done));
    const failed = settled.find(receipt => receipt.status === "failed");
    if (failed) throw new Error(`Codex runtime evidence was not retained: ${failed.error ?? failed.label}`);
  }
  async function stopCodexRuntime(sessionId: string) {
    const runtime = codexSessions.get(sessionId);
    codexSessions.delete(sessionId);
    coordinationSignatures.delete(sessionId);
    const coordination = coordinationServers.get(sessionId);
    coordinationServers.delete(sessionId);
    try {
      await runtime?.client.stopAndWait();
    } finally {
      await coordination?.close();
    }
  }
  async function ensureCodexRuntime(
    session: Session,
    turnInput: CodexTurnInput
  ): Promise<RuntimeCodexSession> {
    assertNativeWorkerDirectInput(session);
    const existing = codexSessions.get(session.id);
    if (
      existing?.client.isRunning() && existing.permissionMode === turnInput.codexPermissionMode &&
      existing.reasoningEffort === (turnInput.codexReasoningEffort ?? null) &&
      existing.cwd === session.cwd &&
      coordinationSignatures.get(session.id) === JSON.stringify(turnInput.coordination?.tools ?? [])
    ) {
      if (turnInput.coordination) coordinationServers.get(session.id)?.setExecutor(turnInput.coordination.execute);
      return existing;
    }
    if (existing) {
      codexSessions.delete(session.id);
      await existing.client.stop().catch(() => undefined);
      await coordinationServers.get(session.id)?.close();
      coordinationServers.delete(session.id);
      coordinationSignatures.delete(session.id);
    }

    setCodexStatus({ ...getCodexStatus(), appServer: { status: "starting", lastError: null } });
    const evaluation = session.metadata?.standaloneExperiment !== undefined
      || session.metadata?.localProfileExperiment !== undefined || session.metadata?.profileEvaluationRun !== undefined;
    const interactive = !evaluation && !session.systemKind && !session.subagentRunId;
    const mayAsk = () => interactive && canAskCodex?.(session.id) === true;
    const client: CodexAppServerClient = new CodexAppServerClient({
      experimentalApi: interactive,
      binaryPath: process.env.CODEX_BINARY || "codex",
      clientName: "openpond-app",
      clientTitle: "OpenPond App",
      clientVersion: optionsVersion ?? VERSION,
      onNotification: (notification) => {
        const receipt = mapCodexNotification(session.id, notification);
        if (evaluation) {
          const receipts = ingestionBySession.get(session.id) ?? [];
          receipts.push(receipt);
          ingestionBySession.set(session.id, receipts);
        }
      },
      // Check the Watch grant when admitting a new clarification. An existing
      // question belongs to the local turn even while the relay is offline.
      onServerRequest: (request) => handleCodexServerRequest(session.id, request,
        !interactive || (request.method === "item/tool/call" && !mayAsk())
          ? undefined
          : () => client.isRunning() && codexSessions.get(session.id)?.client === client),
      stderr: (chunk) => {
        void appendRuntimeEvent(
          event({
            sessionId: session.id,
            name: "diagnostic",
            source: "provider",
            output: chunk.trim(),
          })
        );
      },
    });

    try {
      const coordination = turnInput.coordination ? await createTaskCoordinationMcp(turnInput.coordination) : null;
      if (coordination) coordinationServers.set(session.id, coordination);
      coordinationSignatures.set(session.id, JSON.stringify(turnInput.coordination?.tools ?? []));
      const config = { ...codexSessionConfig(turnInput.codexPermissionMode, turnInput.codexReasoningEffort),
        ...(coordination ? { "mcp_servers.openpond_task": coordination.config } : {}) };
      const personalization = evaluation ? null : await loadPersonalizationSettings(store, storeDir);
      const project = session.workspaceKind === "local_project" && session.workspaceId
        ? await findLocalProject(store, session.workspaceId)
        : null;
      const additionalFolders = project?.sourceFolders?.filter((folder) => folder !== session.cwd) ?? [];
      const instructions = [
        personalization?.soul,
        "You are running inside OpenPond App v1 app plumbing.",
        session.workspaceKind === "sandbox" || session.workspaceKind === "sandbox_template"
          ? "The selected workspace is a remote OpenPond sandbox. Use OpenPond App sandbox APIs for sandbox operations, snapshots, and replay artifacts; do not assume the local working directory is the sandbox filesystem."
          : "The selected local project uses the working directory as its source root.",
        additionalFolders.length
          ? `Additional folders attached to this project (separate source roots; the active working directory and Git target remain ${session.cwd}):\n${additionalFolders.map((folder) => `- ${folder}`).join("\n")}`
          : "",
        "Conversations are stored by OpenPond App outside the repository.",
        "Do not use emojis in responses, generated prompts, templates, profile text, comments, or sample output unless the user explicitly asks for them.",
        (session.workspaceKind === "sandbox" || session.workspaceKind === "sandbox_template") && session.workspaceId
          ? `Selected sandbox id: ${session.workspaceId}.`
          : "",
        session.appId ? `Selected app id: ${session.appId}.` : "No OpenPond app is selected.",
        session.appName ? `Selected app name: ${session.appName}.` : "",
        "Do not print OpenPond or Codex secrets.",
      ]
        .filter(Boolean)
        .join("\n");

      const thread = session.codexThreadId
        ? await client.resumeThread({
            threadId: session.codexThreadId,
            cwd: session.cwd,
            approvalPolicy: turnInput.approvalPolicy,
            sandbox: turnInput.sandbox,
            config,
          }, turnInput.startupSignal)
        : await client.startThread({
            cwd: session.cwd,
            model: turnInput.model,
            approvalPolicy: turnInput.approvalPolicy,
            sandbox: turnInput.sandbox,
            config,
            developerInstructions: instructions,
            dynamicTools: mayAsk() ? [clarificationTool] : null,
          }, turnInput.startupSignal);
      await updateSession(session.id, { codexThreadId: thread.threadId });
      const runtime = {
        client,
        threadId: thread.threadId,
        cwd: session.cwd,
        permissionMode: turnInput.codexPermissionMode,
        reasoningEffort: turnInput.codexReasoningEffort ?? null,
      };
      codexSessions.set(session.id, runtime);
      setCodexStatus({ ...getCodexStatus(), appServer: { status: "ready", lastError: null } });
      return runtime;
    } catch (error) {
      const failure = codexStartupError(error, turnInput.startupSignal);
      const coordination = coordinationServers.get(session.id);
      coordinationServers.delete(session.id);
      coordinationSignatures.delete(session.id);
      const cleanup = await Promise.allSettled([client.stop(), coordination?.close()]);
      const cleanupErrors = cleanup.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
      const detail = failure instanceof Error ? failure.message : String(failure);
      const ownedElsewhere = detail.includes("already has an active writer");
      const message = ownedElsewhere
        ? new CodexOwnershipError(session.codexThreadId!, error).message
        : detail;
      await appendRuntimeEvent(event({
        sessionId: session.id, name: "diagnostic", source: "provider", status: "failed", output: detail,
        data: { phase: "codex_runtime", operation: session.codexThreadId ? "resume" : "start",
          threadId: session.codexThreadId, reason: ownedElsewhere ? "thread_owned_elsewhere" : "initialization_failed" },
      }));
      setCodexStatus({ ...getCodexStatus(), appServer: { status: "error", lastError: message } });
      if (cleanupErrors.length) {
        throw new CodexTurnSettlementError([failure, ...cleanupErrors], `${message} Codex shutdown could not be confirmed.`);
      }
      throw ownedElsewhere ? new CodexOwnershipError(session.codexThreadId!, failure) : failure;
    }
  }

  return { ensureCodexRuntime, flushCodexRuntimeEvents, stopCodexRuntime, closeCoordination: async () => {
    await Promise.all([...coordinationServers.values()].map((server) => server.close()));
    coordinationServers.clear();
    coordinationSignatures.clear();
    ingestionBySession.clear();
  } };
}
