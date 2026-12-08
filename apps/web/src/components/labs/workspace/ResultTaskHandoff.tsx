import { createContext, useContext, useState } from "react";
import { TASK_INPUT_MAX_CHARS, type TaskResourceContext } from "@openpond/contracts";
import { useAppToast } from "../../../app/AppToastContext";
import { addResourceRequestToChat } from "../../chat/composer-resource-request";
import { AppDialog } from "../../dialogs/AppDialog";
import { useCatalogVisible } from "./catalog-visibility";
import { resultChatEvidenceText, resultChatSections, type ResultChatEvidence, type ResultChatReference } from "./result-chat-evidence";

export const ResultChatTarget = createContext<{
  sessionId: string;
  title: string;
  teamId: string;
  projectId: string | null;
  reveal: () => void;
} | null>(null);

type SectionId = (typeof resultChatSections)[number]["id"];
type Review = { sessionId: string; reference: string; evidence: ResultChatEvidence; selected: SectionId[] };

export function ResultTaskHandoff({ teamId, projectId, reference, evidence, allowChat = true }: {
  allowChat?: boolean;
  teamId: string;
  projectId: string | null;
  reference: ResultChatReference;
  evidence?: ResultChatEvidence;
}) {
  const target = useContext(ResultChatTarget);
  const visible = useCatalogVisible();
  const toast = useAppToast();
  const [review, setReview] = useState<Review | null>(null);
  const authorized = visible && allowChat && target?.teamId === teamId && target.projectId === projectId ? target : null;
  const referenceText = JSON.stringify(reference, null, 2);
  const activeReview = review && authorized?.sessionId === review.sessionId && review.reference === referenceText ? review : null;
  const sections = activeReview ? resultChatSections.flatMap(section => {
    const initial = activeReview.evidence[section.id];
    if (initial == null || section.id === "verdicts" && activeReview.evidence.verdicts?.length === 0) return [];
    const text = resultChatEvidenceText(initial);
    if (text === null || text !== resultChatEvidenceText(evidence?.[section.id])) return [];
    return [{ ...section, text: `\n\n${section.label}\n${text}` }];
  }) : [];
  const base = `Inspect this retained result.\n\n${referenceText}`;
  const preview = base + sections.filter(section => activeReview?.selected.includes(section.id)).map(section => section.text).join("");
  const reviewIsCurrent = activeReview?.selected.every(id => sections.some(section => section.id === id));
  const contexts: TaskResourceContext[] = reference.kind === "training_result" ? [{
    scopeId: `results-training:${reference.executionReceipt.contentHash}`, selectionVersion: 1,
    executionLocation: "cloud", resources: [], results: [reference],
  }] : [];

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
    {authorized && <button type="button" onClick={() => setReview({
      sessionId: authorized.sessionId, reference: referenceText, evidence: evidence ?? {}, selected: [],
    })}>Add to chat</button>}
    {activeReview && authorized && <AppDialog
      ariaLabel="Review retained evidence for chat" className="training-dialog dataset-workspace-dialog" onClose={() => setReview(null)}>
      <header className="training-dialog-header"><h2>Add to {authorized.title}</h2></header>
      {sections.length > 0 && <fieldset className="result-chat-evidence-options">
        <legend>Retained evidence</legend>
        {sections.map(section => {
          const checked = activeReview.selected.includes(section.id);
          const exceedsLimit = !checked && preview.length + section.text.length > TASK_INPUT_MAX_CHARS;
          return <label key={section.id}><input type="checkbox" checked={checked} disabled={exceedsLimit}
            onChange={event => setReview({ ...activeReview, selected: event.target.checked
              ? [...activeReview.selected, section.id] : activeReview.selected.filter(id => id !== section.id) })} />
            {section.option}{exceedsLimit ? " (exceeds draft limit)" : ""}
          </label>;
        })}
      </fieldset>}
      {contexts.length > 0 && <p>The verified training result reference will be attached to the draft.</p>}
      {base.length > TASK_INPUT_MAX_CHARS && <p>This reference exceeds the chat draft limit.</p>}
      {!reviewIsCurrent && <p>Selected evidence changed. Reopen the review to inspect the available evidence.</p>}
      <textarea aria-label="Draft preview" data-autofocus readOnly rows={9} value={preview} />
      <div className="training-dialog-actions">
        <button type="button" className="training-button secondary" onClick={() => setReview(null)}>Cancel</button>
        <button type="button" className="training-button" disabled={!reviewIsCurrent || preview.length > TASK_INPUT_MAX_CHARS} onClick={() => {
          addResourceRequestToChat({ sessionId: authorized.sessionId, text: preview, contexts });
          setReview(null);
          authorized.reveal();
        }}>Add to draft</button>
      </div>
    </AppDialog>}
  </>;
}
