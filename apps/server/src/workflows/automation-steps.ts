import { constants } from "node:fs";
import { mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AutomationExecutionPlan, ChatWorkflowRun } from "@openpond/contracts";
import { connectedAppProviderOperationById, normalizeConnectedAppProviderFamilyId } from "@openpond/contracts/connected-apps";
import type { ConnectedAppToolExecutor } from "../openpond/connected-app-tool-registry.js";
import { resolveLocalAutomationMcp, runLocalAutomationMcp } from "./automation-local-mcp.js";

type Check = NonNullable<AutomationExecutionPlan["check"]>;
type Delivery = NonNullable<AutomationExecutionPlan["delivery"]>;
type ConnectionTool = Extract<Check, { kind: "connected-app" }>;
const MAX_EVIDENCE = 32_768;

export function checkMatches(value: unknown, condition: AutomationExecutionPlan["condition"]): boolean {
  if (!condition) return true;
  for (const key of condition.path) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return false;
    value = (value as Record<string, unknown>)[key];
  }
  return value === condition.equals;
}

export async function resolveAutomationToolPins(plan: AutomationExecutionPlan) {
  if (plan.check?.kind === "connected-app") connectedOperation(plan.check, false);
  if (plan.delivery?.kind === "connected-app") connectedOperation(plan.delivery, true);
  const pins: Record<string, string> = {};
  for (const step of [plan.check, plan.delivery]) {
    if (step?.kind === "mcp") {
      const { pin } = await resolveLocalAutomationMcp(step.connection, step.operation);
      pins[step.connection] = pin;
    }
  }
  return pins;
}

export function createAutomationStepExecutor(input: {
  home: string;
  executeConnectedAppTool: ConnectedAppToolExecutor;
  verifyConnectionOwner(run: ChatWorkflowRun): Promise<void>;
}) {
  async function callConnectedApp(run: ChatWorkflowRun, tool: ConnectionTool, delivery?: string) {
    await input.verifyConnectionOwner(run);
    const { provider, descriptor } = connectedOperation(tool, delivery !== undefined);
    const args = delivery === undefined ? tool.args : {
      ...tool.args, [(tool as ConnectionTool & { resultField: string }).resultField]: delivery,
    };
    const result = await input.executeConnectedAppTool({
      provider, operation: descriptor.operation, toolName: `connected_app_${descriptor.operation}`,
      sessionId: run.sessionId, turnId: run.id, toolCallId: `automation:${run.id}:${delivery === undefined ? "check" : "delivery"}`,
      userPrompt: run.definitionSnapshot?.prompt ?? "Run the published automation.",
      connectionIds: [tool.connection], capabilityIds: descriptor.capabilityIds,
      args: delivery === undefined ? { ...args, operation: descriptor.id } : {
        operation: descriptor.id, input: args, explicitUserIntent: "Deliver the published automation report to its saved destination.",
      },
    }, { signal: AbortSignal.timeout(30_000) });
    if (!result.ok) throw new Error(result.output || "The connected app operation failed.");
    return boundedJson(result.data ?? result.output ?? null);
  }

  async function callMcp(run: ChatWorkflowRun, tool: Extract<Check, { kind: "mcp" }>, output?: { field: string; text: string }) {
    const seed = z.object({ request: z.object({ cwd: z.string().min(1) }), mcpPins: z.record(z.string(), z.string()) })
      .parse(run.definitionSnapshot?.executionConversation);
    const pin = seed.mcpPins[tool.connection];
    if (!pin) throw new Error("Publish the selected MCP connection before running the automation.");
    const result = await runLocalAutomationMcp({ ...tool, cwd: seed.request.cwd, pin, readOnly: !output,
      callId: `automation:${run.id}:${output ? "delivery" : "check"}`,
      args: output ? { ...tool.args, [output.field]: output.text } : tool.args,
    });
    const payload = z.object({ structuredContent: z.json().optional(), content: z.json() }).parse(result);
    return boundedJson(payload.structuredContent ?? payload.content);
  }

  return {
    async check(run: ChatWorkflowRun, check: Check) {
      if (check.kind === "connected-app") return callConnectedApp(run, check);
      if (check.kind === "mcp") return callMcp(run, check);
      const seed = run.definitionSnapshot?.executionConversation;
      const request = z.object({ cwd: z.string().min(1) }).parse(seed?.request);
      return readWorkspaceTail(request.cwd, check.path, check.lines);
    },
    async deliver(run: ChatWorkflowRun, delivery: Delivery, output: string) {
      if (delivery.kind === "connected-app") return { receipt: await callConnectedApp(run, delivery, output) };
      if (delivery.kind === "mcp") return { receipt: await callMcp(run, delivery, { field: delivery.resultField, text: output }) };
      const directory = path.join(input.home, "automation-reports", run.workflowId);
      const destination = path.join(directory, `${run.id}.md`);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const temporary = path.join(directory, `.${run.id}.${randomUUID()}.tmp`);
      await writeFile(temporary, output, { flag: "wx", mode: 0o600 });
      try {
        await rename(temporary, destination);
      } finally {
        // A successful rename has already removed the temporary path.
        await rm(temporary, { force: true });
      }
      return { path: destination };
    },
  };
}

function connectedOperation(tool: ConnectionTool, write: boolean) {
  const provider = normalizeConnectedAppProviderFamilyId(tool.provider);
  const descriptor = connectedAppProviderOperationById(provider, tool.operation);
  if (!provider || !descriptor || (descriptor.operation === "write") !== write) {
    throw new Error(write ? "Choose a supported delivery operation." : "Choose a supported read or search operation.");
  }
  return { provider, descriptor };
}

async function readWorkspaceTail(cwd: string, relativeFile: string, lines: number) {
  const root = await realpath(cwd);
  const file = await realpath(path.resolve(root, relativeFile));
  const relative = path.relative(root, file);
  if (path.isAbsolute(relativeFile) || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("The automation file must be inside the selected Work folder.");
  }
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("The automation check must read a regular file.");
    const length = Math.min(stat.size, MAX_EVIDENCE);
    const start = stat.size - length;
    const source = Buffer.alloc(length);
    const { bytesRead } = await handle.read(source, 0, length, start);
    const decoded = source.subarray(0, bytesRead).toString("utf8");
    const content = start > 0 && decoded.includes("\n") ? decoded.slice(decoded.indexOf("\n") + 1) : decoded;
    const tail = content.trimEnd().split(/\r?\n/).slice(-lines);
    const last = tail.at(-1);
    let latest = null;
    if (last?.trimStart().startsWith("{")) {
      try { latest = z.json().parse(JSON.parse(last)); } catch { /* The line remains available as text. */ }
    }
    return boundedJson({ lines: tail, latest, truncated: start > 0 });
  } finally {
    await handle.close();
  }
}

function boundedJson(value: unknown) {
  const output = z.json().parse(value);
  if (Buffer.byteLength(JSON.stringify(output)) > 64 * 1024) throw new Error("Automation evidence exceeds 64 KiB.");
  return output;
}
