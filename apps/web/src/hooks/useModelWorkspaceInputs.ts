import { queryOptions, useQuery } from "@tanstack/react-query";
import { ChatContextSelectionSchema, ChatResourceSummarySchema, type ChatContextTarget } from "@openpond/contracts";
import { z } from "zod";
import { TasksetCatalogReleaseRefSchema } from "openpond-sdk/taskset-catalog";
import type { ClientConnection } from "../api";
import { chatResourceRequest } from "../api/chat-resource-api";
import { readProjectEvidence } from "../components/labs/workspace/result-reads";
import { modelsLocation } from "../components/labs/models-route";
import { connectionQueryScope } from "../lib/query-scope";
import type { RelatedWorkspaceView, WorkspaceDatasetIdentity } from "../components/labs/workspace/workspace-relations";

const InputSources = z.object({
  sources: z.array(z.object({
    role: z.string(),
    name: z.string(),
    dataset: ChatResourceSummarySchema.optional(),
    release: TasksetCatalogReleaseRefSchema.optional(),
  })),
});

export function modelWorkspaceInputsQuery({
  connection, owner, target, teamId, actorId, background = false,
}: {
  connection: ClientConnection | null;
  owner: string;
  background?: boolean;
  target?: ChatContextTarget | null;
  teamId?: string | null;
  actorId?: string | null;
}) {
  return queryOptions({
    queryKey: ["desktop-model-workspace-inputs", connectionQueryScope(connection), owner, teamId, actorId, target],
    enabled: Boolean(connection && target?.kind === "model"),
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const response = InputSources.parse(await readProjectEvidence(() => chatResourceRequest(connection!, "dataset", {
        action: "context_inputs", payload: { target },
      }, signal), signal, !background));
      const inputs = await Promise.all(response.sources.map(async input => {
        const dataset = input.dataset;
        if (!dataset || dataset.location !== "local" || !dataset.contentHash) return { input, graders: [] };
        const result = await readProjectEvidence(() => chatResourceRequest<{ selection: unknown }>(connection!, "dataset", {
          action: "context_resolve",
          payload: { target: { kind: "dataset", id: dataset.id, revision: dataset.revision, location: "local" } },
        }, signal), signal, !background).catch(() => {
          signal.throwIfAborted();
          return null;
        });
        const resolved = ChatContextSelectionSchema.safeParse(result?.selection).data;
        return { input, graders: resolved?.dataset?.contentHash === dataset.contentHash ? resolved.graders ?? [] : [] };
      }));
      return modelInputViews(inputs, teamId, actorId, target);
    },
  });
}

function modelInputViews(inputs: {
  input: z.infer<typeof InputSources>["sources"][number];
  graders: NonNullable<z.infer<typeof ChatContextSelectionSchema>["graders"]>;
}[], teamId: string | null | undefined, actorId: string | null | undefined, target?: ChatContextTarget | null): RelatedWorkspaceView[] {
  return inputs.flatMap(({ input, graders }) => {
    const role = input.role === "training" ? "Training" : input.role === "evaluation" ? "Evaluation" : input.role;
    if (input.release && target?.location === "cloud" && target.teamId === teamId && actorId) {
      const dataset: WorkspaceDatasetIdentity = { ...input.release, location: "hosted" };
      return [{ label: `${role} dataset (r${dataset.revision})`, dataset,
        route: modelsLocation("datasets", null, { area: "console", resourceId: dataset.id,
          revision: dataset.revision, contentHash: dataset.contentHash, executionLocation: "hosted", detailTab: "tasks", datasetKind: "release" }) }];
    }
    const source = input.dataset;
    if (!source?.contentHash || (source.location === "cloud"
      ? !actorId || source.owner?.teamId !== teamId || source.owner?.actorId !== actorId
      : source.location !== "local")) return [];
    const dataset: WorkspaceDatasetIdentity = {
      id: source.id, revision: source.revision, contentHash: source.contentHash,
      location: source.location === "cloud" ? "hosted" : "local",
    };
    return [{
      label: `${role} dataset – ${source.name} (r${source.revision})`,
      dataset,
      route: modelsLocation("datasets", null, {
        area: "console", resourceId: dataset.id, revision: dataset.revision, contentHash: dataset.contentHash,
        executionLocation: dataset.location, detailTab: "tasks",
        ...(dataset.location === "hosted" ? { datasetKind: "release" as const } : {}),
      }),
    }, ...graders.flatMap(grader =>
      grader.datasetId === dataset.id && grader.datasetRevision === dataset.revision && grader.contentHash
        ? [{ label: `${role} grader – ${grader.name}`, dataset, route: modelsLocation("graders", null, {
          area: "console", resourceId: grader.id, revision: grader.revision, contentHash: grader.contentHash,
          detailTab: "overview", executionLocation: dataset.location,
        }) }] : [],
    )];
  });
}

export function useModelWorkspaceInputs(input: Parameters<typeof modelWorkspaceInputsQuery>[0]): RelatedWorkspaceView[] {
  const query = useQuery(modelWorkspaceInputsQuery(input));
  return query.isSuccess ? query.data : [];
}
