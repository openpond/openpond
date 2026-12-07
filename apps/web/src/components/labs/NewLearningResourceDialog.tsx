import { useState } from "react";
import { X } from "lucide-react";
import type { SessionResourceDraftKind } from "@openpond/contracts/requests";
import { CreationDialog } from "../dialogs/CreationDialog";
import "../../styles/labs/learning-creation.css";

const details = {
  model: { label: "Training objective", placeholder: "What should the model learn?" },
  benchmark: { label: "Evaluation objective", placeholder: "What should the benchmark measure?" },
  dataset: { label: "Dataset objective", placeholder: "What examples should the dataset contain?" },
  grader: { label: "Scoring criterion", placeholder: "What should the grader check?" },
} satisfies Record<SessionResourceDraftKind, { label: string; placeholder: string }>;

export function NewLearningResourceDialog({ kind, candidate, onClose, onContinue }: {
  kind: SessionResourceDraftKind;
  candidate?: string;
  onClose: () => void;
  onContinue: (fields: { name: string; instructions: string }) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [pending, setPending] = useState(false);
  const title = `New ${kind}`;
  return (
    <CreationDialog ariaLabel={title} className="learning-creation-dialog" dismissDisabled={pending} onClose={onClose}>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        try {
          if (await onContinue({ name: name.trim(), instructions: instructions.trim() })) onClose();
        } finally {
          setPending(false);
        }
      }}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="training-icon-button" aria-label="Close" disabled={pending} onClick={onClose}><X size={16} aria-hidden /></button>
        </header>
        <label>Name<input data-autofocus value={name} maxLength={191} onChange={(event) => setName(event.target.value)} disabled={pending} /></label>
        {candidate ? <p>Candidate model: {candidate}</p> : null}
        <label>{details[kind].label}
          <textarea rows={3} value={instructions} maxLength={2000} placeholder={details[kind].placeholder} onChange={(event) => setInstructions(event.target.value)} disabled={pending} />
        </label>
        <footer className="model-build-actions">
          <button type="button" className="training-button secondary" disabled={pending} onClick={onClose}>Cancel</button>
          <button type="submit" className="training-button" disabled={pending}>{pending ? "Creating draft…" : "Continue to chat"}</button>
        </footer>
      </form>
    </CreationDialog>
  );
}
