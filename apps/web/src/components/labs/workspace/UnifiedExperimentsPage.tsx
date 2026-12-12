import { useQuery } from "@tanstack/react-query";
import { LocalExperimentRecordSchema } from "@openpond/contracts";
import type { ExperimentRunDetails } from "openpond-sdk/experiments";
import { PanelHeaderMenu } from "../../workspace/dock/PanelHeaderMenu";
import { WorkspaceCollectionSearch } from "../../workspace/dock/WorkspaceCollectionSearch";
import { UnifiedExperimentCollection } from "./UnifiedExperimentCollection";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { workspaceApiForLocation, type WorkspaceApi } from "./workspace-api";
import { ErrorToast } from "../../common/ErrorToast";
import { ResultsHistory } from "./ResultsHistory";
import { hostedExperimentRecord, localExperimentRecord } from "./experiment-collection-record";
import { localRequest } from "./local-workspace-api";
import { catalogAccessDenied } from "./workspace-transport";
import { connectionQueryScope } from "../../../lib/query-scope";
import { useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChartNoAxesColumn } from "../../icons";
import { CatalogRefreshButton } from "./CatalogRefreshButton";
import { useCatalogVisible } from "./catalog-visibility";
import { WorkspaceDockHeaderContext } from "../../workspace/dock/workspace-dock-context";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { retainedBenchmarkRows, RetainedBenchmarkCatalog } from "./RetainedBenchmarkCatalog";
import { ResearchResultsFocus, type LocalHistoryFocus } from "./research-results-focus";
import { useResultsLocalRuns } from "./ResultsLocalRuns";
import type { ModelsRoute } from "../models-route";

export function UnifiedExperimentsPage({
  api,
  installationRead,
  route,
  navigate,
}: {
  api: WorkspaceApi;
  installationRead?: boolean;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
}) {
  const [showRunEvidence, setShowRunEvidence] = useState(false);
  const [refreshAnchor, setRefreshAnchor] = useState<HTMLSpanElement | null>(null);
  const [standaloneSelection, setStandaloneSelection] = useState<LocalHistoryFocus | null>(null);
  const focus = useContext(ResearchResultsFocus);
  const { retainedEvaluations } = useProjectMemberships();
  useWorkspaceResourceName(null);
  const results = route.collection === "results";
  const visible = useCatalogVisible();
  const localRuns = useResultsLocalRuns(workspaceApiForLocation(api, "local"), !results && visible);
  const historyRows = useMemo(() => results ? [] : retainedBenchmarkRows(retainedEvaluations, localRuns.rows, route.query),
    [results, retainedEvaluations, localRuns.rows, route.query]);
  const selection = focus ? focus.localHistoryBenchmark : standaloneSelection;
  const selectLocalHistory = focus?.selectLocalHistoryBenchmark ?? setStandaloneSelection;
  const search = results ? "Search runs" : "Search benchmarks";
  const header = useContext(WorkspaceDockHeaderContext);
  const evidenceLabel = showRunEvidence ? "Hide scores" : "Show scores";
  const refreshTarget = header ?? refreshAnchor;
  return (
    <>
      {!(route.benchmarkId && header) && <header className={`evaluation-workspace-header ${results ? "experiment-catalog-actions" : "workspace-collection-toolbar"}`}>
        <h1>{results ? "Results" : "Benchmarks"}</h1>
        {!route.benchmarkId && <WorkspaceCollectionSearch
          label={search}
          value={route.query}
          onChange={query => navigate({ ...route, query, after: null })}
        />}
        {header ? null : <span ref={setRefreshAnchor} />}
        {!results ? <PanelHeaderMenu actions={[{ id: "scores", label: evidenceLabel, icon: <ChartNoAxesColumn size={15} />, active: showRunEvidence,
          action: () => setShowRunEvidence(value => !value) }]} /> : null}
      </header>}
      {localRuns.hasErrors ? <ErrorToast error="Some local run receipts could not be read." /> : null}
      {!results ? <RetainedBenchmarkCatalog retained={retainedEvaluations} localRuns={localRuns.rows}
        selection={selection} onSelect={selectLocalHistory} /> : null}
      {route.benchmarkId && route.executionLocation ? (
        <BenchmarkResults
          key={JSON.stringify([route.executionLocation, route.benchmarkId])}
          api={workspaceApiForLocation(api, route.executionLocation)}
          id={route.benchmarkId}
          installationRead={installationRead}
          route={route}
          navigate={navigate}
          refreshTarget={refreshTarget}
        />
      ) : <UnifiedExperimentCollection
        api={api}
        route={route}
        navigate={navigate}
        showRunEvidence={showRunEvidence}
        refreshTarget={refreshTarget}
        benchmarkHistory={results ? undefined : {
          rows: historyRows,
          loading: localRuns.loading, selection, onSelect: selectLocalHistory,
        }}
      />}
    </>
  );
}

function BenchmarkResults({ api, installationRead, id, route, navigate, refreshTarget }: {
  api: WorkspaceApi;
  installationRead?: boolean;
  id: string;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
  refreshTarget: HTMLElement | null;
}) {
  const visible = useCatalogVisible();
  const run = useQuery({
    queryKey: ["unified-experiments", api.key, "benchmark-results", connectionQueryScope(api.connection), id],
    enabled: visible,
    queryFn: async ({ signal }) => api.location === "local"
      ? localExperimentRecord(api, await localRequest(api, LocalExperimentRecordSchema, "read", { id }, signal), installationRead)
      : hostedExperimentRecord(api, await api.request<ExperimentRunDetails>("experiment", { id }, signal)),
    retry: (count, error) => !catalogAccessDenied(error) && count < 2,
    refetchInterval: visible ? query => ["queued", "running", "cancelling"].includes(query.state.data?.status ?? "") ? 2000 : false : false,
  });
  const denied = catalogAccessDenied(run.error ?? run.failureReason);
  return <>
    {refreshTarget ? createPortal(<CatalogRefreshButton label="benchmark results" snapshots={[]}
      fetching={run.isFetching} error={run.isError} onRefresh={() => void run.refetch()} />, refreshTarget) : null}
    <ErrorToast error={run.error} prefix="Benchmark results" />
    <ResultsHistory rows={run.data && !denied ? [run.data] : []} route={route} navigate={navigate} loading={run.isPending}
      sources={{ local: workspaceApiForLocation(api, "local"), hosted: workspaceApiForLocation(api, "hosted"),
        deniedKey: denied ? `${api.location}:${id}` : undefined }} />
  </>;
}
