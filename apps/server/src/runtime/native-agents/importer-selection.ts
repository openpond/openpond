import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  CollectorStore, listRecentCodexSessions, NATIVE_UPLOAD_PAGE_SIZE, nativeSessionSelectionKey,
  nativeUploadInventory, nativeUploadConversationPage, validateNativeUploadSelection,
  type CodexRecentInventory, type CollectorConnection, type NativeSession,
} from "@openpond/evals/native-conversations";

export class CollectorConnectionChangedError extends Error {
  constructor() { super("This conversation connection changed. Reopen the picker and try again."); }
}

function connectionAuthority({
  id, source, state, revision, since, selectedSessionKeys, account, accountBaseUrl, credentialHome, apiBaseUrl, teamId, projectId, destinations,
}: CollectorConnection) {
  return { id, source, state, revision, since, selectedSessionKeys, account, accountBaseUrl, credentialHome, apiBaseUrl, teamId, projectId, destinations };
}

// Each request owns pending reads. Cache finished inventories and validated page prefixes.
const inventories = new Map<string, { expires: number; sessions: NativeSession[] }>();
const recentInventories = new Map<string, { expires: number; inventory: CodexRecentInventory }>();
async function cachedInventory(connection: CollectorConnection, refresh: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const key = JSON.stringify(connection.source);
  const prior = inventories.get(key);
  if (!refresh && prior && prior.expires > Date.now()) return prior.sessions;
  inventories.delete(key);
  const sessions = await nativeUploadInventory(connection.source, { includeStorageRevision: false, signal });
  signal?.throwIfAborted();
  inventories.set(key, { expires: Date.now() + 15_000, sessions });
  if (inventories.size > 8) inventories.delete(inventories.keys().next().value!);
  return sessions;
}

export async function retainedUploadConnection(directory: string, id?: string, snapshot?: CollectorConnection) {
  const store = await CollectorStore.open(directory);
  try {
    const connection = store.connections().find(item => item.id === id);
    if (snapshot && (!connection || !isDeepStrictEqual(connectionAuthority(connection), connectionAuthority(snapshot)))) {
      throw new CollectorConnectionChangedError();
    }
    if (!connection) throw new Error("Select a retained conversation connection.");
    return connection;
  } finally { store.close(); }
}

export async function uploadConversationPage(connection: CollectorConnection, input: { query?: string; range?: string; offset?: number; recentOnly?: boolean; refresh?: boolean; signal?: AbortSignal }) {
  const { source } = connection;
  const key = JSON.stringify(source);
  if (input.refresh) {
    inventories.delete(key);
    recentInventories.delete(key);
  }
  const full = inventories.get(key);
  if (input.recentOnly && source.source === "codex" && source.acquisition === "files" && source.available && source.capabilities.history &&
    !input.query?.trim() && (input.range ?? "all") === "all" && !(full && full.expires > Date.now())) {
    const prior = recentInventories.get(key);
    const inventory = await listRecentCodexSessions(source, (input.offset ?? 0) + NATIVE_UPLOAD_PAGE_SIZE + 1,
      prior && prior.expires > Date.now() ? prior.inventory : undefined, input.signal);
    input.signal?.throwIfAborted();
    recentInventories.delete(key);
    recentInventories.set(key, { expires: Date.now() + 15_000, inventory });
    if (recentInventories.size > 8) recentInventories.delete(recentInventories.keys().next().value!);
    const page = nativeUploadConversationPage(connection, inventory.items, input);
    return { ...page, total: inventory.nextIndex === inventory.ranked.length ? page.total : null };
  }
  const inventory = await cachedInventory(connection, input.refresh ?? false, input.signal);
  input.signal?.throwIfAborted();
  return nativeUploadConversationPage(connection, inventory, input);
}

/** Frozen CLI input, scoped to the actual retained source; no transcript bytes. */
export async function saveUploadSelection(directory: string, connection: CollectorConnection, sessionKeys: string[]) {
  const key = JSON.stringify(connection.source);
  const knownPaths = new Map<string, string>();
  if (connection.source.source === "codex" && connection.source.acquisition === "files") {
    for (const items of [inventories.get(key)?.sessions, recentInventories.get(key)?.inventory.items]) {
      for (const item of items ?? []) if (!item.issue) knownPaths.set(nativeSessionSelectionKey(item), item.path);
    }
  }
  const selection = await validateNativeUploadSelection(connection.source, { sourceInstanceId: connection.source.instanceId, sessionKeys }, knownPaths);
  const text = JSON.stringify(selection);
  const folder = join(directory, "upload-selections");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `${createHash("sha256").update(text).digest("hex")}.json`);
  try { await writeFile(file, text, { mode: 0o600, flag: "wx" }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  return file;
}
