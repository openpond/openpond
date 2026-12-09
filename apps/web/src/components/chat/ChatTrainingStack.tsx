import type { ClientConnection } from "../../api";
import { useChatTrainingCards } from "../../hooks/useChatTrainingCards";
import { ChatTrainingCard } from "./ChatTrainingCard";

export function ChatTrainingStack({ connection, sessionId }: { connection: ClientConnection | null; sessionId: string | null }) {
  const { data: cards } = useChatTrainingCards(connection, sessionId);
  if (!cards?.length) return null;
  const active = cards.filter(card => card.active);
  const settled = cards.filter(card => !card.active);
  const showHistory = settled.length > 0 && cards.length > 1;
  return <div className="message-row assistant chat-training-stack" aria-label="Training runs">
    {(active.length > 0 || !showHistory) && <div className="chat-training-grid">
      {(showHistory ? active : cards).map(card => <ChatTrainingCard key={card.id} card={card} />)}
    </div>}
    {showHistory && <details className="chat-training-history">
      <summary>{settled.length} finished {settled.length === 1 ? "attempt" : "attempts"}</summary>
      <div className="chat-training-grid">{settled.map(card => <ChatTrainingCard key={card.id} card={card} />)}</div>
    </details>}
  </div>;
}
