import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ChevronDown, ChevronRight } from "../icons";
import "../../styles/workspace/dock-tables.css";

export function CollectionDetailsHeading() {
  return <th scope="col" className="dock-collection-disclosure"><span className="sr-only">Row details</span></th>;
}

export function CollectionDetailsToggle({ name, expanded, onToggle, indicator }: {
  name: string;
  expanded: boolean;
  onToggle: () => void;
  indicator?: ReactNode;
}) {
  return <td className="dock-collection-disclosure">
    <div className={indicator ? "dock-collection-disclosure-content" : undefined}>
      {indicator}
      <button type="button" className="dock-collection-detail-toggle" aria-label={`Details for ${name}`} aria-expanded={expanded}
        title={expanded ? "Hide row details" : "Show row details"}
        onClick={event => { event.stopPropagation(); onToggle(); }}>
        {indicator ? <ChevronRight className="dock-collection-chevron" size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
      </button>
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
