import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ChevronDown, ChevronRight } from "../icons";
import "../../styles/workspace/dock-tables.css";

export function CollectionDetailsHeading({ actions = false }: { actions?: boolean } = {}) {
  return <th scope="col" className="dock-collection-disclosure" data-row-actions={actions || undefined}>
    <span className="sr-only">{actions ? "Row controls" : "Row details"}</span>
  </th>;
}

export function CollectionDetailsToggle({ name, expanded, onToggle, indicator, actions }: {
  name: string;
  expanded: boolean;
  onToggle: () => void;
  indicator?: ReactNode;
  actions?: ReactNode;
}) {
  return <td className="dock-collection-disclosure" data-row-actions={Boolean(actions) || undefined}>
    <div className={indicator || actions ? "dock-collection-disclosure-content" : undefined}>
      {indicator}
      <button type="button" className="dock-collection-detail-toggle" aria-label={`Details for ${name}`} aria-expanded={expanded}
        title={expanded ? "Hide row details" : "Show row details"}
        onClick={event => { event.stopPropagation(); onToggle(); }}>
        {indicator ? <ChevronRight className="dock-collection-chevron" size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
      </button>
      {actions}
    </div>
  </td>;
}

type CollectionDetailProps = ComponentPropsWithoutRef<"td"> & {
  label: string;
  column?: string;
  priority?: "medium" | "wide";
  children: ReactNode;
};

export function CollectionDetailCell({ label, column, priority, children, ...props }: CollectionDetailProps) {
  return <td {...props} data-row-column={column} data-row-priority={priority ?? "detail"}>
    <span className="dock-collection-detail-label">{label}</span>
    <div className="dock-collection-value">{children}</div>
  </td>;
}
