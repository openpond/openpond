import type { RuntimeEvent } from "@openpond/contracts/runtime";
import type { Session } from "@openpond/contracts";
import type { ModelToolDefinition } from "../../openpond/model-tool-registry.js";
import type { ResolvedConnectedAppContext } from "../../openpond/connected-app-context.js";
import { createConnectedAppProviderModelToolDefinitions, type ConnectedAppToolExecutor } from "../../openpond/connected-app-tool-registry.js";
import type { TurnRunnerDependencies } from "../turns/ports.js";
import { scheduledWorkTool } from "../../openpond/work-tool-registry.js";
import { remoteMcpDefinitions } from "../../openpond/remote-mcp-tools.js";
import { nativeBrowserTools } from "./browser-tools.js";
import { createNativeQuestionTool } from "./question-tool.js";

export function nativeInteractiveTools({ enabled, nativeProvider, session, model, browser, appendEvent, fileTool, workspaceTool, connectedApps, executeConnectedAppTool,
  teamMessaging, createScheduledWork,
}: {
  teamMessaging?: TurnRunnerDependencies["teamMessaging"];
  createScheduledWork?: TurnRunnerDependencies["createScheduledWork"];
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
  const connectedDefinitions: ModelToolDefinition[] = [];
  if (providerTools && !session.subagentRunId) {
    connectedDefinitions.push(
      ...remoteMcpDefinitions(connectedApps, executeConnectedAppTool),
      ...createConnectedAppProviderModelToolDefinitions({
        connectedApps: connectedApps.filter(app => app.provider === "gmail" || app.provider === "drive"),
        executeConnectedAppTool,
      }),
    );
    if (teamMessaging && (session.experience === "chat" || session.experience === "work")) {
      connectedDefinitions.push(...teamMessaging.tools);
      if (createScheduledWork && !connectedDefinitions.some(tool => tool.name === "schedule_work")) {
        connectedDefinitions.push(scheduledWorkTool(createScheduledWork, teamMessaging.confirm));
      }
    }
  }
  return {
    connectedDefinitions,
    browserDefinitions: providerTools ? nativeBrowserTools(session, browser) : [],
    questionDefinitions: providerTools ? [createNativeQuestionTool(appendEvent)] : [],
    fileDefinitions: enabled ? [fileTool] : [],
    projectWorkspaceDefinitions: workspaceEnabled && workspaceTool ? [workspaceTool] : [],
  };
}
