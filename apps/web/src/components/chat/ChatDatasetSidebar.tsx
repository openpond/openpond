import type { ClientConnection } from "../../api";
import type { RuntimeEvent } from "@openpond/contracts";
import { ChatExperimentTool } from "./ChatExperimentTool";
import "./dataset-workspace.css";

/** One experiment tool works both before the first message and inside a saved chat. */
export function ChatDatasetSidebar({ connection, sessionId, events, sourceChatId, onOpenChat }: {
  connection: ClientConnection | null;
  sessionId: string | null;
  events: RuntimeEvent[];
  sourceChatId?: string;
  onOpenChat: (sessionId: string) => void;
}) {
  if (!connection) return <p>Open the local server connection to browse Benchmarks.</p>;
  return <ChatExperimentTool connection={connection} sessionId={sessionId} events={events}
    onOpenSourceChat={sourceChatId ? () => onOpenChat(sourceChatId) : undefined} />;
}
