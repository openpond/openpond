import { ChatResourceSummarySchema } from "@openpond/contracts";
import { TasksetCatalogReleaseRefSchema } from "openpond-sdk/taskset-catalog";
import { z } from "zod";

export const InputSources = z.object({
  sources: z.array(z.object({
    role: z.string(),
    name: z.string(),
    dataset: ChatResourceSummarySchema.optional(),
    release: TasksetCatalogReleaseRefSchema.optional(),
  })),
});
