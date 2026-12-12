import { chatModelLabel } from "../../../lib/app-models";
import { modelDisplayLabel } from "../../../lib/model-display";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { Check, Circle, LoaderCircle, X } from "lucide-react";
import type { ReactNode } from "react";
import { useRunEvidenceTooltip } from "../../training/useRunEvidenceTooltip";

dayjs.extend(relativeTime);
export const evaluationRelativeTime = (value: string) => dayjs(value).isValid() ? dayjs(value).fromNow() : "Unknown time";

export function EvaluationStatus({ status, iconOnly=false }: { status: string; iconOnly?:boolean }) {
  const value = status.toLowerCase();
  const success = ["completed", "passed", "ready", "published", "scored", "succeeded"].includes(value);
  const failure = ["failed", "error", "rejected", "budget_exhausted"].includes(value);
  const progress = ["queued", "running", "cancelling", "checking", "pending"].includes(value);
  const Icon = success ? Check : failure ? X : progress ? LoaderCircle : Circle;
  const label = status.replaceAll("_", " ");
  const tooltip = useRunEvidenceTooltip(label);
  return <><span tabIndex={iconOnly ? 0 : undefined} {...(iconOnly ? tooltip.triggerProps : {})} aria-label={label}
    className={`evaluation-status evaluation-status-${success ? "success" : failure ? "error" : progress ? "progress" : "neutral"}`}>
    <Icon size={13} aria-hidden="true" />{iconOnly ? null : label}</span>{tooltip.tooltip}</>;
}

export function EvaluationModel({ name, onOpen }: { name: string; onOpen?: () => void }) {
  const label = modelDisplayLabel(chatModelLabel(name));
  return onOpen ? <button type="button" title={label} className="evaluation-model" onClick={event => { event.stopPropagation(); onOpen(); }}>{label}</button> : <span title={label} className="evaluation-model">{label}</span>;
}

const evaluationTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function evaluationAbsoluteTime(value: string | dayjs.Dayjs) {
  const date = dayjs(value);
  return date.isValid() ? date.format(date.isSame(dayjs(), "day") ? "h:mm A" : "MMM D, h:mm A") : "Unknown";
}

export function EvaluationTime({ value, absolute = false }: { value?: string | null; absolute?: boolean }) {
  const date = value ? dayjs(value) : null;
  const exact = date?.isValid() ? `${date.format("MMM D, YYYY h:mm:ss A Z")} (${evaluationTimeZone})` : "Unknown";
  const tooltip = useRunEvidenceTooltip(exact);
  if (!date?.isValid()) return <span>Unknown</span>;
  return <><span className="evaluation-time" tabIndex={0} aria-label={exact} {...tooltip.triggerProps}>
    <time dateTime={date.toISOString()}>{absolute ? evaluationAbsoluteTime(date) : date.fromNow()}</time>
  </span>{tooltip.tooltip}</>;
}

export function EvaluationCard({ title, children }: { title: string; children: ReactNode }) {
  return <section className="evaluation-card"><h3>{title}</h3>{children}</section>;
}
