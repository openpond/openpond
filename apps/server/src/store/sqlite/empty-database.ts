import { assertStorageAncestors } from "@openpond/persistence";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { link, lstat, open, unlink } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

// Supplied only by desktop packaging. Development and upgrades run the
// ordinary migrations. The caller holds the schema lock for this home.
declare const __OPENPOND_EMPTY_DATABASE__: string;

export async function installEmptyDatabase(file: string): Promise<void> {
  if (typeof __OPENPOND_EMPTY_DATABASE__ !== "string") return;
  assertStorageAncestors(path.dirname(file));
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    try {
      await lstat(file + suffix);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  // Publish a fully written file without ever replacing an existing database,
  // even if another writer created one since the initial check.
  const temporary = file + "." + randomUUID() + ".tmp";
  const handle = await open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(gunzipSync(Buffer.from(__OPENPOND_EMPTY_DATABASE__, "base64")));
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, file);
    } catch (error) {
      // Filesystems without hard links can still use normal SQLite creation.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "ENOTSUP" && code !== "EPERM" && code !== "ENOSYS") throw error;
    }
  } finally {
    await unlink(temporary);
  }
}
