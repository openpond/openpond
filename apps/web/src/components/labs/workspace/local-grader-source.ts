import { contentHash, sha256 } from "@openpond/harness/common";
import { chatResourceRequest } from "../../../api/chat-resource-api";
import type { ClientConnection } from "../../../api";
import type { WorkspaceReadOnlySource } from "../../workspace-diff/workspace-source-context";
import { connectionQueryScope } from "../../../lib/query-scope";
import type { WorkspaceApi } from "./workspace-api";

export type LocalGraderSourceReference = {
  datasetId: string;
  revision: number;
  graderId: string;
  configurationHash: string;
};

type LocalGraderInspection = {
  dataset: { id: string; revision: number };
  grader: Record<string, unknown>;
  files: { path: string; content: string; contentHash: string; truncated: boolean }[];
  fixtures: { total: number; items: { id: string; label: string; expectedPassed?: boolean }[] };
};

export async function readLocalGraderInspection(connection: ClientConnection, reference: LocalGraderSourceReference, signal?: AbortSignal) {
  const result = await chatResourceRequest<LocalGraderInspection>(connection, "dataset", {
    action: "read_grader", id: reference.datasetId, expectedRevision: reference.revision,
    payload: { graderId: reference.graderId, view: "inspection", limit: 20 },
  }, signal);
  if (result.dataset.id !== reference.datasetId || result.dataset.revision !== reference.revision ||
      result.grader.id !== reference.graderId || contentHash(result.grader) !== reference.configurationHash) {
    throw new Error("The saved definition differs from the selected grader revision.");
  }
  const entryPoint = result.grader.kind === "custom_verifier" && typeof result.grader.module === "string" ? result.grader.module : null;
  const file = entryPoint ? result.files.find(candidate => candidate.path === entryPoint) : undefined;
  if (file && !file.truncated && sha256(file.content) !== file.contentHash) {
    throw new Error("The verifier bytes differ from the saved grader source.");
  }
  const source: WorkspaceReadOnlySource | null = file && !file.truncated ? {
    kind: "local-grader", owner: JSON.stringify([reference.datasetId, reference.graderId]),
    revision: `${reference.revision}:${reference.configurationHash}`, path: file.path, content: file.content,
  } : null;
  return { ...result, entryPoint, file, source };
}

export function localGraderInspectionQuery(api: WorkspaceApi, reference: LocalGraderSourceReference | null) {
  return {
    queryKey: ["local-grader-inspection", connectionQueryScope(api.connection), api.accountKey, api.actorId, reference],
    queryFn: ({ signal }: { signal: AbortSignal }) => readLocalGraderInspection(api.connection, reference!, signal),
    staleTime: 30_000,
  };
}
