import { Activity } from "lucide-react";
import type { ChatTrainingCard } from "@openpond/contracts";
import type { ClientConnection } from "../../api/api-client";
import { useChatTrainingCards } from "../../hooks/useChatTrainingCards";
import { trainingCardStatus } from "../chat/ChatTrainingCard";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";

export function WorkspaceTrainingControl({ connection, onOpen }: { connection: ClientConnection; onOpen: (card: ChatTrainingCard) => void }) {
  const { data } = useChatTrainingCards(connection);
  const byRun = new Map<string, ChatTrainingCard>();
  for (const card of data ?? []) {
    const key = `${card.kind === "local-job" ? "local" : "hosted"}:${card.jobId ?? card.id}`;
    if (!byRun.has(key)) byRun.set(key, card);
  }
  const runs = [...byRun.values()];
  if (!runs.length) return null;
  const run = runs[0]!;
  if (runs.length === 1) {
    const label = `${trainingCardStatus(run)} ${run.name}`;
    return <button type="button" className="workspace-training-pill" title={label} onClick={() => onOpen(run)}>
      <Activity size={14} aria-hidden="true" /><span>{label}</span>
    </button>;
  }
  return <WorkspaceCommandMenu label={`${runs.length} training runs`} showLabel icon={<Activity size={14} />}
    triggerClassName="workspace-training-pill" actions={runs.map(card => ({
      id: `${card.sessionId}:${card.id}`, label: card.name, description: trainingCardStatus(card), action: () => onOpen(card),
    }))} />;
}
