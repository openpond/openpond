import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadOpenPondProfileState, runProfileSdkCommand, type HostedChatMessage } from "@openpond/cloud";
import { AutomationActionPinSchema, type AutomationActionOption, type AutomationActionPin, type AutomationStepResults, type Session } from "@openpond/contracts";
import type { streamOpenPondHostedChatTurn } from "@openpond/runtime";
import { z } from "zod";

export type ActionContext = {
  pins: AutomationActionPin[];
  teamId?: string | null;
  results: AutomationStepResults;
  save(): Promise<void>;
};

// Include uncommitted SDK source while excluding installed dependencies and run artifacts.
async function packageRevision(root: string, identity: unknown) {
  const hash = createHash("sha256").update(JSON.stringify(identity));
  async function walk(relative: string) {
    const files = await readdir(join(root, relative), { withFileTypes: true });
    for (const file of files.sort((a,b) => a.name.localeCompare(b.name))) {
      if (file.name.startsWith(".") || ["node_modules", "dist", "build", "__pycache__"].includes(file.name)) continue;
      const path = join(relative, file.name);
      if (file.isDirectory()) await walk(path);
      else if (file.isFile() && /\.(?:[cm]?[jt]sx?|py|json|ya?ml|toml|lock|md)$/.test(path)) {
        hash.update(path).update("\0").update(createHash("sha256").update(await readFile(join(root, path))).digest());
      }
    }
  }
  await walk("");
  return hash.digest("hex");
}

type Source = Pick<Session, "provider" | "currentProfile">;
async function catalog(source: Source) {
  const ref = source.currentProfile;
  if (source.provider !== "openpond" || ref?.source !== "local") return [];
  const profile = await loadOpenPondProfileState();
  if (profile.error || profile.repoPath !== ref.repositoryId || profile.activeProfile !== ref.profileId) return [];
  const entries = [];
  for (const action of profile.actionCatalog) {
    if (!action.sourcePath || !action.agentId || action.visibility !== "end_user" ||
        action.mcp?.enabled !== true || action.approvalPolicy?.mode !== "never" ||
        action.schedulePolicy?.allowAdHoc === false || !action.inputSchema || typeof action.inputSchema !== "object") continue;
    const actionName = action.sourceActionId || action.id;
    const pin = AutomationActionPinSchema.safeParse({ actionName, agentId: action.agentId,
      snapshotId: await packageRevision(action.sourcePath, [ref, action]) });
    if (!pin.success) continue;
    const option: AutomationActionOption = { ...pin.data, label: action.label || actionName, agentName: action.agentId };
    entries.push({ option, cwd: action.sourcePath, id: action.id,
      tool: { type: "function", function: { name: actionName, description: action.description || option.label, parameters: action.inputSchema } } });
  }
  return entries;
}

export async function localAutomationActions(source: Source) {
  return (await catalog(source)).map(entry => entry.option);
}

export async function resolveLocalActions(source: Source, pins: AutomationActionPin[]) {
  const available = await catalog(source);
  const names = new Set<string>();
  return pins.map(pin => {
    const entry = available.find(({ option }) => option.agentId === pin.agentId && option.actionName === pin.actionName &&
      option.snapshotId === pin.snapshotId);
    if (!entry || names.has(pin.actionName)) throw new Error("The selected action changed or is unavailable. Reattach it in the automation editor.");
    names.add(pin.actionName);
    return entry;
  });
}

export async function runActionPrompt(stream: typeof streamOpenPondHostedChatTurn, session: Session,
  messages: HostedChatMessage[], context: ActionContext) {
  const { pins, results, teamId } = context;
  const tools = (await resolveLocalActions(session, pins)).map(entry => entry.tool);
  if (results.actions?.length) throw new Error("Check the previous action run before starting a new automation.");
  const calls = results.actions = [] as NonNullable<AutomationStepResults["actions"]>;
  const signal = AbortSignal.timeout(240_000);
  for (;;) {
    const assistant: HostedChatMessage = { role: "assistant", content: "" };
    for await (const delta of stream({ teamId, model: session.modelRef?.modelId, messages, tools, maxTokens: 4096, signal, requestId: randomUUID() })) {
      if (delta.type === "text_delta") assistant.content += delta.text;
      if (delta.type === "tool_call_delta") assistant.tool_calls = delta.toolCalls;
      if (delta.type === "continuation") assistant.continuation = delta.continuation;
      if ((assistant.content?.length ?? 0) > 65_536) throw new Error("Automation response too long.");
    }
    if (!assistant.tool_calls?.length) return assistant.content || "";
    messages.push(assistant);
    for (const call of assistant.tool_calls) {
      const pin = pins.find(item => item.actionName === call.function?.name);
      if (!pin || !call.id || calls.length >= 8 || calls.some(item => item.toolCallId === call.id)) {
        throw new Error("The automation requested an unauthorized, repeated or excess tool call.");
      }
      const args = z.record(z.string(), z.json()).parse(JSON.parse(call.function?.arguments || "{}"));
      const [entry] = await resolveLocalActions(session, [pin]);
      const step: typeof calls[number] = { actionName: pin.actionName, toolCallId: call.id, status: "running" };
      calls.push(step);
      await context.save();
      try {
        signal.throwIfAborted();
        const result = await runProfileSdkCommand({ command: "run", cwd: entry!.cwd,
          args: [entry!.id, "--input", JSON.stringify(args)] });
        const parsed = z.object({ result: z.json(), runId: z.string().optional() }).parse(JSON.parse(result.stdout));
        const output = JSON.stringify(parsed.result);
        if (output.length > 65_536) throw new Error("Action result too long.");
        step.status = "completed";
        step.output = output;
        step.runId = parsed.runId;
        messages.push({ role: "tool", tool_call_id: call.id, content: output });
      } catch (error) {
        step.status = "failed";
        throw error;
      } finally {
        await context.save();
      }
    }
  }
}
