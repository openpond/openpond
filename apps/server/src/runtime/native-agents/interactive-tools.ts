import type { RuntimeEvent } from "@openpond/contracts/runtime";
import type { Session } from "@openpond/contracts";
import type { ModelToolDefinition } from "../../openpond/model-tool-registry.js";
import { nativeBrowserTools } from "./browser-tools.js";
import { createNativeQuestionTool } from "./question-tool.js";

export function nativeInteractiveTools({ enabled, nativeProvider, session, model, browser, appendEvent, fileTool, workspaceTool }: {
  enabled: boolean;
  nativeProvider: boolean;
  session: Session;
  model: string;
  browser: Parameters<typeof nativeBrowserTools>[1];
  appendEvent(event: RuntimeEvent): Promise<void>;
  fileTool: ModelToolDefinition;
  workspaceTool?: ModelToolDefinition;
}) {
  const providerTools = enabled && nativeProvider;
  const workspaceEnabled = enabled && workspaceTool?.enabled?.({ session, provider: session.provider, model, mentionedApps: [] });
  return {
    browserDefinitions: providerTools ? nativeBrowserTools(session, browser) : [],
    questionDefinitions: providerTools ? [createNativeQuestionTool(appendEvent)] : [],
    fileDefinitions: enabled ? [fileTool] : [],
    projectWorkspaceDefinitions: workspaceEnabled && workspaceTool ? [workspaceTool] : [],
  };
}
