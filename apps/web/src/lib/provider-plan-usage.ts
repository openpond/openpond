import type { PlanUsageProvider, ProviderPlanUsage } from "@openpond/contracts";

export const planUsageProviders = {
  antigravity: { name: "Antigravity", icon: "/model-brands/gemini.svg" },
  "claude-code": { name: "Claude", icon: "/agent-sources/claude-code.svg" },
  codex: { name: "Codex", icon: "/agent-sources/codex.svg" },
} satisfies Record<PlanUsageProvider, { name: string; icon: string }>;

export function planUsageRingWindows(usage: ProviderPlanUsage | undefined) {
  if (usage?.status !== "ready") return [];
  const shared = usage.windows.filter(window => window.shared);
  const fiveHour = shared.find(window => window.id === "five_hour" || window.id === "gemini-5h" || window.label === "5-hour");
  const weekly = shared.find(window => window.id === "seven_day" || window.id === "gemini-weekly" || window.label === "Weekly");
  return (fiveHour || weekly ? [fiveHour, weekly] : shared.slice(0, 1)).filter(window => window !== undefined);
}

export function planUsageIsStale(usage: ProviderPlanUsage | undefined, now = Date.now()) {
  return Boolean(usage && (usage.message || Date.parse(usage.refreshAfter) + 60_000 < now ||
    usage.windows.some(window => window.resetsAt && Date.parse(window.resetsAt) <= now)));
}
