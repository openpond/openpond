export type AutomationJson = null | boolean | number | string | AutomationJson[] | { [key: string]: AutomationJson };

export type AutomationConnectedTool = ({
  kind: "connected-app";
  provider: string;
} | { kind: "mcp" }) & {
  connection: string;
  operation: string;
  args?: Record<string, AutomationJson>;
};

export type AutomationPlan = {
  version: 1;
  workMode?: "compose";
  check?: { kind: "file"; path: string; lines?: number } | AutomationConnectedTool;
  condition?: { path: string[]; equals: string | boolean | number };
  delivery?: { kind: "report-file" } | (AutomationConnectedTool & { resultField: string }) | {
    kind: "message";
    via: "email" | "slack";
    connection: string;
    operation: string;
    destination: string;
    subject?: string;
  };
};

export type AutomationDefinition = {
  name: string;
  prompt: string;
  executionPlan: AutomationPlan;
};

export type AutomationRuntimeBindings = {
  callTool(tool: AutomationConnectedTool, signal?: AbortSignal): Promise<AutomationJson>;
  work(input: { prompt: string; evidence?: AutomationJson; skill?: string }, signal?: AbortSignal): Promise<{
    conversationId: string;
    output: string;
  }>;
};

/** Author the portable part of the Desktop automation. The publisher binds the target and trigger. */
export function defineAutomation<T extends AutomationDefinition>(definition: T): T {
  return definition;
}

export function automationPublishRequest<TRecurrence>(definition: AutomationDefinition, binding: {
  sessionId: string;
  recurrence: TRecurrence;
  clientRequestId: string;
}) {
  return { ...definition, ...binding, conversationMode: "new" as const };
}
