import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { projectResourceIdentity, type ProjectMembershipResource, type Session, type TrainingNavigationResponse } from "@openpond/contracts";
import { DatasetWorkspaceListSchema } from "openpond-sdk/dataset-workspaces";
import { TasksetCatalogPageSchema } from "openpond-sdk/taskset-catalog";
import type { ExperimentDraftPage } from "openpond-sdk/training";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { sessionBenchmarkDraft } from "../../lib/session-benchmark";
import type { hostedModelScope } from "../../lib/hosted-model-scope";
import type { HostedModelProjectCatalog } from "../../hooks/hosted-model-project-types";
import { hostedExperimentCatalogQuery, localExperimentCatalogQuery } from "../labs/workspace/experiment-catalog-queries";
import { experimentDraftApi } from "../labs/workspace/experiment-draft-api";
import { LocalLearningCatalogSchema } from "../labs/workspace/local-learning-catalog";
import type { HostedGraderCatalog } from "../labs/workspace/UnifiedGraderCollection";
import { createWorkspaceApi, type Inventory } from "../labs/workspace/workspace-api";
import { catalogAccessDenied, catalogStatus } from "../labs/workspace/workspace-transport";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";

export type ProjectResourceCatalogScope = {
  teamId: string | null;
  actorId: string | null;
  accountKey: string;
  models: TrainingNavigationResponse["projects"];
};
export type ProjectResourceKind = ProjectMembershipResource["kind"];

export const projectResourceKinds = [
  { value: "model", label: "Models" },
  { value: "benchmark", label: "Benchmarks" },
  { value: "dataset", label: "Datasets" },
  { value: "grader", label: "Graders" },
] as const;

export const projectResourceKey = projectResourceIdentity;

export function localProjectBenchmarkResources(sessions: readonly Session[], workspace: ReturnType<typeof hostedModelScope>): ProjectMembershipResource[] {
  return sessions.flatMap(session => {
    const scope = sessionBenchmarkDraft(session, workspace);
    return scope?.draft ? [{ kind: "benchmark" as const, location: "local" as const, id: scope.draft.id, label: scope.name }] : [];
  });
}

export function useProjectResourceCatalog({
  connection, scope, kind, search, sessions, workspace, trainingProjectKey,
}: {
  connection: ClientConnection;
  scope: ProjectResourceCatalogScope;
  kind: ProjectResourceKind;
  search: string;
  sessions: readonly Session[];
  workspace: ReturnType<typeof hostedModelScope>;
  trainingProjectKey?: string;
}) {
  const apiScope = { teamId: scope.teamId ?? "local", actorId: scope.actorId, accountKey: scope.accountKey, projectId: null };
  const local = createWorkspaceApi(connection, { ...apiScope, executionLocation: "local" });
  const hosted = scope.teamId && scope.actorId && !trainingProjectKey ? createWorkspaceApi(connection, apiScope) : null;
  const queryPrefix = ["project-resource-catalog", connectionQueryScope(connection)] as const;
  const membership = useProjectMemberships();
  const hostedAvailable = useInfiniteQuery({
    queryKey: [...queryPrefix, "training-available", membership.owner, trainingProjectKey, kind, search],
    enabled: Boolean(trainingProjectKey && scope.teamId && scope.actorId),
    initialPageParam: undefined as string | undefined, retry: false,
    getNextPageParam: (page: Awaited<ReturnType<typeof membership.availableHostedResources>>, _pages, _cursor, seen) =>
      page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: ({ signal, pageParam }) => membership.availableHostedResources(trainingProjectKey!, kind, search || undefined, pageParam, signal),
  });
  const forceModels = useRef(false);
  const hostedModels = useQuery({
    queryKey: [...queryPrefix, "models", hosted?.key],
    enabled: Boolean(hosted && kind === "model"),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const force = forceModels.current;
      forceModels.current = false;
      const catalog = await apiFetch<HostedModelProjectCatalog>(connection, `/v1/training/hosted-model-projects${force ? "?refresh=true" : ""}`, { signal });
      if (catalog.teamId !== scope.teamId) throw new Error("The Models catalog belongs to a different workspace.");
      return catalog;
    },
  });
  const learning = useQuery({
    queryKey: [...queryPrefix, "localLearning", local.key],
    enabled: kind === "dataset" || kind === "grader",
    queryFn: async ({ signal }) => LocalLearningCatalogSchema.parse(await local.localDatasets("list", { view: "catalog" }, undefined, signal)),
  });
  const hasSearch = search.length > 0;
  const localBenchmarks = useInfiniteQuery({
    ...localExperimentCatalogQuery(local, { search }),
    queryKey: [...queryPrefix, "localExperiments", local.key, search],
    enabled: kind === "benchmark",
  });
  const hostedBenchmarks = useInfiniteQuery({
    ...hostedExperimentCatalogQuery(hosted ?? local, { search }),
    enabled: Boolean(hosted && kind === "benchmark"),
    queryKey: [...queryPrefix, "experiments", hosted?.key, search],
  });
  const drafts = useInfiniteQuery({
    queryKey: [...queryPrefix, "drafts", hosted?.key, search],
    enabled: Boolean(hosted && kind === "benchmark"),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: ExperimentDraftPage) => page.nextCursor ?? undefined,
    queryFn: ({ signal, pageParam }) => experimentDraftApi(hosted!, signal).list({
      ...(hasSearch ? { search } : {}), ...(pageParam ? { cursor: pageParam } : {}),
    }),
  });
  const datasets = useInfiniteQuery({
    queryKey: [...queryPrefix, "datasets", hosted?.key, search],
    structuralSharing: false,
    enabled: Boolean(hosted && kind === "dataset"),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: Inventory["datasets"], _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: ({ signal, pageParam }) => hosted!.readCatalog<Inventory["datasets"]>("datasets", {
      cursor: pageParam, search: search || undefined, sort: "name",
    }, signal, DatasetWorkspaceListSchema.parse),
  });
  const releases = useInfiniteQuery({
    queryKey: [...queryPrefix, "releasedDatasets", hosted?.key, search],
    structuralSharing: false,
    enabled: Boolean(hosted && kind === "dataset"),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: Inventory["releasedDatasets"], _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: ({ signal, pageParam }) => hosted!.readCatalog<Inventory["releasedDatasets"]>("catalogDatasets", {
      afterId: pageParam, search: search || undefined, sort: "name",
    }, signal, TasksetCatalogPageSchema.parse),
  });
  const graders = useInfiniteQuery({
    queryKey: [...queryPrefix, "graders", hosted?.key, search],
    structuralSharing: false,
    enabled: Boolean(hosted && kind === "grader"),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: HostedGraderCatalog, _pages, _cursor, seen) => page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
    queryFn: ({ signal, pageParam }) => hosted!.readCatalog<HostedGraderCatalog>("graderCatalog", {
      search, sort: "name", ...(pageParam ? { after: pageParam } : {}),
    }, signal),
  });

  function resource(location: ProjectMembershipResource["location"], id: string, label: string): ProjectMembershipResource {
    return { kind, location, id, label: label.trim().slice(0, 500) || id };
  }
  const localLearning = learning.isSuccess ? learning.data : [];
  const modelCatalog = catalogAccessDenied(hostedModels.error) ? undefined : hostedModels.data;
  const authored = catalogAccessDenied(datasets.error) ? [] : datasets.data?.pages.flatMap(page => page.datasets) ?? [];
  const authoredReleases = new Set(authored.flatMap(item => item.publication ? [item.publication.tasksetId] : []));
  const rows = kind === "model" ? [
    ...scope.models.filter(project => !project.hostedProjectId).map(project => resource("local", project.id, project.name)),
    ...(modelCatalog?.projects.filter(row => row.project.teamId === scope.teamId)
      .map(({ project }) => resource("hosted", project.id, project.name)) ?? []),
  ]
    : kind === "benchmark" ? [
      ...localProjectBenchmarkResources(sessions, workspace),
      ...(catalogAccessDenied(localBenchmarks.error) ? [] : localBenchmarks.data?.pages.flatMap(page => page.items.map(item =>
        resource("local", item.id, item.configuration.request.name ?? item.id))) ?? []),
      ...(catalogAccessDenied(hostedBenchmarks.error) ? [] : hostedBenchmarks.data?.pages.flatMap(page => page.items.map(item =>
        resource("hosted", item.summary.id, item.request.name ?? item.summary.id))) ?? []),
      ...(catalogAccessDenied(drafts.error) ? [] : drafts.data?.pages.flatMap(page => page.items.filter(item =>
        item.draft.operationType === "evaluate").map(item =>
          resource("hosted", item.id, item.draft.name))) ?? []),
    ] : kind === "dataset" ? [
      ...localLearning.map(item => resource("local", item.summary.id, item.summary.name)),
      ...authored.map(item => resource("hosted", item.id, item.name)),
      ...(catalogAccessDenied(releases.error) ? [] : releases.data?.pages.flatMap(page => page.items.filter(item =>
        !authoredReleases.has(item.id)).map(item => resource("hosted", item.id, item.name))) ?? []),
    ] : [
      ...localLearning.flatMap(item => item.graders.map(grader => resource("local", grader.id, grader.name))),
      ...(catalogAccessDenied(graders.error) ? [] : graders.data?.pages.flatMap(page => page.items.map(({ reward }) =>
        resource("hosted", reward.id, reward.name))) ?? []),
    ];

  const paged = [
    ...(trainingProjectKey && scope.teamId && scope.actorId ? [hostedAvailable] : []),
    ...(kind === "benchmark" ? [localBenchmarks, ...(hosted ? [drafts, hostedBenchmarks] : [])]
      : kind === "dataset" && hosted ? [datasets, releases] : kind === "grader" && hosted ? [graders] : []),
  ];
  const reads = [...paged, ...(kind === "dataset" || kind === "grader" ? [learning] : []),
    ...(kind === "model" && hosted ? [hostedModels] : [])];
  const snapshots = kind === "model" && modelCatalog ? [{ ...modelCatalog,
    updatedAt: modelCatalog.generatedAt, refreshing: Boolean(modelCatalog.refreshing),
  }] : kind === "benchmark" ? [catalogStatus(hostedBenchmarks.data?.pages[0])]
    : kind === "dataset" ? [catalogStatus(datasets.data?.pages[0]), catalogStatus(releases.data?.pages[0])]
      : [catalogStatus(graders.data?.pages[0])];
  const refreshOperations = kind === "benchmark" ? ["experiments"] : kind === "dataset" ? ["datasets", "catalogDatasets"]
    : kind === "grader" ? ["graderCatalog"] : [];

  return {
    resources: [...new Map([...rows, ...(catalogAccessDenied(hostedAvailable.error) ? []
      : hostedAvailable.data?.pages.flatMap(page => page.items) ?? [])].map(item => [projectResourceKey(item), item])).values()]
      .filter(item => !hasSearch || `${item.label} ${item.id}`.toLowerCase().includes(search.toLowerCase()))
      .sort((left, right) => (left.label ?? left.id).localeCompare(right.label ?? right.id)),
    loading: reads.some(query => query.isPending),
    fetching: reads.some(query => query.isFetching),
    snapshots,
    error: reads.find(query => query.error)?.error,
    refresh: () => {
      if (kind === "model" && hosted) forceModels.current = true;
      for (const operation of refreshOperations) hosted?.refreshCatalog(operation);
      return Promise.all(reads.map(query => query.refetch()));
    },
    more: paged.some(query => query.hasNextPage),
    loadingMore: paged.some(query => query.isFetchingNextPage),
    loadMore: () => Promise.all(paged.filter(query => query.hasNextPage).map(query => query.fetchNextPage())),
  };
}
