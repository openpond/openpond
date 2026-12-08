import { DropdownSelect } from "../DropdownSelect";
import { modelDisplayLabel } from "../../lib/model-display";
import { CHART_COLORS } from "../../theme/chart-colors";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { connectionQueryScope } from "../../lib/query-scope";
import { openPondAccountScopeKey } from "../../lib/account-scope";
import "../../styles/settings/usage-settings.css";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  AccountState,
  UsageCacheCohortBreakdown,
  ModelUsageRecord,
  UsageCommandBreakdown,
  UsageDailyBucket,
  UsageModelBreakdown,
  UsageProvider,
  UsageRecordsResponse,
  UsageRouteBreakdown,
  UsageSourceBreakdown,
  UsageStatusBreakdown,
  UsageStatusFilter,
  UsageSummaryResponse,
  UsageThreadBreakdown,
  UsageVisibilityFilter,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { isApiAccessDenied } from "../../api/api-client";
import { ArrowUpRight, Loader2 } from "../icons";
import { useErrorToast } from "../../app/AppToastContext";
import { UsageActivityOverview } from "./usage/UsageActivityOverview";
import {
  cacheCohortLabel,
  commandSourceLabel,
  formatCacheRate,
  formatCompactNumber,
  formatDateTime,
  formatDuration,
  formatInteger,
  formatPercent,
  formatShortDate,
  formatTokens,
  numericValue,
  providerLabel,
  requestCacheLabel,
  requestContext,
  requestKindLabel,
  routeLabel,
  sourceLabel,
  statusLabel,
  shortId,
} from "./usage/usage-formatters";

type UsageRangeFilter = "7d" | "30d" | "90d" | "all";

type UsageSettingsSectionProps = {
  embedded?: boolean;
  account?: AccountState | null;
  connection: ClientConnection | null;
  enabled: boolean;
  modelFocused?: boolean;
  onError: (message: string | null) => void;
  onOpenSourceSession?: (sessionId: string) => void;
};

type UsageSettingsContentProps = {
  embedded?: boolean;
  account?: AccountState | null;
  summary: UsageSummaryResponse | null;
  recordsResponse: UsageRecordsResponse | null;
  recordsLoading: boolean;
  onRetryRecords?: () => void;
  requestsPanel?: RefObject<HTMLDivElement | null>;
  loading: boolean;
  onRetrySummary?: () => void;
  error: string | null;
  range: UsageRangeFilter;
  visibility: UsageVisibilityFilter;
  status: UsageStatusFilter;
  onRangeChange?: (range: UsageRangeFilter) => void;
  onVisibilityChange?: (visibility: UsageVisibilityFilter) => void;
  onStatusChange?: (status: UsageStatusFilter) => void;
  provider?: UsageProvider | "all";
  model?: string;
  providerOptions?: UsageProvider[];
  modelOptions?: string[];
  onProviderChange?: (provider: UsageProvider | "all") => void;
  onModelChange?: (model: string) => void;
  onOpenSourceSession?: (sessionId: string) => void;
  modelFocused?: boolean;
};

type UsageChartSeries = {
  dataKey: string;
  label: string;
  color: string;
};

type UsageChartRow = {
  date: string;
  label: string;
  requests: number;
  totalTokens: number;
  [key: string]: number | string;
};

type UsageTableColumn<T> = {
  key: string;
  label: string;
  align?: "start" | "end";
  render: (row: T) => ReactNode;
};

const RANGE_OPTIONS: Array<{ value: UsageRangeFilter; label: string }> = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "all", label: "All time" },
];

const VISIBILITY_OPTIONS: Array<{ value: UsageVisibilityFilter; label: string }> = [
  { value: "all", label: "All calls" },
  { value: "user_facing", label: "User-facing" },
  { value: "background", label: "Background" },
  { value: "system", label: "System" },
];

const STATUS_OPTIONS: Array<{ value: UsageStatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "started", label: "Started" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "interrupted", label: "Interrupted" },
  { value: "missing", label: "Missing usage" },
];

const MAX_CHART_SERIES = 8;
const usageStaleTime = 30_000;

export function UsageSettingsSection({
  account = null,
  embedded = false,
  connection,
  enabled,
  modelFocused = false,
  onError,
  onOpenSourceSession,
}: UsageSettingsSectionProps) {
  const [range, setRange] = useState<UsageRangeFilter>("all");
  const [visibility, setVisibility] = useState<UsageVisibilityFilter>("all");
  const [status, setStatus] = useState<UsageStatusFilter>("all");
  const [provider, setProvider] = useState<UsageProvider | "all">("all");
  const [model, setModel] = useState("all");
  const [recordsRequested, setRecordsRequested] = useState(false);
  const requestsPanel = useRef<HTMLDivElement>(null);
  const scope = [connectionQueryScope(connection), openPondAccountScopeKey(account)];
  const filters = {
    range, visibility, status,
    provider: modelFocused && provider !== "all" ? provider : null,
    model: modelFocused && model !== "all" ? model : null,
  };
  const summaryQuery = useQuery({
    queryKey: ["desktop-usage", ...scope, filters],
    queryFn: connection ? ({ signal }) => api.usage(connection, filters, signal) : skipToken,
    enabled, staleTime: usageStaleTime, retry: false,
  });
  const recordsQuery = useQuery({
    queryKey: ["desktop-usage-records", ...scope, filters],
    queryFn: connection ? ({ signal }) => api.usageRecords(connection, { ...filters, limit: 100 }, signal) : skipToken,
    enabled: enabled && recordsRequested, staleTime: usageStaleTime, retry: false,
  });
  const optionFilters = { range, visibility: "all" as const, status: "all" as const, provider: null, model: null };
  const optionsQuery = useQuery({
    queryKey: ["desktop-usage", ...scope, optionFilters],
    queryFn: connection ? ({ signal }) => api.usage(connection, optionFilters, signal) : skipToken,
    enabled: enabled && modelFocused, staleTime: usageStaleTime, retry: false,
  });
  const summary = isApiAccessDenied(summaryQuery.error) ? null : summaryQuery.data ?? null;
  const recordsResponse = isApiAccessDenied(recordsQuery.error) ? null : recordsQuery.data ?? null;
  const filterSummary = isApiAccessDenied(optionsQuery.error) ? null : optionsQuery.data ?? null;
  const loading = summaryQuery.isFetching && !summary;
  const error = (summaryQuery.error ?? recordsQuery.error ?? optionsQuery.error)?.message ??
    (connection ? null : "Usage data is unavailable");
  useEffect(() => {
    if (enabled && !loading) onError(error);
  }, [enabled, error, loading, onError]);
  useEffect(() => {
    const panel = requestsPanel.current;
    if (!enabled || !connection || recordsRequested || !panel) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setRecordsRequested(true);
    }, { rootMargin: "0px 0px 240px 0px" });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [enabled, connection, recordsRequested]);

  const providerOptions = useMemo(
    () =>
      [...new Set((filterSummary?.models ?? []).map((entry) => entry.provider))]
        .sort(),
    [filterSummary],
  );
  const modelOptions = useMemo(
    () =>
      [
        ...new Set(
          (filterSummary?.models ?? [])
            .filter((entry) => provider === "all" || entry.provider === provider)
            .map((entry) => entry.model),
        ),
      ].sort(),
    [filterSummary, provider],
  );

  return (
    <UsageSettingsContent
      embedded={embedded}
      account={account}
      summary={summary}
      recordsResponse={recordsResponse}
      recordsLoading={Boolean(connection && (!recordsRequested || recordsQuery.isPending ||
        (recordsQuery.isFetching && !recordsResponse)))}
      onRetryRecords={recordsQuery.isError && !recordsResponse ? () => void recordsQuery.refetch() : undefined}
      requestsPanel={requestsPanel}
      loading={loading}
      onRetrySummary={summaryQuery.isError && !summary ? () => void summaryQuery.refetch() : undefined}
      error={error}
      range={range}
      visibility={visibility}
      status={status}
      onRangeChange={setRange}
      onVisibilityChange={setVisibility}
      onStatusChange={setStatus}
      provider={modelFocused ? provider : undefined}
      model={modelFocused ? model : undefined}
      providerOptions={modelFocused ? providerOptions : undefined}
      modelOptions={modelFocused ? modelOptions : undefined}
      onProviderChange={
        modelFocused
          ? (nextProvider) => {
              setProvider(nextProvider);
              setModel("all");
            }
          : undefined
      }
      onModelChange={modelFocused ? setModel : undefined}
      onOpenSourceSession={onOpenSourceSession}
      modelFocused={modelFocused}
    />
  );
}

export function UsageSettingsContent({
  account = null,
  embedded = false,
  summary,
  recordsResponse,
  recordsLoading,
  onRetryRecords,
  requestsPanel,
  loading,
  onRetrySummary,
  error,
  range,
  visibility,
  status,
  onRangeChange,
  onVisibilityChange,
  onStatusChange,
  provider,
  model,
  providerOptions,
  modelOptions,
  onProviderChange,
  onModelChange,
  onOpenSourceSession,
  modelFocused = false,
}: UsageSettingsContentProps) {
  useErrorToast(error);
  const chart = useMemo(() => buildUsageChart(summary?.daily ?? []), [summary]);
  const threadTableColumns = useMemo(
    () => withSourceActionColumn(threadColumns, onOpenSourceSession, (row) => row.sessionId, "Open thread"),
    [onOpenSourceSession],
  );
  const requestTableColumns = useMemo(
    () => withSourceActionColumn(requestColumns, onOpenSourceSession, (row) => row.sessionId, "Open request source"),
    [onOpenSourceSession],
  );
  const records = recordsResponse?.records ?? [];
  const hasUsage = Boolean(summary && summary.totals.requests > 0);

  return (
    <section className="account-settings usage-settings" aria-label={embedded ? "Usage activity" : undefined}>
      {embedded ? <div className="docked-settings-toolbar" role="group" aria-label="Activity filters">
        <DropdownSelect label="Date range" value={range} options={RANGE_OPTIONS} compact floating topLayer
          disabled={!onRangeChange} onChange={value => onRangeChange?.(value as UsageRangeFilter)} />
        <DropdownSelect label="Visibility" value={visibility} options={VISIBILITY_OPTIONS} compact floating topLayer
          disabled={!onVisibilityChange} onChange={value => onVisibilityChange?.(value as UsageVisibilityFilter)} />
        <DropdownSelect label="Status" value={status} options={STATUS_OPTIONS} compact floating topLayer
          disabled={!onStatusChange} onChange={value => onStatusChange?.(value as UsageStatusFilter)} />
      </div> : null}
      <UsageActivityOverview
        embedded={embedded}
        account={account}
        summary={summary}
        loading={loading}
        onRetry={onRetrySummary}
        range={range}
      />

      {!embedded ? <><div className="usage-details-title">
        <div>
          <h2>{modelFocused ? "Model usage" : "Detailed usage"}</h2>
          <span>
            {modelFocused
              ? "Inspect model requests, tokens, prompt-cache reuse, providers, and latency."
              : "Inspect cache reuse, latency, routes, threads, workflows, and individual requests."}
          </span>
        </div>
      </div>

      <div className="usage-toolbar">
        <div className="usage-range-control" role="group" aria-label="Usage range">
          {RANGE_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              className={range === option.value ? "active" : ""}
              disabled={!onRangeChange}
              onClick={() => onRangeChange?.(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <label className="usage-filter-control">
          <span>Visibility</span>
          <select value={visibility} disabled={!onVisibilityChange} onChange={(event) => onVisibilityChange?.(event.target.value as UsageVisibilityFilter)}>
            {VISIBILITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="usage-filter-control">
          <span>Status</span>
          <select value={status} disabled={!onStatusChange} onChange={(event) => onStatusChange?.(event.target.value as UsageStatusFilter)}>
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {provider !== undefined ? (
          <label className="usage-filter-control">
            <span>Provider</span>
            <select
              aria-label="Filter usage by provider"
              value={provider}
              disabled={!onProviderChange}
              onChange={(event) =>
                onProviderChange?.(event.target.value as UsageProvider | "all")
              }
            >
              <option value="all">All providers</option>
              {(providerOptions ?? []).map((option) => (
                <option key={option} value={option}>
                  {providerLabel(option)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {model !== undefined ? (
          <label className="usage-filter-control">
            <span>Model</span>
            <select
              aria-label="Filter usage by model"
              value={model}
              disabled={!onModelChange}
              onChange={(event) => onModelChange?.(event.target.value)}
            >
              <option value="all">All models</option>
              {(modelOptions ?? []).map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div></> : null}

      {!embedded && (summary || loading) ? <UsagePanel title="Daily tokens">
        <UsageTokenChart chart={chart} loading={loading && !summary} />
      </UsagePanel> : null}

      {summary && !hasUsage ? (
        <div className="account-list usage-empty-state">
          <strong>No usage records</strong>
          <span>Calls will appear after the next model request.</span>
        </div>
      ) : null}

      {summary || loading ? <UsageDataTable
        title="Models"
        rows={summary?.models ?? []}
        rowKey={(row) => `${row.provider}:${row.model}:${row.route}`}
        emptyLabel={summary ? "No model usage" : null}
        columns={modelColumns}
      /> : null}

      {!modelFocused && (summary || loading) ? (
        <>
          <UsageDataTable
            title="Threads"
            rows={summary?.threads ?? []}
            rowKey={(row) => row.sessionId}
            emptyLabel={summary ? "No thread usage" : null}
            columns={threadTableColumns}
            pageSize={10}
          />

          <UsageDataTable
            title="Slash commands"
            rows={summary?.commands ?? []}
            rowKey={(row) =>
              `${row.commandName}:${row.commandSource ?? "unknown"}`
            }
            emptyLabel={summary ? "No command usage" : null}
            columns={commandColumns}
          />

          <div className="usage-breakdown-grid">
            <UsageDataTable
              title="Cache cohorts"
              rows={summary?.cohorts ?? []}
              rowKey={(row) => row.cohort}
              emptyLabel={summary ? "No cache cohorts" : null}
              columns={cacheCohortColumns}
              compact
            />
            <UsageDataTable
              title="Routes"
              rows={summary?.routes ?? []}
              rowKey={(row) => row.route}
              emptyLabel={summary ? "No route usage" : null}
              columns={routeColumns}
              compact
            />
            <UsageDataTable
              title="Statuses"
              rows={summary?.statuses ?? []}
              rowKey={(row) => row.status}
              emptyLabel={summary ? "No status usage" : null}
              columns={statusColumns}
              compact
            />
            <UsageDataTable
              title="Sources"
              rows={summary?.sources ?? []}
              rowKey={(row) => row.source}
              emptyLabel={summary ? "No source usage" : null}
              columns={sourceColumns}
              compact
            />
          </div>
        </>
      ) : null}

      <div ref={requestsPanel} aria-busy={recordsLoading}>
        <UsageDataTable
          title="Requests"
          rows={records}
          rowKey={(row) => row.id}
          emptyLabel={recordsLoading ? "Loading recent requests…" : onRetryRecords
            ? <button type="button" className="settings-secondary" onClick={onRetryRecords}>Retry requests</button>
            : recordsResponse ? "No requests" : null}
          columns={requestTableColumns}
          footer={recordsResponse?.hasMore ? `Showing ${records.length} recent requests` : null}
        />
      </div>
    </section>
  );
}

function withSourceActionColumn<T>(
  columns: Array<UsageTableColumn<T>>,
  onOpenSourceSession: ((sessionId: string) => void) | undefined,
  sessionIdForRow: (row: T) => string | null,
  label: string,
): Array<UsageTableColumn<T>> {
  if (!onOpenSourceSession) return columns;
  return [
    ...columns,
    {
      key: "open-source",
      label: "Open",
      align: "end",
      render: (row) => {
        const sessionId = sessionIdForRow(row);
        if (!sessionId) return <span aria-hidden="true" />;
        return <UsageSourceAction label={label} sessionId={sessionId} onOpenSourceSession={onOpenSourceSession} />;
      },
    },
  ];
}

function UsagePanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="account-list usage-panel">
      <div className="account-list-heading">
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function UsageTokenChart({
  chart,
  loading,
}: {
  chart: { rows: UsageChartRow[]; series: UsageChartSeries[] };
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="usage-chart-empty">
        <Loader2 className="settings-spin" size={16} />
        <span>Loading usage</span>
      </div>
    );
  }

  if (chart.rows.length === 0 || chart.series.length === 0) {
    return <div className="usage-chart-empty">No daily tokens</div>;
  }

  return (
    <div className="usage-chart-frame">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chart.rows} margin={{ top: 18, right: 10, bottom: 2, left: -8 }}>
          <CartesianGrid stroke="var(--border-subtle)" vertical={false} />
          <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: "var(--text-muted)", fontSize: 11 }}
            tickFormatter={(value) => formatCompactNumber(Number(value))}
          />
          <Tooltip content={<UsageChartTooltip />} cursor={{ fill: "var(--state-hover)" }} />
          <Legend iconType="square" wrapperStyle={{ color: "var(--text-secondary)", fontSize: 11, paddingTop: 8 }} />
          {chart.series.map((series) => (
            <Bar
              key={series.dataKey}
              dataKey={series.dataKey}
              name={series.label}
              stackId="tokens"
              fill={series.color}
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function UsageChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ color?: string; name?: string; value?: number | string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const rows = payload
    .map((item) => ({
      color: item.color ?? "var(--text-muted)",
      name: item.name ?? "Model",
      value: numericValue(item.value),
    }))
    .filter((item) => item.value > 0);
  if (rows.length === 0) return null;
  return (
    <div className="usage-chart-tooltip">
      <strong>{label}</strong>
      {rows.map((row) => (
        <div key={row.name}>
          <span style={{ backgroundColor: row.color }} />
          <small>{row.name}</small>
          <em>{formatTokens(row.value)}</em>
        </div>
      ))}
    </div>
  );
}

function UsageDataTable<T>({
  title,
  rows,
  rowKey,
  columns,
  emptyLabel,
  footer,
  compact = false,
  pageSize,
}: {
  title: string;
  rows: T[];
  rowKey: (row: T, index: number) => string;
  columns: Array<UsageTableColumn<T>>;
  emptyLabel: ReactNode;
  footer?: string | null;
  compact?: boolean;
  pageSize?: number;
}) {
  const [page, setPage] = useState(0);
  const pageCount = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const activePage = Math.min(page, pageCount - 1);
  const visibleRows = pageSize
    ? rows.slice(activePage * pageSize, activePage * pageSize + pageSize)
    : rows;
  const pageStart = activePage * (pageSize ?? rows.length) + 1;
  const pageEnd = Math.min(rows.length, pageStart + (pageSize ?? rows.length) - 1);

  useEffect(() => {
    if (page !== activePage) setPage(activePage);
  }, [activePage, page]);

  return (
    <div className={`account-list usage-table-panel ${compact ? "compact" : ""}`}>
      <div className="account-list-heading">
        <span>{title}</span>
        <small>{rows.length ? formatInteger(rows.length) : ""}</small>
      </div>
      {rows.length === 0 ? (
        <div className="usage-table-empty">{emptyLabel}</div>
      ) : (
        <div className="usage-table-scroll">
          <table className="usage-table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th className={column.align === "end" ? "align-end" : undefined} key={column.key}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <tr key={rowKey(row, index)}>
                  {columns.map((column) => (
                    <td className={column.align === "end" ? "align-end" : undefined} key={column.key}>
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {footer || pageSize ? (
            <div className="usage-table-footer">
              {footer ? <span>{footer}</span> : null}
              {pageSize && rows.length ? <span>Showing {formatInteger(pageStart)}–{formatInteger(pageEnd)} of {formatInteger(rows.length)}</span> : null}
              {pageSize && pageCount > 1 ? (
                <nav className="usage-table-pagination" aria-label={`${title} pages`}>
                  <button type="button" disabled={activePage === 0} onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous</button>
                  <span>Page {activePage + 1} of {pageCount}</span>
                  <button type="button" disabled={activePage === pageCount - 1} onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}>Next</button>
                </nav>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

const modelColumns: Array<UsageTableColumn<UsageModelBreakdown>> = [
  {
    key: "model",
    label: "Model",
    render: (row) => <UsagePrimaryCell title={modelDisplayLabel(row.model)} detail={`${providerLabel(row.provider, row.route)} / ${routeLabel(row.route)}`} />,
  },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
  { key: "cache", label: "Cache reuse", align: "end", render: (row) => formatCacheRate(row.cacheHitRate) },
  { key: "coverage", label: "Cache data", align: "end", render: (row) => formatPercent(row.cacheTelemetryCoverage) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
  { key: "latency", label: "p95 latency", align: "end", render: (row) => formatDuration(row.p95LatencyMs) },
  { key: "first-token", label: "First token", align: "end", render: (row) => formatDuration(row.p95FirstTokenMs) },
  { key: "failure-rate", label: "Failure rate", align: "end", render: (row) => formatPercent(row.failureRate) },
];

const threadColumns: Array<UsageTableColumn<UsageThreadBreakdown>> = [
  {
    key: "thread",
    label: "Thread",
    render: (row) => <UsagePrimaryCell title={row.title ?? "Untitled thread"} detail={shortId(row.sessionId)} />,
  },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
  { key: "latency", label: "p95 latency", align: "end", render: (row) => formatDuration(row.p95LatencyMs) },
  { key: "last-seen", label: "Last seen", align: "end", render: (row) => formatDateTime(row.lastSeenAt) },
];

const commandColumns: Array<UsageTableColumn<UsageCommandBreakdown>> = [
  {
    key: "command",
    label: "Command",
    render: (row) => <UsagePrimaryCell title={row.commandName} detail={commandSourceLabel(row.commandSource)} />,
  },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
  { key: "latency", label: "p95 latency", align: "end", render: (row) => formatDuration(row.p95LatencyMs) },
  { key: "failure-rate", label: "Failure rate", align: "end", render: (row) => formatPercent(row.failureRate) },
];

const routeColumns: Array<UsageTableColumn<UsageRouteBreakdown>> = [
  { key: "route", label: "Route", render: (row) => routeLabel(row.route) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
];

const statusColumns: Array<UsageTableColumn<UsageStatusBreakdown>> = [
  { key: "status", label: "Status", render: (row) => statusLabel(row.status) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
];

const sourceColumns: Array<UsageTableColumn<UsageSourceBreakdown>> = [
  { key: "source", label: "Source", render: (row) => sourceLabel(row.source) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
];

const cacheCohortColumns: Array<UsageTableColumn<UsageCacheCohortBreakdown>> = [
  { key: "cohort", label: "Cohort", render: (row) => cacheCohortLabel(row.cohort) },
  { key: "cache", label: "Cache reuse", align: "end", render: (row) => formatCacheRate(row.cacheHitRate) },
  { key: "coverage", label: "Cache data", align: "end", render: (row) => formatPercent(row.cacheTelemetryCoverage) },
  { key: "requests", label: "Requests", align: "end", render: (row) => formatInteger(row.requests) },
];

const requestColumns: Array<UsageTableColumn<ModelUsageRecord>> = [
  { key: "started", label: "Started", render: (row) => formatDateTime(row.startedAt) },
  {
    key: "model",
    label: "Model",
    render: (row) => <UsagePrimaryCell title={modelDisplayLabel(row.model)} detail={providerLabel(row.provider, row.route)} />,
  },
  {
    key: "route",
    label: "Route",
    render: (row) => <UsagePrimaryCell title={routeLabel(row.route)} detail={statusLabel(row.status)} />,
  },
  { key: "kind", label: "Kind", render: (row) => requestKindLabel(row.requestKind) },
  { key: "tokens", label: "Tokens", align: "end", render: (row) => formatTokens(row.totalTokens) },
  { key: "cache", label: "Cache", align: "end", render: (row) => requestCacheLabel(row) },
  { key: "latency", label: "Latency", align: "end", render: (row) => formatDuration(row.durationMs) },
  {
    key: "context",
    label: "Context",
    render: (row) => requestContext(row),
  },
];

function UsagePrimaryCell({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="usage-primary-cell">
      <strong>{title}</strong>
      <small>{detail}</small>
    </span>
  );
}

function UsageSourceAction({
  label,
  sessionId,
  onOpenSourceSession,
}: {
  label: string;
  sessionId: string;
  onOpenSourceSession: (sessionId: string) => void;
}) {
  return (
    <button
      type="button"
      className="settings-icon-button ghost usage-source-action"
      title={label}
      aria-label={label}
      onClick={() => onOpenSourceSession(sessionId)}
    >
      <ArrowUpRight size={14} />
    </button>
  );
}

function buildUsageChart(daily: UsageDailyBucket[]): { rows: UsageChartRow[]; series: UsageChartSeries[] } {
  const modelTotals = new Map<string, { provider: string; model: string; totalTokens: number; requests: number }>();
  for (const bucket of daily) {
    for (const model of bucket.models) {
      const key = usageModelKey(model.provider, model.model);
      const current = modelTotals.get(key) ?? {
        provider: model.provider,
        model: model.model,
        totalTokens: 0,
        requests: 0,
      };
      current.totalTokens += model.totalTokens;
      current.requests += model.requests;
      modelTotals.set(key, current);
    }
  }

  const sortedModels = [...modelTotals.values()].sort(
    (left, right) => right.totalTokens - left.totalTokens || right.requests - left.requests || left.model.localeCompare(right.model),
  );
  const visibleModelCount = sortedModels.length > MAX_CHART_SERIES ? MAX_CHART_SERIES - 1 : MAX_CHART_SERIES;
  const visibleModels = sortedModels.slice(0, visibleModelCount);
  const visibleKeys = new Map<string, string>();
  const series = visibleModels.map((model, index) => {
    const dataKey = `model${index}`;
    visibleKeys.set(usageModelKey(model.provider, model.model), dataKey);
    return {
      dataKey,
      label: model.model,
      color: CHART_COLORS[index % CHART_COLORS.length],
    };
  });
  const includeOther = sortedModels.length > visibleModels.length;
  if (includeOther) {
    series.push({
      dataKey: "otherModels",
      label: "Other models",
      color: CHART_COLORS[Math.min(series.length, CHART_COLORS.length - 1)],
    });
  }

  const rows = daily.map((bucket) => {
    const row: UsageChartRow = {
      date: bucket.date,
      label: formatShortDate(bucket.date),
      requests: bucket.requests,
      totalTokens: bucket.totalTokens,
    };
    for (const item of series) row[item.dataKey] = 0;
    let otherTotal = 0;
    for (const model of bucket.models) {
      const dataKey = visibleKeys.get(usageModelKey(model.provider, model.model));
      if (dataKey) {
        row[dataKey] = numericValue(row[dataKey]) + model.totalTokens;
      } else {
        otherTotal += model.totalTokens;
      }
    }
    if (includeOther) row.otherModels = otherTotal;
    return row;
  });

  return { rows, series };
}

function usageModelKey(provider: string, model: string): string {
  return `${provider}\u0000${model}`;
}
