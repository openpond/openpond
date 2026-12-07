import { useQueries } from "@tanstack/react-query";
import { LocalExperimentRecordSchema, projectResourceIdentity, type ChatContextTarget, type Session } from "@openpond/contracts";
import { verifyExperimentRunDetails, type ExperimentGraderPin } from "openpond-sdk/experiments";
import { HostedTasksetSummarySchema } from "openpond-sdk/taskset-catalog";
import { useMemo, type ReactNode } from "react";
import type { ClientConnection } from "../api";
import { createWorkspaceApi } from "../components/labs/workspace/workspace-api";
import { localRequest } from "../components/labs/workspace/local-workspace-api";
import { connectionQueryScope } from "../lib/query-scope";
import { parseProjectSelection } from "../lib/app-models";
import { sessionBenchmarkDraft } from "../lib/session-benchmark";
import { modelWorkspaceInputsQuery } from "./useModelWorkspaceInputs";
import {
  ProjectLearningEvidenceContext, type ProjectLearningEvidence, type ProjectLearningLocation,
} from "./useProjectLearningScope";
import { useProjectMemberships } from "./useProjectMemberships";

type InputRef = { id: string; revision: number; contentHash: string };

function experimentInputs(
  location: ProjectLearningLocation, dataset: InputRef, graders: ExperimentGraderPin[],
): ProjectLearningEvidence[] {
  return [{ kind: "dataset", location, ...dataset },
    ...graders.flatMap(grader => grader.release
      ? [{ kind: "grader" as const, location: "hosted" as const, ...grader.release }]
      : [])];
}

export function ProjectLearningEvidenceProvider({
  connection, accountKey, teamId, actorId, apiOrigin, sessions = [], children,
}: {
  connection: ClientConnection | null;
  accountKey: string;
  teamId: string | null | undefined;
  actorId: string | null | undefined;
  apiOrigin: string | null | undefined;
  sessions?: readonly Session[];
  children: ReactNode;
}) {
  const { projectKey, membershipsFor, scopedModelProjects } = useProjectMemberships();
  const api = useMemo(() => connection && teamId && actorId
    ? createWorkspaceApi(connection, { teamId, accountKey, actorId, projectId: null })
    : null, [connection, teamId, accountKey, actorId]);
  const memberships = membershipsFor(projectKey);
  const links = useMemo(() => [...new Map(memberships.map(link => [projectResourceIdentity(link.resource), link])).values()], [memberships]);
  const origin = apiOrigin && URL.canParse(apiOrigin) ? new URL(apiOrigin).origin : null;
  const linkedLocalBenchmarks = new Set(links.flatMap(({ resource }) =>
    resource.kind === "benchmark" && resource.location === "local" ? [resource.id] : []));
  const targets = new Map<string, ChatContextTarget>();
  for (const { resource } of links) {
    if (resource.kind !== "model") continue;
    const model = scopedModelProjects.find(item =>
      item.id === resource.id && resource.location === "local" ||
      item.hostedProjectId === resource.id && resource.location === "hosted");
    const hostedId = resource.location === "hosted" ? resource.id : model?.hostedProjectId;
    if (hostedId && teamId && origin && actorId) {
      targets.set(`hosted:${hostedId}`, { kind: "model", id: hostedId, location: "cloud", teamId, apiOrigin: origin });
    } else if (resource.location === "local" && !model?.hostedProjectId) {
      targets.set(`local:${resource.id}`, { kind: "model", id: resource.id, location: "local" });
    }
  }
  const modelEvidence = useQueries({
    queries: [...targets.values()].map(target => modelWorkspaceInputsQuery({
      connection, owner: accountKey, teamId, actorId, target,
    })),
  });
  const benchmarkEvidence = useQueries({
    queries: links.flatMap(({ resource }) => resource.kind !== "benchmark" || !api ? [] : [{
      queryKey: ["desktop-project-benchmark-inputs", connectionQueryScope(api.connection), api.key, resource.location, resource.id],
      staleTime: 30_000,
      retry: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        if (resource.location === "local") {
          const run = await localRequest(api, LocalExperimentRecordSchema, "read", { id: resource.id }, signal);
          return run.id === resource.id
            ? experimentInputs("local", run.configuration.request.taskset, run.graders) : [];
        }
        const run = await verifyExperimentRunDetails(await api.request("experiment", { id: resource.id }, signal));
        return run.summary.id === resource.id
          ? experimentInputs("hosted", run.request.taskset, run.configuration.graders) : [];
      },
    }]),
  });
  const project = parseProjectSelection(projectKey);
  const hostedWorkspace = teamId && origin && actorId ? { teamId, apiOrigin: origin, actorId } : null;
  const chatBenchmarks: string[] = [];
  const syncedBenchmarks = project && hostedWorkspace ? sessions.flatMap(session => {
    const scope = sessionBenchmarkDraft(session, hostedWorkspace);
    if (!scope) return [];
    const ownerId = project.kind === "local" ? session.localProjectId : session.cloudProjectId;
    if (ownerId !== project.id && !linkedLocalBenchmarks.has(scope.draft?.id ?? scope.id)) return [];
    chatBenchmarks.push(JSON.stringify([session.id, scope.id]));
    const synced = scope.syncedDraft;
    if (!synced || synced.actorId !== actorId || synced.teamId !== teamId ||
        synced.apiOrigin !== origin || synced.sourceRevision !== (scope.draftRevision ?? 1) ||
        synced.baselineVersionHash !== scope.managedBenchmarkVersions?.baseline?.versionHash) return [];
    return [{ kind: "benchmark" as const, location: "hosted" as const, id: synced.id }];
  }) : [];
  const inputs = [
    ...syncedBenchmarks,
    ...modelEvidence.flatMap(query => query.isSuccess ? query.data.flatMap(({ route }) =>
      (route.page === "datasets" || route.page === "graders") && route.resourceId && route.executionLocation
        ? [{
          kind: route.page === "datasets" ? "dataset" as const : "grader" as const,
          id: route.resourceId, location: route.executionLocation,
          revision: route.revision, contentHash: route.contentHash,
        }] : []) : []),
    ...benchmarkEvidence.flatMap(query => query.isSuccess ? query.data : []),
  ];
  const datasetRefs = new Map<string, InputRef>();
  for (const input of inputs) {
    if (input.kind !== "dataset" || input.location !== "hosted" || !input.revision || !input.contentHash) continue;
    const ref = { id: input.id, revision: input.revision, contentHash: input.contentHash };
    datasetRefs.set(JSON.stringify(ref), ref);
  }
  const catalogDatasets = useQueries({
    queries: api ? [...datasetRefs.values()].map(release => ({
      queryKey: ["desktop-project-dataset-release", connectionQueryScope(api.connection), api.key, release],
      staleTime: 30_000,
      retry: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const row = HostedTasksetSummarySchema.parse(await api.request("resolveDataset", { release }, signal));
        if (row.teamId !== api.teamId || row.release.id !== release.id ||
            row.release.revision !== release.revision || row.release.contentHash !== release.contentHash) {
          throw new Error("Dataset catalog entry differs from the saved project input.");
        }
        return row;
      },
    })) : [],
  });
  const hostedDatasets = catalogDatasets.flatMap(query => query.isSuccess ? [query.data] : []);
  const records = [...inputs, ...hostedDatasets.map(row => ({
    kind: "dataset" as const, location: "hosted" as const, id: row.id,
    revision: row.release.revision, contentHash: row.release.contentHash,
  }))];
  const pending = [...modelEvidence, ...benchmarkEvidence, ...catalogDatasets].some(query => query.isFetching && query.isPending);
  const evidenceKey = JSON.stringify({ records, hostedDatasets, chatBenchmarks });
  const evidence = useMemo(() => ({
    projectKey, ...JSON.parse(evidenceKey) as { records: ProjectLearningEvidence[]; chatBenchmarks: string[]; hostedDatasets: typeof hostedDatasets }, pending,
  }), [projectKey, evidenceKey, pending]);
  return <ProjectLearningEvidenceContext.Provider value={evidence}>{children}</ProjectLearningEvidenceContext.Provider>;
}
