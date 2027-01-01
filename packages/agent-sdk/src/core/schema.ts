import type {
  ActionDefinition,
  ActionImplementationDefinition,
  AgentChatInput,
  AgentProjectDefinition,
  LocalAgentDefinition,
  RemoteAgentReferenceDefinition,
  ToolDefinition,
  WorkflowDefinition,
} from "../index";

export function workflowName(workflow: WorkflowDefinition | string): string {
  return typeof workflow === "string" ? workflow : workflow.name;
}

export function localAgentId(agent: LocalAgentDefinition | string): string {
  return typeof agent === "string" ? agent : agent.id;
}

export function remoteAgentId(agent: RemoteAgentReferenceDefinition | string): string {
  return typeof agent === "string" ? agent : agent.id;
}

export function toolName(tool: ToolDefinition | string): string {
  return typeof tool === "string" ? tool : tool.name;
}

export function actionId(action: ActionDefinition): string {
  return action.id ?? action.name;
}

export function resolveAction(project: AgentProjectDefinition, name: string) {
  const matches = project.actions.filter(action => actionId(action) === name || action.name === name);
  if (matches.length > 1) throw new Error(`Ambiguous action name or ID: ${name}`);
  return matches[0];
}

export function resolveChatAction(project: AgentProjectDefinition) {
  // A package default may perform work. Resolve the channel by ID and check
  // the executable target as well as any separately declared implementation.
  const channels = project.channels?.filter(channel => channel.id === "openpond_chat");
  const channel = channels?.length === 1 ? channels[0] : undefined;
  if (channel?.enabledByDefault !== true) throw new Error("An enabled OpenPond chat channel is required.");
  const id = channel.target.action;
  const entry = resolveAction(project, id);
  if (!entry || actionId(entry) !== id || entry.target.kind !== "chat" ||
      entry.visibility === "debug" || entry.visibility === "internal" ||
      (entry.approval && entry.approval.mode !== "never")) {
    throw new Error("OpenPond chat requires a visible chat handler that can run without approval.");
  }
  const allowed = entry.target.allowedActions;
  if (!Array.isArray(allowed) || allowed.some(candidate => {
    const action = resolveAction(project, candidate);
    return typeof candidate !== "string" || candidate === id || !action || actionId(action) !== candidate ||
      action.visibility === "internal" || action.visibility === "debug";
  })) throw new Error("OpenPond chat requires an explicit list of visible action IDs.");
  const implementation = entry.implementation;
  if (implementation && (implementation.type !== "chat" ||
      !Array.isArray(implementation.allowedActionIds) ||
      allowed.some(candidate => !implementation.allowedActionIds?.includes(candidate)))) {
    throw new Error("OpenPond chat exceeds the declared implementation permissions.");
  }
  return entry;
}

export function actionLabel(action: ActionDefinition): string {
  return action.label ?? titleFromId(actionId(action));
}

export function inferActionImplementation(
  action: ActionDefinition,
): ActionImplementationDefinition {
  if (action.implementation) return action.implementation;
  if (action.target.kind === "chat") {
    return { type: "chat", allowedActionIds: action.target.allowedActions };
  }
  if (action.target.kind === "workflow") {
    return { type: "workflow", workflowId: workflowName(action.target.workflow) };
  }
  if (action.target.kind === "local-agent") {
    return { type: "agent", agentId: localAgentId(action.target.agent) };
  }
  if (action.target.kind === "remote-agent") {
    return { type: "remote-agent", remoteAgentId: remoteAgentId(action.target.remoteAgent) };
  }
  if (action.target.kind === "tool") {
    return { type: "tool", toolId: toolName(action.target.tool) };
  }
  return {
    type: "intent-router",
    routerId: typeof action.target.router === "string"
      ? action.target.router
      : `${actionId(action)}-router`,
  };
}

export function schemaLabel(schema: unknown): string | null {
  if (!schema) return null;
  if (typeof schema === "string") return schema;
  if (
    typeof schema === "object" &&
    schema &&
    "description" in schema &&
    typeof schema.description === "string"
  ) {
    return schema.description;
  }
  return schema.constructor?.name ?? "schema";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isChannelId(value: unknown): value is AgentChatInput["channel"] {
  return (
    value === "openpond_chat" ||
    value === "microsoft_teams" ||
    value === "slack" ||
    value === "mcp" ||
    value === "api" ||
    value === "schedule" ||
    value === "manual"
  );
}

export function normalizeInput(input: Record<string, unknown> | undefined): AgentChatInput {
  return {
    ...(input ?? {}),
    prompt: typeof input?.prompt === "string" ? input.prompt : "",
    channel: isChannelId(input?.channel) ? input.channel : "openpond_chat",
    conversationId: typeof input?.conversationId === "string" ? input.conversationId : null,
    messageId: typeof input?.messageId === "string" ? input.messageId : null,
    threadId: typeof input?.threadId === "string" ? input.threadId : null,
    files: Array.isArray(input?.files) ? input.files as AgentChatInput["files"] : [],
    context: isRecord(input?.context) ? input.context : {},
  };
}

function titleFromId(id: string): string {
  const normalized = id.replace(/[._-]+/g, " ").trim();
  if (!normalized) return id;
  return normalized.replace(/\b\w/g, (letter) => letter.toUpperCase());
}
