import { ANTIGRAVITY_PROVIDER_ID, PlanUsageProviderSchema, type PlanUsageProvider, type ProviderConfig } from "@openpond/contracts";
import { readProvidersFile } from "../openpond/provider-settings.js";
import { createPlanUsageService } from "../providers/plan-usage-service.js";

const planUsageConfigId = (provider: PlanUsageProvider) =>
  provider === "antigravity" ? ANTIGRAVITY_PROVIDER_ID : provider;

export function createProviderPlanUsagePayloads(home: string, providersFilePath: string) {
  const readPlanUsage = createPlanUsageService({ home });

  async function providerPlanUsagePayload(provider: string) {
    const parsed = PlanUsageProviderSchema.parse(provider);
    const file = await readProvidersFile(providersFilePath);
    return readPlanUsage(parsed, file.providers[planUsageConfigId(parsed)]);
  }

  async function cachedProviderPlanUsage(providers: Record<string, Partial<ProviderConfig>>) {
    if (!readPlanUsage.hasCachedUsage()) return {};
    const entries = await Promise.all(PlanUsageProviderSchema.options.map(async provider => {
      const value = await readPlanUsage.cached(provider, providers[planUsageConfigId(provider)]);
      return value ? [[provider, value] as const] : [];
    }));
    return Object.fromEntries(entries.flat());
  }

  return { providerPlanUsagePayload, cachedProviderPlanUsage };
}
