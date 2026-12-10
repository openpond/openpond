import { useEffect, useId, useRef, useState } from "react";
import type { ClientConnection } from "../../api/api-client";
import { useProviderPlanUsage } from "../../hooks/useProviderPlanUsage";
import { planUsageIsStale, planUsageProviders, planUsageRingWindows } from "../../lib/provider-plan-usage";
import { ProviderPlanUsage } from "../settings/ProviderPlanUsage";
import "../../styles/navigation/plan-usage-control.css";

export function PlanUsageControl({ connection, onOpenProviders }: {
  connection: ClientConnection | null;
  onOpenProviders(): void;
}) {
  const antigravity = useProviderPlanUsage(connection, "antigravity");
  const claude = useProviderPlanUsage(connection, "claude-code");
  const codex = useProviderPlanUsage(connection, "codex");
  const queries = { antigravity, "claude-code": claude, codex } as const;
  const indicators = (["antigravity", "claude-code", "codex"] as const).map(source => {
    const query = queries[source];
    const windows = planUsageRingWindows(query.data).map(window => ({
      ...window,
      percent: Math.max(0, Math.min(100, window.remainingPercent)),
    }));
    const { name, icon } = planUsageProviders[source];
    const stale = query.isError || planUsageIsStale(query.data);
    const summary = windows.length
      ? `${windows.map(window => `${window.label}, ${Math.floor(window.percent)}% remaining`).join(". ")}${stale ? ", last known" : ""}`
      : query.data?.billing === "api-key" ? "OpenAI API billing"
      : query.data?.credits ? "Codex credit details"
      : query.data?.message ?? "Usage unavailable";
    return { source, name, icon, windows, summary };
  });
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popupId = useId();
  function cancelClose() { if (closeTimer.current !== null) clearTimeout(closeTimer.current); }
  function show() { cancelClose(); setOpen(true); }
  function openProviders() {
    cancelClose();
    setOpen(false);
    onOpenProviders();
  }
  useEffect(() => () => { if (closeTimer.current !== null) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return <div ref={root} className="plan-usage-control"
    onPointerEnter={event => { if (event.pointerType !== "touch") show(); }}
    onPointerLeave={() => { cancelClose(); closeTimer.current = setTimeout(() => { if (!root.current?.contains(document.activeElement)) setOpen(false); }, 160); }}
    onFocus={show}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); trigger.current?.focus(); setOpen(false); } }}>
    {indicators.map(({ source, name, icon, windows, summary }) => <button
      key={source} type="button" className="desktop-rail-button plan-usage-trigger"
      aria-label={`Open Providers settings for ${name}`} aria-description={summary}
      aria-controls={open ? popupId : undefined}
      onFocus={event => { trigger.current = event.currentTarget; }}
      onClick={openProviders}>
      <span className="plan-usage-ring" data-dual={windows.length === 2 || undefined}>
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle className="plan-usage-ring-track" cx="18" cy="18" r="15" />
          {windows.length === 2 ? <circle className="plan-usage-ring-track" cx="18" cy="18" r="11" strokeWidth="1.5" /> : null}
          {windows.map(({ id, percent }, index) => <circle key={id}
            className={`plan-usage-ring-value ${percent < 10 ? "low" : percent < 25 ? "warning" : "healthy"}`}
            cx="18" cy="18" r={index === 0 ? 15 : 11} strokeWidth={index === 0 ? 2 : 1.5}
            pathLength="100" strokeDasharray={`${percent} 100`} />)}
        </svg>
        <img src={icon} alt="" />
      </span>
    </button>)}
    {open ? <div className="plan-usage-popover" id={popupId} role="dialog" aria-label="Plan usage">
      <div className="plan-usage-popover-heading">
        <button type="button" className="plan-usage-popover-title" onClick={openProviders}>Plan usage</button>
        {indicators.some(({ windows }) => windows.length === 2) ? <small className="plan-usage-ring-key">5-hour outside, weekly inside</small> : null}
      </div>
      {indicators.map(({ source, name, icon }) => <section className="plan-usage-popover-provider" key={source}>
        <div className="plan-usage-popover-provider-heading"><h3><img src={icon} alt="" />{name}</h3></div>
        <ProviderPlanUsage connection={connection} provider={source} sharedOnly={source !== "codex"} poll={false} />
      </section>)}
    </div> : null}
  </div>;
}
