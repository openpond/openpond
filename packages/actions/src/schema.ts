import { z } from "zod";

import type { ProjectActionSchema } from "./types.js";

export function projectActionJsonSchema(schema: ProjectActionSchema): Record<string, unknown> {
  // A bundled action can use a newer compatible Zod than the operator CLI.
  // Let its own converter interpret version-specific schema internals.
  if (typeof schema.toJSONSchema === "function") {
    return schema.toJSONSchema({ unrepresentable: "any" }) as Record<string, unknown>;
  }
  return z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
}

export function parseProjectActionValue(schema: ProjectActionSchema, value: unknown): unknown {
  return schema.parse(value);
}
