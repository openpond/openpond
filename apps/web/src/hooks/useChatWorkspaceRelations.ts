import { useModelWorkspaceInputs } from "./useModelWorkspaceInputs";
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatContextSelectionSchema, ChatResourceSummarySchema, type Session, type TrainingNavigationResponse } from "@openpond/contracts";
import { z } from "zod";
import type { ClientConnection } from "../api";
import { chatResourceRequest } from "../api/chat-resource-api";
import { modelsLocation } from "../components/labs/models-route";
import type { RelatedWorkspaceView, WorkspaceDatasetIdentity } from "../components/labs/workspace/workspace-relations";

const Relations = z.object({
  focus: z.object({ dataset: ChatResourceSummarySchema.nullable(), experiment: ChatResourceSummarySchema.nullable() }),
  graders: z.array(ChatResourceSummarySchema),
});

export function useChatWorkspaceRelations({
  connection, owner, session, modelProjects, actorId, teamId, apiOrigin,
}: {
  connection: ClientConnection | null;
  owner: string;
  session: Session | null;
  modelProjects: TrainingNavigationResponse["projects"];
  actorId?: string | null;
  teamId?: string | null;
  apiOrigin?: string | null;
}): RelatedWorkspaceView[] {
  const sessionId = session?.id;
  const queryClient = useQueryClient();
  const relationQuery = useQuery({
    queryKey: ["desktop-chat-relations", owner, sessionId],
    enabled: Boolean(connection && sessionId),
    queryFn: async ({ signal }) => {
      const [related, binding] = await Promise.all([
        chatResourceRequest(connection!, "dataset", { action: "context", payload: { sessionId, focusOnly: true } }, signal),
        chatResourceRequest<{ selection: unknown }>(connection!, "dataset", { action: "context_selection", payload: { sessionId } }, signal),
      ]);
      return { ...Relations.parse(related), selection: binding.selection ? ChatContextSelectionSchema.parse(binding.selection) : null };
    },
  });
  useEffect(() => {
    const change = (event: Event) => {
      if (sessionId && (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId) {
        void queryClient.invalidateQueries({ queryKey: ["desktop-chat-relations", owner, sessionId] });
      }
    };
    window.addEventListener("openpond-resource-focus-changed", change);
    return () => window.removeEventListener("openpond-resource-focus-changed", change);
  }, [queryClient, owner, sessionId]);

  const exact = (resource: NonNullable<z.infer<typeof Relations>["focus"]["dataset"]>) =>
    resource.contentHash && (resource.location === "cloud"
      ? resource.owner?.teamId === teamId && resource.owner?.actorId === actorId
      : resource.location === "local");

  const links: RelatedWorkspaceView[] = [];
  const admittedRelations = relationQuery.isSuccess ? relationQuery.data : null;
  const dataset = admittedRelations?.selection?.dataset ?? admittedRelations?.focus.dataset;
  const datasetIdentity: WorkspaceDatasetIdentity | undefined = dataset?.contentHash && exact(dataset)
    ? { id: dataset.id, revision: dataset.revision, contentHash: dataset.contentHash,
      location: dataset.location === "cloud" ? "hosted" : "local" } : undefined;
  const labels = admittedRelations?.selection?.model;
  const role = dataset && labels?.trainingDataset?.id === dataset.id && labels.trainingDataset.revision === dataset.revision
    ? "Training dataset" : dataset && labels?.evaluationDataset?.id === dataset.id && labels.evaluationDataset.revision === dataset.revision
    ? "Evaluation dataset" : "Dataset";
  if (dataset && datasetIdentity) links.push({
    label: `${role} – ${dataset.name} (r${dataset.revision})`, dataset: datasetIdentity,
    route: modelsLocation("datasets", null, {
      area: "console", resourceId: dataset.id, detailTab: "tasks", revision: dataset.revision, contentHash: dataset.contentHash,
      executionLocation: dataset.location === "cloud" ? "hosted" : "local",
      ...(dataset.location === "cloud" ? { datasetKind: "release" as const } : {}),
    }),
  });
  for (const grader of admittedRelations?.selection?.graders ?? admittedRelations?.graders ?? []) {
    if (!exact(grader) || !datasetIdentity || grader.datasetId !== datasetIdentity.id || grader.datasetRevision !== datasetIdentity.revision) continue;
    links.push({
      label: `${grader.name} (r${grader.revision})`, dataset: datasetIdentity,
      route: modelsLocation("graders", null, {
        area: "console", resourceId: grader.id, detailTab: "overview", revision: grader.revision, contentHash: grader.contentHash,
        executionLocation: grader.location === "cloud" ? "hosted" : "local",
        ...(grader.location === "local" ? { sourceId: datasetIdentity.id } : {}),
      }),
    });
  }
  const selection = admittedRelations?.selection;
  const training = selection?.training;
  const target = selection?.target;
  const modelTarget = training?.location === "cloud"
    ? { kind: "model" as const, id: training.job.modelProjectId, location: "cloud" as const, teamId: training.owner.teamId, apiOrigin: training.apiOrigin }
    : training?.location === "local"
      ? { kind: "model" as const, id: training.modelId, location: "local" as const }
      : target?.kind === "model" ? target : null;
  const modelInputs = useModelWorkspaceInputs({ connection, owner,
    target: modelTarget?.location === "cloud" && (modelTarget.teamId !== teamId || modelTarget.apiOrigin !== apiOrigin) ? null : modelTarget,
    teamId, actorId,
  });
  const visibleModels = modelTarget ? modelProjects.filter(item => modelTarget.location === "local"
    ? item.id === modelTarget.id && !item.hostedProjectId
    : modelTarget.teamId === teamId && modelTarget.apiOrigin === apiOrigin && item.hostedProjectId === modelTarget.id &&
      item.teamId === teamId && item.apiOrigin === apiOrigin) : [];
  if (visibleModels.length === 1) {
    const model = visibleModels[0]!;
    links.push({ label: model.name, route: modelsLocation("models", model.id) });
  }
  if (target?.kind === "experiment" && target.storedDraft && target.location === "cloud" && target.teamId === teamId && target.apiOrigin === apiOrigin) {
    links.push({ label: "Saved benchmark draft", route: modelsLocation("experiments", null, {
      area: "console", collection: "drafts", resourceId: target.id, executionLocation: "hosted",
    }) });
  }
  const routeIdentity = (link: RelatedWorkspaceView) => JSON.stringify([
    link.route.page, link.route.resourceId, link.route.modelId, link.route.revision, link.route.contentHash, link.route.executionLocation,
  ]);
  const represented = new Set(modelInputs.map(routeIdentity));
  return [...modelInputs, ...links.filter(link => !represented.has(routeIdentity(link)))];
}
