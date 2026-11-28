import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { ErrorToast } from "../../common/ErrorToast";
import { experimentDraftApi } from "./experiment-draft-api";
import { useEvaluationSetup } from "./EvaluationSetupState";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import type { WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";

/** The URL names an authoring document, never an execution. Refresh reads the
 * canonical record; background revalidation must not replace an open editor. */
export function StoredExperimentDraftEntry({ api, route, webBaseUrl }: { api: WorkspaceApi; route: ModelsRoute; webBaseUrl?: string | null }) {
  const setup = useEvaluationSetup();
  const opened = useRef<string | null>(null);
  const id = route.resourceId!;
  const query = useQuery({
    queryKey: ["experiment-draft", api.connection.serverUrl, api.accountKey, api.actorId, api.teamId, api.projectId, id],
    queryFn: ({ signal }) => experimentDraftApi(api, signal).get(id),
  });
  const record = query.data;
  const hostedEditor = Boolean(record?.draft.hostedEvaluationForm);
  useWorkspaceResourceName(record?.draft.name ?? null);
  useEffect(() => {
    if (!record || hostedEditor || opened.current === record.id) return;
    opened.current = record.id;
    if (setup.initialExperiment?.id === record.id && setup.draft) return;
    setup.openStored(record, route);
  }, [record, hostedEditor, route, setup]);
  const webUrl = hostedEditor && webBaseUrl && URL.canParse(webBaseUrl)
    ? new URL(`/console/benchmarks/drafts/${encodeURIComponent(id)}`, webBaseUrl)
    : null;
  return <>
    {query.isPending ? <p role="status">Loading Benchmark draft…</p> : null}
    {record && hostedEditor ? <section className="evaluation-inline-panel">
      <h1>{record.draft.name}</h1>
      <p>This Benchmark draft uses the Sandbox editor.</p>
      {webUrl && ["https:", "http:"].includes(webUrl.protocol) ? <a className="training-button secondary"
        href={webUrl.href} target="_blank" rel="noopener noreferrer">Edit in Sandbox</a> : null}
    </section> : null}
    {query.error ? <ErrorToast error={query.error}>
      <button type="button" className="training-button secondary" onClick={() => void query.refetch()}>Retry draft</button>
    </ErrorToast> : null}
  </>;
}
