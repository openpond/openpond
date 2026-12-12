import { lazy, memo, Suspense, useMemo, useState } from "react";
import { DropdownSelect } from "../DropdownSelect";

const TrainingMetricPlot = lazy(() => import("./TrainingMetricPlot"));

export type TrainingMetricSeries = {
  id: string;
  label: string;
  points: Array<{ step: number; value: number }>;
  format?: "number" | "percent" | "scientific";
  xLabel?: string;
  bounds?: [number,number];
};

type MetricDisplay = "raw" | "smoothed";

const LIVE_METRIC_PLACEHOLDERS: TrainingMetricSeries[] = [
  { id: "optimizer.reward", label: "Mean reward", points: [] },
  { id: "reward.variance", label: "Reward variance", points: [] },
  { id: "optimizer.kl", label: "Policy update KL", points: [] },
  { id: "optimizer.policy_loss", label: "Policy loss", points: [] },
  {
    id: "optimizer.learning_rate",
    label: "Learning rate",
    points: [],
    format: "scientific",
  },
];

export function TrainingMetricWorkbench({
  series,
  loading = false,
  live = false,
}: {
  series: TrainingMetricSeries[];
  loading?: boolean;
  live?: boolean;
}) {
  const [display, setDisplay] = useState<MetricDisplay>("raw");
  const cards = useMemo(() => {
    const available = series.filter((candidate) => candidate.points.length);
    if (!loading && !live) return available;
    const byId = new Map(available.map((candidate) => [candidate.id, candidate]));
    for (const placeholder of LIVE_METRIC_PLACEHOLDERS) {
      if (!byId.has(placeholder.id)) byId.set(placeholder.id, placeholder);
    }
    return [...byId.values()];
  }, [live, loading, series]);
  const canSmooth = cards.some((metric) => metric.points.length > 1);

  if (!cards.length) {
    return (
      <div className="training-run-placeholder">
        This run did not report chartable metrics.
      </div>
    );
  }

  return (
    <section className="training-metric-workbench" aria-label="Training metrics">
      {canSmooth ? (
        <div className="training-metric-workbench-controls">
          <DropdownSelect compact floating label="Metric display" value={display}
            options={[{value:"raw",label:"Raw values"},{value:"smoothed",label:"Smoothed trend"}]}
            onChange={value=>setDisplay(value as MetricDisplay)} />
        </div>
      ) : null}
      <div className="training-metric-chart-grid">
        {cards.map((metric) => (
          <TrainingMetricChartCard
            display={display}
            key={metric.id}
            loading={loading && !metric.points.length}
            metric={metric}
            pending={live && !metric.points.length}
          />
        ))}
      </div>
    </section>
  );
}

const TrainingMetricChartCard = memo(function TrainingMetricChartCard({
  metric,
  display,
  loading,
  pending,
}: {
  metric: TrainingMetricSeries;
  display: MetricDisplay;
  loading: boolean;
  pending: boolean;
}) {
  const points = useMemo(
    () => (display === "smoothed" ? movingAverage(metric.points) : metric.points),
    [display, metric.points],
  );
  const stats = useMemo(
    () => (metric.points.length ? summarize(metric.points) : null),
    [metric.points],
  );
  const format = (value: number) => formatMetric(value, metric.format);
  const xLabel = metric.xLabel ?? "training step";

  return (
    <article className="training-metric-chart-card">
      <header>
        <div className="training-metric-chart-title">
          <h4>{metric.label}</h4>
          <span>
            {metric.points.length
              ? `${metric.points.length} ${metric.points.length === 1 ? "point" : "points"}`
              : pending
                ? "Live"
                : "No data"}
          </span>
        </div>
        <div className="training-metric-chart-header-actions">
          {stats ? <strong>{format(stats.latest)}</strong> : null}
        </div>
      </header>

      {metric.points.length ? (
        <div
          className="training-metric-card-chart"
          aria-label={`${metric.label} by ${xLabel}`}
        >
          <Suspense fallback={null}>
            <TrainingMetricPlot metric={metric} points={points} format={format} xLabel={xLabel} />
          </Suspense>
        </div>
      ) : (
        <div
          className={loading
            ? "training-metric-chart-empty is-loading"
            : "training-metric-chart-empty"}
        >
          {loading ? <span className="sr-only">Loading {metric.label}</span> : null}
          {!loading ? <span>{pending ? "Waiting for rollout…" : "No data reported"}</span> : null}
        </div>
      )}

      {stats ? (
        <dl className="training-metric-card-stats">
          <MetricStat label="Mean" value={format(stats.mean)} />
          <MetricStat label="Min" value={format(stats.min)} />
          <MetricStat label="Max" value={format(stats.max)} />
          <MetricStat label="Std. dev." value={format(stats.standardDeviation)} />
        </dl>
      ) : null}
    </article>
  );
});

function MetricStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function movingAverage(points: TrainingMetricSeries["points"]) {
  const windowSize = 3;
  return points.map(({ step, value }, index) => {
    let sum = 0;
    for (let i = Math.max(0, index + 1 - windowSize); i < index; i++) sum += points[i]!.value;
    return { step, value: (sum + value) / Math.min(index + 1, windowSize) };
  });
}

function summarize(points: TrainingMetricSeries["points"]) {
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const { value } of points) {
    sum += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const mean = sum / points.length;
  const variance = points.reduce((total, { value }) => total + (value - mean) ** 2, 0) / points.length;
  return { latest: points.at(-1)!.value, mean, min, max, standardDeviation: Math.sqrt(variance) };
}

function formatMetric(
  value: number,
  format: TrainingMetricSeries["format"] = "number",
) {
  if (format === "percent") return `${(value * 100).toFixed(2)}%`;
  if (format === "scientific") return value.toExponential(2);
  return Math.abs(value) >= 1_000
    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : value.toFixed(4);
}
