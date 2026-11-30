import { useQueryClient } from "@tanstack/react-query";
import { UnifiedExperimentCollection } from "./UnifiedExperimentCollection";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import type { WorkspaceApi } from "./workspace-api";
import { useState } from "react";
import type { ModelsRoute } from "../models-route";

export function UnifiedExperimentsPage({ api, route, navigate }: { api: WorkspaceApi; route: ModelsRoute; navigate: (route: ModelsRoute) => void }) {
  const queries = useQueryClient();
  const [showRunEvidence, setShowRunEvidence] = useState(false);
  useWorkspaceResourceName(null);
  return <>
    <header className="evaluation-workspace-header"><h1>Benchmarks</h1><input aria-label="Search benchmarks" placeholder="Search benchmarks" value={route.query}
      onChange={event => navigate({ ...route, query: event.target.value, after: null })} />
      <button className="training-button secondary" onClick={() => void queries.invalidateQueries({ queryKey: ["unified-experiments"] })}>Refresh</button>
      <button className="training-button secondary" aria-pressed={showRunEvidence} onClick={() => setShowRunEvidence(value => !value)}>
        {showRunEvidence ? "Hide scores and cost" : "Show scores and cost"}
      </button>
    </header>
    <UnifiedExperimentCollection api={api} route={route} navigate={navigate} showRunEvidence={showRunEvidence} />
  </>;
}
