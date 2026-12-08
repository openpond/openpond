import type { ReactNode } from "react";

export function ResultRunOverview({ fields, actions }: {
  fields: { label: string; value: ReactNode }[];
  actions?: ReactNode;
}) {
  return <div className="result-run-overview">
    <dl aria-label="Run summary">{fields.map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}</dl>
    {actions ? <div className="result-run-overview-actions">{actions}</div> : null}
  </div>;
}
