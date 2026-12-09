import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { EvidenceValue } from "./ResultInspection";
import { EvidenceBlock, parseStructuredOutput } from "./ResultTaskEvidence";

type NumericChange = { field: string; baseline: number; checkpoint: number };
const maximumFields = 25;
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function changedNumbers(baseline: unknown, checkpoint: unknown) {
  const changes: NumericChange[] = [];
  function visit(base: unknown, candidate: unknown, path: string[]) {
    if (changes.length >= maximumFields || path.length > 8) return;
    if (typeof base === "number" && typeof candidate === "number" && Number.isFinite(base) && Number.isFinite(candidate)) {
      if (base !== candidate) changes.push({ field: path.join(".") || "Output", baseline: base, checkpoint: candidate });
      return;
    }
    if (!isRecord(base) || !isRecord(candidate)) return;
    for (const [field, value] of Object.entries(base)) {
      if (changes.length >= maximumFields) break;
      if (Object.hasOwn(candidate, field)) visit(value, candidate[field], [...path, field]);
    }
  }
  visit(baseline, checkpoint, []);
  return changes;
}

export function TrainingCaseOutputs({ baseline, checkpoint }: { baseline?: string; checkpoint?: string }) {
  const base = baseline === undefined ? undefined : parseStructuredOutput(baseline);
  const candidate = checkpoint === undefined ? undefined : parseStructuredOutput(checkpoint);
  const changes = changedNumbers(base, candidate);
  return <>
    <div className="results-training-output-pair">
      {baseline !== undefined && <EvidenceBlock title="Baseline output"><EvidenceValue value={base ?? baseline} /></EvidenceBlock>}
      {checkpoint !== undefined && <EvidenceBlock title="Checkpoint output"><EvidenceValue value={candidate ?? checkpoint} /></EvidenceBlock>}
    </div>
    {changes.length > 0 && <details>
      <summary>Changed numeric fields</summary>
      <div className="training-table-wrap">
        <table className="training-data-table results-training-task-table" aria-label="Changed numeric fields">
          <TechnicalTableHead><tr><th scope="col">Field</th><th scope="col">Base</th><th scope="col">Eval</th></tr></TechnicalTableHead>
          <tbody>{changes.map(({ field, baseline, checkpoint }, index) => <tr key={index}>
            <td>{field}</td><td>{number.format(baseline)}</td><td>{number.format(checkpoint)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </>;
}
