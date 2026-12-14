import type { ResourceReadResult, ResourceSearchResult } from "./resources.js";
import type { WorkspaceToolResult } from "@openpond/contracts";

import { formatWorkspaceToolResultForModel } from "./hosted-tool-protocol.js";
import type { NativeModelToolResult } from "./native-tool-calls.js";
import { toolOutputResourceRef } from "./tool-output-spill.js";

/**
 * Keeps the model-facing representation bounded while linking the durable
 * runtime event to its full output for later resource reads.
 */
export function workspaceToolResultToModelToolResult(
  callId: string,
  name: string,
  result: WorkspaceToolResult,
): NativeModelToolResult {
  const outputResourceRef = toolOutputResourceRef(callId);
  const resultData = result.data && typeof result.data === "object" && !Array.isArray(result.data)
    ? result.data as Record<string, unknown>
    : { result: result.data ?? null };
  return {
    toolCallId: callId,
    name,
    ok: result.ok,
    contentText: formatWorkspaceToolResultForModel(result, { outputResourceRef }),
    data: { ...resultData, outputResourceRef },
  };
}

export function resourceSearchResultToModelToolResult(
  callId: string,
  result: ResourceSearchResult,
): NativeModelToolResult {
  return {
    toolCallId: callId,
    name: "resource_search",
    ok: true,
    contentText: JSON.stringify(
      {
        ok: true,
        action: "resource_search",
        output: `Found ${result.items.length} resource${result.items.length === 1 ? "" : "s"}.`,
        data: { result },
      },
      null,
      2,
    ),
    data: { result },
  };
}

export function resourceReadResultToModelToolResult(
  callId: string,
  resource: ResourceReadResult,
): NativeModelToolResult {
  return {
    toolCallId: callId,
    name: "resource_read",
    ok: true,
    contentText: JSON.stringify(
      {
        ok: true,
        action: "resource_read",
        output: `Read resource ${resource.ref}.`,
        data: { resource },
      },
      null,
      2,
    ),
    data: { resource },
  };
}
