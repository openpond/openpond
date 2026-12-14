import { CronExpressionParser } from "cron-parser";

export function nextRunAt(
  schedule: { scheduleType: "cron" | "rate"; scheduleExpression: string; timezone: string | null },
  currentDate: Date | string | null
): string {
  const baseDate = dateAfter(currentDate);
  if (schedule.scheduleType === "rate") {
    return new Date(
      baseDate.getTime() + parseRateIntervalMs(schedule.scheduleExpression)
    ).toISOString();
  }
  const expression = normalizeCronExpression(schedule.scheduleExpression);
  const interval = CronExpressionParser.parse(expression, {
    currentDate: baseDate,
    ...(schedule.timezone ? { tz: schedule.timezone } : {}),
  });
  return interval.next().toDate().toISOString();
}

function dateAfter(value: Date | string | null): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return new Date(Math.max(value.getTime(), Date.now()));
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) {
      return new Date(Math.max(parsed.getTime(), Date.now()));
    }
  }
  return new Date();
}

function parseRateIntervalMs(expression: string): number {
  const normalized = unwrapScheduleExpression(expression, "rate")
    .trim()
    .replace(/\s+/g, " ");
  const compact = /^(\d+)\s*([a-z]+)$/i.exec(normalized);
  if (!compact) throw new Error(`Invalid rate expression: ${expression}`);
  const count = Number.parseInt(compact[1]!, 10);
  if (!Number.isFinite(count) || count <= 0) {
    throw new Error(`Invalid rate count: ${expression}`);
  }
  const unit = compact[2]!.toLowerCase().replace(/s$/, "");
  const unitMs =
    unit === "second" || unit === "sec" || unit === "s"
      ? 1_000
      : unit === "minute" || unit === "min" || unit === "m"
      ? 60_000
      : unit === "hour" || unit === "hr" || unit === "h"
      ? 60 * 60_000
      : unit === "day" || unit === "d"
      ? 24 * 60 * 60_000
      : null;
  if (!unitMs) throw new Error(`Unsupported rate unit: ${expression}`);
  return count * unitMs;
}

function normalizeCronExpression(expression: string): string {
  const normalized = unwrapScheduleExpression(expression, "cron")
    .trim()
    .replace(/\?/g, "*")
    .replace(/\s+/g, " ");
  const fields = normalized.split(" ");
  if (fields.length === 6 && /^\d{4}$/.test(fields[5]!)) {
    return fields.slice(0, 5).join(" ");
  }
  if (fields.length === 7) {
    return fields.slice(0, 6).join(" ");
  }
  return normalized;
}

export function unwrapScheduleExpression(
  expression: string,
  type: "cron" | "rate"
): string {
  const trimmed = expression.trim();
  const wrapped = new RegExp(`^${type}\\((.*)\\)$`, "i").exec(trimmed);
  return wrapped ? wrapped[1]!.trim() : trimmed;
}
