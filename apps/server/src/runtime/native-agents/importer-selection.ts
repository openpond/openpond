import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { CollectorStore, nativeUploadInventory, nativeUploadConversationPage, validateNativeUploadSelection, type CollectorConnection, type NativeSession } from "@openpond/evals/native-conversations";

// A pending scan belongs to its request. Only complete metadata is reusable.
const inventories = new Map<string, { expires: number; sessions: NativeSession[] }>();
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

export async function retainedUploadConnection(directory: string, id?: string) {
  const store = await CollectorStore.open(directory);
  try {
    const connection = store.connections().find(item => item.id === id);
    if (!connection) throw new Error("Select a retained conversation connection.");
    return connection;
  } finally { store.close(); }
}

export async function uploadConversationPage(connection: CollectorConnection, input: { query?: string; range?: string; offset?: number; refresh?: boolean; signal?: AbortSignal }) {
  const inventory = await cachedInventory(connection, input.refresh ?? false, input.signal);
  input.signal?.throwIfAborted();
  return nativeUploadConversationPage(connection, inventory, input);
}

/** Frozen CLI input, scoped to the actual retained source; no transcript bytes. */
export async function saveUploadSelection(directory: string, connection: CollectorConnection, sessionKeys: string[]) {
  const selection = await validateNativeUploadSelection(connection.source, { sourceInstanceId: connection.source.instanceId, sessionKeys });
  const text = JSON.stringify(selection);
  const folder = join(directory, "upload-selections");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `${createHash("sha256").update(text).digest("hex")}.json`);
  try { await writeFile(file, text, { mode: 0o600, flag: "wx" }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  return file;
}
