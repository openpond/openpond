import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  CollectorStore, listRecentCodexSessions, NATIVE_UPLOAD_PAGE_SIZE, nativeSessionSelectionKey,
  nativeUploadInventory, nativeUploadConversationPage, validateNativeUploadSelection,
  type CodexRecentInventory, type CollectorConnection, type NativeSession,
} from "@openpond/evals/native-conversations";
import { readCodexPickerMetadata, rememberCodexPickerMetadata, type CodexPickerMetadata } from "./importer-codex-index.js";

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
function pickerScope(connection: CollectorConnection) {
  return createHash("sha256").update(JSON.stringify(connectionAuthority(connection))).digest("hex");
}

async function cachedInventory(connection: CollectorConnection, key: string, refresh: boolean, signal?: AbortSignal, codexMetadata?: Map<string, NativeSession>) {
  signal?.throwIfAborted();
  const prior = inventories.get(key);
  if (!refresh && prior && prior.expires > Date.now()) return prior.sessions;
  inventories.delete(key);
  const sessions = await nativeUploadInventory(connection.source, { includeStorageRevision: false, signal, codexMetadata });
  signal?.throwIfAborted();
  if (codexMetadata) {
    const inspectedPaths = new Set(sessions.filter(item => codexMetadata.get(item.path) === item).map(item => item.path));
    for (const path of codexMetadata.keys()) if (!inspectedPaths.has(path)) codexMetadata.delete(path);
  }
  inventories.set(key, { expires: Date.now() + 15_000, sessions });
  if (inventories.size > 8) inventories.delete(inventories.keys().next().value!);
  return sessions;
}

async function withRetainedUploadConnection<T>(directory: string, id: string | undefined, read: (connection: CollectorConnection, store: CollectorStore) => T, snapshot?: CollectorConnection) {
  const store = await CollectorStore.open(directory);
  try {
    const connection = store.connections().find(item => item.id === id);
    if (snapshot && (!connection || !isDeepStrictEqual(connectionAuthority(connection), connectionAuthority(snapshot)))) {
      throw new CollectorConnectionChangedError();
    }
    if (!connection) throw new Error("Select a retained conversation connection.");
    return read(connection, store);
  } finally { store.close(); }
}

export function retainedUploadConnection(directory: string, id?: string) {
  return withRetainedUploadConnection(directory, id, connection => connection);
}

export function readUploadPicker(directory: string, id?: string) {
  return withRetainedUploadConnection(directory, id, (connection, store) => ({
    connection,
    metadata: connection.source.source === "codex" && connection.source.acquisition === "files"
      ? readCodexPickerMetadata(store, pickerScope(connection)) : undefined,
  }));
}

export function finishUploadPicker(directory: string, snapshot: CollectorConnection, metadata: CodexPickerMetadata | undefined) {
  return withRetainedUploadConnection(directory, snapshot.id, (connection, store) => {
    if (metadata) rememberCodexPickerMetadata(store, pickerScope(connection), metadata);
  }, snapshot);
}

export async function uploadConversationPage(connection: CollectorConnection, input: { query?: string; range?: string; offset?: number; recentOnly?: boolean; refresh?: boolean; signal?: AbortSignal; metadata?: CodexPickerMetadata }) {
  const { source } = connection;
  const key = pickerScope(connection);
  if (input.refresh) {
    inventories.delete(key);
    recentInventories.delete(key);
  }
  const full = inventories.get(key);
  if (input.recentOnly && source.source === "codex" && source.acquisition === "files" && source.available && source.capabilities.history &&
    !input.query?.trim() && (input.range ?? "all") === "all" && !(full && full.expires > Date.now())) {
    const prior = recentInventories.get(key);
    const inventory = await listRecentCodexSessions(source, (input.offset ?? 0) + NATIVE_UPLOAD_PAGE_SIZE + 1,
      prior && prior.expires > Date.now() ? prior.inventory : undefined, input.signal, input.metadata?.rows);
    input.signal?.throwIfAborted();
    recentInventories.delete(key);
    recentInventories.set(key, { expires: Date.now() + 15_000, inventory });
    if (recentInventories.size > 8) recentInventories.delete(recentInventories.keys().next().value!);
    const page = nativeUploadConversationPage(connection, inventory.items, input);
    return { ...page, total: inventory.nextIndex === inventory.ranked.length ? page.total : null };
  }
  const inventory = await cachedInventory(connection, key, input.refresh ?? false, input.signal, input.metadata?.rows);
  input.signal?.throwIfAborted();
  return nativeUploadConversationPage(connection, inventory, input);
}

/** Frozen CLI input, scoped to the actual retained source; no transcript bytes. */
export async function saveUploadSelection(directory: string, connection: CollectorConnection, sessionKeys: string[]) {
  const key = pickerScope(connection);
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
