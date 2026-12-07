import { contentHash } from "@openpond/harness";
import { getLocalRecord, PersistenceError, putLocalRecord, resolveOpenPondHome } from "@openpond/persistence";

type ImportSource = { path: string; contentHash: string; projectId?: string };

export function stagedDatasetImportSources(access: { baseUrl: string; teamId: string; apiKey: string }) {
  const home = resolveOpenPondHome();
  const table = "dataset_import_sources";
  const scope = [new URL(access.baseUrl).origin, access.teamId, access.apiKey];
  const key = (importId: string) => contentHash([...scope, importId]);
  const read = (importId: string) => getLocalRecord<ImportSource>(home, table, key(importId))?.value;
  return {
    read,
    retain(importId: string, source: ImportSource) {
      let prior = read(importId);
      if (!prior) {
        try {
          putLocalRecord(home, table, key(importId), source, null);
          return;
        } catch (error) {
          if (!(error instanceof PersistenceError) || error.issue.code !== "STATE_CONFLICT") throw error;
          prior = read(importId);
        }
      }
      if (contentHash(prior) !== contentHash(source))
        throw new Error("This import already belongs to a different source or Project. Restore its original inputs to retry.");
    },
  };
}
