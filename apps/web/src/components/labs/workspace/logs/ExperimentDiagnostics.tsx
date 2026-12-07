import "../../../../styles/labs/logs/run-diagnostics.css";
import { useState } from "react";
import { useCatalogVisible } from "../catalog-visibility";
import type { EvaluationLogSource } from "./workspace-log-sources";
import { useEvaluationDiagnosticPages } from "./workspace-log-sources";
import { RunDiagnosticsView } from "./RunDiagnosticsView";

export function ExperimentDiagnostics(source: EvaluationLogSource) {
  return useCatalogVisible() ? <VisibleExperimentDiagnostics {...source} /> : null;
}

function VisibleExperimentDiagnostics({ api, id, manifestHash }: EvaluationLogSource) {
  const [openedAt] = useState(Date.now);
  const query = useEvaluationDiagnosticPages({ api, id, manifestHash }, true, false);
  const pages = query.error || query.dataUpdatedAt < openedAt ? [] : query.data?.pages ?? [];
  return (
    <RunDiagnosticsView
      pages={pages}
      loading={query.isFetching}
      error={query.error?.message}
      more={Boolean(pages.length && query.hasNextPage)}
      onMore={() => void query.fetchNextPage()}
      onRefresh={() => void query.refetch()}
      onAnalyze={(prompt) => {
        window.dispatchEvent(new CustomEvent("openpond:diagnostic-draft", { detail: { prompt } }));
      }}
    />
  );
}
