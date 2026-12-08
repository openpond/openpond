import { useEffect, useId, useRef, useState } from "react";
import type { ClientConnection } from "../../api/api-client";
import { useProviderPlanUsage } from "../../hooks/useProviderPlanUsage";
import { planUsageIsStale, primaryPlanUsageWindow } from "../../lib/provider-plan-usage";
import { ProviderPlanUsage } from "../settings/ProviderPlanUsage";
import "../../styles/navigation/plan-usage-control.css";

export function PlanUsageControl({ connection, onOpenProviders }: {
  connection: ClientConnection | null;
  onOpenProviders?(): void;
}) {
  const claude = useProviderPlanUsage(connection, "claude-code");
  const codex = useProviderPlanUsage(connection, "codex");
  const indicators = (["claude-code", "codex"] as const).map(source => {
    const query = source === "claude-code" ? claude : codex;
    const usage = primaryPlanUsageWindow(source, query.data);
    const percent = usage ? Math.max(0, Math.min(100, usage.remainingPercent)) : null;
    const name = source === "claude-code" ? "Claude" : "Codex";
    const stale = query.isError || planUsageIsStale(query.data);
    const summary = usage && percent !== null
      ? `${name} ${usage.label}, ${Math.floor(percent)}% remaining${stale ? ", last known" : ""}`
      : `${name} usage unavailable`;
    return { source, percent, summary };
  });
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popupId = useId();
  function cancelClose() { if (closeTimer.current !== null) clearTimeout(closeTimer.current); }
  function show() { cancelClose(); setOpen(true); }
  useEffect(() => () => { if (closeTimer.current !== null) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  const label = ["Plan usage", ...indicators.map(item => item.summary)].join(", ");
  return <div ref={root} className="plan-usage-control"
    onPointerEnter={event => { if (event.pointerType !== "touch") show(); }}
    onPointerLeave={() => { cancelClose(); closeTimer.current = setTimeout(() => { if (!root.current?.contains(document.activeElement)) setOpen(false); }, 160); }}
    onFocus={show}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); trigger.current?.focus(); setOpen(false); } }}>
    <button ref={trigger} type="button" className={`desktop-rail-button plan-usage-trigger${open ? " active" : ""}`}
      aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
      onClick={() => { if (!open) show(); }}>
      {indicators.map(({ source, percent }) => <span key={source} className="plan-usage-ring">
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle className="plan-usage-ring-track" cx="18" cy="18" r="15" />
          {percent !== null ? <circle className={`plan-usage-ring-value ${percent < 10 ? "low" : percent < 25 ? "warning" : "healthy"}`}
            cx="18" cy="18" r="15" pathLength="100" strokeDasharray={`${percent} 100`} /> : null}
        </svg>
        <img src={`/agent-sources/${source}.svg`} alt="" aria-hidden="true" />
      </span>)}
    </button>
    {open ? <div className="plan-usage-popover" id={popupId} role="dialog" aria-label="Plan usage">
      <div className="plan-usage-popover-heading"><button type="button" className="plan-usage-popover-title" disabled={!onOpenProviders} onClick={() => {
        trigger.current?.focus();
        setOpen(false);
        onOpenProviders?.();
      }}>Plan usage</button></div>
      {(["claude-code", "codex"] as const).map(source => <section className="plan-usage-popover-provider" key={source}>
        <div className="plan-usage-popover-provider-heading"><h3><img src={`/agent-sources/${source}.svg`} alt="" />{source === "claude-code" ? "Claude" : "Codex"}</h3></div>
        <ProviderPlanUsage connection={connection} provider={source} sharedOnly />
      </section>)}
    </div> : null}
  </div>;
}
