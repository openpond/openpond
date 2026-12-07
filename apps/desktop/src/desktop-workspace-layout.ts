import { createHash } from "node:crypto";
import { getLocalRecord, PersistenceError, putLocalRecord } from "@openpond/persistence";
import { z } from "zod";

// The renderer can address only the layout namespace in this Desktop home.
// The local HTTP port can change between launches and is not an owner.
function recordId(scope: unknown) {
  const owner = z.string().min(1).max(8192).parse(scope);
  return "workspace-layout:v1:" + createHash("sha256").update(owner).digest("hex");
}

export function readWorkspaceLayout(home: string, scope: unknown) {
  return getLocalRecord<string>(home, "client_preferences", recordId(scope));
}

export function saveWorkspaceLayout(home: string, request: unknown) {
  const { scope, expected, value, preserve } = z.object({
    scope: z.string(), expected: z.number().int().positive().nullable(),
    value: z.string().max(4_000_000), preserve: z.boolean(),
  }).parse(request);
  if (JSON.parse(value)?.version !== 1) throw new Error("Unsupported workspace layout version");
  const id = recordId(scope);
  if (preserve && expected !== null) {
    const prior = getLocalRecord<string>(home, "client_preferences", id);
    if (prior?.revision === expected) {
      putLocalRecord(home, "client_preferences", id + ":damaged:" + expected, prior.value);
    }
  }
  try {
    return putLocalRecord(home, "client_preferences", id, value, expected);
  } catch (error) {
    if (error instanceof PersistenceError && error.issue.code === "STATE_CONFLICT") return null;
    throw error;
  }
}
