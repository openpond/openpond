import { createHash } from "node:crypto";
import { getLocalRecord, PersistenceError, putLocalRecord } from "@openpond/persistence";
import { z } from "zod";

const scope = z.string().min(1).max(8192);
const request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), scope }).strict(),
  z.object({ action: z.literal("save"), scope, expected: z.number().int().positive().nullable(),
    value: z.string().max(512 * 1024) }).strict(),
]);

export function accessComposerDrafts(home: string, input: unknown) {
  const command = request.parse(input);
  const id = "composer-drafts:v1:" + createHash("sha256").update(command.scope).digest("hex");
  if (command.action === "read") return getLocalRecord<string>(home, "client_preferences", id);
  const drafts = JSON.parse(command.value) as unknown;
  if (!drafts || typeof drafts !== "object" || Array.isArray(drafts) || Object.keys(drafts).length > 512) {
    throw new Error("Invalid composer draft snapshot.");
  }
  try {
    return putLocalRecord(home, "client_preferences", id, command.value, command.expected);
  } catch (error) {
    if (error instanceof PersistenceError && error.issue.code === "STATE_CONFLICT") return null;
    throw error;
  }
}
