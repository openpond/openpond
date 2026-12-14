import { useQuery } from "@tanstack/react-query";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { DetailSection } from "./ScheduledWorkDetailParts";
import type { ProfileRun } from "./useActivityHistory";

type RunOutput = { runId: string; text: string | null; resultJson: unknown; error: string | null };

export function ActivityRunOutput({ connection, scopeKey, run }: {
  connection: ClientConnection; scopeKey: string; run: ProfileRun;
}) {
  const { teamId, projectId, agentId, id } = run;
  const finished = !!run.completedAt || ["succeeded", "failed", "cancelled"].includes(run.status);
  const output = useQuery({
    queryKey: ["activity-run-output", connectionQueryScope(connection), scopeKey, teamId, projectId, agentId, id],
    enabled: finished,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const path = "/v1/sandbox-agents/" + encodeURIComponent(agentId) + "/runs/" +
        encodeURIComponent(id) + "/output?" + new URLSearchParams({ teamId, projectId });
      const result = await apiFetch<RunOutput>(connection, path, { signal });
      if (result.runId !== id) throw new Error("Output did not match the selected run.");
      return result;
    },
  });
  useErrorToast(output.error, { prefix: "Run output" });
  if (!finished && !run.sandboxId && run.status === "runtime_created") return null;
  const { text, resultJson, error } = output.data ?? {};
  return <DetailSection title="Output">
    {!finished ? <p role="status">Output will appear when this run finishes.</p>
      : output.isError ? <button className="training-button secondary" type="button" onClick={() => void output.refetch()}>Retry output</button>
      : output.isPending ? <p role="status">Loading output…</p>
      : <>
        {text && <div className="activity-output-text">{text}</div>}
        {error && error !== text && <pre className="scheduled-prompt scheduled-detail-error">{error}</pre>}
        {resultJson != null && <details className="activity-output-json" open={!text && !error}
          onToggle={event => {
            if (event.currentTarget.open && (text || error)) {
              event.currentTarget.scrollIntoView({ block: "nearest" });
            }
          }}>
          <summary>Result JSON</summary>
          <pre className="scheduled-prompt">{JSON.stringify(resultJson, null, 2)}</pre>
        </details>}
        {!text && !error && resultJson == null && <p>No output was retained for this run.</p>}
      </>}
  </DetailSection>;
}
