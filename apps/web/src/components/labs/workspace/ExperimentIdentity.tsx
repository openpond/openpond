import { useCatalogVisible } from "./catalog-visibility";
import { memo, useEffect, useState } from "react";
import { Check, Copy } from "../../icons";
import { CatalogText } from "../CatalogIndicators";

// All visible elapsed labels share one timer. A tick updates only subscribers,
// not the table that owns the run list, comparison state and pagination.
const clocks = new Set<(now: number) => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function tick() {
  const now = Date.now();
  for (const update of clocks) update(now);
}

function syncClock() {
  clearInterval(timer);
  if (document.visibilityState === "hidden" || !clocks.size) return;
  tick();
  timer = setInterval(tick, 1000);
}

export function useExperimentClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    clocks.add(setNow);
    if (clocks.size === 1) {
      document.addEventListener("visibilitychange", syncClock);
      syncClock();
    } else setNow(Date.now());
    return () => {
      clocks.delete(setNow);
      if (!clocks.size) {
        document.removeEventListener("visibilitychange", syncClock);
        clearInterval(timer);
      }
    };
  }, [active]);
  return now;
}

export const ExperimentElapsed = memo(function ExperimentElapsed({ start, end, active }: {
  start: string; end?: string | null; active: boolean;
}) {
  const visible = useCatalogVisible();
  const now = useExperimentClock(visible && active && !end);
  return experimentElapsed(start, end, now);
});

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
