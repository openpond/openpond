import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { CatalogText } from "../CatalogIndicators";

export function useExperimentClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
export function ExperimentIdentity({
  id,
  title,
  onOpen,
}: {
  id: string;
  title?: string;
  onOpen: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="evaluation-identity">
      <div className="evaluation-identity-text">
        <CatalogText compact label={title || id} onClick={event => { event.stopPropagation(); onOpen(); }} />
        <span className="evaluation-identity-meta">
          <code title={id}>{id.replace(/^(mrun_|local_|observation-)/, "").slice(0, 12)}</code>
          <button
            type="button"
            className="evaluation-copy-id"
            aria-label={`Copy experiment ID ${id}`}
            title={copied ? "Copied" : "Copy ID"}
            onClick={(event) => {
              event.stopPropagation();
              void navigator.clipboard
                .writeText(id)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </span>
      </div>
    </div>
  );
}

/** Wall-clock run length; running Experiments tick against the shared clock. */
export function experimentElapsed(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  now: number,
  showSeconds = false,
) {
  if (!startedAt) return null;
  const seconds = Math.max(
    0,
    Math.floor(((completedAt ? Date.parse(completedAt) : now) - Date.parse(startedAt)) / 1000),
  );
  if (showSeconds && seconds >= 3600) {
    return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
      .map(part => String(part).padStart(2, "0")).join(":");
  }
  return seconds < 60
    ? `${seconds}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
      : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}
