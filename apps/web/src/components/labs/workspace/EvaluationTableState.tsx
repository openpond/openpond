import { useErrorToast } from "../../../app/AppToastContext";
import type { ReactNode } from "react";
export function EvaluationTableState({ columns, loading, error, empty, children }: { columns: number; loading?: boolean; error?: string | null; empty?: boolean; children?: ReactNode }) {
  useErrorToast(error);
  if(loading && !error) return <>{Array.from({length:5},(_,row)=><tr key={row} aria-hidden="true">{Array.from({length:columns},(_,col)=><td key={col}><span className="evaluation-table-skeleton" /></td>)}</tr>)}<tr className="sr-only"><td colSpan={columns} role="status">Loading table rows…</td></tr></>;
  if (!empty || error) return null;
  return <tr><td colSpan={columns}><div className="evaluation-table-empty">{children}</div></td></tr>;
}
