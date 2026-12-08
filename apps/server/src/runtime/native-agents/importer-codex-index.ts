import type { CollectorStore, NativeSession } from "@openpond/evals/native-conversations";
import { z } from "zod";

const ROW_LIMIT = 4_096;
const BYTE_LIMIT = 4 * 1024 * 1024;
const INDEX_LIMIT = 4;
const MAX_AGE = 7 * 24 * 60 * 60 * 1_000;

const rowsSchema = z.array(z.object({
  nativeSessionId: z.string(),
  sourceInstanceId: z.string(),
  path: z.string(),
  title: z.string(),
  cwd: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  storageRevision: z.string(),
})).max(ROW_LIMIT);

export interface CodexPickerMetadata {
  rows: Map<string, NativeSession>;
  original: string | null;
}

function prepareIndex(store: CollectorStore) {
  store.database.exec(`CREATE TABLE IF NOT EXISTS desktop_codex_picker_v1 (
    scope TEXT PRIMARY KEY, saved_at INTEGER NOT NULL, payload TEXT NOT NULL
  )`);
}

export function readCodexPickerMetadata(store: CollectorStore, scope: string): CodexPickerMetadata {
  try {
    prepareIndex(store);
    const row = store.database.prepare(`SELECT payload FROM desktop_codex_picker_v1
      WHERE scope=? AND saved_at>=? AND length(CAST(payload AS BLOB))<=?`).get(scope, Date.now() - MAX_AGE, BYTE_LIMIT);
    if (typeof row?.payload === "string") {
      const rows = rowsSchema.parse(JSON.parse(row.payload));
      return { rows: new Map(rows.map(row => [row.path, row])), original: row.payload };
    }
  } catch {
    // A cache read cannot make an available conversation source unavailable.
  }
  return { rows: new Map(), original: null };
}

export function rememberCodexPickerMetadata(store: CollectorStore, scope: string, metadata: CodexPickerMetadata) {
  const rows = [...metadata.rows.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path))
    .slice(0, ROW_LIMIT);
  const payload = JSON.stringify(rows);
  if (payload === metadata.original || Buffer.byteLength(payload) > BYTE_LIMIT) return;
  try {
    prepareIndex(store);
    const savedAt = Date.now();
    store.database.exec("BEGIN IMMEDIATE");
    try {
      store.database.prepare(`INSERT INTO desktop_codex_picker_v1 VALUES (?, ?, ?)
        ON CONFLICT(scope) DO UPDATE SET saved_at=excluded.saved_at,payload=excluded.payload`).run(scope, savedAt, payload);
      store.database.prepare(`DELETE FROM desktop_codex_picker_v1 WHERE saved_at<? OR scope IN (
        SELECT scope FROM desktop_codex_picker_v1 ORDER BY saved_at DESC, scope LIMIT -1 OFFSET ?
      )`).run(savedAt - MAX_AGE, INDEX_LIMIT);
      store.database.exec("COMMIT");
    } catch (error) {
      store.database.exec("ROLLBACK");
      throw error;
    }
  } catch {
    // A busy or damaged cache must not fail a successfully authorized read.
  }
}
