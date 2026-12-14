import { useQueries } from "@tanstack/react-query";
import { LocalExperimentRecordSchema, projectResourceIdentity, type ChatContextTarget, type Session } from "@openpond/contracts";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { useMemo, type ReactNode } from "react";
import type { ClientConnection } from "../api";
import { readProjectEvidence } from "../components/labs/workspace/result-reads";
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

// React Query structurally shares combined results. Keep the original data
// references when only a background fetch flag changes.
function collectEvidence<T>(queries: { isSuccess: boolean; isPending: boolean; isFetching: boolean; data?: T }[]) {
  return {
    values: queries.flatMap(query => query.isSuccess && query.data !== undefined ? [query.data] : []),
    pending: queries.some(query => query.isPending && query.isFetching),
  };
}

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
  const linkedLocalBenchmarks = useMemo(() => new Set(links.flatMap(({ resource }) =>
    resource.kind === "benchmark" && resource.location === "local" ? [resource.id] : [])), [links]);
  const models = useMemo(() => {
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
    return [...targets.values()].map(target => modelWorkspaceInputsQuery({
      connection, owner: accountKey, teamId, actorId, target, background: true,
    }));
  }, [links, scopedModelProjects, connection, accountKey, teamId, actorId, origin]);
  const modelEvidence = useQueries({ queries: models, combine: collectEvidence });
  const benchmarks = useMemo(() => links.flatMap(({ resource }) => resource.kind !== "benchmark" || !api ? [] : [{
    queryKey: ["desktop-project-benchmark-inputs", connectionQueryScope(api.connection), api.key, resource.location, resource.id],
    staleTime: 30_000,
    retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) => readProjectEvidence(async () => {
      if (resource.location === "local") {
        const run = await localRequest(api, LocalExperimentRecordSchema, "read", { id: resource.id }, signal);
        return run.id === resource.id
          ? experimentInputs("local", run.configuration.request.taskset, run.graders) : [];
      }
      const [{ verifyExperimentRunDetails }, data] = await Promise.all([
        import("openpond-sdk/experiments"),
        api.request("experiment", { id: resource.id }, signal),
      ]);
      const run = await verifyExperimentRunDetails(data);
      return run.summary.id === resource.id
        ? experimentInputs("hosted", run.request.taskset, run.configuration.graders) : [];
    }, signal),
  }]), [links, api]);
  const benchmarkEvidence = useQueries({ queries: benchmarks, combine: collectEvidence });
  // Session metadata changes throughout a turn. Only the benchmark links
  // belong in the scope shared by every project pane.
  const chatKey = useMemo(() => {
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
    return JSON.stringify({ chatBenchmarks, syncedBenchmarks });
  }, [projectKey, teamId, origin, actorId, sessions, linkedLocalBenchmarks]);
  const chat = useMemo(() => JSON.parse(chatKey) as {
    chatBenchmarks: string[]; syncedBenchmarks: ProjectLearningEvidence[];
  }, [chatKey]);
  const inputs = useMemo(() => [
    ...modelEvidence.values.flatMap(views => views.flatMap(({ route }) =>
      (route.page === "datasets" || route.page === "graders") && route.resourceId && route.executionLocation
        ? [{
          kind: route.page === "datasets" ? "dataset" as const : "grader" as const,
          id: route.resourceId, location: route.executionLocation,
          revision: route.revision, contentHash: route.contentHash,
        }] : [])),
    ...benchmarkEvidence.values.flat(),
  ], [modelEvidence.values, benchmarkEvidence.values]);
  const datasetRefs = useMemo(() => {
    const refs = new Map<string, InputRef>();
    for (const input of inputs) {
      if (input.kind !== "dataset" || input.location !== "hosted" || !input.revision || !input.contentHash) continue;
      const ref = { id: input.id, revision: input.revision, contentHash: input.contentHash };
      refs.set(JSON.stringify(ref), ref);
    }
    return [...refs.values()];
  }, [inputs]);
  const releases = useMemo(() => api ? datasetRefs.map(release => ({
    queryKey: ["desktop-project-dataset-release", connectionQueryScope(api.connection), api.key, release],
    staleTime: 30_000,
    retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) => readProjectEvidence(async () => {
      const [{ HostedTasksetSummarySchema }, data] = await Promise.all([
        import("openpond-sdk/taskset-catalog"),
        api.request("resolveDataset", { release }, signal),
      ]);
      const row = HostedTasksetSummarySchema.parse(data);
      if (row.teamId !== api.teamId || row.release.id !== release.id ||
          row.release.revision !== release.revision || row.release.contentHash !== release.contentHash) {
        throw new Error("Dataset catalog entry differs from the saved project input.");
      }
      return row;
    }, signal),
  })) : [], [api, datasetRefs]);
  const catalogDatasets = useQueries({ queries: releases, combine: collectEvidence });
  const hostedDatasets = catalogDatasets.values;
  const pending = modelEvidence.pending || benchmarkEvidence.pending || catalogDatasets.pending;
  const evidence = useMemo(() => ({
    projectKey, pending, hostedDatasets, chatBenchmarks: chat.chatBenchmarks,
    records: [...chat.syncedBenchmarks, ...inputs, ...hostedDatasets.map(row => ({
      kind: "dataset" as const, location: "hosted" as const, id: row.id,
      revision: row.release.revision, contentHash: row.release.contentHash,
    }))],
  }), [projectKey, pending, hostedDatasets, chat, inputs]);
  return <ProjectLearningEvidenceContext.Provider value={evidence}>{children}</ProjectLearningEvidenceContext.Provider>;
}
