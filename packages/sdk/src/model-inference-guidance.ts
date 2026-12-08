import { z } from "zod";

/** Operator-published usage configuration, never inferred from private training
 * rows. The immutable version and callable binding must match before use. */
export const ModelInferenceGuidanceSchema = z.object({
  schemaVersion: z.literal("openpond.modelInferenceGuidance.v1"),
  versionHash: z.string().regex(/^[a-f0-9]{64}$/),
  callableModelId: z.string().min(3).max(128),
  instructions: z.string().trim().min(1).max(20_000),
  inputSchema: z.record(z.string(), z.json()),
  outputSchema: z.record(z.string(), z.json()).optional(),
  systemPrompt: z.string().min(1).max(20_000),
  framing: z.enum(["direct_prompt_v1", "text_taskset_v1"]),
  policyVisibleContext: z.record(z.string(), z.json()).default({}),
  temperature: z.number().min(0).max(2).default(0),
  maxTokens: z.number().int().min(1).max(4096).default(4096),
}).strict();
export type ModelInferenceGuidance = z.infer<typeof ModelInferenceGuidanceSchema>;
