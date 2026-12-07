type LayoutStorage = NonNullable<NonNullable<Window["openpond"]>["workspaceLayouts"]>;
type Row = { revision: number; value: string };

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("openpond.workspace.layouts", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("layouts");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = undefined; };
        db.onclose = () => { database = undefined; };
        resolve(db);
      };
    }).catch(error => { database = undefined; throw error; });
  }
  return database;
}

// Read the revision and commit the replacement in one transaction. Separate
// renderer processes may see localStorage changes at different times.
async function transact<T>(scope: string, mode: IDBTransactionMode,
  apply: (store: IDBObjectStore, key: string, row?: Row) => T): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const key = "v1:" + scope;
    const transaction = db.transaction("layouts", mode);
    const store = transaction.objectStore("layouts");
    const request = store.get(key);
    let result: T;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error("Workspace storage was interrupted"));
    request.onsuccess = () => {
      try { result = apply(store, key, request.result); }
      catch (error) { transaction.abort(); reject(error); }
    };
  });
}

export const browserLayoutStorage: LayoutStorage = {
  read: scope => transact(scope, "readonly", (_store, _key, row) => {
    if (row) return row;
    // Import the earlier browser format on first successful save. Leave the
    // original intact for downgrade, even when the import cannot be decoded.
    const prior = localStorage.getItem("openpond.workspace.layout.v1:" + scope);
    return prior === null ? null : { value: prior, revision: 0 };
  }),
  save: ({ scope, expected, value, preserve }) => transact(scope, "readwrite", (store, key, row) => {
    if ((row?.revision ?? null) !== expected) return null;
    if (row && preserve) store.put(row, key + ":damaged:" + crypto.randomUUID());
    const revision = (expected ?? 0) + 1;
    store.put({ revision, value }, key);
    return revision;
  }),
};
