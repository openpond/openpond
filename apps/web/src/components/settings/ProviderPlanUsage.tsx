import { PLAN_USAGE_REFRESH_MS, type PlanUsageProvider, type PlanUsageWindow } from "@openpond/contracts";
import type { ClientConnection } from "../../api/api-client";
import { useProviderPlanUsage } from "../../hooks/useProviderPlanUsage";
import { RefreshCw } from "../icons";
import { useErrorToast } from "../../app/AppToastContext";
import { planUsageIsStale, planUsageProviders } from "../../lib/provider-plan-usage";
import "../../styles/settings/provider-plan-usage.css";

function percent(value: number): string {
  return `${Math.round(value)}%`;
}

function formatCreditBalance(balance: string): string {
  const amount = Number(balance);
  return Number.isFinite(amount) ? amount.toLocaleString(undefined, { maximumFractionDigits: 0 }) : balance;
}

function resetLabel(window: PlanUsageWindow): string {
  return window.resetsAt ? `Resets ${new Date(window.resetsAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Reset time unavailable";
}

function antigravityClaudeGptPeriod(window: PlanUsageWindow): string | undefined {
  if (window.id === "3p-weekly") return "Weekly";
  if (window.id === "3p-5h") return "5-hour";
}

export function ProviderPlanUsageRefresh({ connection, provider }: {
  connection: ClientConnection | null;
  provider: PlanUsageProvider;
}) {
  const query = useProviderPlanUsage(connection, provider, { poll: false });
  const { name } = planUsageProviders[provider];
  const minutes = PLAN_USAGE_REFRESH_MS[provider] / 60_000;
  return <button type="button" className="plan-usage-refresh" aria-label={`Refresh ${name} plan usage`}
    title={`Check usage (cached for up to ${minutes} ${minutes === 1 ? "minute" : "minutes"})`}
    disabled={!connection || query.isFetching} onClick={() => void query.refetch()}>
    <RefreshCw size={13} className={query.isFetching ? "settings-spin" : undefined} />
  </button>;
}

export function ProviderPlanUsage({ connection, provider, sharedOnly = false, poll = true }: {
  connection: ClientConnection | null;
  provider: PlanUsageProvider;
  sharedOnly?: boolean;
  poll?: boolean;
}) {
  const query = useProviderPlanUsage(connection, provider, { poll });
  const usage = query.data;
  const windows = usage?.windows ?? [];
  const visibleWindows = sharedOnly ? windows.filter(window => window.shared) : windows;
  const additionalWindows = provider === "antigravity"
    ? visibleWindows.filter(window => antigravityClaudeGptPeriod(window))
    : [];
  const stale = query.isError || planUsageIsStale(usage);
  const { name } = planUsageProviders[provider];
  const available = usage?.status === "ready";
  const credits = usage?.credits;
  const creditLabel = credits?.unlimited ? "Unlimited" :
    credits?.balance != null ? formatCreditBalance(credits.balance) : credits?.hasCredits ? "Available" : "None remaining";
  useErrorToast(query.error ?? (usage?.status === "unavailable" || available ? usage?.message : null), { prefix: `${name} usage` });

  function renderWindow(window: PlanUsageWindow, period?: string) {
    const usedPercent = Math.max(0, Math.min(100, 100 - window.remainingPercent));
    const label = period ?? window.label;
    const meterLabel = period ? `${name} Claude and GPT, ${period} used` : `${name} ${label} used`;
    return <div className="plan-usage-window" key={window.id}>
      <div><span>{label}</span><strong>{percent(usedPercent)} used{stale ? ", last known" : ""}</strong></div>
      <meter min={0} max={100} low={75} high={90} optimum={0} value={usedPercent} aria-label={meterLabel} />
      {provider === "antigravity" && usedPercent === 0 && !window.resetsAt ? null : <small>{resetLabel(window)}</small>}
    </div>;
  }

  return <section className="provider-plan-usage" aria-label={`${name} plan usage`} aria-busy={query.isFetching}>
    {available ? <>
      {visibleWindows.filter(window => !additionalWindows.includes(window)).map(window => renderWindow(window))}
      {additionalWindows.length ? <details className="plan-usage-disclosure">
        <summary>Claude and GPT via Antigravity</summary>
        <div className="plan-usage-disclosure-windows">
          {additionalWindows.map(window => renderWindow(window, antigravityClaudeGptPeriod(window)))}
        </div>
      </details> : null}
      {credits ? <div className="plan-usage-window">
        <div>
          <span>Codex credits</span>
          <strong title={credits.lastReportedAt ? new Date(credits.lastReportedAt).toLocaleString() : undefined}>
            {creditLabel}{stale && !credits.lastReportedAt ? " (last known)" : ""}
          </strong>
        </div>
      </div> : null}
    </> : usage?.billing === "api-key" ? <div className="plan-usage-window">
      <span>OpenAI API billing</span>
      <a href="https://platform.openai.com/usage" target="_blank" rel="noreferrer">View API usage</a>
      <a href="https://platform.openai.com/settings/organization/billing/overview" target="_blank" rel="noreferrer">View credit balance</a>
    </div> : <p role="status">{usage?.status === "signed_out" || usage?.status === "unsupported" ? usage.message : query.isPending ? (connection ? "Loading plan usage…" : "Connect to load plan usage.") : "No usage reading yet."}</p>}
  </section>;
}
