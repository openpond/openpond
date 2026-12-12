import type { ReactNode } from "react";
import { LoaderCircle } from "../icons";
import "../../styles/common/panel-state.css";

/** A panel that is waiting on data: a spinner centered both ways. The label is for screen readers. */
export function PanelLoading({ label = "Loading" }: { label?: string }) {
  return <div className="panel-state" role="status">
    <LoaderCircle className="panel-state-spinner" size={22} aria-hidden />
    <span className="sr-only">{label}</span>
  </div>;
}

/** A panel with nothing to show yet, such as an unavailable project, centered with an optional action. */
export function PanelMessage({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="panel-state" role="status">
    <p>{children}</p>
    {action}
  </div>;
}
