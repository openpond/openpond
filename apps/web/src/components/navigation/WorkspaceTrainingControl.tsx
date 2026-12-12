import { Activity, Square } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ChatTrainingCardSchema, type ChatTrainingCard } from "@openpond/contracts";
import type { ClientConnection } from "../../api/api-client";
import { chatResourceRequest } from "../../api/chat-resource-api";
import { useAppToast } from "../../app/AppToastContext";
import { useChatTrainingCards } from "../../hooks/useChatTrainingCards";
import { trainingCardStatus } from "../chat/ChatTrainingCard";
import { TrainingStopDialog } from "../labs/TrainingStopDialog";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";

export function WorkspaceTrainingControl({ connection, onOpen }: { connection: ClientConnection; onOpen: (card: ChatTrainingCard) => void }) {
  const cards = useChatTrainingCards(connection);
  const queries = useQueryClient();
  const showToast = useAppToast();
  const [review, setReview] = useState<ChatTrainingCard | null>(null);
  const stop = useMutation({
    mutationFn: async (card: ChatTrainingCard) => {
      const next = ChatTrainingCardSchema.parse(await chatResourceRequest(connection, "experiment", {
        action: "stop_training_card", payload: { ...card.owner, apiOrigin: card.apiOrigin, sessionId: card.sessionId, cardId: card.id },
      }));
      if (next.id !== card.id || next.sessionId !== card.sessionId || next.targetId !== card.targetId ||
          next.owner.actorId !== card.owner.actorId || next.owner.teamId !== card.owner.teamId || next.apiOrigin !== card.apiOrigin)
        throw new Error("The stop response belongs to another training run.");
      return next;
    },
    onSuccess: card => {
      setReview(null);
      const status = trainingCardStatus(card);
      showToast?.(card.state === "stopping" || card.state === "cancelling"
        ? "Stop requested. Waiting for training cleanup." : status === "Cancelled" ? "Training cancelled." : `Training run: ${status}.`);
      void queries.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "unified-experiments" &&
        (queryKey[2] === "training" || queryKey[2] === "training-requests") });
    },
    onSettled: () => void cards.refetch(),
  });
  const byRun = new Map<string, ChatTrainingCard>();
  for (const card of cards.data ?? []) {
    const key = `${card.kind === "local-job" ? "local" : "hosted"}:${card.jobId ?? card.id}`;
    if (!byRun.has(key)) byRun.set(key, card);
  }
  const runs = [...byRun.values()];
  return <>
    {runs.length > 0 && <WorkspaceCommandMenu label={`${runs.length} training ${runs.length === 1 ? "run" : "runs"}`}
      showLabel icon={<Activity size={14} aria-hidden />} triggerClassName="workspace-training-pill workspace-activity-count"
      hoverCloseDelayMs={2_000}
      actions={runs.map(card => {
        const status = trainingCardStatus(card);
        return {
          id: `${card.sessionId}:${card.id}`, label: card.name, description: status, hint: card.name,
          descriptionLeading: <span className="workspace-training-status-dot" data-running={card.state === "running"} aria-hidden />,
          action: () => onOpen(card),
          trailingAction: card.kind !== "local-job" && !["stopping", "cancelling"].includes(card.state) ? {
            label: `Stop ${card.name}`, icon: <Square size={12} fill="currentColor" aria-hidden />,
            className: "training-stop-trigger",
            action: () => { stop.reset(); setReview(card); },
          } : undefined,
        };
      })} />}
    {review && <TrainingStopDialog name={review.name} busy={stop.isPending} error={stop.error}
      onClose={() => setReview(null)} onConfirm={() => stop.mutate(review)} />}
  </>;
}
