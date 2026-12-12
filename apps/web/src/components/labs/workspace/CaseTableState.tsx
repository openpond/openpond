import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import type { ReactNode } from "react";
import { EvaluationTableState } from "./EvaluationTableState";
export function CaseTableState({
  headers,
  loading,
  error,
}: {
  headers: ReactNode[];
  loading: boolean;
  error?: string;
}) {
  return (
    <table className="training-data-table evaluation-workspace-table">
      <TechnicalTableHead>
        <tr>
          {headers.map((header, index) => (
            <th key={index}>{header}</th>
          ))}
        </tr>
      </TechnicalTableHead>
      <tbody>
        <EvaluationTableState
          columns={headers.length}
          loading={loading}
          error={error}
          empty
        >
          Case results become available when this Experiment finishes. Start or open a completed
          Experiment to inspect its retained results.
        </EvaluationTableState>
      </tbody>
    </table>
  );
}
