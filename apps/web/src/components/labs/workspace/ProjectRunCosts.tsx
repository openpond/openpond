import { useQueries, useQuery } from "@tanstack/react-query";
import { RefreshCw } from "../../icons";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { ClientConnection } from "../../../api/api-client";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { isActiveRunStatus } from "../LabRunStatusBadge";
import { BenchmarkModelCell } from "./EvaluationPresentation";
import { feedbackSummaryQuery } from "./ExperimentFeedbackCell";
import { hostedEvaluationFirstPageSize, readHostedEvaluationPage, readLocalEvaluationPage } from "./experiment-catalog-queries";
import { localExperimentRecord } from "./experiment-collection-record";
import { isProjectEvaluation, isProjectExperiment } from "./project-experiment-scope";
import { useResultsLocalRuns } from "./ResultsLocalRuns";
import { readOptionalHistory } from "./result-reads";
import { cost, sumCosts, trainingSpend } from "./RunCosts";
import { hostedTrainingFirstPageSize, useTrainingHistory } from "./training-history-catalog";
import { createWorkspaceApi, workspaceApiForLocation, type WorkspaceApi } from "./workspace-api";
import { catalogStatus } from "./workspace-transport";

type Props = {
  connection: ClientConnection;
  projectName: string;
  renderActivity: (hostedJobs?: Map<string, boolean>) => ReactNode;
};
type RunExpense = { model: string; source: string; value: ReturnType<typeof cost> };

function groupExpenses(entries: RunExpense[], by: "model" | "source") {
  const groups = new Map<string, RunExpense["value"][]>();
  for (const entry of entries) {
    const key = entry[by];
    const values = groups.get(key) ?? [];
    values.push(entry.value);
    groups.set(key, values);
  }
  return Array.from(groups, ([name, values]) => ({
    name, count: values.length, subtotal: sumCosts(values, ""),
  })).sort((a, b) => (b.subtotal?.amount ?? -1) - (a.subtotal?.amount ?? -1) || a.name.localeCompare(b.name));
}

type Page<T> = { items: T[]; nextCursor?: string | null };

// Keep totals independent of table searches, paging and which cards are mounted.
// Yield the history slot after each page so interactive reads can get through.
function useCostCatalog<T>(api: WorkspaceApi, key: [string, ...unknown[]], enabled: boolean,
  read: (cursor: string | undefined, signal: AbortSignal) => Promise<Page<T>>) {
  const query = useQuery({
    queryKey: ["unified-experiments", api.key, key[0], "project-cost", ...key.slice(1)],
    enabled,
    retry: false,
    staleTime: 60_000,
    refetchInterval: 180_000,
    queryFn: async ({ signal }) => {
      const items: T[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      let partial = false;
      do {
        const page = await readOptionalHistory(() => {
          // A cached head and live cursor pages can straddle a newly inserted run.
          if (!cursor && api.location === "hosted") {
            api.refreshCatalog("experiments");
          }
          return read(cursor, signal);
        }, signal);
        const status = catalogStatus(page);
        partial ||= Boolean(status?.refreshFailed || status?.refreshing);
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
        if (cursor && seen.has(cursor)) throw new Error("Repeated project history cursor.");
        if (cursor) seen.add(cursor);
      } while (cursor);
      return { items, partial };
    },
  });
  return {
    items: enabled && !query.error ? query.data?.items ?? [] : [],
    partial: enabled && Boolean(query.error || query.data?.partial),
    loading: enabled && query.isLoading,
    fetching: enabled && query.isFetching,
    refresh: enabled ? query.refetch : undefined,
    stale: query.isStale,
  };
}

function useTrainingCosts(api: WorkspaceApi, enabled: boolean) {
  const active = enabled && Boolean(api.projectId);
  // Use Results' live refresh for the head and active jobs. Keep the full
  // project read separate so the toolbar never advances Results pagination.
  const history = useTrainingHistory(active ? api : null, {
    active, search: "", limit: hostedTrainingFirstPageSize, results: true, projectTotals: true,
  });
  const { hasNextPage, isFetching, error, fetchNextPage } = history;
  useEffect(() => {
    if (active && hasNextPage && !isFetching && !error) void fetchNextPage({ cancelRefetch: false });
  }, [active, hasNextPage, isFetching, error, fetchNextPage, history.data]);
  const pages = active && !error ? history.data?.pages ?? [] : [];
  return {
    items: pages.flatMap(page => page.items),
    partial: active && Boolean(error || pages.some(page => catalogStatus(page)?.refreshFailed) || pages.at(-1)?.nextCursor && !hasNextPage),
    loading: active && !error && (history.isLoading || hasNextPage),
    fetching: active && isFetching,
    refresh: active ? history.refetch : undefined,
    stale: false,
  };
}

export default function ProjectRunCosts({ connection, projectName, renderActivity }: Props) {
  const { projectKey, scope, owner, inventoryBlock, authorityLost } = useProjectMemberships();
  if (!scope || !projectKey || inventoryBlock || authorityLost) return <>{renderActivity()}</>;
  const api = createWorkspaceApi(connection, {
    teamId: scope.teamId ?? "",
    actorId: scope.actorId,
    accountKey: `${scope.apiBaseUrl ?? ""}:${scope.accountHandle ?? ""}`,
    projectId: projectKey.startsWith("training:") ? projectKey.slice("training:".length) : null,
  });
  return <ProjectTotals key={JSON.stringify([owner, projectKey])} api={api} projectName={projectName} renderActivity={renderActivity} />;
}

function ProjectTotals({ api, projectName, renderActivity }: Omit<Props, "connection"> & { api: WorkspaceApi }) {
  const id = useId();
  const [by, setBy] = useState<"model" | "source">("model");
  const scope = useProjectLearningScope();
  const { membershipsFor, sourceFolders, cloudError, error } = useProjectMemberships();
  const links = membershipsFor(scope.projectKey);
  const datasets = [...new Set(links.flatMap(({ resource }) =>
    resource.kind === "dataset" && resource.location === "local" ? [resource.id] : []))].sort();
  const signedIn = Boolean(api.actorId && api.teamId);
  const hasRuns = (location: "local" | "hosted") => signedIn && Boolean(api.projectId ||
    links.some(({ resource }) => resource.kind === "benchmark" && resource.location === location));
  const training = useTrainingCosts(api, signedIn);
  const linkedProject = scope.deviceTraining?.projectId;
  const linkedApi = linkedProject ? createWorkspaceApi(api.connection, { ...api, projectId: linkedProject }) : api;
  const linked = useTrainingCosts(linkedApi, signedIn && linkedProject !== api.projectId && Boolean(scope.deviceTraining?.jobs.length));
  const jobs = new Map(training.items.map(item => [item.job.id, item]));
  for (const item of linked.items) {
    const { job } = item;
    if (linkedProject && scope.deviceTrainingRunProject(job.id, job.modelProjectId) === linkedProject) jobs.set(job.id, item);
  }

  const hosted = useCostCatalog(api, ["catalog"], hasRuns("hosted"),
    (afterId, signal) => readHostedEvaluationPage(api, { limit: hostedEvaluationFirstPageSize, afterId }, signal));
  const runs = [...new Map(hosted.items.flatMap(({ summary, request }) =>
    summary.teamId === api.teamId && isProjectEvaluation(scope, "hosted", { id: summary.id, executionProjectId: request.project?.id })
      ? [[summary.id, { ...summary, model: request.policy.modelId }] as const] : [])).values()];
  const summaries = useQueries({ queries: runs.map(run => feedbackSummaryQuery(api, run.id, run.manifestHash, run.resultAvailable)) });

  const localApi = workspaceApiForLocation(api, "local");
  const local = useCostCatalog(localApi, ["evaluations"], hasRuns("local"),
    (cursor, signal) => readLocalEvaluationPage(localApi, { search: "" }, cursor, signal));
  const device = useCostCatalog(localApi, ["device", datasets], datasets.length > 0,
    (cursor, signal) => readLocalEvaluationPage(localApi, { search: "", device: true, localDatasetIds: datasets }, cursor, signal));
  const receipts = useResultsLocalRuns(localApi, true, 180_000);
  const localRuns = new Map<string, RunExpense>();
  for (const source of [device, local]) {
    for (const item of source.items) {
      if (source === local && item.teamId !== api.teamId) continue;
      if (!isProjectExperiment(scope, localExperimentRecord(localApi, item, source === device))) continue;
      const amount = item.completedAt ? item.usage.costUsd : null;
      const reported = item.catalogUsage?.reportedCostUsd;
      localRuns.set(item.id, {
        model: scope.hostedModelName(item.configuration.request.modelProjectId) ?? item.model.modelId,
        source: amount == null && reported != null ? "Subscription usage" : "Local runs",
        value: cost(amount ?? reported),
      });
    }
  }
  const entries: RunExpense[] = [
    ...Array.from(jobs.values(), ({ job, model }) => ({
      model: scope.hostedModelName(job.modelProjectId) ?? model?.modelId ?? "Unknown model",
      source: "Training", value: trainingSpend(job),
    })),
    ...runs.map((run, i) => ({
      model: scope.hostedModelName(run.modelProjectId) ?? run.model ?? "Unknown model",
      source: "Hosted evaluations",
      value: cost(run.resultAvailable && !summaries[i]?.error ? summaries[i]?.data?.costUsd : null),
    })),
    ...localRuns.values(),
    ...receipts.rows.map(({ run }) => ({
      model: run.model || "Unknown model", source: "Local runs", value: cost(run.usage?.costUsd),
    })),
  ];
  const groups = groupExpenses(entries, by);
  const recorded = entries.filter(entry => entry.source !== "Subscription usage");
  const hasSubscription = recorded.length !== entries.length;
  const catalogs = [training, linked, hosted, local, device];
  const loading = scope.loading || catalogs.some(query => query.loading) || receipts.loading || summaries.some(query => query.isLoading);
  const partial = error || cloudError || catalogs.some(query => query.partial) || receipts.hasErrors ||
    sourceFolders.some(folder => folder.unavailable) || summaries.some(query => query.error);
  const values = entries.map(entry => entry.value);
  const known = values.filter(Boolean).length;
  const note = [
    jobs.size ? "Training includes accrued spend." : "",
    hasSubscription ? "Subscription usage is provider-reported. Billing may differ." : "",
  ].filter(Boolean).join(" ");
  const total = sumCosts(values, note);
  const totalLabel = partial || known < values.length || loading ? "Known total" : "Total";
  function refresh() {
    for (const query of catalogs) void query.refresh?.({ cancelRefetch: false });
    for (const query of summaries) if (query.error) void query.refetch();
    void receipts.refresh?.({ cancelRefetch: false });
  }

  return <>
    <button type="button" className="workspace-project-cost" popoverTarget={id}
      aria-label={`${projectName}, Cost ${total?.label ?? "unavailable"}. Show cost breakdown`}>
      Cost {total?.label ?? (loading ? "…" : "—")}
    </button>
    <div id={id} className="workspace-project-cost-details" popover="auto" role="dialog" aria-label="Project run costs"
      onToggle={event => { if (event.newState === "open" && catalogs.some(query => query.stale)) refresh(); }}>
      <header><strong>{projectName}</strong>
        <button type="button" aria-label="Refresh project costs" title="Refresh project costs" onClick={refresh}
          disabled={catalogs.some(query => query.fetching)}><RefreshCw size={13} /></button>
      </header>
      <div className="workspace-cost-switch" role="group" aria-label="Group costs">
        <button type="button" aria-pressed={by === "model"} onClick={() => setBy("model")}>By model</button>
        <button type="button" aria-pressed={by === "source"} onClick={() => setBy("source")}>By source</button>
      </div>
      {groups.length > 0 && <div className="workspace-cost-list" key={by}>
        <table aria-label={by === "model" ? "Cost by model" : "Cost by source"}>
          <thead><tr><th>{by === "model" ? "Model" : "Source"}</th><th>Runs</th><th>Cost</th></tr></thead>
          <tbody>{groups.map(({ name, count, subtotal }) => (
            <tr key={name}>
              <th scope="row" title={name}>{by === "model" && name !== "Unknown model"
                ? <BenchmarkModelCell names={[name]} /> : name}</th>
              <td>{count}</td>
              <td title={subtotal?.detail ?? "No recorded cost"}>{subtotal?.label ?? "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
      <div className="workspace-cost-total"><strong>{totalLabel}</strong><strong title={total?.detail}>{total?.label ?? "—"}</strong></div>
    </div>
    {renderActivity(new Map(Array.from(jobs, ([id, { job }]) => [id, isActiveRunStatus(job.state)] as const)))}
  </>;
}
