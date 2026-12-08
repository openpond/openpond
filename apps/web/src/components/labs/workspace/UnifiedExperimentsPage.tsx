import { useQuery } from "@tanstack/react-query";
import { LocalExperimentRecordSchema } from "@openpond/contracts";
import type { ExperimentRunDetails } from "openpond-sdk/experiments";
import { WorkspaceCollectionSearch } from "../../workspace/dock/WorkspaceCollectionSearch";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { UnifiedExperimentCollection } from "./UnifiedExperimentCollection";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { workspaceApiForLocation, type WorkspaceApi } from "./workspace-api";
import { ErrorToast } from "../../common/ErrorToast";
import { ResultsHistory } from "./ResultsHistory";
import { hostedExperimentRecord, localExperimentRecord } from "./experiment-collection-record";
import { localRequest } from "./local-workspace-api";
import { catalogAccessDenied } from "./workspace-transport";
import { connectionQueryScope } from "../../../lib/query-scope";
import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { ChartNoAxesColumn } from "lucide-react";
import { CatalogRefreshButton } from "./CatalogRefreshButton";
import { useCatalogVisible } from "./catalog-visibility";
import { WorkspaceDockHeaderContext } from "../../workspace/dock/workspace-dock-context";
import { WorkspaceTabs } from "../../workspace/ui/WorkspaceTabs";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { RetainedBenchmarkCatalog } from "./RetainedBenchmarkCatalog";
import { ResearchResultsFocus } from "./research-results-focus";
import type { ModelsRoute } from "../models-route";

export function UnifiedExperimentsPage({
  api,
  route,
  navigate,
}: {
  api: WorkspaceApi;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
}) {
  const [showRunEvidence, setShowRunEvidence] = useState(false);
  const [refreshAnchor, setRefreshAnchor] = useState<HTMLSpanElement | null>(null);
  const [benchmarkView, setBenchmarkView] = useState("catalog");
  const focus = useContext(ResearchResultsFocus);
  const { retainedEvaluations, refresh } = useProjectMemberships();
  useWorkspaceResourceName(null);
  const results = route.collection === "results";
  const search = results ? "Search runs" : "Search benchmarks";
  const header = useContext(WorkspaceDockHeaderContext);
  const evidenceLabel = showRunEvidence ? "Hide scores and cost" : "Show scores and cost";
  const refreshTarget = results && header ? header : refreshAnchor;
  const extraBenchmarkView = !results && Boolean(retainedEvaluations?.length) && Boolean(focus);
  const showingRetained = extraBenchmarkView && benchmarkView === "retained";
  return (
    <>
      {!(route.benchmarkId && header) && <header className={`evaluation-workspace-header ${results ? "experiment-catalog-actions" : "workspace-collection-toolbar"}`}>
        <h1>{results ? "Results" : "Benchmarks"}</h1>
        {!route.benchmarkId && <WorkspaceCollectionSearch
          label={search}
          value={route.query}
          onChange={query => navigate({ ...route, query, after: null })}
        />}
        {results && header ? null : <span ref={setRefreshAnchor} />}
        {!results && !showingRetained ? <WorkspaceActionButton label={evidenceLabel} icon={<ChartNoAxesColumn />} active={showRunEvidence}
          action={() => setShowRunEvidence(value => !value)} /> : null}
      </header>}
      {extraBenchmarkView && <WorkspaceTabs className="research-detail-tabs" label="Benchmark sources" value={benchmarkView}
        tabs={[{ value: "catalog", label: "Definitions and runs" }, { value: "retained", label: "Local history" }]}
        onSelect={value => { setBenchmarkView(value); if (value === "catalog") focus?.selectRetainedBenchmark(null); }} />}
      {showingRetained && refreshTarget ? createPortal(<CatalogRefreshButton label="local evaluation history" snapshots={[]}
        fetching={false} error={false} onRefresh={refresh} />, refreshTarget) : null}
      {showingRetained ? <RetainedBenchmarkCatalog search={route.query} /> : route.benchmarkId && route.executionLocation ? (
        <BenchmarkResults
          key={JSON.stringify([route.executionLocation, route.benchmarkId])}
          api={workspaceApiForLocation(api, route.executionLocation)}
          id={route.benchmarkId}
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
      />}
    </>
  );
}

function BenchmarkResults({ api, id, route, navigate, refreshTarget }: {
  api: WorkspaceApi;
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
      ? localExperimentRecord(api, await localRequest(api, LocalExperimentRecordSchema, "read", { id }, signal))
      : hostedExperimentRecord(api, await api.request<ExperimentRunDetails>("experiment", { id }, signal)),
    retry: (count, error) => !catalogAccessDenied(error) && count < 2,
    refetchInterval: visible ? query => ["queued", "running", "cancelling"].includes(query.state.data?.status ?? "") ? 2000 : false : false,
  });
  const denied = catalogAccessDenied(run.error ?? run.failureReason);
  return <>
    {refreshTarget ? createPortal(<CatalogRefreshButton label="benchmark results" snapshots={[]}
      fetching={run.isFetching} error={run.isError} onRefresh={() => void run.refetch()} />, refreshTarget) : null}
    <ErrorToast error={run.error} prefix="Benchmark results">
      <button type="button" className="training-text-button" onClick={() => void run.refetch()}>Retry benchmark results</button>
    </ErrorToast>
    <ResultsHistory rows={run.data && !denied ? [run.data] : []} route={route} navigate={navigate} loading={run.isPending}
      sources={{ local: workspaceApiForLocation(api, "local"), hosted: workspaceApiForLocation(api, "hosted"),
        deniedKey: denied ? `${api.location}:${id}` : undefined }} />
  </>;
}
