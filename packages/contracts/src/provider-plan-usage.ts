import { z } from "zod";

export const PlanUsageProviderSchema = z.enum(["antigravity", "claude-code", "codex"]);
export type PlanUsageProvider = z.infer<typeof PlanUsageProviderSchema>;
export const PLAN_USAGE_REFRESH_MS: Readonly<Record<PlanUsageProvider, number>> = {
  antigravity: 300_000,
  "claude-code": 300_000,
  codex: 60_000,
};
export const PlanUsageWindowSchema = z.object({
  id: z.string(), label: z.string(), remainingPercent: z.number().min(0).max(100),
  resetsAt: z.string().datetime().nullable(), shared: z.boolean(),
});
export type PlanUsageWindow = z.infer<typeof PlanUsageWindowSchema>;
export const ProviderPlanUsageSchema = z.object({
  provider: PlanUsageProviderSchema,
  status: z.enum(["ready", "unavailable", "signed_out", "unsupported"]),
  windows: z.array(PlanUsageWindowSchema),
  credits: z.object({
    balance: z.string().nullable(),
    lastReportedAt: z.string().datetime().optional(),
    unlimited: z.boolean(),
    hasCredits: z.boolean(),
  }).optional(),
  billing: z.literal("api-key").optional(),
  fetchedAt: z.string().datetime(), refreshAfter: z.string().datetime(), message: z.string().nullable(),
});
export type ProviderPlanUsage = z.infer<typeof ProviderPlanUsageSchema>;
