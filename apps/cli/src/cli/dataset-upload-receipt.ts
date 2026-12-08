import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { getLocalRecord, putLocalRecord, resolveOpenPondHome } from "@openpond/persistence";

type Upload = {
  apiOrigin: string;
  teamId: string;
  operationId: string;
  directory: string;
  requestedProjectId: string | null;
  expectedRevision: number;
  datasetId: string;
  sourceHash: string;
  workspaceHash: string;
  packageHash: string;
};

type Receipt = {
  revision: number;
  originProjectId?: string;
  publication: { tasksetId: string } | null;
};

// Retain only identity and hashes. Never place private paths in an upload body.
export async function beginDatasetUpload(input: Upload, credential: string) {
  const home = resolveOpenPondHome();
  const key = createHash("sha256").update(JSON.stringify([input.apiOrigin, input.teamId, input.operationId, credential])).digest("hex");
  const request = { ...input, directory: await realpath(input.directory) };
  const table = "dataset_upload_receipts";
  const read = () => getLocalRecord<{ request: Upload; revision?: number }>(home, table, key);
  const prior = read();
  if (prior && JSON.stringify(prior.value.request) !== JSON.stringify(request))
    throw new Error("This upload operation already belongs to another source or destination. Restore the original request to retry it.");
  if (!prior) putLocalRecord(home, table, key, { request, state: "pending" }, null);
  return (receipt: Receipt) => {
    const current = read();
    if ((current?.value.revision ?? 0) >= receipt.revision) return;
    putLocalRecord(home, table, key, {
      request, revision: receipt.revision, originProjectId: receipt.originProjectId ?? null,
      state: receipt.publication ? "published" : "saved",
      tasksetId: receipt.publication?.tasksetId ?? null,
    }, current?.revision ?? null);
  };
}
