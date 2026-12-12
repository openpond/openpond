import { useQuery } from "@tanstack/react-query";
import { Fragment } from "react";
import { LocalRunReceiptListSchema, type LocalRunReceipt } from "@openpond/contracts/workspaces";
import { apiFetch } from "../../../api/api-client";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { useWorkspaceCommands } from "../../workspace/ui/workspace-commands";
import { CatalogStatusDot, CatalogText } from "../CatalogIndicators";
import { EvaluationTime } from "./EvaluationPresentation";
import { ResultRunOverview } from "./ResultRunOverview";
import type { WorkspaceApi } from "./workspace-api";

export type LocalReceiptRow = {
  kind: "local-run";
  key: string;
  id: string;
  name: string;
  createdAt: string;
  run: LocalRunReceipt;
};

const emptyReceipts: LocalReceiptRow[] = [];

export function useResultsLocalRuns(api: Pick<WorkspaceApi, "key" | "connection"> | undefined, active: boolean, interval = 30_000) {
  const { sourceFolders, inventoryBlock, authorityLost } = useProjectMemberships();
  const ids = sourceFolders.filter(folder => !folder.unavailable).map(folder => folder.workspaceId);
  const available = active && Boolean(api) && !inventoryBlock && !authorityLost && ids.length > 0;
  const query = useQuery({
    queryKey: ["unified-experiments", api?.key, "local-run-receipts", ids],
    enabled: available,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: available ? interval : false,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!api) throw new Error("Open a workspace to read local runs.");
      const pages = await Promise.allSettled(ids.map(async workspaceId => ({
        workspaceId,
        ...LocalRunReceiptListSchema.parse(await apiFetch(api.connection,
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/local-runs`, { signal })),
      })));
      return {
        rows: pages.flatMap<LocalReceiptRow>(page => page.status === "fulfilled"
          ? page.value.items.map(run => ({ kind: "local-run", key: `local-run:${page.value.workspaceId}:${run.id}`,
            id: run.id, name: run.name, createdAt: run.startedAt ?? run.finishedAt, run })) : []),
        invalidCount: pages.reduce((sum, page) => sum + (page.status === "fulfilled" ? page.value.invalidCount : 0), 0),
        unavailableCount: pages.filter(page => page.status === "rejected").length,
      };
    },
  });
  const data = available ? query.data : undefined;
  return { refresh: available ? query.refetch : undefined, rows: data?.rows ?? emptyReceipts, loading: available && query.isPending,
    hasErrors: Boolean(data?.invalidCount || data?.unavailableCount || available && query.error) };
}

export function matchesLocalRunSearch({ run, name }: LocalReceiptRow, query: string) {
  return !query || `${name} ${run.id} ${run.method} ${run.split} ${run.model ?? ""} ${run.harness ?? ""}`.toLowerCase().includes(query);
}

export function ResultsLocalRunInspection({ run }: { run: LocalRunReceipt }) {
  const commands = useWorkspaceCommands();
  const sourceChatId = run.sourceChatId;
  return <>
    <ResultRunOverview fields={[
      { label: "Status", value: <CatalogStatusDot label="Complete" text="Complete" tone="positive" /> },
      { label: "Method", value: run.method },
      ...(run.model ? [{ label: "Model", value: run.model }] : []),
      ...(run.harness ? [{ label: "Harness", value: run.harness }] : []),
      { label: "Source", value: "Local exploratory run" },
      ...(run.startedAt ? [{ label: "Started", value: <EvaluationTime value={run.startedAt} absolute /> }] : []),
      { label: "Finished", value: <EvaluationTime value={run.finishedAt} absolute /> },
      { label: "Split", value: run.split },
      ...(run.sampleCount !== undefined ? [{ label: "Examples", value: run.sampleCount.toLocaleString() }] : []),
    ]} actions={sourceChatId && commands ? <button type="button" className="training-text-button" onClick={() => void commands.open({
      kind: "route", route: { kind: "chat", sessionId: sourceChatId },
    })}>Open source chat</button> : undefined} />
    <dl className="result-binding-list" aria-label="Recorded metrics">
      {run.metrics.map((metric, index) => <Fragment key={index}><dt>{metric.label}</dt><dd>{formatLocalRunMetric(metric)}</dd></Fragment>)}
    </dl>
    {run.notes && <p>{run.notes}</p>}
    <details className="results-provenance">
      <summary>Provenance</summary>
      <dl className="result-binding-list"><dt>Receipt</dt><dd><code>{run.id}</code></dd></dl>
      {run.sourcePaths.length ? <ul>{run.sourcePaths.map((path, index) => <li key={index}><code>{path}</code></li>)}</ul> : null}
    </details>
  </>;
}

export function LocalRunScore({ metric }: { metric: LocalRunReceipt["metrics"][number] }) {
  const value = formatLocalRunMetric(metric);
  const mae = /\bMAE\b/i.test(metric.label);
  const description = mae ? " (mean absolute error per example, lower is better)" : "";
  return <CatalogText label={`${metric.label} ${value}${description}`}
    shortLabel={mae ? `MAE ${value}` : `${value} ${metric.label}`} />;
}

export function formatLocalRunMetric({ value, unit }: { value: number; unit?: string }) {
  return unit === "USD" ? value.toLocaleString(undefined, { style: "currency", currency: "USD" })
    : [value.toLocaleString(undefined, { maximumSignificantDigits: 8 }), unit].filter(part => part !== undefined).join(" ");
}
