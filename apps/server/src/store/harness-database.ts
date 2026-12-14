import path from "node:path";
import { openStorageDatabase } from "@openpond/persistence";

// These independent stores have no startup recovery work. Keep one connection
// per owner, including across transactions, and never open a file on shutdown.
export function createHarnessDatabase(home: string, name: string, schema: string) {
  let connection: ReturnType<typeof openStorageDatabase> | undefined;
  let closed = false;

  function database() {
    if (closed) throw new Error("Harness database is closed.");
    if (connection) return connection;
    const db = openStorageDatabase(path.join(home, "library", "harnesses", name));
    try {
      db.exec(schema);
      connection = db;
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  return {
    exec(sql: string) { database().exec(sql); },
    prepare(sql: string) { return database().prepare(sql); },
    close() {
      closed = true;
      connection?.close();
      connection = undefined;
    },
  };
}
