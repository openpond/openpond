import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ChevronDown } from "../icons";
import "../../styles/workspace/dock-tables.css";

export function CollectionDetailsHeading() {
  return <th scope="col" className="dock-collection-disclosure"><span className="sr-only">Row details</span></th>;
}

export function CollectionDetailsToggle({ name, expanded, onToggle }: {
  name: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return <td className="dock-collection-disclosure">
    <button type="button" className="dock-collection-detail-toggle" aria-label={`Details for ${name}`} aria-expanded={expanded}
      title={expanded ? "Hide row details" : "Show row details"}
      onClick={event => { event.stopPropagation(); onToggle(); }}>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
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
