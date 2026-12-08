import { useQueryClient } from "@tanstack/react-query";
import { hostedModelScope } from "../../lib/hosted-model-scope";
import { useProjectResourceLink } from "../../hooks/useProjectResourceLink";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { ModelProjectPageHeader } from "./ModelProjectPageHeader";
import { isBenchmarkCollectionRoute, modelsLocation, type ModelsRoute } from "./models-route";
import { HostedEvaluationWorkspace } from "./workspace/HostedEvaluationWorkspace";
import { LocalBenchmarkDrafts } from "./workspace/LocalBenchmarkDrafts";
import type { LabsRouteProps } from "./labs-route-types";

type Props = Pick<LabsRouteProps, "account" | "resourceSessions" | "onOpenResourceChat" |
  "onOpenRunConversation" | "onEvaluationSidebarControl"> & {
  profileView: Pick<LabsRouteProps["profileView"], "connection" | "onPayload" | "onToast">;
  workspaceId: string | null;
  workspaceKey: string;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  onResourceName: (name: string | null) => void;
};

export function WorkspaceInventoryRoute({
  account, resourceSessions, onOpenResourceChat, onOpenRunConversation, onEvaluationSidebarControl,
  profileView, workspaceId, workspaceKey, route: requestedRoute, navigate, onResourceName,
}: Props) {
  const queries = useQueryClient();
  const linkProjectResource = useProjectResourceLink();
  const { projectKey } = useProjectMemberships();
  const route = requestedRoute.projectId === undefined && projectKey?.startsWith("training:")
    ? { ...requestedRoute, projectId: projectKey.slice("training:".length) }
    : requestedRoute;
  const actorId = account?.profile?.id ?? null;
  const syncConnection = account?.state === "signed_in" ? profileView.connection : null;
  const showLocalDrafts = isBenchmarkCollectionRoute({ ...route, projectId: null });
  const localDrafts = showLocalDrafts ? <LocalBenchmarkDrafts
    sessions={resourceSessions}
    search={route.query}
    workspace={hostedModelScope(account, workspaceId)}
    onOpen={onOpenResourceChat}
    onOpenHosted={id => navigate(modelsLocation("experiments", null, {
      area: route.area, collection: "drafts", resourceId: id, executionLocation: "hosted", projectId: null,
    }))}
    onSync={syncConnection ? async (sessionId, scopeId, revision) => {
      try {
        const [{ chatResourceRequest }, { api }] = await Promise.all([
          import("../../api/chat-resource-api"), import("../../api"),
        ]);
        const synced = await chatResourceRequest<{ id: string }>(syncConnection, "dataset", {
          action: "context_sync_draft", payload: { sessionId, scopeId, expectedRevision: revision },
        });
        await linkProjectResource({ kind: "benchmark", location: "hosted", id: synced.id });
        void queries.invalidateQueries({
          predicate: query => query.queryKey[0] === "unified-experiments" && query.queryKey[2] === "drafts",
        });
        profileView.onPayload(await api.bootstrap(syncConnection));
        profileView.onToast?.("Benchmark synced as a private workspace draft.", "success");
      } catch (error) {
        profileView.onToast?.(error instanceof Error ? error.message : String(error), "error");
      }
    } : undefined}
  /> : null;

  if (showLocalDrafts && (!workspaceId || !actorId)) {
    return <section className="evaluation-workspace">
      <ModelProjectPageHeader title="Benchmarks" />
      {localDrafts}
    </section>;
  }

  return <>
    <HostedEvaluationWorkspace
      key={workspaceKey}
      connection={profileView.connection}
      teamId={workspaceId}
      actorId={actorId}
      accountKey={`${account?.apiBaseUrl ?? ""}:${account?.activeProfile?.handle ?? ""}`}
      apiBaseUrl={account?.apiBaseUrl}
      webBaseUrl={account?.baseUrl}
      route={route}
      onNavigate={navigate}
      onResourceName={onResourceName}
      onSidebarControl={onEvaluationSidebarControl}
      onLocalDatasets={() => navigate(modelsLocation("tasksets"))}
      onOpenWork={onOpenRunConversation}
    />
    {localDrafts}
  </>;
}
