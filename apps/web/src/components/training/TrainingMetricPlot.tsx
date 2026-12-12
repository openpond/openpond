import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { TrainingMetricSeries } from "./TrainingMetricWorkbench";

export default function TrainingMetricPlot({ metric, points, format, xLabel }: {
  metric: TrainingMetricSeries;
  points: TrainingMetricSeries["points"];
  format: (value: number) => string;
  xLabel: string;
}) {
  return (
    <ResponsiveContainer height="100%" width="100%">
      <LineChart data={points} margin={{ top: 18, right: 18, bottom: 4, left: 0 }}>
        <CartesianGrid
          stroke="var(--border-default)"
          strokeDasharray="3 4"
          vertical={false}
        />
        <XAxis
          axisLine={false}
          dataKey="step"
          fontSize={10}
          stroke="var(--text-muted)"
          tickLine={false}
        />
        <YAxis
          axisLine={false}
          dataKey="value"
          domain={metric.bounds ?? (metric.format === "percent" ? [0, 1] : ["auto", "auto"])}
          fontSize={10}
          stroke="var(--text-muted)"
          tickFormatter={format}
          tickLine={false}
          width={66}
        />
        <Tooltip
          content={(props) => (
            <MetricChartTooltip
              active={props.active}
              format={format}
              label={metric.label}
              payload={props.payload}
              xLabel={xLabel}
            />
          )}
          isAnimationActive={false}
        />
        <Line
          activeDot={{ fill: "var(--accent-primary)", r: 5 }}
          dataKey="value"
          dot={{ fill: "var(--accent-primary)", r: 2.5 }}
          isAnimationActive={false}
          stroke="var(--accent-primary)"
          strokeWidth={2}
          type="monotone"
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

function MetricChartTooltip({
  active,
  payload,
  label: metricLabel,
  format,
  xLabel,
}: {
  active: boolean;
  payload: ReadonlyArray<{ payload?: unknown }>;
  label: string;
  format: (value: number) => string;
  xLabel: string;
}) {
  if (!active || !payload.length) return null;
  const point = payload[0]?.payload as { step?: unknown; value?: unknown } | undefined;
  if (typeof point?.value !== "number") return null;
  return (
    <div className="training-chart-tooltip">
      <strong>{sentenceCase(xLabel)} {String(point.step ?? "—")}</strong>
      <dl>
        <div>
          <dt>{metricLabel}</dt>
          <dd>{format(point.value)}</dd>
        </div>
      </dl>
    </div>
  );
}

function sentenceCase(value: string): string {
  return value.replace(/^./, (character) => character.toUpperCase());
}
