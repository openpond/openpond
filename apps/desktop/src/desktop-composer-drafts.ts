import { createHash } from "node:crypto";
import { getLocalRecord, PersistenceError, putLocalRecord } from "@openpond/persistence";
import type { IpcMain } from "electron";
import { z } from "zod";
import { assertTrustedDesktopIpcEvent } from "./desktop-ipc-trust.js";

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

type ComposerDraftTrust = Omit<Parameters<typeof assertTrustedDesktopIpcEvent>[1], "channel">;

export function registerComposerDraftIpc(ipc: IpcMain, home: () => string, trust: () => ComposerDraftTrust): void {
  const channel = "openpond:composer-drafts";
  ipc.on(channel, (event, request: unknown) => {
    try {
      assertTrustedDesktopIpcEvent(event, { ...trust(), channel });
      event.returnValue = { ok: true, value: accessComposerDrafts(home(), request) };
    } catch {
      event.returnValue = { ok: false };
    }
  });
}
