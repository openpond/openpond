import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import { contentHash } from "@openpond/harness";
import { getLocalRecord, PersistenceError, putLocalRecord, resolveOpenPondHome } from "@openpond/persistence";
import { OpenPondTrainingProjectClient, projectWriteFetch, type ProjectResourceKind } from "openpond-sdk/training-projects";

type LocalSource = { path: string; contentHash: string };
type ResourceReceipt = {
  kind: ProjectResourceKind;
  id: string;
  revision: number;
  contentHash: string;
  status: "saved" | "published";
};

type Submission = {
  apiOrigin: string;
  teamId: string;
  operation: string;
  operationId: string;
  requestHash: string;
  requestedProjectId: string | null;
  source: LocalSource;
  uploadedSource?: LocalSource;
  hosted?: { projectId: string | null; resources: ResourceReceipt[]; verified: boolean };
};

const receiptTable = "project_submission_receipts";
const projectHeader = "X-OpenPond-Project-Id";

function submissionReceiptKey(apiOrigin: string, teamId: string, apiKey: string, operation: string, operationId: string) {
  return contentHash([apiOrigin, teamId, apiKey, operation, operationId]);
}

export function retainedProjectSubmissionDestination(access: { baseUrl: string; teamId: string; apiKey: string }, operation: string, operationId: string) {
  const id = submissionReceiptKey(new URL(access.baseUrl).origin, access.teamId, access.apiKey, operation, operationId);
  return getLocalRecord<Submission>(resolveOpenPondHome(), receiptTable, id)?.value.requestedProjectId;
}

export async function readProjectSubmissionFile(path: string, maximumBytes: number) {
  const canonical = await realpath(path);
  if (basename(canonical).toLowerCase().startsWith(".env"))
    throw new Error("Choose a submission JSON file outside the environment configuration.");
  const metadata = await stat(canonical);
  if (!metadata.isFile() || metadata.size > maximumBytes)
    throw new Error("Provide a regular submission JSON file within the permitted size.");
  const bytes = await readFile(canonical);
  if (bytes.length > maximumBytes) throw new Error("The submission JSON exceeds the permitted size.");
  return {
    value: JSON.parse(bytes.toString("utf8")) as unknown,
    source: { path: canonical, contentHash: createHash("sha256").update(bytes).digest("hex") },
  };
}

export function projectSubmissionReceipts(options: {
  baseUrl: string;
  teamId: string;
  apiKey: string;
  fetch: typeof fetch;
}) {
  const { teamId, baseUrl } = options;
  const apiOrigin = new URL(baseUrl).origin;
  const home = resolveOpenPondHome();
  const projects = new OpenPondTrainingProjectClient(options);

  return (input: {
    operation: string;
    operationId: string;
    request: unknown;
    source: LocalSource;
    uploadedSource?: LocalSource;
    projectId?: string;
  }) => {
    const { operation, operationId } = input;
    const id = submissionReceiptKey(apiOrigin, teamId, options.apiKey, operation, operationId);
    const requestHash = contentHash(input.request);
    const requestedProjectId = input.projectId ?? null;

    function update(mutate: (prior: Submission | undefined) => Submission) {
      for (let attempt = 0; ; attempt++) {
        const prior = getLocalRecord<Submission>(home, receiptTable, id);
        const value = mutate(prior?.value);
        if (value === prior?.value) return value;
        try {
          putLocalRecord(home, receiptTable, id, value, prior?.revision ?? null);
          return value;
        } catch (error) {
          if (!(error instanceof PersistenceError) || error.issue.code !== "STATE_CONFLICT" || attempt >= 3) throw error;
        }
      }
    }

    const retained = update(prior => {
      if (prior && (prior.requestHash !== requestHash || prior.requestedProjectId !== requestedProjectId))
        throw new Error("This operation belongs to a different request or Project. Restore the original request and destination to retry it.");
      return prior ?? { apiOrigin, teamId, operation, operationId, requestHash, requestedProjectId,
        source: input.source, uploadedSource: input.uploadedSource };
    });

    let destination: string | undefined;
    const send: typeof fetch = async (url, init) => {
      const response = await options.fetch(url, init);
      if (response.ok) destination = response.headers.get(projectHeader) ?? undefined;
      return response;
    };
    const pinnedProject = retained.hosted?.projectId ?? input.projectId;

    function record(projectId: string | null, resources: ResourceReceipt[], verified: boolean) {
      update(prior => {
        const current = prior ?? retained;
        if (current.hosted && (contentHash(current.hosted.resources) !== contentHash(resources) ||
          (current.hosted.projectId && projectId && current.hosted.projectId !== projectId)))
          throw new Error("Hosted receipt differs from the retained operation.");
        return { ...current, hosted: {
          projectId: projectId ?? current.hosted?.projectId ?? null,
          resources,
          verified: verified || current.hosted?.verified === true,
        } };
      });
    }

    return {
      fetch: input.projectId ? projectWriteFetch({ baseUrl, projectId: input.projectId, fetch: send }) : send,
      async verify(resources: ResourceReceipt[], readDestination?: () => Promise<string | undefined>) {
        try {
          if (!resources.length) throw new Error("The hosted response did not include the submitted resource.");
          record(null, resources, false);
          const projectId = destination ?? pinnedProject ?? await readDestination?.();
          if (!projectId || (pinnedProject && pinnedProject !== projectId))
            throw new Error("The hosted response did not identify the selected Project.");
          record(projectId, resources, false);
          for (const resource of resources) {
            let cursor: string | undefined;
            do {
              const page = await projects.resources(projectId, { kind: resource.kind, search: resource.id.slice(0, 100), cursor, limit: 100 });
              if (page.items.some(item => item.resourceId === resource.id && item.revision >= resource.revision)) break;
              const next = page.nextCursor ?? undefined;
              if (!next || next === cursor) throw new Error("The Project does not list the returned resource.");
              cursor = next;
            } while (cursor);
          }
          record(projectId, resources, true);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "Project readback failed.";
          console.error(`Hosted submission ${operationId} returned a resource. Project receipt verification is pending. ${reason}`);
        }
      },
    };
  };
}
