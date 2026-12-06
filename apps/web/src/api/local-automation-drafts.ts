import type { LocalAutomationMcpTool, LocalAutomationPreview, LocalAutomationPreviewRequest, LocalAutomationProposal } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "./api-client";

const root = "/v1/chat-workflows/drafts";

export const localAutomationDrafts = {
  propose: (connection: ClientConnection, input: { sessionId: string; instruction: string }, signal: AbortSignal) =>
    apiFetch<LocalAutomationProposal>(connection, `${root}/propose`, { method: "POST", body: JSON.stringify(input), signal }),
  preview: (connection: ClientConnection, input: LocalAutomationPreviewRequest, signal: AbortSignal) =>
    apiFetch<LocalAutomationPreview>(connection, `${root}/preview`, { method: "POST", body: JSON.stringify(input), signal }),
  connections: (connection: ClientConnection, signal: AbortSignal) =>
    apiFetch<{ connections: string[] }>(connection, `${root}/connections`, { signal }),
  tools: (connection: ClientConnection, input: { sessionId: string; connection: string }, signal: AbortSignal) =>
    apiFetch<{ tools: LocalAutomationMcpTool[] }>(connection, `${root}/tools`, { method: "POST", body: JSON.stringify(input), signal }),
};
