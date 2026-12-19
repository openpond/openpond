import type { RuntimeEvent } from "@openpond/contracts/runtime";
import type { Session } from "@openpond/contracts";
import type { ModelToolDefinition } from "../../openpond/model-tool-registry.js";
import type { ResolvedConnectedAppContext } from "../../openpond/connected-app-context.js";
import { createConnectedAppProviderModelToolDefinitions, type ConnectedAppToolExecutor } from "../../openpond/connected-app-tool-registry.js";
import { remoteMcpDefinitions } from "../../openpond/remote-mcp-tools.js";
import { nativeBrowserTools } from "./browser-tools.js";
import { createNativeQuestionTool } from "./question-tool.js";

export function nativeInteractiveTools({ enabled, nativeProvider, session, model, browser, appendEvent, fileTool, workspaceTool, connectedApps, executeConnectedAppTool }: {
  connectedApps: ResolvedConnectedAppContext[];
  executeConnectedAppTool?: ConnectedAppToolExecutor;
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
    connectedDefinitions: providerTools && !session.subagentRunId
      ? [...remoteMcpDefinitions(connectedApps, executeConnectedAppTool),
        ...createConnectedAppProviderModelToolDefinitions({
          connectedApps: connectedApps.filter(app => app.provider === "gmail" || app.provider === "drive"),
          executeConnectedAppTool,
        }).filter(tool => tool.name === "connected_app_search" || tool.name === "connected_app_read")]
      : [],
    browserDefinitions: providerTools ? nativeBrowserTools(session, browser) : [],
    questionDefinitions: providerTools ? [createNativeQuestionTool(appendEvent)] : [],
    fileDefinitions: enabled ? [fileTool] : [],
    projectWorkspaceDefinitions: workspaceEnabled && workspaceTool ? [workspaceTool] : [],
  };
}
