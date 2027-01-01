import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import type {
  HostedSavedWorkRun,
  LocalAgentScheduleRun,
} from "@openpond/contracts";
import {
  useId,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  CalendarClock,
  History,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  X,
} from "../icons";
import {
  capitalize,
  formatScheduledRunAt,
  runStatusLabel,
} from "./scheduledWorkFormatting";

export function LocalScheduleRunRow({ run }: { run: LocalAgentScheduleRun }) {
  const output = run.error || run.stderr || run.stdout;
  return (
    <details className="scheduled-run-row">
      <summary>
        <span>
          <strong>{runStatusLabel(run.status)}</strong>
          <small>{formatScheduledRunAt(run.createdAt, null)}</small>
        </span>
        <span className="scheduled-run-trigger">
          {run.trigger === "manual" ? "Manual" : "Scheduled"}
        </span>
      </summary>
      {output ? <pre>{output}</pre> : null}
    </details>
  );
}

export function ScheduleRunRow({
  onOpen,
  run,
}: {
  onOpen: () => void;
  run: HostedSavedWorkRun;
}) {
  return (
    <button className="scheduled-run-row hosted" onClick={onOpen} type="button">
      <span>
        <strong>{runStatusLabel(run.status)}</strong>
        <small>{formatScheduledRunAt(run.createdAt, null)}</small>
        <small>Run {run.id} · v{run.definitionVersion}</small>
      </span>
      <span className="scheduled-run-trigger">
        {capitalize(run.triggerKind)} <ExternalLink size={11} />
      </span>
      <small>Delivery {runStatusLabel(run.deliveryStatus)}, notification {runStatusLabel(run.notificationStatus)}</small>
      {run.deliveryError ? <p>{run.deliveryError}</p> : null}
    </button>
  );
}

export function ScheduleDetailPanel({
  children,
  detailExpanded,
  kind = "schedule",
  runs,
  label,
  onClose,
  onDetailResizeStart,
  onToggleDetailExpanded,
}: {
  children: ReactNode;
  runs?: {
    count: number;
    hasMore: boolean;
    render: (showDetails: () => void) => ReactNode;
  };
  detailExpanded: boolean;
  kind?: "schedule" | "workflow" | "activity";
  label: string;
  onClose: () => void;
  onDetailResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleDetailExpanded: () => void;
}) {
  const id = useId();
  const [showRuns, setShowRuns] = useState(false);
  const active = runs && showRuns ? "runs" : "details";
  const tabs = [
    { key: "details", label: capitalize(kind), Icon: CalendarClock },
    ...(runs ? [{ key: "runs", label: `Runs (${runs.count}${runs.hasMore ? "+" : ""})`, Icon: History }] : []),
  ];

  return (
    <WorkspaceFrame as="aside" panel="automation-detail"
      aria-label={label}
      className={`workspace-diff-panel scheduled-detail${detailExpanded ? " expanded" : ""}`}
    >
      {!detailExpanded ? (
        <div
          aria-label={`Resize ${kind} details`}
          aria-orientation="vertical"
          className="workspace-diff-resize-handle"
          onPointerDown={onDetailResizeStart}
          role="separator"
        />
      ) : null}
      <div className="workspace-diff-topbar">
        <div className="workspace-diff-tabs" role="tablist" aria-label={`${capitalize(kind)} details`}>
          {tabs.map(({ key, label: title, Icon }) => (
            <button
              key={key}
              id={id + "-" + key}
              aria-controls={id + "-panel"}
              aria-selected={active === key}
              className={`workspace-diff-tab${active === key ? " active" : ""}`}
              role="tab"
              tabIndex={active === key ? 0 : -1}
              type="button"
              onClick={() => setShowRuns(key === "runs")}
              onKeyDown={event => {
                if (!runs || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? "details" : event.key === "End" ? "runs"
                  : key === "details" ? "runs" : "details";
                setShowRuns(next === "runs");
                document.getElementById(id + "-" + next)?.focus();
              }}
            >
              <Icon size={14} aria-hidden />
              <span>{title}</span>
            </button>
          ))}
        </div>
        <div className="workspace-diff-toolbar-actions">
          <button
            aria-label={detailExpanded ? `Dock ${kind} details` : `Expand ${kind} details`}
            className="diff-icon-button"
            onClick={onToggleDetailExpanded}
            title={detailExpanded ? `Dock ${kind} details` : `Expand ${kind} details`}
            type="button"
          >
            {detailExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            aria-label={`Close ${kind} details`}
            className="diff-icon-button"
            onClick={onClose}
            title={`Close ${kind} details`}
            type="button"
          >
            <X size={14} />
          </button>
        </div>
      </div>
      <div key={active} id={id + "-panel"} role="tabpanel" aria-labelledby={id + "-" + active} tabIndex={0}
        className={`scheduled-detail-body${active === "runs" ? " activity-history" : ""}`}>
        {active === "runs" && runs ? runs.render(() => setShowRuns(false)) : children}
      </div>
    </WorkspaceFrame>
  );
}

export function DetailSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="scheduled-detail-section">
      <div className="scheduled-detail-section-heading">
        <h3>{title}</h3>
      </div>
      {children}
    </section>
  );
}

export function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function EmptyMessage({ children }: { children: ReactNode }) {
  return <p className="scheduled-empty">{children}</p>;
}

export function LoadingMessage({ label }: { label: string }) {
  return (
    <div className="scheduled-loading" role="status">
      <Loader2 className="scheduled-spin" size={16} />
      <span>{label}</span>
    </div>
  );
}
