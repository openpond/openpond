import { contentHash } from "@openpond/harness";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import type { NativeSession, NativeSource } from "./contracts.js";
import { listFileSessionInventory } from "./history.js";
import { listDatabaseSessions } from "./database.js";
import type { CollectorConnection } from "./collector-contracts.js";

export const NativeUploadSelectionSchema = z.object({
  sourceInstanceId: z.string().min(1).max(500),
  sessionKeys: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(10_000),
}).strict().refine(value => new Set(value.sessionKeys).size === value.sessionKeys.length, "Conversation selection contains duplicates.");

export const NATIVE_UPLOAD_PAGE_SIZE = 50;

/** Includes the source path so duplicate native IDs cannot select a sibling file. */
export function nativeSessionSelectionKey(session: Pick<NativeSession, "path" | "nativeSessionId">) {
  return contentHash(JSON.stringify([session.path, session.nativeSessionId]));
}

/** The picker can skip database revision queries. File revisions use the listing stat. */
export async function nativeUploadInventory(source: NativeSource, input: { includeStorageRevision?: boolean; signal?: AbortSignal; codexMetadata?: Map<string, NativeSession> } = {}) {
  const { signal, includeStorageRevision, codexMetadata } = input;
  signal?.throwIfAborted();
  if (!source.available || !source.capabilities.history) throw new Error("The selected conversation source is unavailable.");
  if (source.acquisition !== "sqlite") return listFileSessionInventory(source, signal, undefined, codexMetadata);
  const items: NativeSession[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    if (signal) {
      // Let the server observe a disconnected client between synchronous SQLite pages.
      await setImmediate();
      signal.throwIfAborted();
    }
    const page = listDatabaseSessions(source, { includeStorageRevision, cursor, limit: 100 });
    items.push(...page.items);
    if (items.length > 10_000) throw new Error("Choose a source with no more than 10,000 conversations.");
    cursor = page.nextCursor ?? undefined;
    if (cursor && seen.has(cursor)) throw new Error("Conversation listing did not advance. Refresh the source.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

export async function validateNativeUploadSelection(source: NativeSource, raw: unknown, knownPaths?: ReadonlyMap<string, string>) {
  const selection = NativeUploadSelectionSchema.parse(raw);
  if (selection.sourceInstanceId !== source.instanceId) throw new Error("Conversation selection belongs to another source installation.");
  const selectedPaths = source.acquisition === "files" && knownPaths && selection.sessionKeys.every(key => knownPaths.has(key))
    ? new Set(selection.sessionKeys.map(key => knownPaths.get(key)!)) : undefined;
  const sessions = selectedPaths ? await listFileSessionInventory(source, undefined, selectedPaths) : await nativeUploadInventory(source);
  const available = new Set(sessions.filter(session => !selectedPaths || !session.issue).map(nativeSessionSelectionKey));
  if (selection.sessionKeys.some(key => !available.has(key))) throw new Error("A selected conversation is no longer available. Refresh and select it again.");
  return selection;
}

export function nativeUploadConversationPage(connection: Pick<CollectorConnection, "selectedSessionKeys">, inventory: NativeSession[], input: { query?: string; range?: string; offset?: number }) {
  const query = (input.query ?? "").trim().toLocaleLowerCase(), range = input.range ?? "all", offset = input.offset ?? 0;
  if (query.length > 500 || !["day", "week", "all"].includes(range) || !Number.isInteger(offset) || offset < 0 || offset > 10_000) throw new Error("Invalid conversation search or page.");
  const since = range === "all" ? 0 : Date.now() - (range === "day" ? 1 : 7) * 86400000;
  const items = inventory.filter(item => Date.parse(item.updatedAt) >= since &&
    (!query || [item.title, item.cwd, item.nativeSessionId].some(text => text?.toLocaleLowerCase().includes(query))))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const approved = connection.selectedSessionKeys ? new Set(connection.selectedSessionKeys) : null;
  return {
    total: items.length, nextOffset: offset + NATIVE_UPLOAD_PAGE_SIZE < items.length ? offset + NATIVE_UPLOAD_PAGE_SIZE : null,
    items: items.slice(offset, offset + NATIVE_UPLOAD_PAGE_SIZE).map(item => ({
      key: nativeSessionSelectionKey(item), title: item.title, cwd: item.cwd,
      nativeSessionId: item.nativeSessionId, updatedAt: item.updatedAt, issue: item.issue ?? null,
      approved: approved === null || approved.has(nativeSessionSelectionKey(item)),
    })),
  };
}
