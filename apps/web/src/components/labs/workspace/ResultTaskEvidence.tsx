import { useState, type ReactNode } from "react";
import { ErrorToast } from "../../common/ErrorToast";
import { EvidenceValue } from "./ResultInspection";

const views = ["Output", "Input", "Grader", "Trace"] as const;

export function parseStructuredOutput(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return text; }
}

export function EvidenceBlock({ title, children }: { title: string; children: ReactNode }) {
  return <section className="result-evidence-block" aria-label={title}><strong>{title}</strong>{children}</section>;
}

export function TaskEvidence({ output, expected, input, feedback, trace, failure, error, actions }: {
  output: unknown;
  expected?: unknown;
  input: ReactNode;
  feedback: ReactNode;
  trace: ReactNode;
  failure?: string | null;
  error?: unknown;
  actions?: ReactNode;
}) {
  const [view, setView] = useState<(typeof views)[number]>("Output");
  return <>
    <ErrorToast error={error instanceof Error ? error : null} />
    <div className="inspection-actions" role="group" aria-label="Task evidence views">
      {views.map(name => <button type="button" key={name} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}
      {actions}
    </div>
    <div className="result-task-evidence" role="region" aria-label={`${view} evidence`}>
      {view === "Output" && <>
        <EvidenceBlock title="Actual output"><EvidenceValue value={output} empty="No completed output retained." />{failure && <p>{failure}</p>}</EvidenceBlock>
        <EvidenceBlock title="Expected output"><EvidenceValue value={expected} empty="Reference output is unavailable in this retained view." /></EvidenceBlock>
        <EvidenceBlock title="Grader feedback">{feedback}</EvidenceBlock>
      </>}
      {view === "Input" && input}
      {view === "Grader" && feedback}
      {view === "Trace" && trace}
    </div>
  </>;
}

export function TaskVerdicts({ verdicts }: { verdicts: {
  key: string;
  label: string;
  status: string;
  value: unknown;
  passed?: boolean | null;
  revision: string | number;
  fingerprint: string;
  notes?: readonly string[];
  open?: () => void;
}[] }) {
  if (!verdicts.length) return <p>No grader feedback retained.</p>;
  return <div className="result-verdicts">
    {verdicts.map(verdict => <div key={verdict.key} className="result-verdict">
      <strong>{verdict.label}</strong>
      <p>{verdict.status === "scored"
        ? [verdict.passed == null ? null : verdict.passed ? "Passed" : "Failed", verdict.value == null ? "No score" : String(verdict.value)].filter(Boolean).join(", ")
        : verdict.status}</p>
      {verdict.notes?.map((note, index) => <p key={index}>{note}</p>)}
      <p>Version {verdict.revision} <code>{verdict.fingerprint}</code></p>
      {verdict.open && <button type="button" className="training-text-button" onClick={verdict.open}>Open grader</button>}
    </div>)}
  </div>;
}

export function TracePages({ initial, next }: { initial?: () => void; next?: () => void }) {
  if (!initial && !next) return null;
  return <div className="inspection-actions" role="group" aria-label="Trace pages">
    {initial && <button type="button" onClick={initial}>First trace page</button>}
    {next && <button type="button" onClick={next}>Next trace page</button>}
  </div>;
}
