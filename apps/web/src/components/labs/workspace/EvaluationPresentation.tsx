import { chatModelLabel } from "../../../lib/app-models";
import { modelDisplayLabel } from "../../../lib/model-display";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { Boxes, Check, Circle, LoaderCircle, X } from "../../icons";
import { memo, type ReactNode } from "react";
import { BaseModelIcon } from "../BaseModelIcon";
import { CatalogText } from "../CatalogIndicators";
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

// Keep provider IDs and custom project names intact in the tooltip. Only
// shorten recognized model families in the benchmark table.
function modelFamily(name: string) {
  const label = modelDisplayLabel(chatModelLabel(name));
  return label.replace(/^openpond\/(?:ponder-)?(?=qwen)/i, "")
    .replace(/^(?:codex|anthropic|google|openai|claude(?:[- ]code)?|gemini)\s*[:/]\s*/i, "");
}

function benchmarkModelLabel(value: string) {
  const claude = value.match(/^(?:claude[- ])?(sonnet|opus|haiku)[- ](\d+)(?:[.-](\d{1,2})\b)?\b/i);
  if (claude) {
    const [, family, major, minor] = claude;
    return `${family[0].toUpperCase()}${family.slice(1).toLowerCase()} ${major}${minor ? "." + minor : ""}`;
  }
  const gemini = value.match(/^gemini[- ](\d+(?:\.\d+)?)\b/i);
  if (gemini) return `Gemini ${gemini[1]}`;
  const qwen = value.match(/^qwen[- ]?(\d+(?:\.\d+)?)\b(?:[- ](\d+(?:\.\d+)?b)\b)?/i);
  if (qwen) return `Qwen${qwen[1]}${qwen[2] ? " " + qwen[2].toUpperCase() : ""}`;
  const gpt = value.match(/^gpt[- ](?:\d+(?:\.\d+)?[- ])?(astra|sol|luna|terra)\b/i);
  if (gpt) return `GPT ${gpt[1][0].toUpperCase()}${gpt[1].slice(1).toLowerCase()}`;
  return value;
}

export const BenchmarkModelCell = memo(function BenchmarkModelCell({ names }: { names: string[] }) {
  const label = names.join(", ");
  if (!label) return <>—</>;
  const values = names.map(modelFamily);
  const icon = values[0].replace(/^(sonnet|opus|haiku)\b/i, "claude-$1").replaceAll(" ", "-");
  return <span className="benchmark-model-name">
    <BaseModelIcon modelId={icon} fallback={<Boxes size={14} aria-hidden />} />
    <CatalogText label={label} shortLabel={values.map(benchmarkModelLabel).join(", ")} />
  </span>;
}, (previous, next) => previous.names.length === next.names.length &&
  previous.names.every((name, index) => name === next.names[index]));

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
