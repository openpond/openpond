import { TrainingJobLogSchema } from "openpond-sdk/training";
import { z } from "zod";

const TrainingHistoryContinuation = z.object({
  after: z.number().int().min(1).max(1_000_001),
  version: z.number().int().nonnegative(),
  anchorHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const TrainingHistoryPage = z.object({
  items: z.array(TrainingJobLogSchema).max(50),
  next: TrainingHistoryContinuation.nullable(),
}).strict();
export type TrainingHistoryCursor = z.infer<typeof TrainingHistoryContinuation>;
