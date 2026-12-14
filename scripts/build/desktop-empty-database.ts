import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";

// Generate from the real migration chain in a private, disposable directory.
// Never copy the operator's database or start providers during packaging.
export async function desktopEmptyDatabase(): Promise<string> {
  const { SqliteStoreCore } = await import("../../apps/server/src/store/store-core.ts");
  const { CURRENT_SQLITE_SCHEMA_VERSION } = await import("../../apps/server/src/store/store-schema.ts");
  const home = await mkdtemp(path.join(tmpdir(), "openpond-schema-"));
  try {
    const store = new SqliteStoreCore(home);
    try {
      await store.recentTurns(1);
    } finally {
      await store.close();
    }
    const db = new DatabaseSync(store.storePath, { readOnly: true });
    try {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== CURRENT_SQLITE_SCHEMA_VERSION ||
          db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
        throw new Error("Invalid packaged SQLite schema.");
      }
      // FTS shadow tables contain SQLite's own indexing metadata even when
      // empty. Check their public virtual tables and all application tables.
      for (const row of db.prepare("PRAGMA main.table_list").all()) {
        if (row.type === "shadow" || row.type === "view" || row.name === "sqlite_schema") continue;
        const name = String(row.name).replaceAll('"', '""');
        if (db.prepare(`SELECT 1 FROM "${name}" LIMIT 1`).get()) {
          throw new Error(`Refusing to package rows in ${name}.`);
        }
      }
    } finally {
      db.close();
    }
    return gzipSync(await readFile(store.storePath)).toString("base64");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
