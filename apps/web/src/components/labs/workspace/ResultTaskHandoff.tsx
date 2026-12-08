import { createContext, useContext, useState } from "react";
import type { TaskResourceContext } from "@openpond/contracts";
import { useAppToast } from "../../../app/AppToastContext";
import { addResourceRequestToChat } from "../../chat/composer-resource-request";
import { AppDialog } from "../../dialogs/AppDialog";

export const ResultChatTarget = createContext<{
  sessionId: string;
  title: string;
  teamId: string;
  projectId: string | null;
  reveal: () => void;
} | null>(null);

export function ResultTaskHandoff({ teamId, projectId, reference, output, contexts = [], allowChat = true }: {
  contexts?: TaskResourceContext[];
  allowChat?: boolean;
  teamId: string;
  projectId: string | null;
  reference: object;
  output: unknown;
}) {
  const target = useContext(ResultChatTarget);
  const toast = useAppToast();
  const [review, setReview] = useState<{ sessionId: string; includeOutput: boolean } | null>(null);
  const authorized = allowChat && target?.teamId === teamId && target.projectId === projectId ? target : null;
  const referenceText = JSON.stringify(reference, null, 2);
  const outputText = output == null ? "" : typeof output === "string" ? output : JSON.stringify(output, null, 2);
  const canIncludeOutput = Boolean(outputText && outputText.length <= 16000);
  const preview = `Inspect this retained result.\n\n${referenceText}${review?.includeOutput && canIncludeOutput ? `\n\nActual retained output\n${outputText}` : ""}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(referenceText);
      toast?.("Evidence reference copied.", "success");
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not copy the evidence reference.", "error");
    }
  }
  return <>
    <button type="button" onClick={() => void copy()}>Copy reference</button>
    {authorized && <button type="button" onClick={() => setReview({ sessionId: authorized.sessionId, includeOutput: false })}>Add to chat</button>}
    {review && authorized?.sessionId === review.sessionId && <AppDialog
      ariaLabel="Review retained evidence for chat" className="training-dialog dataset-workspace-dialog" onClose={() => setReview(null)}>
      <header className="training-dialog-header"><h2>Add to {authorized.title}</h2></header>
      {canIncludeOutput && <label><input type="checkbox" checked={review.includeOutput}
        onChange={event => setReview({ ...review, includeOutput: event.target.checked })} /> Include actual output</label>}
      {contexts.length > 0 && <p>Verified result references will be attached to the draft.</p>}
      <textarea aria-label="Draft preview" data-autofocus readOnly rows={9} value={preview} />
      <div className="training-dialog-actions">
        <button type="button" className="training-button secondary" onClick={() => setReview(null)}>Cancel</button>
        <button type="button" className="training-button" onClick={() => {
          addResourceRequestToChat({ sessionId: authorized.sessionId, text: preview, contexts });
          setReview(null);
          authorized.reveal();
        }}>Add to draft</button>
      </div>
    </AppDialog>}
  </>;
}
